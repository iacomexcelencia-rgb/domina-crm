-- Multiple WhatsApp channels per account.
--
-- The existing row remains the primary connection and keeps account_id as
-- its session_storage_key so the live Baileys credentials on Railway are not
-- moved or invalidated. New channels receive an independent UUID key.

ALTER TABLE public.accounts
  ADD COLUMN IF NOT EXISTS max_whatsapp_connections INTEGER NOT NULL DEFAULT 1;

ALTER TABLE public.accounts
  DROP CONSTRAINT IF EXISTS accounts_max_whatsapp_connections_check;
ALTER TABLE public.accounts
  ADD CONSTRAINT accounts_max_whatsapp_connections_check
  CHECK (max_whatsapp_connections >= 1 AND max_whatsapp_connections <= 50);

ALTER TABLE public.whatsapp_config
  ADD COLUMN IF NOT EXISTS display_name TEXT,
  ADD COLUMN IF NOT EXISTS is_primary BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS default_pipeline_id UUID REFERENCES public.pipelines(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS default_stage_id UUID REFERENCES public.pipeline_stages(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS session_storage_key TEXT;

UPDATE public.whatsapp_config
SET display_name = COALESCE(
      NULLIF(BTRIM(display_name), ''),
      CASE
        WHEN provider_phone IS NOT NULL AND BTRIM(provider_phone) <> ''
          THEN 'WhatsApp ' || provider_phone
        ELSE 'WhatsApp principal'
      END
    ),
    session_storage_key = COALESCE(
      NULLIF(BTRIM(session_storage_key), ''),
      account_id::TEXT
    );

WITH ranked AS (
  SELECT
    id,
    ROW_NUMBER() OVER (
      PARTITION BY account_id
      ORDER BY is_primary DESC, created_at ASC, id ASC
    ) AS position
  FROM public.whatsapp_config
)
UPDATE public.whatsapp_config AS config
SET is_primary = (ranked.position = 1)
FROM ranked
WHERE ranked.id = config.id;

ALTER TABLE public.whatsapp_config
  ALTER COLUMN display_name SET DEFAULT 'WhatsApp principal',
  ALTER COLUMN display_name SET NOT NULL,
  ALTER COLUMN session_storage_key SET DEFAULT (gen_random_uuid()::TEXT),
  ALTER COLUMN session_storage_key SET NOT NULL;

ALTER TABLE public.whatsapp_config
  DROP CONSTRAINT IF EXISTS whatsapp_config_account_id_key;

CREATE UNIQUE INDEX IF NOT EXISTS whatsapp_config_one_primary_per_account
  ON public.whatsapp_config(account_id)
  WHERE is_primary = TRUE;

CREATE UNIQUE INDEX IF NOT EXISTS whatsapp_config_session_storage_key_key
  ON public.whatsapp_config(session_storage_key);

CREATE INDEX IF NOT EXISTS whatsapp_config_account_provider_idx
  ON public.whatsapp_config(account_id, provider, created_at);

ALTER TABLE public.conversations
  ADD COLUMN IF NOT EXISTS whatsapp_config_id UUID
  REFERENCES public.whatsapp_config(id) ON DELETE SET NULL;

UPDATE public.conversations AS conversation
SET whatsapp_config_id = config.id
FROM public.whatsapp_config AS config
WHERE config.account_id = conversation.account_id
  AND config.is_primary = TRUE
  AND conversation.whatsapp_config_id IS NULL;

DROP INDEX IF EXISTS public.conversations_account_contact_key;
CREATE UNIQUE INDEX IF NOT EXISTS conversations_account_channel_contact_key
  ON public.conversations(account_id, whatsapp_config_id, contact_id)
  NULLS NOT DISTINCT;

CREATE INDEX IF NOT EXISTS conversations_whatsapp_config_idx
  ON public.conversations(whatsapp_config_id, last_message_at DESC);

ALTER TABLE public.deals
  ADD COLUMN IF NOT EXISTS whatsapp_config_id UUID
  REFERENCES public.whatsapp_config(id) ON DELETE SET NULL;

UPDATE public.deals AS deal
SET whatsapp_config_id = conversation.whatsapp_config_id
FROM public.conversations AS conversation
WHERE conversation.id = deal.conversation_id
  AND deal.whatsapp_config_id IS NULL;

ALTER TABLE public.lead_intake_queue
  ADD COLUMN IF NOT EXISTS whatsapp_config_id UUID
  REFERENCES public.whatsapp_config(id) ON DELETE SET NULL;

UPDATE public.lead_intake_queue AS intake
SET whatsapp_config_id = conversation.whatsapp_config_id
FROM public.conversations AS conversation
WHERE conversation.id = intake.conversation_id
  AND intake.whatsapp_config_id IS NULL;

DROP INDEX IF EXISTS public.idx_lead_intake_pending_contact;
CREATE UNIQUE INDEX IF NOT EXISTS idx_lead_intake_pending_channel_contact
  ON public.lead_intake_queue(account_id, whatsapp_config_id, contact_id)
  NULLS NOT DISTINCT
  WHERE status = 'pending';

ALTER TABLE public.mirror_outbound_jobs
  ADD COLUMN IF NOT EXISTS whatsapp_config_id UUID
  REFERENCES public.whatsapp_config(id) ON DELETE SET NULL;

UPDATE public.mirror_outbound_jobs AS job
SET whatsapp_config_id = conversation.whatsapp_config_id
FROM public.conversations AS conversation
WHERE conversation.id = job.conversation_id
  AND job.whatsapp_config_id IS NULL;

CREATE INDEX IF NOT EXISTS mirror_outbound_jobs_channel_pending_idx
  ON public.mirror_outbound_jobs(whatsapp_config_id, status, created_at)
  WHERE status IN ('queued', 'processing');

CREATE OR REPLACE FUNCTION public.enforce_whatsapp_connection_limit()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_limit INTEGER;
  v_current INTEGER;
BEGIN
  SELECT max_whatsapp_connections
  INTO v_limit
  FROM public.accounts
  WHERE id = NEW.account_id
  FOR UPDATE;

  IF v_limit IS NULL THEN
    RAISE EXCEPTION 'account not found';
  END IF;

  SELECT COUNT(*)
  INTO v_current
  FROM public.whatsapp_config
  WHERE account_id = NEW.account_id;

  IF v_current >= v_limit THEN
    RAISE EXCEPTION 'whatsapp connection limit reached (% of %)', v_current, v_limit
      USING ERRCODE = 'P0001';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_enforce_whatsapp_connection_limit
  ON public.whatsapp_config;
CREATE TRIGGER trg_enforce_whatsapp_connection_limit
BEFORE INSERT ON public.whatsapp_config
FOR EACH ROW EXECUTE FUNCTION public.enforce_whatsapp_connection_limit();

CREATE OR REPLACE FUNCTION public.promote_whatsapp_primary_after_delete()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF OLD.is_primary THEN
    UPDATE public.whatsapp_config
    SET is_primary = TRUE, updated_at = NOW()
    WHERE id = (
      SELECT id
      FROM public.whatsapp_config
      WHERE account_id = OLD.account_id
      ORDER BY created_at ASC, id ASC
      LIMIT 1
    );
  END IF;
  RETURN OLD;
END;
$$;

DROP TRIGGER IF EXISTS trg_promote_whatsapp_primary_after_delete
  ON public.whatsapp_config;
CREATE TRIGGER trg_promote_whatsapp_primary_after_delete
AFTER DELETE ON public.whatsapp_config
FOR EACH ROW EXECUTE FUNCTION public.promote_whatsapp_primary_after_delete();

-- Global-administrator workspaces are the internal homologation environment.
UPDATE public.accounts AS account
SET max_whatsapp_connections = GREATEST(account.max_whatsapp_connections, 10)
WHERE EXISTS (
  SELECT 1
  FROM public.profiles AS profile
  JOIN public.platform_admins AS platform_admin
    ON platform_admin.user_id = profile.user_id
   AND platform_admin.is_active = TRUE
  WHERE profile.account_id = account.id
);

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

  IF p_whatsapp_config_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.whatsapp_config
    WHERE id = p_whatsapp_config_id AND account_id = p_account_id
  ) THEN
    RAISE EXCEPTION 'invalid whatsapp connection';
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

  SELECT COUNT(*) INTO v_pipeline_count
  FROM public.pipelines
  WHERE account_id = p_account_id AND is_active = TRUE;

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
    'reason', CASE WHEN v_pipeline_count = 0 THEN 'no_pipeline' ELSE 'connection_not_routed' END
  );
END;
$$;

-- Backwards-compatible wrapper for providers deployed before this migration.
CREATE OR REPLACE FUNCTION public.process_first_inbound_lead(
  p_account_id UUID,
  p_contact_id UUID,
  p_conversation_id UUID,
  p_message_text TEXT,
  p_owner_user_id UUID
)
RETURNS JSONB
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT public.process_first_inbound_lead(
    p_account_id,
    p_contact_id,
    p_conversation_id,
    p_message_text,
    p_owner_user_id,
    (
      SELECT whatsapp_config_id
      FROM public.conversations
      WHERE id = p_conversation_id AND account_id = p_account_id
    )
  );
$$;

CREATE OR REPLACE FUNCTION public.classify_lead_intake(
  p_queue_id UUID,
  p_pipeline_id UUID,
  p_user_id UUID
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_queue public.lead_intake_queue%ROWTYPE;
  v_stage_id UUID;
  v_name TEXT;
  v_deal_id UUID;
BEGIN
  SELECT * INTO v_queue
  FROM public.lead_intake_queue
  WHERE id = p_queue_id
  FOR UPDATE;

  IF NOT FOUND THEN RAISE EXCEPTION 'lead intake not found'; END IF;
  IF v_queue.status = 'classified' THEN RETURN v_queue.created_deal_id; END IF;
  IF v_queue.status <> 'pending' THEN RAISE EXCEPTION 'lead intake is not pending'; END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.profiles
    WHERE user_id = p_user_id AND account_id = v_queue.account_id
  ) THEN
    RAISE EXCEPTION 'forbidden';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.pipelines
    WHERE id = p_pipeline_id AND account_id = v_queue.account_id AND is_active = TRUE
  ) THEN
    RAISE EXCEPTION 'invalid pipeline';
  END IF;

  SELECT intake_stage_id INTO v_stage_id
  FROM public.pipelines WHERE id = p_pipeline_id;

  IF v_stage_id IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.pipeline_stages
    WHERE id = v_stage_id AND pipeline_id = p_pipeline_id
  ) THEN
    SELECT id INTO v_stage_id
    FROM public.pipeline_stages
    WHERE pipeline_id = p_pipeline_id
    ORDER BY
      CASE WHEN LOWER(TRIM(name)) = 'novo lead' THEN 0 ELSE 1 END,
      position,
      created_at
    LIMIT 1;
  END IF;
  IF v_stage_id IS NULL THEN RAISE EXCEPTION 'pipeline has no stage'; END IF;

  SELECT COALESCE(NULLIF(TRIM(name), ''), phone, 'Novo lead')
  INTO v_name FROM public.contacts WHERE id = v_queue.contact_id;

  SELECT id INTO v_deal_id
  FROM public.deals
  WHERE account_id = v_queue.account_id
    AND contact_id = v_queue.contact_id
    AND whatsapp_config_id IS NOT DISTINCT FROM v_queue.whatsapp_config_id
    AND status = 'open'
  ORDER BY created_at DESC LIMIT 1;

  IF v_deal_id IS NULL THEN
    INSERT INTO public.deals (
      user_id, account_id, pipeline_id, stage_id, contact_id,
      conversation_id, whatsapp_config_id, title, value, currency, status
    ) VALUES (
      p_user_id, v_queue.account_id, p_pipeline_id, v_stage_id, v_queue.contact_id,
      v_queue.conversation_id, v_queue.whatsapp_config_id, v_name, 0, 'BRL', 'open'
    ) RETURNING id INTO v_deal_id;
  END IF;

  UPDATE public.lead_intake_queue
  SET status = 'classified',
      classified_pipeline_id = p_pipeline_id,
      created_deal_id = v_deal_id,
      classified_by_user_id = p_user_id,
      classified_at = NOW(),
      updated_at = NOW()
  WHERE id = p_queue_id;

  RETURN v_deal_id;
END;
$$;

ALTER FUNCTION public.process_first_inbound_lead(UUID, UUID, UUID, TEXT, UUID, UUID)
  OWNER TO postgres;
ALTER FUNCTION public.process_first_inbound_lead(UUID, UUID, UUID, TEXT, UUID)
  OWNER TO postgres;
ALTER FUNCTION public.classify_lead_intake(UUID, UUID, UUID)
  OWNER TO postgres;
ALTER FUNCTION public.enforce_whatsapp_connection_limit()
  OWNER TO postgres;
ALTER FUNCTION public.promote_whatsapp_primary_after_delete()
  OWNER TO postgres;

REVOKE ALL ON FUNCTION public.process_first_inbound_lead(UUID, UUID, UUID, TEXT, UUID, UUID) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.process_first_inbound_lead(UUID, UUID, UUID, TEXT, UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.process_first_inbound_lead(UUID, UUID, UUID, TEXT, UUID, UUID) TO service_role;
GRANT EXECUTE ON FUNCTION public.process_first_inbound_lead(UUID, UUID, UUID, TEXT, UUID) TO service_role;

COMMENT ON COLUMN public.accounts.max_whatsapp_connections IS
  'Total WhatsApp connection capacity included in this account. Base plan starts with one.';
COMMENT ON COLUMN public.whatsapp_config.default_pipeline_id IS
  'Pipeline that automatically receives new contacts arriving through this WhatsApp connection.';
COMMENT ON COLUMN public.whatsapp_config.session_storage_key IS
  'Stable filesystem key used by the persistent Mirror worker. Never expose credentials stored under it.';
