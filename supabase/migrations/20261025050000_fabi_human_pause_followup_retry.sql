BEGIN;

-- Additive, Fabi-account-only controls. Existing permanent handoffs are not cleared.
ALTER TABLE public.conversations ADD COLUMN IF NOT EXISTS ai_paused_until timestamptz;
ALTER TABLE public.conversations ADD COLUMN IF NOT EXISTS ai_last_human_at timestamptz;
ALTER TABLE public.messages ADD COLUMN IF NOT EXISTS human_intervention boolean NOT NULL DEFAULT false;
ALTER TABLE public.mirror_outbound_jobs ADD COLUMN IF NOT EXISTS event_sales_handoff_ack boolean NOT NULL DEFAULT false;
ALTER TABLE public.mirror_outbound_jobs ADD COLUMN IF NOT EXISTS event_sales_socket_started_at timestamptz;
ALTER TABLE public.mirror_outbound_jobs ADD COLUMN IF NOT EXISTS event_sales_retry_at timestamptz;
ALTER TABLE public.event_sales_followups ADD COLUMN IF NOT EXISTS attempts integer NOT NULL DEFAULT 0;
ALTER TABLE public.event_sales_followups ADD COLUMN IF NOT EXISTS max_attempts integer NOT NULL DEFAULT 5;
ALTER TABLE public.event_sales_followups ADD COLUMN IF NOT EXISTS claim_token uuid;
ALTER TABLE public.event_sales_followups ADD COLUMN IF NOT EXISTS context_human_at timestamptz;
CREATE UNIQUE INDEX IF NOT EXISTS mirror_one_active_fabi_followup
  ON public.mirror_outbound_jobs(event_sales_followup_id)
  WHERE event_sales_followup_id IS NOT NULL AND status IN ('queued','processing','sent');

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
    due_at=CASE WHEN step=1 THEN human_at+interval '30 minutes' ELSE greatest(due_at,human_at+interval '30 minutes') END,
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
      VALUES(o.id,c.account_id,d.id,c.id,c.contact_id,1,human_at+interval '30 minutes',source_at)
      ON CONFLICT DO NOTHING;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.capture_fabi_human_message() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER capture_fabi_human_message AFTER INSERT ON public.messages
  FOR EACH ROW EXECUTE FUNCTION public.capture_fabi_human_message();

-- Defer customer messages received while a person is answering. Keep old
-- prepared replies from being reused after a human turn, including after expiry.
CREATE OR REPLACE FUNCTION public.guard_fabi_inbound_claim()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE c public.conversations%ROWTYPE; source_at timestamptz;
BEGIN
  IF NEW.account_id<>'871ea986-9d9b-4d7b-a0f8-da44687a1de3'::uuid THEN RETURN NEW; END IF;
  SELECT * INTO c FROM public.conversations WHERE id=NEW.conversation_id AND account_id=NEW.account_id;
  SELECT created_at INTO source_at FROM public.messages WHERE id=NEW.message_id AND conversation_id=c.id;
  IF c.ai_last_human_at>=source_at AND NEW.status IN ('queued','processing') THEN
    NEW.status:='cancelled';NEW.last_error:='human_takeover';NEW.prepared_reply:=NULL;
    NEW.locked_at:=NULL;NEW.locked_by:=NULL;NEW.completed_at:=now();
  ELSIF c.ai_paused_until>now() AND NEW.status IN ('queued','processing') THEN
    IF TG_OP='UPDATE' AND NEW.status='processing' THEN NEW.attempts:=OLD.attempts; END IF;
    NEW.status:='queued';NEW.available_at:=greatest(NEW.available_at,c.ai_paused_until);
    NEW.locked_at:=NULL;NEW.locked_by:=NULL;NEW.prepared_reply:=NULL;NEW.last_error:='human_pause';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.guard_fabi_inbound_claim() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER guard_fabi_inbound_claim BEFORE INSERT OR UPDATE OF status ON public.event_sales_inbound_jobs
  FOR EACH ROW EXECUTE FUNCTION public.guard_fabi_inbound_claim();

CREATE FUNCTION public.fabi_followup_reason(p_id uuid) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE f public.event_sales_followups%ROWTYPE; c public.conversations%ROWTYPE;
  o public.event_sales_operations%ROWTYPE; d public.deals%ROWTYPE;
BEGIN
  IF NOT public.is_service_role_request() THEN RAISE EXCEPTION 'service_role required'; END IF;
  SELECT * INTO f FROM public.event_sales_followups WHERE id=p_id;
  IF NOT FOUND OR f.account_id<>'871ea986-9d9b-4d7b-a0f8-da44687a1de3'::uuid THEN RETURN 'wrong_account'; END IF;
  SELECT * INTO o FROM public.event_sales_operations WHERE id=f.operation_id AND account_id=f.account_id;
  SELECT * INTO c FROM public.conversations WHERE id=f.conversation_id AND account_id=f.account_id;
  SELECT * INTO d FROM public.deals WHERE id=f.deal_id AND account_id=f.account_id;
  IF o.id IS NULL OR c.id IS NULL OR d.id IS NULL THEN RETURN 'missing_context'; END IF;
  IF now()>=f.source_inbound_at+interval '24 hours' THEN RETURN 'expired'; END IF;
  IF EXISTS(SELECT 1 FROM public.event_sales_opt_outs WHERE account_id=f.account_id AND contact_id=f.contact_id)
    THEN RETURN 'opted_out'; END IF;
  IF d.status<>'open' OR d.stage_id NOT IN ((o.stage_ids->>'new_lead')::uuid,
    (o.stage_ids->>'conversation')::uuid,(o.stage_ids->>'interested')::uuid,(o.stage_ids->>'link_sent')::uuid)
    THEN RETURN 'paid_or_closed'; END IF;
  IF c.assigned_agent_id IS NOT NULL OR c.ai_autoreply_disabled THEN RETURN 'human_handoff'; END IF;
  IF EXISTS(SELECT 1 FROM public.messages WHERE conversation_id=c.id AND sender_type='customer'
    AND created_at>f.source_inbound_at) THEN RETURN 'customer_replied'; END IF;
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
REVOKE ALL ON FUNCTION public.fabi_followup_reason(uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.fabi_followup_reason(uuid) TO service_role;

CREATE FUNCTION public.claim_fabi_followup(p_account_id uuid)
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
      context_human_at=(SELECT ai_last_human_at FROM public.conversations WHERE id=candidate.conversation_id)
      WHERE id=candidate.id RETURNING *;
    RETURN;
  END LOOP;
END $$;
REVOKE ALL ON FUNCTION public.claim_fabi_followup(uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.claim_fabi_followup(uuid) TO service_role;

CREATE FUNCTION public.finish_fabi_followup_attempt(p_id uuid,p_token uuid,p_outcome text,p_reason text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE f public.event_sales_followups%ROWTYPE;
BEGIN
  IF NOT public.is_service_role_request() THEN RAISE EXCEPTION 'service_role required'; END IF;
  SELECT * INTO f FROM public.event_sales_followups WHERE id=p_id
    AND account_id='871ea986-9d9b-4d7b-a0f8-da44687a1de3'::uuid
    AND claim_token=p_token AND status='sending' FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;
  IF p_outcome NOT IN ('retry','cancelled','skipped','failed','defer') THEN RAISE EXCEPTION 'Invalid outcome'; END IF;
  UPDATE public.event_sales_followups SET
    status=CASE WHEN p_outcome='defer' THEN 'pending' WHEN p_outcome='retry'
      THEN CASE WHEN attempts>=max_attempts THEN 'failed' ELSE 'pending' END ELSE p_outcome END,
    due_at=CASE WHEN p_outcome IN ('retry','defer') THEN now()+make_interval(secs=>least(900,60*power(2,least(attempts-1,4)))::integer) ELSE due_at END,
    attempts=CASE WHEN p_outcome='defer' THEN greatest(0,attempts-1) ELSE attempts END,
    error_message=left(p_reason,100),claimed_at=NULL,claim_token=NULL WHERE id=f.id;
  RETURN true;
END $$;
REVOKE ALL ON FUNCTION public.finish_fabi_followup_attempt(uuid,uuid,text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.finish_fabi_followup_attempt(uuid,uuid,text,text) TO service_role;

CREATE FUNCTION public.queue_fabi_followup(p_id uuid,p_token uuid,p_text text)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE f public.event_sales_followups%ROWTYPE; c public.conversations%ROWTYPE;
  o public.event_sales_operations%ROWTYPE; message_uuid uuid; reason text; phone text;
BEGIN
  IF NOT public.is_service_role_request() THEN RAISE EXCEPTION 'service_role required'; END IF;
  SELECT * INTO f FROM public.event_sales_followups WHERE id=p_id
    AND account_id='871ea986-9d9b-4d7b-a0f8-da44687a1de3'::uuid;
  IF NOT FOUND THEN RETURN 'missing'; END IF;
  -- Same lock order as capture_fabi_human_message: conversation, then followup.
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
      f.operation_id,f.id,f.source_inbound_at,f.source_inbound_at+interval '24 hours');
  UPDATE public.event_sales_followups SET status='queued',claimed_at=NULL,claim_token=NULL,error_message=NULL WHERE id=f.id;
  RETURN 'queued';
END $$;
REVOKE ALL ON FUNCTION public.queue_fabi_followup(uuid,uuid,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.queue_fabi_followup(uuid,uuid,text) TO service_role;

-- Check immediately before socket delivery as well as while claiming. This
-- cannot recall a packet already passed to WhatsApp.
CREATE FUNCTION public.authorize_fabi_delivery(p_job_id uuid) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE j public.mirror_outbound_jobs%ROWTYPE; c public.conversations%ROWTYPE; reason text;
BEGIN
  IF NOT public.is_service_role_request() THEN RAISE EXCEPTION 'service_role required'; END IF;
  SELECT * INTO j FROM public.mirror_outbound_jobs WHERE id=p_job_id;
  IF NOT FOUND THEN RETURN 'cancel'; END IF;
  IF j.account_id<>'871ea986-9d9b-4d7b-a0f8-da44687a1de3'::uuid OR j.event_sales_operation_id IS NULL THEN RETURN 'allowed'; END IF;
  IF j.status NOT IN ('queued','processing') THEN RETURN 'cancel'; END IF;
  SELECT * INTO c FROM public.conversations WHERE id=j.conversation_id AND account_id=j.account_id;
  IF c.id IS NULL OR c.ai_last_human_at>=j.created_at THEN RETURN 'cancel'; END IF;
  IF j.event_sales_followup_id IS NULL AND c.ai_last_human_at>=j.event_sales_source_inbound_at THEN RETURN 'cancel'; END IF;
  IF c.ai_paused_until>now() THEN RETURN 'wait'; END IF;
  IF (c.assigned_agent_id IS NOT NULL OR c.ai_autoreply_disabled) AND NOT j.event_sales_handoff_ack THEN RETURN 'cancel'; END IF;
  IF NOT EXISTS(SELECT 1 FROM public.event_sales_operations WHERE id=j.event_sales_operation_id
    AND account_id=j.account_id AND status='running' AND ai_enabled AND whatsapp_config_id=j.whatsapp_config_id)
    OR EXISTS(SELECT 1 FROM public.event_sales_opt_outs WHERE account_id=j.account_id AND contact_id=j.contact_id)
    OR coalesce(j.event_sales_expires_at,'-infinity')<=now() THEN RETURN 'cancel'; END IF;
  IF EXISTS(SELECT 1 FROM public.messages WHERE conversation_id=c.id AND sender_type='customer'
    AND created_at>j.event_sales_source_inbound_at) THEN RETURN 'cancel'; END IF;
  IF j.event_sales_followup_id IS NOT NULL THEN
    IF NOT EXISTS(SELECT 1 FROM public.event_sales_followups WHERE id=j.event_sales_followup_id AND status='queued') THEN RETURN 'cancel'; END IF;
    reason:=public.fabi_followup_reason(j.event_sales_followup_id);
    IF reason IN ('human_pause','outside_hours','channel_offline','previous_step_wait','operation_disabled') THEN RETURN 'wait'; END IF;
    IF reason<>'allowed' THEN RETURN 'cancel'; END IF;
  END IF;
  RETURN 'allowed';
END $$;
REVOKE ALL ON FUNCTION public.authorize_fabi_delivery(uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.authorize_fabi_delivery(uuid) TO service_role;

-- Persist the boundary BEFORE passing anything to WhatsApp. A crash after this
-- point is ambiguous, so recovery must never resend it automatically.
CREATE FUNCTION public.begin_fabi_delivery(p_job_id uuid) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE j public.mirror_outbound_jobs%ROWTYPE; reason text;
BEGIN
  IF NOT public.is_service_role_request() THEN RAISE EXCEPTION 'service_role required'; END IF;
  SELECT * INTO j FROM public.mirror_outbound_jobs WHERE id=p_job_id
    AND account_id='871ea986-9d9b-4d7b-a0f8-da44687a1de3'::uuid AND event_sales_operation_id IS NOT NULL;
  IF NOT FOUND THEN RETURN 'cancel'; END IF;
  PERFORM 1 FROM public.conversations WHERE id=j.conversation_id AND account_id=j.account_id FOR UPDATE;
  SELECT * INTO j FROM public.mirror_outbound_jobs WHERE id=p_job_id FOR UPDATE;
  IF j.status<>'processing' OR j.event_sales_socket_started_at IS NOT NULL THEN RETURN 'cancel'; END IF;
  reason:=public.authorize_fabi_delivery(p_job_id);
  IF reason<>'allowed' THEN RETURN reason; END IF;
  UPDATE public.mirror_outbound_jobs SET event_sales_socket_started_at=now() WHERE id=p_job_id;
  RETURN 'allowed';
END $$;
REVOKE ALL ON FUNCTION public.begin_fabi_delivery(uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.begin_fabi_delivery(uuid) TO service_role;

CREATE FUNCTION public.recover_fabi_deliveries() RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE j public.mirror_outbound_jobs%ROWTYPE;
BEGIN
  IF NOT public.is_service_role_request() THEN RAISE EXCEPTION 'service_role required'; END IF;
  FOR j IN SELECT * FROM public.mirror_outbound_jobs
    WHERE account_id='871ea986-9d9b-4d7b-a0f8-da44687a1de3'::uuid AND event_sales_operation_id IS NOT NULL
      AND status='processing' AND claimed_at<now()-interval '2 minutes' FOR UPDATE SKIP LOCKED
  LOOP
    IF j.event_sales_socket_started_at IS NULL AND j.attempts<3 THEN
      UPDATE public.mirror_outbound_jobs SET status='queued',claimed_at=NULL,
        event_sales_retry_at=now()+interval '1 minute',last_error='pre_send_worker_stopped' WHERE id=j.id;
    ELSE
      UPDATE public.mirror_outbound_jobs SET status='failed',completed_at=now(),
        last_error=CASE WHEN j.event_sales_socket_started_at IS NULL THEN 'pre_send_retry_exhausted'
          ELSE 'delivery_uncertain_manual_review' END WHERE id=j.id;
      UPDATE public.messages SET status='failed' WHERE id=j.message_id AND status='sending';
      UPDATE public.event_sales_followups SET status='failed',error_message='delivery_requires_review'
        WHERE id=j.event_sales_followup_id AND status='queued';
    END IF;
  END LOOP;
END $$;
REVOKE ALL ON FUNCTION public.recover_fabi_deliveries() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.recover_fabi_deliveries() TO service_role;

-- WhatsApp ACK and its CRM/followup receipt are persisted in the same transaction.
CREATE FUNCTION public.record_fabi_delivery_ack() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
BEGIN
  IF NEW.account_id='871ea986-9d9b-4d7b-a0f8-da44687a1de3'::uuid
    AND NEW.event_sales_operation_id IS NOT NULL AND NEW.status='sent' AND NEW.provider_message_id IS NOT NULL THEN
    UPDATE public.messages SET status='sent',message_id=NEW.provider_message_id,
      provider='baileys',provider_direction='crm_outbound' WHERE id=NEW.message_id AND status NOT IN ('delivered','read');
    UPDATE public.event_sales_followups SET status='sent',sent_at=coalesce(NEW.completed_at,now())
      WHERE id=NEW.event_sales_followup_id AND status='queued';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.record_fabi_delivery_ack() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER record_fabi_delivery_ack AFTER UPDATE OF status ON public.mirror_outbound_jobs
  FOR EACH ROW WHEN (NEW.status='sent') EXECUTE FUNCTION public.record_fabi_delivery_ack();

-- The old consumer is retired for Fabi; retain signatures for rolling deploys.
CREATE OR REPLACE FUNCTION public.claim_due_event_sales_followup(p_account_id uuid)
RETURNS TABLE(followup_id uuid,operation_id uuid,account_id uuid,deal_id uuid,conversation_id uuid,contact_id uuid,owner_user_id uuid,step integer)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
BEGIN
  IF NOT public.is_service_role_request() THEN RAISE EXCEPTION 'service_role required'; END IF;
  IF p_account_id IS DISTINCT FROM '871ea986-9d9b-4d7b-a0f8-da44687a1de3'::uuid THEN
    RAISE EXCEPTION 'Follow-up scheduler is restricted to the Fabi account';
  END IF;
  RETURN;
END $$;

NOTIFY pgrst,'reload schema';
COMMIT;
