-- Scheduling is an account/channel capability, independent of any AI operation.
-- Additive function replacement only: no rows, sessions, or existing schedules are changed.
CREATE OR REPLACE FUNCTION public.scheduled_mirror_window_open(p_at timestamptz)
RETURNS boolean LANGUAGE sql STABLE SET search_path = public AS $$
  SELECT (p_at AT TIME ZONE 'America/Fortaleza')::time >= time '09:00'
     AND (p_at AT TIME ZONE 'America/Fortaleza')::time < time '20:00';
$$;
REVOKE ALL ON FUNCTION public.scheduled_mirror_window_open(timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.scheduled_mirror_window_open(timestamptz) TO service_role;

CREATE OR REPLACE FUNCTION public.guard_scheduled_mirror_claim()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_batch public.scheduled_mirror_batches%ROWTYPE;
BEGIN
  IF NEW.status IS DISTINCT FROM 'processing' OR OLD.status IS DISTINCT FROM 'queued' THEN
    RETURN NEW;
  END IF;
  SELECT b.* INTO v_batch FROM public.scheduled_mirror_recipients r
    JOIN public.scheduled_mirror_batches b ON b.id = r.batch_id
    WHERE r.outbound_job_id = NEW.id;
  IF v_batch.id IS NULL THEN RETURN NEW; END IF;
  IF v_batch.status <> 'scheduled' OR
     NOT public.scheduled_mirror_window_open(now()) OR
     EXISTS (SELECT 1 FROM public.event_sales_opt_outs x
       WHERE x.account_id = v_batch.account_id AND x.contact_id = NEW.contact_id) OR
     NEW.account_id IS DISTINCT FROM v_batch.account_id OR
     NEW.whatsapp_config_id IS DISTINCT FROM v_batch.whatsapp_config_id OR
     NOT EXISTS (SELECT 1 FROM public.whatsapp_config w
       WHERE w.id = v_batch.whatsapp_config_id AND w.account_id = v_batch.account_id
         AND w.provider = 'baileys' AND w.provider_desired_state = 'connected'
         AND w.provider_worker_heartbeat_at > now() - interval '2 minutes') THEN
    RETURN NULL;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.guard_scheduled_mirror_claim() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.dispatch_scheduled_mirror_messages()
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_account constant uuid := '871ea986-9d9b-4d7b-a0f8-da44687a1de3'::uuid;
  v_recipient public.scheduled_mirror_recipients%ROWTYPE;
  v_batch public.scheduled_mirror_batches%ROWTYPE;
  v_conversation_id uuid; v_message_id uuid; v_job_id uuid; v_text text;
  v_last_sent_at timestamptz;
BEGIN
  PERFORM pg_advisory_xact_lock(871, 20261024);
  WITH opted_out AS (
    UPDATE public.mirror_outbound_jobs j SET status = 'failed',
      last_error = 'Contato pediu para não receber mensagens', completed_at = now()
    FROM public.scheduled_mirror_recipients r
    JOIN public.event_sales_opt_outs x ON x.account_id = r.account_id AND x.contact_id = r.contact_id
    WHERE r.account_id = v_account AND r.outbound_job_id = j.id
      AND r.status = 'queued' AND j.status = 'queued'
    RETURNING j.message_id
  )
  UPDATE public.messages m SET status = 'failed'
    FROM opted_out x WHERE m.id = x.message_id;
  UPDATE public.scheduled_mirror_recipients r
    SET status = CASE WHEN j.status = 'sent' THEN 'sent'
                      WHEN j.last_error = 'Contato pediu para não receber mensagens' THEN 'skipped'
                      ELSE 'failed' END,
        reason = CASE WHEN j.status = 'failed' THEN coalesce(j.last_error, 'Falha no envio') ELSE NULL END,
        completed_at = coalesce(j.completed_at, now())
    FROM public.mirror_outbound_jobs j
    WHERE r.account_id = v_account AND r.status = 'queued'
      AND r.outbound_job_id = j.id AND j.status IN ('sent', 'failed');
  UPDATE public.scheduled_mirror_batches b SET status = 'completed', updated_at = now()
    WHERE b.account_id = v_account AND b.status = 'scheduled'
      AND NOT EXISTS (SELECT 1 FROM public.scheduled_mirror_recipients r
        WHERE r.batch_id = b.id AND r.status IN ('pending', 'queued'));

  IF NOT public.scheduled_mirror_window_open(now()) THEN
    RETURN NULL;
  END IF;
  SELECT r.* INTO v_recipient
    FROM public.scheduled_mirror_recipients r
    JOIN public.scheduled_mirror_batches b ON b.id = r.batch_id
    JOIN public.whatsapp_config w ON w.id = b.whatsapp_config_id
    WHERE b.account_id = v_account AND b.status = 'scheduled'
      AND b.scheduled_at <= now() AND r.status = 'pending'
      AND w.account_id = v_account AND w.provider = 'baileys'
      AND w.provider_desired_state = 'connected'
      AND w.provider_worker_heartbeat_at > now() - interval '2 minutes'
      AND (w.provider_status = 'connected' OR EXISTS (
        SELECT 1 FROM public.conversations cv JOIN public.messages m ON m.conversation_id = cv.id
        WHERE cv.whatsapp_config_id = w.id AND m.created_at > w.provider_updated_at
      ))
      AND NOT EXISTS (SELECT 1 FROM public.scheduled_mirror_recipients active
        JOIN public.scheduled_mirror_batches ab ON ab.id = active.batch_id
        WHERE ab.account_id = v_account AND ab.whatsapp_config_id = w.id
          AND active.status = 'queued')
    ORDER BY b.scheduled_at, b.created_at, r.created_at, r.id
    FOR UPDATE OF r SKIP LOCKED LIMIT 1;
  IF v_recipient.id IS NULL THEN RETURN NULL; END IF;
  SELECT * INTO v_batch FROM public.scheduled_mirror_batches WHERE id = v_recipient.batch_id;
  SELECT max(coalesce(j.completed_at, r.completed_at)) INTO v_last_sent_at
    FROM public.scheduled_mirror_recipients r
    JOIN public.scheduled_mirror_batches b ON b.id = r.batch_id
    LEFT JOIN public.mirror_outbound_jobs j ON j.id = r.outbound_job_id
    WHERE b.account_id = v_account AND b.whatsapp_config_id = v_batch.whatsapp_config_id
      AND r.status IN ('sent', 'failed');
  IF v_last_sent_at IS NOT NULL AND v_last_sent_at > now() - interval '2 minutes' THEN
    RETURN NULL;
  END IF;
  IF v_recipient.contact_id IS NULL OR v_recipient.phone_snapshot IS NULL OR EXISTS (
    SELECT 1 FROM public.event_sales_opt_outs x
    WHERE x.account_id = v_account AND x.contact_id = v_recipient.contact_id
  ) THEN
    UPDATE public.scheduled_mirror_recipients SET status = 'skipped',
      reason = 'Contato removido, sem telefone ou pediu para não receber', completed_at = now()
      WHERE id = v_recipient.id;
    RETURN NULL;
  END IF;

  INSERT INTO public.conversations
    (account_id, user_id, contact_id, whatsapp_config_id, status)
  SELECT v_account, c.user_id, c.id, v_batch.whatsapp_config_id, 'open'
    FROM public.contacts c WHERE c.id = v_recipient.contact_id AND c.account_id = v_account
  ON CONFLICT (account_id, whatsapp_config_id, contact_id)
    DO UPDATE SET updated_at = public.conversations.updated_at
  RETURNING id INTO v_conversation_id;
  IF v_conversation_id IS NULL THEN
    UPDATE public.scheduled_mirror_recipients SET status = 'skipped',
      reason = 'Contato não encontrado', completed_at = now() WHERE id = v_recipient.id;
    RETURN NULL;
  END IF;
  v_text := public.scheduled_mirror_final_text(
    v_batch.body, v_recipient.name_snapshot, v_recipient.body_override);
  INSERT INTO public.messages (conversation_id, sender_type, content_type,
    content_text, status, provider, provider_direction)
  VALUES (v_conversation_id, 'agent', 'text', v_text, 'sending', 'baileys', 'crm_outbound')
  RETURNING id INTO v_message_id;
  INSERT INTO public.mirror_outbound_jobs
    (account_id, whatsapp_config_id, conversation_id, message_id, contact_id,
      recipient_phone, content_type, content_text, status)
  VALUES (v_account, v_batch.whatsapp_config_id, v_conversation_id, v_message_id,
    v_recipient.contact_id, v_recipient.phone_snapshot, 'text', v_text, 'queued')
  RETURNING id INTO v_job_id;
  UPDATE public.scheduled_mirror_recipients SET status = 'queued',
    outbound_job_id = v_job_id, queued_at = now() WHERE id = v_recipient.id;
  UPDATE public.conversations SET last_message_text = v_text,
    last_message_at = now(), updated_at = now() WHERE id = v_conversation_id;
  RETURN v_recipient.id;
END;
$$;
REVOKE ALL ON FUNCTION public.dispatch_scheduled_mirror_messages() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.dispatch_scheduled_mirror_messages() TO service_role;

