BEGIN;
SET LOCAL lock_timeout='5s';
-- Additive: no campaign, channel, human assignment or historic message is modified.
ALTER TABLE public.event_sales_followups ADD COLUMN IF NOT EXISTS context_inbound_at timestamptz;
CREATE OR REPLACE FUNCTION public.fabi_followup_reason(p_id uuid) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE f public.event_sales_followups%ROWTYPE; c public.conversations%ROWTYPE;
  o public.event_sales_operations%ROWTYPE; d public.deals%ROWTYPE; commitment jsonb;
BEGIN
  IF NOT public.is_service_role_request() THEN RAISE EXCEPTION 'service_role required'; END IF;
  SELECT * INTO f FROM public.event_sales_followups WHERE id=p_id;
  IF NOT FOUND OR f.account_id<>'871ea986-9d9b-4d7b-a0f8-da44687a1de3'::uuid THEN RETURN 'wrong_account'; END IF;
  SELECT * INTO o FROM public.event_sales_operations WHERE id=f.operation_id AND account_id=f.account_id;
  SELECT * INTO c FROM public.conversations WHERE id=f.conversation_id AND account_id=f.account_id;
  SELECT * INTO d FROM public.deals WHERE id=f.deal_id AND account_id=f.account_id;
  IF o.id IS NULL OR c.id IS NULL OR d.id IS NULL THEN RETURN 'missing_context'; END IF;
  commitment:=d.event_sales_context->'commitment';
  IF f.reminder_at IS NOT NULL THEN
    IF commitment->>'status' IS DISTINCT FROM 'scheduled' OR commitment->>'key' IS DISTINCT FROM f.reminder_key
      OR commitment->>'consent' IS DISTINCT FROM 'true' THEN RETURN 'commitment_changed'; END IF;
    IF now()<f.reminder_at THEN RETURN 'human_pause'; END IF;
  ELSIF commitment->>'status' IN ('offered','needs_date','scheduled','declined') THEN RETURN 'commitment_changed'; END IF;
  IF now()>=coalesce(f.reminder_at,f.source_inbound_at)+interval '24 hours' THEN RETURN 'expired'; END IF;
  IF EXISTS(SELECT 1 FROM public.event_sales_opt_outs WHERE account_id=f.account_id AND contact_id=f.contact_id)
    THEN RETURN 'opted_out'; END IF;
  IF d.status<>'open' OR d.stage_id NOT IN ((o.stage_ids->>'new_lead')::uuid,
    (o.stage_ids->>'conversation')::uuid,(o.stage_ids->>'interested')::uuid,(o.stage_ids->>'link_sent')::uuid)
    THEN RETURN 'paid_or_closed'; END IF;
  IF c.assigned_agent_id IS NOT NULL OR c.ai_autoreply_disabled THEN
    RETURN CASE WHEN f.reminder_at IS NOT NULL THEN 'human_pause' ELSE 'human_handoff' END; END IF;
  IF EXISTS(SELECT 1 FROM public.messages WHERE conversation_id=c.id AND sender_type='customer'
    AND created_at>coalesce(f.context_inbound_at,f.source_inbound_at)) THEN
    IF f.reminder_at IS NULL THEN RETURN 'customer_replied'; END IF;
    IF f.status IN ('sending','queued') THEN RETURN 'context_changed'; END IF;
  END IF;
  IF o.status<>'running' OR NOT o.ai_enabled OR c.whatsapp_config_id IS DISTINCT FROM o.whatsapp_config_id
    THEN RETURN 'operation_disabled'; END IF;
  IF c.ai_paused_until>now() THEN RETURN 'human_pause'; END IF;
  IF (now() AT TIME ZONE o.timezone)::time < o.send_after OR (now() AT TIME ZONE o.timezone)::time >= o.send_before
    THEN RETURN 'outside_hours'; END IF;
  IF NOT EXISTS(SELECT 1 FROM public.whatsapp_config WHERE id=o.whatsapp_config_id
    AND account_id=f.account_id AND provider_status='connected' AND provider_desired_state='connected')
    THEN RETURN 'channel_offline'; END IF;
  IF f.step=2 AND NOT EXISTS(SELECT 1 FROM public.event_sales_followups previous
    WHERE previous.operation_id=f.operation_id AND previous.conversation_id=f.conversation_id
      AND previous.source_inbound_at=f.source_inbound_at AND previous.step=1
      AND previous.status='sent' AND previous.sent_at<=now()-interval '4 hours') THEN RETURN 'previous_step_wait'; END IF;
  RETURN 'allowed';
END $$;
CREATE OR REPLACE FUNCTION public.claim_fabi_followup(p_account_id uuid)
RETURNS SETOF public.event_sales_followups LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE candidate public.event_sales_followups%ROWTYPE; reason text;
BEGIN
  IF NOT public.is_service_role_request() OR p_account_id IS DISTINCT FROM '871ea986-9d9b-4d7b-a0f8-da44687a1de3'::uuid
    THEN RAISE EXCEPTION 'Fabi service scope required'; END IF;
  PERFORM pg_advisory_xact_lock(871,20261025);
  UPDATE public.event_sales_followups SET status=CASE WHEN attempts>=max_attempts THEN 'failed' ELSE 'pending' END,
    claim_token=NULL,claimed_at=NULL,error_message='worker_lease_expired',due_at=greatest(due_at,now()+interval '1 minute')
    WHERE account_id=p_account_id AND status='sending' AND claimed_at<now()-interval '2 minutes';
  FOR candidate IN SELECT * FROM public.event_sales_followups WHERE account_id=p_account_id
    AND status='pending' AND due_at<=now() ORDER BY due_at,id FOR UPDATE SKIP LOCKED LIMIT 50
  LOOP
    reason:=public.fabi_followup_reason(candidate.id);
    IF reason IN ('human_pause','outside_hours','channel_offline','previous_step_wait','operation_disabled') THEN
      UPDATE public.event_sales_followups SET error_message=reason,
        due_at=greatest(now()+interval '1 minute',CASE WHEN reason='human_pause'
          THEN (SELECT ai_paused_until FROM public.conversations WHERE id=candidate.conversation_id)
          ELSE now() END) WHERE id=candidate.id;
      CONTINUE;
    END IF;
    IF reason<>'allowed' OR candidate.attempts>=candidate.max_attempts THEN
      UPDATE public.event_sales_followups SET status=CASE WHEN reason='allowed' THEN 'failed' ELSE 'cancelled' END,
        error_message=CASE WHEN reason='allowed' THEN 'retry_exhausted' ELSE reason END WHERE id=candidate.id;
      CONTINUE;
    END IF;
    RETURN QUERY UPDATE public.event_sales_followups SET status='sending',claimed_at=now(),claim_token=gen_random_uuid(),
      attempts=attempts+1,error_message=NULL,
      context_inbound_at=(SELECT max(created_at) FROM public.messages WHERE conversation_id=candidate.conversation_id AND sender_type='customer'),
      context_human_at=(SELECT ai_last_human_at FROM public.conversations WHERE id=candidate.conversation_id)
      WHERE id=candidate.id RETURNING *;
    RETURN;
  END LOOP;
END $$;
CREATE OR REPLACE FUNCTION public.capture_fabi_human_message()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE c public.conversations%ROWTYPE; o public.event_sales_operations%ROWTYPE;
  d public.deals%ROWTYPE; human_at timestamptz; source_at timestamptz;
BEGIN
  IF NEW.sender_type <> 'agent' OR NOT (NEW.human_intervention OR coalesce(NEW.provider_direction='phone_outbound',false))
    THEN RETURN NEW; END IF;
  SELECT * INTO c FROM public.conversations WHERE id=NEW.conversation_id
    AND account_id='871ea986-9d9b-4d7b-a0f8-da44687a1de3'::uuid FOR UPDATE;
  IF NOT FOUND THEN RETURN NEW; END IF;
  SELECT * INTO o FROM public.event_sales_operations WHERE account_id=c.account_id
    AND whatsapp_config_id=c.whatsapp_config_id AND status='running' AND ai_enabled LIMIT 1;
  IF NOT FOUND THEN RETURN NEW; END IF;
  human_at:=least(NEW.created_at,now());
  -- History replay does not restart a pause and re-delivery does not extend it.
  IF human_at <= coalesce(c.ai_last_human_at,'-infinity') OR human_at < now()-interval '30 minutes'
    THEN RETURN NEW; END IF;
  UPDATE public.conversations SET ai_last_human_at=human_at,
    ai_paused_until=human_at+interval '30 minutes',updated_at=now() WHERE id=c.id;
  UPDATE public.event_sales_inbound_jobs SET status='cancelled',last_error='human_takeover',
    locked_at=NULL,locked_by=NULL,completed_at=now()
    WHERE conversation_id=c.id AND account_id=c.account_id AND status IN ('queued','processing')
      AND message_id IN (SELECT id FROM public.messages WHERE conversation_id=c.id AND created_at<=human_at);
  WITH cancelled AS (
    UPDATE public.mirror_outbound_jobs SET status='failed',last_error='human_takeover',completed_at=now()
    WHERE conversation_id=c.id AND account_id=c.account_id AND event_sales_operation_id IS NOT NULL
      AND status IN ('queued','processing') RETURNING message_id
  ) UPDATE public.messages SET status='failed' WHERE id IN (SELECT message_id FROM cancelled);
  UPDATE public.event_sales_followups SET status='pending',claim_token=NULL,claimed_at=NULL,
    due_at=greatest(due_at,human_at+interval '2 hours'),
    error_message='human_pause',context_human_at=NULL
    WHERE conversation_id=c.id AND account_id=c.account_id AND status IN ('pending','sending','queued');
  -- Only resume an existing customer conversation; never initiate cold outreach here.
  SELECT max(created_at) INTO source_at FROM public.messages WHERE conversation_id=c.id AND sender_type='customer';
  SELECT * INTO d FROM public.deals WHERE account_id=c.account_id AND pipeline_id=o.pipeline_id
    AND contact_id=c.contact_id ORDER BY created_at DESC LIMIT 1;
  IF source_at > now()-interval '24 hours' AND d.status='open'
    AND d.stage_id IN ((o.stage_ids->>'new_lead')::uuid,(o.stage_ids->>'conversation')::uuid,
      (o.stage_ids->>'interested')::uuid,(o.stage_ids->>'link_sent')::uuid)
    AND c.assigned_agent_id IS NULL AND NOT c.ai_autoreply_disabled
  THEN
    INSERT INTO public.event_sales_followups(operation_id,account_id,deal_id,conversation_id,contact_id,step,due_at,source_inbound_at)
      VALUES(o.id,c.account_id,d.id,c.id,c.contact_id,1,human_at+interval '2 hours',source_at)
      ON CONFLICT DO NOTHING;
  END IF;
  RETURN NEW;
END $$;
CREATE OR REPLACE FUNCTION public.queue_fabi_followup(p_id uuid,p_token uuid,p_text text)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE f public.event_sales_followups%ROWTYPE; c public.conversations%ROWTYPE;
  o public.event_sales_operations%ROWTYPE; message_uuid uuid; reason text; phone text;
BEGIN
  IF NOT public.is_service_role_request() THEN RAISE EXCEPTION 'service_role required'; END IF;
  SELECT * INTO f FROM public.event_sales_followups WHERE id=p_id
    AND account_id='871ea986-9d9b-4d7b-a0f8-da44687a1de3'::uuid;
  IF NOT FOUND THEN RETURN 'missing'; END IF;
  SELECT * INTO c FROM public.conversations WHERE id=f.conversation_id AND account_id=f.account_id FOR UPDATE;
  SELECT * INTO f FROM public.event_sales_followups WHERE id=p_id
    AND account_id=c.account_id FOR UPDATE;
  IF NOT FOUND THEN RETURN 'missing'; END IF;
  IF f.status IN ('queued','sent') THEN RETURN f.status; END IF;
  IF f.status<>'sending' OR f.claim_token IS DISTINCT FROM p_token THEN RETURN 'claim_changed'; END IF;
  reason:=public.fabi_followup_reason(f.id);
  IF reason<>'allowed' THEN RETURN reason; END IF;
  IF c.ai_last_human_at IS DISTINCT FROM f.context_human_at THEN RETURN 'context_changed'; END IF;
  IF length(trim(p_text)) NOT BETWEEN 1 AND 1200 OR p_text~*'https?://' THEN RAISE EXCEPTION 'Invalid followup text'; END IF;
  SELECT * INTO o FROM public.event_sales_operations WHERE id=f.operation_id AND account_id=f.account_id;
  SELECT regexp_replace(coalesce(contacts.phone,''),'[^0-9]','','g') INTO phone
    FROM public.contacts WHERE id=f.contact_id AND account_id=f.account_id;
  IF phone IS NULL OR length(phone)<10 THEN RETURN 'invalid_recipient'; END IF;
  IF NOT EXISTS(SELECT 1 FROM public.accounts WHERE id=f.account_id AND mirror_send_enabled)
    THEN RETURN 'send_disabled'; END IF;
  INSERT INTO public.messages(conversation_id,sender_type,content_type,content_text,status,provider,provider_direction)
    VALUES(c.id,'agent','text',trim(p_text),'sending','baileys','crm_outbound') RETURNING id INTO message_uuid;
  INSERT INTO public.mirror_outbound_jobs(account_id,whatsapp_config_id,conversation_id,contact_id,message_id,recipient_phone,
    content_type,content_text,status,event_sales_operation_id,event_sales_followup_id,event_sales_source_inbound_at,event_sales_expires_at)
    VALUES(f.account_id,c.whatsapp_config_id,c.id,f.contact_id,message_uuid,phone,'text',trim(p_text),'queued',
      f.operation_id,f.id,coalesce(f.context_inbound_at,f.source_inbound_at),coalesce(f.context_inbound_at,f.source_inbound_at)+interval '24 hours');
  UPDATE public.conversations SET last_message_text=trim(p_text),last_message_at=now(),updated_at=now()
    WHERE id=c.id AND account_id=f.account_id;
  UPDATE public.flow_runs SET status='paused_by_agent',ended_at=now(),end_reason='agent_replied'
    WHERE account_id=f.account_id AND contact_id=f.contact_id AND status='active';
  UPDATE public.event_sales_followups SET status='queued',claimed_at=NULL,claim_token=NULL,error_message=NULL WHERE id=f.id;
  RETURN 'queued';
END $$;

REVOKE ALL ON FUNCTION public.capture_fabi_human_message() FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.fabi_followup_reason(uuid), public.claim_fabi_followup(uuid), public.queue_fabi_followup(uuid,uuid,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.fabi_followup_reason(uuid), public.claim_fabi_followup(uuid), public.queue_fabi_followup(uuid,uuid,text) TO service_role;


-- Invalidate stale generation on new customer content without deleting the agreement.
-- A socket-started job is ambiguous: never automatically resend it.
CREATE OR REPLACE FUNCTION public.refresh_fabi_agreed_reminder_context() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE c public.conversations%ROWTYPE; f public.event_sales_followups%ROWTYPE;
BEGIN
  IF NEW.sender_type<>'customer' OR (NEW.content_type='text' AND coalesce(trim(NEW.content_text),'')='') THEN RETURN NEW; END IF;
  SELECT * INTO c FROM public.conversations WHERE id=NEW.conversation_id
    AND account_id='871ea986-9d9b-4d7b-a0f8-da44687a1de3'::uuid FOR UPDATE;
  IF NOT FOUND THEN RETURN NEW; END IF;
  FOR f IN SELECT * FROM public.event_sales_followups WHERE conversation_id=c.id AND account_id=c.account_id
    AND reminder_key IS NOT NULL AND status IN ('pending','sending','queued') FOR UPDATE
  LOOP
    IF NEW.created_at<=coalesce(f.context_inbound_at,f.source_inbound_at) THEN CONTINUE; END IF;
    IF EXISTS(SELECT 1 FROM public.mirror_outbound_jobs WHERE event_sales_followup_id=f.id
      AND (status='sent' OR event_sales_socket_started_at IS NOT NULL)) THEN CONTINUE; END IF;
    WITH stale AS (
      UPDATE public.mirror_outbound_jobs SET status='failed',last_error='reminder_context_changed',completed_at=now()
        WHERE event_sales_followup_id=f.id AND account_id=c.account_id AND status IN ('queued','processing')
        AND event_sales_socket_started_at IS NULL RETURNING message_id
    ) UPDATE public.messages SET status='failed' WHERE id IN (SELECT message_id FROM stale) AND status='sending';
    UPDATE public.event_sales_followups SET status='pending',claim_token=NULL,claimed_at=NULL,
      context_inbound_at=NULL,context_human_at=NULL,attempts=greatest(0,attempts-CASE WHEN status='sending' THEN 1 ELSE 0 END),
      due_at=greatest(due_at,reminder_at,now()+interval '2 minutes'),error_message='context_changed'
      WHERE id=f.id;
  END LOOP;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.refresh_fabi_agreed_reminder_context() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER refresh_fabi_agreed_reminder_context AFTER INSERT ON public.messages
  FOR EACH ROW EXECUTE FUNCTION public.refresh_fabi_agreed_reminder_context();

NOTIFY pgrst,'reload schema';
COMMIT;
