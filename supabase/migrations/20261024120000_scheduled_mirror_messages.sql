-- Account-scoped, user-initiated scheduled messages. This is deliberately
-- independent from the Sergipe Summit campaign and its recipient ledger.
CREATE TABLE public.scheduled_mirror_batches (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id uuid NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  created_by uuid NOT NULL REFERENCES auth.users(id),
  whatsapp_config_id uuid REFERENCES public.whatsapp_config(id) ON DELETE SET NULL,
  body text NOT NULL CHECK (char_length(btrim(body)) BETWEEN 1 AND 1000),
  audience_mode text NOT NULL CHECK (audience_mode IN ('manual', 'tags', 'stages', 'all')),
  audience_snapshot jsonb NOT NULL DEFAULT '{}'::jsonb,
  scheduled_at timestamptz NOT NULL,
  status text NOT NULL DEFAULT 'scheduled'
    CHECK (status IN ('scheduled', 'paused', 'cancelled', 'completed')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.scheduled_mirror_recipients (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  batch_id uuid NOT NULL REFERENCES public.scheduled_mirror_batches(id) ON DELETE CASCADE,
  account_id uuid NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  contact_id uuid REFERENCES public.contacts(id) ON DELETE SET NULL,
  name_snapshot text NOT NULL DEFAULT '',
  phone_snapshot text,
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'queued', 'sent', 'failed', 'skipped', 'cancelled')),
  reason text,
  outbound_job_id uuid UNIQUE REFERENCES public.mirror_outbound_jobs(id),
  queued_at timestamptz,
  completed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (batch_id, contact_id)
);
CREATE INDEX scheduled_mirror_due_idx ON public.scheduled_mirror_batches(account_id, status, scheduled_at);
CREATE INDEX scheduled_mirror_recipient_due_idx ON public.scheduled_mirror_recipients(account_id, status, batch_id);
CREATE INDEX scheduled_mirror_recipient_job_idx ON public.scheduled_mirror_recipients(outbound_job_id)
  WHERE outbound_job_id IS NOT NULL;

ALTER TABLE public.scheduled_mirror_batches ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.scheduled_mirror_recipients ENABLE ROW LEVEL SECURITY;
CREATE POLICY scheduled_mirror_batches_read ON public.scheduled_mirror_batches
  FOR SELECT USING (public.is_account_member(account_id, 'admin'));
CREATE POLICY scheduled_mirror_recipients_read ON public.scheduled_mirror_recipients
  FOR SELECT USING (public.is_account_member(account_id, 'admin'));
REVOKE ALL ON public.scheduled_mirror_batches, public.scheduled_mirror_recipients FROM anon, authenticated;
GRANT SELECT ON public.scheduled_mirror_batches, public.scheduled_mirror_recipients TO authenticated;
GRANT ALL ON public.scheduled_mirror_batches, public.scheduled_mirror_recipients TO service_role;

CREATE OR REPLACE FUNCTION public.scheduled_mirror_candidates(
  p_account_id uuid, p_mode text, p_contact_ids uuid[], p_tag_ids uuid[],
  p_pipeline_id uuid, p_stage_ids uuid[]
) RETURNS TABLE(contact_id uuid, contact_name text, contact_phone text, normalized_phone text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT c.id, coalesce(c.name, ''), c.phone, nullif(c.phone_normalized, '')
  FROM public.contacts c
  WHERE c.account_id = p_account_id
    AND (
      p_mode = 'all'
      OR (p_mode = 'manual' AND c.id = ANY(coalesce(p_contact_ids, '{}'::uuid[])))
      OR (p_mode = 'tags' AND EXISTS (
        SELECT 1 FROM public.contact_tags ct JOIN public.tags t ON t.id = ct.tag_id
        WHERE ct.contact_id = c.id AND t.account_id = p_account_id
          AND ct.tag_id = ANY(coalesce(p_tag_ids, '{}'::uuid[]))
      ))
      OR (p_mode = 'stages' AND EXISTS (
        SELECT 1 FROM public.deals d JOIN public.pipelines p ON p.id = d.pipeline_id
        WHERE d.contact_id = c.id AND d.account_id = p_account_id
          AND p.account_id = p_account_id AND d.pipeline_id = p_pipeline_id
          AND d.stage_id = ANY(coalesce(p_stage_ids, '{}'::uuid[]))
      ))
    );
$$;
REVOKE ALL ON FUNCTION public.scheduled_mirror_candidates(uuid, text, uuid[], uuid[], uuid, uuid[])
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.scheduled_mirror_candidates(uuid, text, uuid[], uuid[], uuid, uuid[])
  TO service_role;

CREATE OR REPLACE FUNCTION public.preview_scheduled_mirror_audience(
  p_account_id uuid, p_mode text, p_contact_ids uuid[] DEFAULT NULL,
  p_tag_ids uuid[] DEFAULT NULL, p_pipeline_id uuid DEFAULT NULL,
  p_stage_ids uuid[] DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE result jsonb;
BEGIN
  IF NOT public.is_service_role_request() OR
     p_account_id <> '871ea986-9d9b-4d7b-a0f8-da44687a1de3'::uuid OR
     p_mode NOT IN ('manual', 'tags', 'stages', 'all') THEN
    RAISE EXCEPTION 'scheduled mirror audience unavailable';
  END IF;
  SELECT jsonb_build_object(
    'total', count(*),
    'eligible', count(*) FILTER (WHERE normalized_phone IS NOT NULL AND x.contact_id IS NULL),
    'missingPhone', count(*) FILTER (WHERE normalized_phone IS NULL),
    'optedOut', count(*) FILTER (WHERE x.contact_id IS NOT NULL)
  ) INTO result
  FROM public.scheduled_mirror_candidates(p_account_id, p_mode, p_contact_ids,
    p_tag_ids, p_pipeline_id, p_stage_ids) c
  LEFT JOIN public.event_sales_opt_outs x ON x.account_id = p_account_id AND x.contact_id = c.contact_id;
  RETURN result;
END;
$$;
REVOKE ALL ON FUNCTION public.preview_scheduled_mirror_audience(uuid, text, uuid[], uuid[], uuid, uuid[])
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.preview_scheduled_mirror_audience(uuid, text, uuid[], uuid[], uuid, uuid[])
  TO service_role;

CREATE OR REPLACE FUNCTION public.create_scheduled_mirror_batch(
  p_account_id uuid, p_created_by uuid, p_config_id uuid, p_body text,
  p_mode text, p_start_at timestamptz, p_contact_ids uuid[] DEFAULT NULL,
  p_tag_ids uuid[] DEFAULT NULL, p_pipeline_id uuid DEFAULT NULL,
  p_stage_ids uuid[] DEFAULT NULL
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_batch_id uuid; v_eligible integer;
BEGIN
  IF NOT public.is_service_role_request() OR
     p_account_id <> '871ea986-9d9b-4d7b-a0f8-da44687a1de3'::uuid THEN
    RAISE EXCEPTION 'scheduled mirror unavailable';
  END IF;
  IF p_mode NOT IN ('manual', 'tags', 'stages', 'all') OR
     char_length(btrim(coalesce(p_body, ''))) NOT BETWEEN 1 AND 1000 OR
     p_start_at IS NULL OR p_start_at < now() - interval '1 minute' OR
     (p_mode = 'manual' AND coalesce(array_length(p_contact_ids, 1), 0) = 0) OR
     (p_mode = 'tags' AND coalesce(array_length(p_tag_ids, 1), 0) = 0) OR
     (p_mode = 'stages' AND (p_pipeline_id IS NULL OR coalesce(array_length(p_stage_ids, 1), 0) = 0)) OR
     coalesce(array_length(p_contact_ids, 1), 0) > 5000 OR
     coalesce(array_length(p_tag_ids, 1), 0) > 100 OR
     coalesce(array_length(p_stage_ids, 1), 0) > 100 THEN
    RAISE EXCEPTION 'invalid scheduled mirror request';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.whatsapp_config w
    WHERE w.id = p_config_id AND w.account_id = p_account_id AND w.provider = 'baileys') OR
     NOT EXISTS (SELECT 1 FROM public.profiles u
    WHERE u.user_id = p_created_by AND u.account_id = p_account_id) THEN
    RAISE EXCEPTION 'invalid scheduled mirror channel or owner';
  END IF;
  IF p_mode = 'stages' AND (
    NOT EXISTS (SELECT 1 FROM public.pipelines WHERE id = p_pipeline_id AND account_id = p_account_id)
    OR EXISTS (SELECT 1 FROM unnest(p_stage_ids) stage_id WHERE NOT EXISTS (
      SELECT 1 FROM public.pipeline_stages s WHERE s.id = stage_id AND s.pipeline_id = p_pipeline_id
    ))
  ) THEN RAISE EXCEPTION 'invalid pipeline stages'; END IF;

  SELECT count(*) INTO v_eligible
  FROM public.scheduled_mirror_candidates(p_account_id, p_mode, p_contact_ids,
    p_tag_ids, p_pipeline_id, p_stage_ids) c
  WHERE c.normalized_phone IS NOT NULL
    AND NOT EXISTS (SELECT 1 FROM public.event_sales_opt_outs x
      WHERE x.account_id = p_account_id AND x.contact_id = c.contact_id);
  IF v_eligible = 0 THEN RAISE EXCEPTION 'no eligible recipients'; END IF;

  INSERT INTO public.scheduled_mirror_batches
    (account_id, created_by, whatsapp_config_id, body, audience_mode, audience_snapshot, scheduled_at)
  VALUES (p_account_id, p_created_by, p_config_id, btrim(p_body), p_mode,
    jsonb_build_object('contactIds', coalesce(to_jsonb(p_contact_ids), '[]'::jsonb),
      'tagIds', coalesce(to_jsonb(p_tag_ids), '[]'::jsonb),
      'pipelineId', p_pipeline_id, 'stageIds', coalesce(to_jsonb(p_stage_ids), '[]'::jsonb)),
    greatest(p_start_at, now())) RETURNING id INTO v_batch_id;

  INSERT INTO public.scheduled_mirror_recipients
    (batch_id, account_id, contact_id, name_snapshot, phone_snapshot, status, reason)
  SELECT v_batch_id, p_account_id, c.contact_id, c.contact_name, c.normalized_phone,
    CASE WHEN c.normalized_phone IS NULL OR x.contact_id IS NOT NULL THEN 'skipped' ELSE 'pending' END,
    CASE WHEN x.contact_id IS NOT NULL THEN 'Solicitou não receber mensagens'
         WHEN c.normalized_phone IS NULL THEN 'Sem telefone' ELSE NULL END
  FROM public.scheduled_mirror_candidates(p_account_id, p_mode, p_contact_ids,
    p_tag_ids, p_pipeline_id, p_stage_ids) c
  LEFT JOIN public.event_sales_opt_outs x ON x.account_id = p_account_id AND x.contact_id = c.contact_id;
  RETURN v_batch_id;
END;
$$;
REVOKE ALL ON FUNCTION public.create_scheduled_mirror_batch(uuid, uuid, uuid, text, text, timestamptz, uuid[], uuid[], uuid, uuid[])
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_scheduled_mirror_batch(uuid, uuid, uuid, text, text, timestamptz, uuid[], uuid[], uuid, uuid[])
  TO service_role;

CREATE OR REPLACE FUNCTION public.set_scheduled_mirror_batch_status(
  p_account_id uuid, p_batch_id uuid, p_action text
) RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_status text;
BEGIN
  IF NOT public.is_service_role_request() OR
     p_account_id <> '871ea986-9d9b-4d7b-a0f8-da44687a1de3'::uuid OR
     p_action NOT IN ('pause', 'resume', 'cancel') THEN
    RAISE EXCEPTION 'scheduled mirror action unavailable';
  END IF;
  PERFORM pg_advisory_xact_lock(871, 20261024);
  SELECT status INTO v_status FROM public.scheduled_mirror_batches
    WHERE id = p_batch_id AND account_id = p_account_id FOR UPDATE;
  IF v_status IS NULL THEN RAISE EXCEPTION 'batch not found'; END IF;
  IF p_action = 'pause' AND v_status = 'scheduled' THEN v_status := 'paused';
  ELSIF p_action = 'resume' AND v_status = 'paused' THEN v_status := 'scheduled';
  ELSIF p_action = 'cancel' AND v_status IN ('scheduled', 'paused') THEN
    v_status := 'cancelled';
    UPDATE public.scheduled_mirror_recipients SET status = 'cancelled', completed_at = now()
      WHERE batch_id = p_batch_id AND status = 'pending';
    WITH cancelled AS (
      UPDATE public.mirror_outbound_jobs j SET status = 'failed',
        last_error = 'Agendamento cancelado antes do envio', completed_at = now()
      FROM public.scheduled_mirror_recipients r
      WHERE r.batch_id = p_batch_id AND r.outbound_job_id = j.id AND j.status = 'queued'
      RETURNING j.id, j.message_id
    )
    UPDATE public.messages m SET status = 'failed'
      FROM cancelled x WHERE m.id = x.message_id;
    UPDATE public.scheduled_mirror_recipients r SET status = 'cancelled', completed_at = now()
      FROM public.mirror_outbound_jobs j
      WHERE r.batch_id = p_batch_id AND r.outbound_job_id = j.id
        AND r.status = 'queued' AND j.status = 'failed'
        AND j.last_error = 'Agendamento cancelado antes do envio';
  ELSE RAISE EXCEPTION 'invalid batch transition'; END IF;
  UPDATE public.scheduled_mirror_batches SET status = v_status, updated_at = now()
    WHERE id = p_batch_id;
  RETURN v_status;
END;
$$;
REVOKE ALL ON FUNCTION public.set_scheduled_mirror_batch_status(uuid, uuid, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.set_scheduled_mirror_batch_status(uuid, uuid, text) TO service_role;

-- The Mirror worker already claims queued jobs atomically. Refuse its claim
-- for a scheduled job when the local sending window is closed, the batch was
-- paused/cancelled, the Fabi operation is off, or a fresh opt-out exists.
-- RETURN NULL leaves the job queued for the next eligible worker pass; no
-- shared worker code or restart is required.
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
     (now() AT TIME ZONE 'America/Fortaleza')::time < time '09:00' OR
     (now() AT TIME ZONE 'America/Fortaleza')::time >= time '20:00' OR
     EXISTS (SELECT 1 FROM public.event_sales_opt_outs x
       WHERE x.account_id = v_batch.account_id AND x.contact_id = NEW.contact_id) OR
     NOT EXISTS (SELECT 1 FROM public.event_sales_operations o
       WHERE o.account_id = v_batch.account_id AND o.whatsapp_config_id = v_batch.whatsapp_config_id
         AND o.status = 'running' AND o.ai_enabled) THEN
    RETURN NULL;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.guard_scheduled_mirror_claim() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS guard_scheduled_mirror_claim ON public.mirror_outbound_jobs;
CREATE TRIGGER guard_scheduled_mirror_claim BEFORE UPDATE OF status ON public.mirror_outbound_jobs
  FOR EACH ROW EXECUTE FUNCTION public.guard_scheduled_mirror_claim();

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
  -- A contact may opt out after the audience snapshot but before delivery.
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
  -- Reconcile jobs before choosing another recipient. One outstanding job per
  -- channel prevents a reconnect from releasing a burst of stale jobs.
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

  IF (now() AT TIME ZONE 'America/Fortaleza')::time < time '09:00' OR
     (now() AT TIME ZONE 'America/Fortaleza')::time >= time '20:00' THEN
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
      AND EXISTS (SELECT 1 FROM public.event_sales_operations o
        WHERE o.account_id = v_account AND o.whatsapp_config_id = w.id
          AND o.status = 'running' AND o.ai_enabled)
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
  v_text := replace(v_batch.body, '{primeiro_nome}',
    coalesce(nullif(split_part(btrim(v_recipient.name_snapshot), ' ', 1), ''), 'você'));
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

CREATE OR REPLACE FUNCTION public.scheduled_mirror_overview(p_account_id uuid)
RETURNS TABLE(id uuid, body text, audience_mode text, scheduled_at timestamptz,
  status text, created_at timestamptz, total bigint, pending bigint,
  queued bigint, sent bigint, failed bigint, skipped bigint, cancelled bigint)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT b.id, b.body, b.audience_mode, b.scheduled_at, b.status, b.created_at,
    count(r.id), count(r.id) FILTER (WHERE r.status = 'pending'),
    count(r.id) FILTER (WHERE r.status = 'queued'),
    count(r.id) FILTER (WHERE r.status = 'sent'),
    count(r.id) FILTER (WHERE r.status = 'failed'),
    count(r.id) FILTER (WHERE r.status = 'skipped'),
    count(r.id) FILTER (WHERE r.status = 'cancelled')
  FROM public.scheduled_mirror_batches b
  LEFT JOIN public.scheduled_mirror_recipients r ON r.batch_id = b.id
  WHERE b.account_id = p_account_id
  GROUP BY b.id ORDER BY b.created_at DESC LIMIT 30;
$$;
REVOKE ALL ON FUNCTION public.scheduled_mirror_overview(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.scheduled_mirror_overview(uuid) TO service_role;

CREATE EXTENSION IF NOT EXISTS pg_cron;
SELECT cron.schedule('domina-scheduled-mirror-messages', '* * * * *',
  'SELECT public.dispatch_scheduled_mirror_messages();');
