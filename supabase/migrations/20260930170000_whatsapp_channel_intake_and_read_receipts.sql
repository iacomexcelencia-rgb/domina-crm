-- Per-channel intake and privacy controls.
-- Existing connections keep automatic deal creation; read receipts stay off
-- until an administrator explicitly enables them.

ALTER TABLE public.whatsapp_config
  ADD COLUMN IF NOT EXISTS auto_create_deals BOOLEAN NOT NULL DEFAULT TRUE,
  ADD COLUMN IF NOT EXISTS send_read_receipts BOOLEAN NOT NULL DEFAULT FALSE;

COMMENT ON COLUMN public.whatsapp_config.auto_create_deals IS
  'Creates a deal on the first inbound message. When false, contact and conversation remain available for manual classification.';
COMMENT ON COLUMN public.whatsapp_config.send_read_receipts IS
  'Queues a WhatsApp read receipt when an unread CRM conversation is opened.';

CREATE TABLE IF NOT EXISTS public.mirror_read_receipt_jobs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  whatsapp_config_id UUID NOT NULL REFERENCES public.whatsapp_config(id) ON DELETE CASCADE,
  conversation_id UUID NOT NULL REFERENCES public.conversations(id) ON DELETE CASCADE,
  message_id UUID NOT NULL UNIQUE REFERENCES public.messages(id) ON DELETE CASCADE,
  provider_message_id TEXT NOT NULL,
  remote_jid TEXT NOT NULL,
  participant TEXT,
  status TEXT NOT NULL DEFAULT 'queued'
    CHECK (status IN ('queued', 'processing', 'sent', 'failed', 'skipped')),
  attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  last_error TEXT,
  claimed_at TIMESTAMPTZ,
  completed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS mirror_read_receipt_jobs_pending_idx
  ON public.mirror_read_receipt_jobs(status, created_at)
  WHERE status IN ('queued', 'processing');
CREATE INDEX IF NOT EXISTS mirror_read_receipt_jobs_account_idx
  ON public.mirror_read_receipt_jobs(account_id, created_at DESC);

ALTER TABLE public.mirror_read_receipt_jobs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.mirror_read_receipt_jobs FROM anon, authenticated;
GRANT ALL ON TABLE public.mirror_read_receipt_jobs TO service_role;

COMMENT ON TABLE public.mirror_read_receipt_jobs IS
  'Durable opt-in queue consumed by DOMINA Mirror to send WhatsApp read receipts.';

CREATE OR REPLACE FUNCTION public.process_first_inbound_lead(
  p_account_id UUID,
  p_contact_id UUID,
  p_conversation_id UUID,
  p_message_text TEXT,
  p_owner_user_id UUID,
  p_whatsapp_config_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_enabled BOOLEAN;
  v_auto_create_deals BOOLEAN := TRUE;
  v_open_deal UUID;
  v_last_closed TIMESTAMPTZ;
  v_pipeline_count INTEGER;
  v_pipeline_id UUID;
  v_stage_id UUID;
  v_deal_id UUID;
  v_contact_name TEXT;
  v_queue_id UUID;
  v_has_channel_route BOOLEAN := FALSE;
BEGIN
  SELECT lead_intake_enabled INTO v_enabled
  FROM public.accounts WHERE id = p_account_id;
  IF NOT COALESCE(v_enabled, FALSE) THEN
    RETURN jsonb_build_object('action', 'disabled');
  END IF;

  IF p_whatsapp_config_id IS NOT NULL THEN
    SELECT auto_create_deals
    INTO v_auto_create_deals
    FROM public.whatsapp_config
    WHERE id = p_whatsapp_config_id AND account_id = p_account_id;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'invalid whatsapp connection';
    END IF;
  END IF;

  PERFORM pg_advisory_xact_lock(
    hashtextextended(
      p_account_id::TEXT || ':' || COALESCE(p_whatsapp_config_id::TEXT, 'legacy') || ':' || p_contact_id::TEXT,
      0
    )
  );

  SELECT id INTO v_open_deal
  FROM public.deals
  WHERE account_id = p_account_id
    AND contact_id = p_contact_id
    AND whatsapp_config_id IS NOT DISTINCT FROM p_whatsapp_config_id
    AND status = 'open'
  ORDER BY created_at DESC
  LIMIT 1;

  IF v_open_deal IS NOT NULL THEN
    UPDATE public.deals
    SET conversation_id = COALESCE(conversation_id, p_conversation_id),
        updated_at = NOW()
    WHERE id = v_open_deal;
    RETURN jsonb_build_object('action', 'associated', 'deal_id', v_open_deal);
  END IF;

  SELECT MAX(updated_at) INTO v_last_closed
  FROM public.deals
  WHERE account_id = p_account_id
    AND contact_id = p_contact_id
    AND whatsapp_config_id IS NOT DISTINCT FROM p_whatsapp_config_id
    AND status IN ('won', 'lost');

  IF v_last_closed IS NOT NULL AND v_last_closed > NOW() - INTERVAL '30 days' THEN
    RETURN jsonb_build_object('action', 'recently_closed');
  END IF;

  SELECT COUNT(*) INTO v_pipeline_count
  FROM public.pipelines
  WHERE account_id = p_account_id AND is_active = TRUE;

  IF COALESCE(v_auto_create_deals, TRUE) THEN
    SELECT config.default_pipeline_id, config.default_stage_id
    INTO v_pipeline_id, v_stage_id
    FROM public.whatsapp_config AS config
    JOIN public.pipelines AS pipeline
      ON pipeline.id = config.default_pipeline_id
     AND pipeline.account_id = config.account_id
     AND pipeline.is_active = TRUE
    WHERE config.id = p_whatsapp_config_id
      AND config.account_id = p_account_id;

    v_has_channel_route := v_pipeline_id IS NOT NULL;

    IF NOT v_has_channel_route AND v_pipeline_count = 1 THEN
      SELECT id, intake_stage_id
      INTO v_pipeline_id, v_stage_id
      FROM public.pipelines
      WHERE account_id = p_account_id AND is_active = TRUE
      LIMIT 1;
    END IF;

    IF v_pipeline_id IS NOT NULL THEN
      IF v_stage_id IS NULL OR NOT EXISTS (
        SELECT 1 FROM public.pipeline_stages
        WHERE id = v_stage_id AND pipeline_id = v_pipeline_id
      ) THEN
        SELECT id INTO v_stage_id
        FROM public.pipeline_stages
        WHERE pipeline_id = v_pipeline_id
        ORDER BY
          CASE WHEN LOWER(TRIM(name)) = 'novo lead' THEN 0 ELSE 1 END,
          position,
          created_at
        LIMIT 1;
      END IF;

      IF v_stage_id IS NOT NULL THEN
        SELECT COALESCE(NULLIF(TRIM(name), ''), phone, 'Novo lead')
        INTO v_contact_name
        FROM public.contacts WHERE id = p_contact_id;

        INSERT INTO public.deals (
          user_id, account_id, pipeline_id, stage_id, contact_id,
          conversation_id, whatsapp_config_id, title, value, currency, status
        ) VALUES (
          p_owner_user_id, p_account_id, v_pipeline_id, v_stage_id, p_contact_id,
          p_conversation_id, p_whatsapp_config_id, v_contact_name, 0, 'BRL', 'open'
        )
        RETURNING id INTO v_deal_id;

        RETURN jsonb_build_object(
          'action', 'created',
          'deal_id', v_deal_id,
          'routed_by', CASE WHEN v_has_channel_route THEN 'whatsapp_connection' ELSE 'single_pipeline' END
        );
      END IF;
    END IF;
  END IF;

  INSERT INTO public.lead_intake_queue (
    account_id, contact_id, conversation_id, whatsapp_config_id,
    latest_message_text, latest_message_at
  ) VALUES (
    p_account_id, p_contact_id, p_conversation_id, p_whatsapp_config_id,
    p_message_text, NOW()
  )
  ON CONFLICT (account_id, whatsapp_config_id, contact_id)
    WHERE status = 'pending'
  DO UPDATE SET
    conversation_id = COALESCE(EXCLUDED.conversation_id, public.lead_intake_queue.conversation_id),
    latest_message_text = EXCLUDED.latest_message_text,
    latest_message_at = EXCLUDED.latest_message_at,
    updated_at = NOW()
  RETURNING id INTO v_queue_id;

  RETURN jsonb_build_object(
    'action', 'queued',
    'queue_id', v_queue_id,
    'reason', CASE
      WHEN NOT COALESCE(v_auto_create_deals, TRUE) THEN 'manual_mode'
      WHEN v_pipeline_count = 0 THEN 'no_pipeline'
      ELSE 'connection_not_routed'
    END
  );
END;
$$;

ALTER FUNCTION public.process_first_inbound_lead(UUID, UUID, UUID, TEXT, UUID, UUID)
  OWNER TO postgres;
REVOKE ALL ON FUNCTION public.process_first_inbound_lead(UUID, UUID, UUID, TEXT, UUID, UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.process_first_inbound_lead(UUID, UUID, UUID, TEXT, UUID, UUID) TO service_role;
