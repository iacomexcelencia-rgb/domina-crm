-- Additive reception journal. No customer rows, sessions or outbound jobs are removed.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

CREATE TABLE public.mirror_inbound_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  sequence bigint GENERATED ALWAYS AS IDENTITY UNIQUE,
  account_id uuid NOT NULL REFERENCES public.accounts(id),
  whatsapp_config_id uuid NOT NULL REFERENCES public.whatsapp_config(id),
  event_key text NOT NULL,
  stream_key text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('message','contact','group','group_message')),
  payload jsonb NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','processing','completed','failed')),
  attempts integer NOT NULL DEFAULT 0,
  available_at timestamptz NOT NULL DEFAULT now(),
  locked_at timestamptz,
  locked_by uuid,
  last_error text,
  progress jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz,
  UNIQUE (whatsapp_config_id, event_key)
);
CREATE INDEX mirror_inbound_due ON public.mirror_inbound_events(available_at, sequence)
  WHERE status IN ('pending','processing');
CREATE INDEX mirror_inbound_stream ON public.mirror_inbound_events(whatsapp_config_id, stream_key, sequence)
  WHERE status IN ('pending','processing');
ALTER TABLE public.mirror_inbound_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.mirror_inbound_events FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.mirror_inbound_events TO service_role;
GRANT USAGE, SELECT ON SEQUENCE public.mirror_inbound_events_sequence_seq TO service_role;

ALTER TABLE public.messages ADD COLUMN mirror_inbound_event_id uuid REFERENCES public.mirror_inbound_events(id);
CREATE UNIQUE INDEX messages_mirror_inbound_event_key ON public.messages(mirror_inbound_event_id)
  WHERE mirror_inbound_event_id IS NOT NULL;

CREATE FUNCTION public.enqueue_mirror_inbound_events(p_events jsonb)
RETURNS SETOF uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE e jsonb; cfg public.whatsapp_config%ROWTYPE; result_id uuid;
BEGIN
  IF NOT public.is_service_role_request() THEN RAISE EXCEPTION 'service_role required'; END IF;
  IF jsonb_typeof(p_events) <> 'array' OR jsonb_array_length(p_events) NOT BETWEEN 1 AND 200 THEN
    RAISE EXCEPTION 'Invalid event batch';
  END IF;
  FOR e IN SELECT value FROM jsonb_array_elements(p_events) LOOP
    SELECT * INTO STRICT cfg FROM public.whatsapp_config
      WHERE id = (e->>'whatsapp_config_id')::uuid AND account_id = (e->>'account_id')::uuid
      AND provider = 'baileys';
    INSERT INTO public.mirror_inbound_events(account_id,whatsapp_config_id,event_key,stream_key,kind,payload)
    VALUES(cfg.account_id,cfg.id,e->>'event_key',e->>'stream_key',e->>'kind',
      (e->'payload') || jsonb_build_object('accountId',cfg.account_id,'whatsappConfigId',cfg.id,'configOwnerUserId',cfg.user_id))
    ON CONFLICT (whatsapp_config_id,event_key) DO NOTHING RETURNING id INTO result_id;
    IF result_id IS NULL THEN
      SELECT id INTO STRICT result_id FROM public.mirror_inbound_events
        WHERE whatsapp_config_id=cfg.id AND event_key=e->>'event_key';
    END IF;
    RETURN NEXT result_id;
  END LOOP;
END $$;

CREATE FUNCTION public.claim_mirror_inbound_event(p_worker_id uuid)
RETURNS SETOF public.mirror_inbound_events
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT public.is_service_role_request() THEN RAISE EXCEPTION 'service_role required'; END IF;
  PERFORM pg_advisory_xact_lock(20261025,300);
  UPDATE public.mirror_inbound_events SET
    status=CASE WHEN attempts>=12 THEN 'failed' ELSE 'pending' END,
    locked_at=NULL,locked_by=NULL,available_at=now(),last_error='processing_lease_expired'
    WHERE status='processing' AND locked_at<now()-interval '2 minutes';
  IF (SELECT count(*) FROM public.mirror_inbound_events WHERE status='processing') >= 8 THEN RETURN; END IF;
  RETURN QUERY WITH candidate AS (
    SELECT e.id FROM public.mirror_inbound_events e
    WHERE e.status='pending' AND e.available_at<=now() AND e.attempts<12
      AND NOT EXISTS (SELECT 1 FROM public.mirror_inbound_events older
        WHERE older.whatsapp_config_id=e.whatsapp_config_id AND older.stream_key=e.stream_key
          AND older.sequence<e.sequence AND older.status IN ('pending','processing'))
    ORDER BY e.sequence FOR UPDATE SKIP LOCKED LIMIT 1
  ) UPDATE public.mirror_inbound_events e SET status='processing',attempts=e.attempts+1,
      locked_at=now(),locked_by=p_worker_id
    FROM candidate WHERE e.id=candidate.id RETURNING e.*;
END $$;

-- Message + unread counter + Fabi's existing insert trigger commit together.
-- The event FK elects one insert even after a response timeout or retry.
CREATE FUNCTION public.persist_mirror_inbound_message(p_event_id uuid,p_worker_id uuid,p_message jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE e public.mirror_inbound_events%ROWTYPE; c public.conversations%ROWTYPE;
  m public.messages%ROWTYPE; first_inbound boolean; sender text; new_id uuid;
BEGIN
  IF NOT public.is_service_role_request() THEN RAISE EXCEPTION 'service_role required'; END IF;
  SELECT * INTO STRICT e FROM public.mirror_inbound_events
    WHERE id=p_event_id AND status='processing' AND locked_by=p_worker_id FOR UPDATE;
  SELECT * INTO STRICT c FROM public.conversations
    WHERE id=(p_message->>'conversation_id')::uuid AND account_id=e.account_id
      AND whatsapp_config_id=e.whatsapp_config_id FOR UPDATE;
  sender := CASE WHEN e.payload->>'direction'='phone_outbound' THEN 'agent' ELSE 'customer' END;
  SELECT * INTO m FROM public.messages
    WHERE conversation_id=c.id AND message_id=e.payload->>'providerMessageId'
      AND (sender_type=sender OR (sender='agent' AND sender_type='bot')) ORDER BY created_at LIMIT 1;
  IF m.id IS NOT NULL THEN
    -- Historical echoes are not re-run. New receipts resume remaining steps.
    RETURN jsonb_build_object('id',m.id,'legacy',m.mirror_inbound_event_id IS NULL,
      'first_inbound',NOT EXISTS(SELECT 1 FROM public.messages x WHERE x.conversation_id=c.id
        AND x.sender_type='customer' AND (x.created_at,x.id)<(m.created_at,m.id)));
  END IF;
  first_inbound := NOT EXISTS(SELECT 1 FROM public.messages WHERE conversation_id=c.id AND sender_type='customer');
  INSERT INTO public.messages(conversation_id,sender_type,content_type,content_text,media_url,
    media_storage_path,media_mime_type,media_filename,media_size_bytes,message_id,status,created_at,
    interactive_reply_id,provider,provider_direction,provider_payload,mirror_inbound_event_id)
  VALUES(c.id,sender,p_message->>'content_type',p_message->>'content_text',p_message->>'media_url',
    p_message->>'media_storage_path',p_message->>'media_mime_type',p_message->>'media_filename',
    (p_message->>'media_size_bytes')::bigint,e.payload->>'providerMessageId','delivered',
    (p_message->>'created_at')::timestamptz,p_message->>'interactive_reply_id','baileys',
    CASE WHEN sender='agent' THEN 'phone_outbound' ELSE 'customer_inbound' END,
    e.payload->'raw',e.id) RETURNING id INTO new_id;
  UPDATE public.conversations SET
    last_message_text=CASE WHEN last_message_at IS NULL OR last_message_at <= (p_message->>'created_at')::timestamptz
      THEN coalesce(p_message->>'content_text','['||(p_message->>'content_type')||']') ELSE last_message_text END,
    last_message_at=greatest(last_message_at,(p_message->>'created_at')::timestamptz),
    unread_count=coalesce(unread_count,0)+CASE WHEN sender='customer' THEN 1 ELSE 0 END,updated_at=now()
    WHERE id=c.id;
  RETURN jsonb_build_object('id',new_id,'legacy',false,'first_inbound',first_inbound);
END $$;

CREATE FUNCTION public.persist_mirror_group_message(p_event_id uuid,p_worker_id uuid,p_group_id uuid,p_message jsonb)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE e public.mirror_inbound_events%ROWTYPE; g public.whatsapp_groups%ROWTYPE; new_id uuid;
BEGIN
  IF NOT public.is_service_role_request() THEN RAISE EXCEPTION 'service_role required'; END IF;
  SELECT * INTO STRICT e FROM public.mirror_inbound_events WHERE id=p_event_id AND kind='group_message'
    AND status='processing' AND locked_by=p_worker_id FOR UPDATE;
  SELECT * INTO STRICT g FROM public.whatsapp_groups WHERE id=p_group_id AND account_id=e.account_id
    AND whatsapp_config_id=e.whatsapp_config_id AND group_jid=e.payload->>'groupJid' FOR UPDATE;
  IF NOT g.is_enabled THEN RETURN 'disabled'; END IF;
  INSERT INTO public.whatsapp_group_messages(account_id,group_id,provider_message_id,sender_type,
    sender_jid,sender_phone,sender_name,content_type,content_text,media_storage_path,media_mime_type,
    media_filename,media_size_bytes,status,provider_payload,created_at)
  VALUES(e.account_id,g.id,e.payload->>'providerMessageId',p_message->>'sender_type',e.payload->>'senderJid',
    e.payload->>'senderPhone',e.payload->>'senderName',p_message->>'content_type',p_message->>'content_text',
    e.payload->>'mediaStoragePath',e.payload->>'mediaMimeType',e.payload->>'mediaFilename',
    (e.payload->>'mediaSizeBytes')::bigint,'delivered',e.payload->'raw',(p_message->>'created_at')::timestamptz)
  ON CONFLICT(group_id,provider_message_id) DO NOTHING RETURNING id INTO new_id;
  IF new_id IS NULL THEN RETURN 'duplicate'; END IF;
  UPDATE public.whatsapp_groups SET
    last_message_text=CASE WHEN last_message_at IS NULL OR last_message_at<=(p_message->>'created_at')::timestamptz
      THEN coalesce(p_message->>'content_text','['||(p_message->>'content_type')||']') ELSE last_message_text END,
    last_message_at=greatest(last_message_at,(p_message->>'created_at')::timestamptz),
    unread_count=coalesce(unread_count,0)+CASE WHEN p_message->>'sender_type'='participant' THEN 1 ELSE 0 END,
    updated_at=now() WHERE id=g.id;
  RETURN 'stored';
END $$;
REVOKE ALL ON FUNCTION public.persist_mirror_group_message(uuid,uuid,uuid,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.persist_mirror_group_message(uuid,uuid,uuid,jsonb) TO service_role;
REVOKE ALL ON FUNCTION public.enqueue_mirror_inbound_events(jsonb) FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.claim_mirror_inbound_event(uuid) FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.persist_mirror_inbound_message(uuid,uuid,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.enqueue_mirror_inbound_events(jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION public.claim_mirror_inbound_event(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.persist_mirror_inbound_message(uuid,uuid,jsonb) TO service_role;
NOTIFY pgrst,'reload schema';
COMMIT;
