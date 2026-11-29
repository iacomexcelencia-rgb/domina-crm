-- Freeze the exact names and optional per-recipient final text the owner approved
-- in the preview, before a due batch can be seen by the minute dispatcher.
ALTER TABLE public.scheduled_mirror_recipients
  ADD COLUMN IF NOT EXISTS body_override text
    CHECK (body_override IS NULL OR char_length(btrim(body_override)) BETWEEN 1 AND 1000);

CREATE OR REPLACE FUNCTION public.preview_scheduled_mirror_data(
  p_account_id uuid, p_mode text, p_contact_ids uuid[] DEFAULT NULL,
  p_tag_ids uuid[] DEFAULT NULL, p_pipeline_id uuid DEFAULT NULL,
  p_stage_ids uuid[] DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE result jsonb;
BEGIN
  IF NOT public.is_service_role_request() OR
     p_account_id <> '871ea986-9d9b-4d7b-a0f8-da44687a1de3'::uuid OR
     p_mode NOT IN ('manual', 'tags', 'stages', 'all') THEN
    RAISE EXCEPTION 'scheduled mirror preview unavailable';
  END IF;
  SELECT jsonb_build_object(
    'total', count(*),
    'eligible', count(*) FILTER (WHERE normalized_phone IS NOT NULL AND optout_id IS NULL),
    'missingPhone', count(*) FILTER (WHERE normalized_phone IS NULL),
    'optedOut', count(*) FILTER (WHERE optout_id IS NOT NULL),
    'recipients', coalesce(jsonb_agg(jsonb_build_object(
      'id', contact_id, 'name', contact_name, 'phone', normalized_phone,
      'reason', CASE WHEN optout_id IS NOT NULL THEN 'Pediu para não receber'
                     WHEN normalized_phone IS NULL THEN 'Sem telefone' ELSE NULL END
    ) ORDER BY lower(contact_name), contact_id), '[]'::jsonb)
  ) INTO result
  FROM (
    SELECT c.contact_id, c.contact_name, c.normalized_phone, x.contact_id AS optout_id
    FROM public.scheduled_mirror_candidates(p_account_id, p_mode, p_contact_ids,
      p_tag_ids, p_pipeline_id, p_stage_ids) c
    LEFT JOIN public.event_sales_opt_outs x
      ON x.account_id = p_account_id AND x.contact_id = c.contact_id
  ) rows;
  IF (result->>'total')::integer > 5000 THEN
    RAISE EXCEPTION 'too many recipients for personalized preview';
  END IF;
  RETURN result;
END;
$$;
REVOKE ALL ON FUNCTION public.preview_scheduled_mirror_data(uuid, text, uuid[], uuid[], uuid, uuid[])
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.preview_scheduled_mirror_data(uuid, text, uuid[], uuid[], uuid, uuid[])
  TO service_role;

CREATE OR REPLACE FUNCTION public.create_scheduled_mirror_batch_reviewed(
  p_account_id uuid, p_created_by uuid, p_config_id uuid, p_body text,
  p_mode text, p_start_at timestamptz, p_contact_ids uuid[] DEFAULT NULL,
  p_tag_ids uuid[] DEFAULT NULL, p_pipeline_id uuid DEFAULT NULL,
  p_stage_ids uuid[] DEFAULT NULL, p_snapshot jsonb DEFAULT NULL
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_batch_id uuid; v_expected integer; v_actual integer;
BEGIN
  IF NOT public.is_service_role_request() OR
     p_account_id <> '871ea986-9d9b-4d7b-a0f8-da44687a1de3'::uuid OR
     jsonb_typeof(p_snapshot) IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'reviewed batch unavailable';
  END IF;
  SELECT count(*) INTO v_expected FROM jsonb_each(p_snapshot);
  SELECT count(*) INTO v_actual FROM public.scheduled_mirror_candidates(
    p_account_id, p_mode, p_contact_ids, p_tag_ids, p_pipeline_id, p_stage_ids);
  IF v_expected <> v_actual OR v_expected = 0 OR v_expected > 5000 OR
     EXISTS (SELECT 1 FROM public.scheduled_mirror_candidates(
       p_account_id, p_mode, p_contact_ids, p_tag_ids, p_pipeline_id, p_stage_ids) c
       WHERE NOT p_snapshot ? c.contact_id::text) OR
     EXISTS (SELECT 1 FROM jsonb_each(p_snapshot) e
       WHERE jsonb_typeof(e.value) IS DISTINCT FROM 'object' OR
         jsonb_typeof(e.value->'name') IS DISTINCT FROM 'string' OR
         char_length(e.value->>'name') > 250 OR
         (e.value ? 'body' AND e.value->'body' <> 'null'::jsonb AND
           (jsonb_typeof(e.value->'body') IS DISTINCT FROM 'string' OR
            char_length(btrim(e.value->>'body')) NOT BETWEEN 1 AND 1000))) THEN
    RAISE EXCEPTION 'recipient preview changed or invalid; review it again';
  END IF;
  v_batch_id := public.create_scheduled_mirror_batch(
    p_account_id, p_created_by, p_config_id, replace(p_body, '{nome}', '{primeiro_nome}'),
    p_mode, p_start_at, p_contact_ids, p_tag_ids, p_pipeline_id, p_stage_ids);
  UPDATE public.scheduled_mirror_recipients r SET
    name_snapshot = e.value->>'name',
    body_override = nullif(e.value->>'body', '')
  FROM jsonb_each(p_snapshot) e
  WHERE r.batch_id = v_batch_id AND r.contact_id::text = e.key;
  RETURN v_batch_id;
END;
$$;
REVOKE ALL ON FUNCTION public.create_scheduled_mirror_batch_reviewed(
  uuid, uuid, uuid, text, text, timestamptz, uuid[], uuid[], uuid, uuid[], jsonb)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_scheduled_mirror_batch_reviewed(
  uuid, uuid, uuid, text, text, timestamptz, uuid[], uuid[], uuid, uuid[], jsonb)
  TO service_role;

-- Read the reviewed override when present; otherwise render the frozen name.
CREATE OR REPLACE FUNCTION public.scheduled_mirror_final_text(
  p_body text, p_name text, p_override text
) RETURNS text LANGUAGE sql IMMUTABLE SET search_path = public AS $$
  SELECT coalesce(p_override, replace(replace(p_body, '{nome}', '{primeiro_nome}'),
    '{primeiro_nome}', coalesce(nullif(split_part(btrim(p_name), ' ', 1), ''), 'você')));
$$;
REVOKE ALL ON FUNCTION public.scheduled_mirror_final_text(text, text, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.scheduled_mirror_final_text(text, text, text)
  TO service_role;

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
