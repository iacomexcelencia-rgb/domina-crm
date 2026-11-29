BEGIN;
-- No historical enrollment or sends. Only an agreed reminder outlives the ordinary window.
ALTER TABLE public.event_sales_followups ADD COLUMN IF NOT EXISTS reminder_key text;
ALTER TABLE public.event_sales_followups ADD COLUMN IF NOT EXISTS reminder_at timestamptz;
CREATE UNIQUE INDEX IF NOT EXISTS fabi_one_agreed_reminder
  ON public.event_sales_followups(operation_id,conversation_id,reminder_key)
  WHERE reminder_key IS NOT NULL AND status IN ('pending','sending','queued','sent');

CREATE FUNCTION public.guard_fabi_purchase_reminder() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE commitment jsonb; agreed_at timestamptz;
BEGIN
  IF NEW.account_id<>'871ea986-9d9b-4d7b-a0f8-da44687a1de3'::uuid THEN RETURN NEW; END IF;
  SELECT event_sales_context->'commitment' INTO commitment FROM public.deals
    WHERE id=NEW.deal_id AND account_id=NEW.account_id;
  IF TG_OP='INSERT' AND commitment->>'status' IN ('offered','needs_date','declined') THEN RETURN NULL; END IF;
  IF TG_OP='INSERT' AND commitment->>'status'='scheduled' THEN
    IF NEW.step<>1 OR commitment->>'consent'<>'true' OR coalesce(commitment->>'key','')='' THEN RETURN NULL; END IF;
    agreed_at:=(commitment->>'dueAt')::timestamptz;
    IF agreed_at IS NULL OR agreed_at<now()-interval '24 hours' OR agreed_at>now()+interval '366 days'
      OR (agreed_at AT TIME ZONE 'America/Fortaleza')::time<'09:00'
      OR (agreed_at AT TIME ZONE 'America/Fortaleza')::time>='20:00' THEN RETURN NULL; END IF;
    NEW.reminder_key:=commitment->>'key'; NEW.reminder_at:=agreed_at; NEW.due_at:=agreed_at;
    IF EXISTS(SELECT 1 FROM public.event_sales_followups WHERE operation_id=NEW.operation_id
      AND conversation_id=NEW.conversation_id AND reminder_key=NEW.reminder_key AND status='sent') THEN RETURN NULL; END IF;
  END IF;
  IF NEW.reminder_at IS NOT NULL AND NEW.status IN ('pending','sending','queued') THEN
    IF commitment->>'status' IS DISTINCT FROM 'scheduled' OR commitment->>'key' IS DISTINCT FROM NEW.reminder_key
      OR commitment->>'consent' IS DISTINCT FROM 'true' THEN
      NEW.status:='cancelled'; NEW.claim_token:=NULL; NEW.claimed_at:=NULL; NEW.error_message:='commitment_changed';
    ELSE
      -- A human pause cannot pull a next-week reminder into today.
      NEW.due_at:=greatest(NEW.due_at,NEW.reminder_at);
    END IF;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.guard_fabi_purchase_reminder() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER guard_fabi_purchase_reminder BEFORE INSERT OR UPDATE ON public.event_sales_followups
  FOR EACH ROW EXECUTE FUNCTION public.guard_fabi_purchase_reminder();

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

-- Preserve the existing queue/worker protocol; only agreed reminders get this expiry.
CREATE FUNCTION public.set_fabi_reminder_expiry() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE agreed_at timestamptz;
BEGIN
  IF NEW.account_id='871ea986-9d9b-4d7b-a0f8-da44687a1de3'::uuid AND NEW.event_sales_followup_id IS NOT NULL THEN
    SELECT reminder_at INTO agreed_at FROM public.event_sales_followups
      WHERE id=NEW.event_sales_followup_id AND account_id=NEW.account_id AND conversation_id=NEW.conversation_id;
    IF agreed_at IS NOT NULL THEN NEW.event_sales_expires_at:=agreed_at+interval '24 hours'; END IF;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.set_fabi_reminder_expiry() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER set_fabi_reminder_expiry BEFORE INSERT ON public.mirror_outbound_jobs
  FOR EACH ROW EXECUTE FUNCTION public.set_fabi_reminder_expiry();
NOTIFY pgrst,'reload schema';
COMMIT;
