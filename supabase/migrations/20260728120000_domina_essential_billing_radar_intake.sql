-- DOMINA Essencial: billing provider metadata, Radar credit ledger,
-- controlled Mirror send beta, member cap and automatic lead intake.
-- All account-facing feature flags default to false so existing accounts
-- keep their current behavior until explicitly enabled.

ALTER TABLE public.accounts
  ADD COLUMN IF NOT EXISTS plan_code TEXT NOT NULL DEFAULT 'trial',
  ADD COLUMN IF NOT EXISTS billing_provider TEXT,
  ADD COLUMN IF NOT EXISTS billing_provider_customer_id TEXT,
  ADD COLUMN IF NOT EXISTS billing_provider_subscription_id TEXT,
  ADD COLUMN IF NOT EXISTS billing_cycle_started_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS billing_cycle_ends_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS max_members SMALLINT NOT NULL DEFAULT 3,
  ADD COLUMN IF NOT EXISTS essential_billing_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS radar_credits_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS lead_intake_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS mirror_send_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS mirror_send_beta_enabled BOOLEAN NOT NULL DEFAULT FALSE;

ALTER TABLE public.accounts
  ALTER COLUMN trial_ends_at SET DEFAULT (NOW() + INTERVAL '14 days');

DO $$
BEGIN
  ALTER TABLE public.accounts
    ADD CONSTRAINT accounts_plan_code_check
    CHECK (plan_code IN ('trial', 'essential', 'complete', 'lifetime'));
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
  ALTER TABLE public.accounts
    ADD CONSTRAINT accounts_max_members_check
    CHECK (max_members BETWEEN 1 AND 100);
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

CREATE INDEX IF NOT EXISTS idx_accounts_billing_provider_customer
  ON public.accounts (billing_provider, billing_provider_customer_id);

CREATE TABLE IF NOT EXISTS public.billing_orders (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  kind TEXT NOT NULL CHECK (kind IN ('subscription', 'radar_package')),
  product_code TEXT NOT NULL
    CHECK (product_code IN ('essential', 'complete', 'radar_100', 'radar_300', 'radar_1000')),
  amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
  currency TEXT NOT NULL DEFAULT 'BRL',
  radar_credits INTEGER NOT NULL DEFAULT 0 CHECK (radar_credits >= 0),
  billing_type TEXT NOT NULL CHECK (billing_type IN ('PIX', 'BOLETO', 'CREDIT_CARD')),
  provider TEXT NOT NULL DEFAULT 'asaas',
  provider_customer_id TEXT,
  provider_subscription_id TEXT,
  provider_payment_id TEXT,
  provider_invoice_url TEXT,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN (
      'pending', 'awaiting_payment', 'paid', 'past_due',
      'canceled', 'refunded', 'failed'
    )),
  idempotency_key TEXT NOT NULL,
  provider_payload JSONB NOT NULL DEFAULT '{}'::JSONB,
  paid_at TIMESTAMPTZ,
  canceled_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (account_id, idempotency_key),
  UNIQUE (provider, provider_payment_id)
);

CREATE INDEX IF NOT EXISTS idx_billing_orders_account_status
  ON public.billing_orders (account_id, status, created_at DESC);

CREATE TABLE IF NOT EXISTS public.billing_webhook_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  provider TEXT NOT NULL DEFAULT 'asaas',
  provider_event_id TEXT NOT NULL,
  event_type TEXT NOT NULL,
  provider_payment_id TEXT,
  billing_order_id UUID REFERENCES public.billing_orders(id) ON DELETE SET NULL,
  payload JSONB NOT NULL,
  processing_status TEXT NOT NULL DEFAULT 'pending'
    CHECK (processing_status IN ('pending', 'processing', 'processed', 'ignored', 'failed')),
  processing_error TEXT,
  received_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  processed_at TIMESTAMPTZ,
  UNIQUE (provider, provider_event_id)
);

CREATE TABLE IF NOT EXISTS public.radar_credit_buckets (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  source_type TEXT NOT NULL
    CHECK (source_type IN ('trial', 'monthly', 'package', 'adjustment')),
  credits_granted INTEGER NOT NULL CHECK (credits_granted > 0),
  credits_remaining INTEGER NOT NULL CHECK (credits_remaining >= 0),
  granted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ,
  reference_key TEXT NOT NULL,
  metadata JSONB NOT NULL DEFAULT '{}'::JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (account_id, reference_key),
  CHECK (credits_remaining <= credits_granted)
);

CREATE INDEX IF NOT EXISTS idx_radar_credit_buckets_fifo
  ON public.radar_credit_buckets (account_id, expires_at NULLS LAST, granted_at, id)
  WHERE credits_remaining > 0;

CREATE TABLE IF NOT EXISTS public.radar_credit_ledger (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  bucket_id UUID REFERENCES public.radar_credit_buckets(id) ON DELETE SET NULL,
  event_type TEXT NOT NULL
    CHECK (event_type IN ('grant', 'reserve', 'consume', 'release', 'expire', 'refund', 'adjustment')),
  credit_delta INTEGER NOT NULL,
  balance_after INTEGER NOT NULL CHECK (balance_after >= 0),
  reference_key TEXT NOT NULL,
  metadata JSONB NOT NULL DEFAULT '{}'::JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (account_id, reference_key)
);

CREATE INDEX IF NOT EXISTS idx_radar_credit_ledger_account
  ON public.radar_credit_ledger (account_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.radar_credit_reservations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  run_id UUID REFERENCES public.radar_discovery_runs(id) ON DELETE SET NULL,
  requested_credits INTEGER NOT NULL CHECK (requested_credits > 0),
  reserved_credits INTEGER NOT NULL CHECK (reserved_credits >= 0),
  consumed_credits INTEGER NOT NULL DEFAULT 0 CHECK (consumed_credits >= 0),
  status TEXT NOT NULL DEFAULT 'reserved'
    CHECK (status IN ('reserved', 'finalized', 'released', 'expired')),
  idempotency_key TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL DEFAULT (NOW() + INTERVAL '15 minutes'),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  finalized_at TIMESTAMPTZ,
  UNIQUE (account_id, idempotency_key),
  CHECK (consumed_credits <= reserved_credits)
);

CREATE TABLE IF NOT EXISTS public.radar_credit_reservation_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  reservation_id UUID NOT NULL REFERENCES public.radar_credit_reservations(id) ON DELETE CASCADE,
  bucket_id UUID NOT NULL REFERENCES public.radar_credit_buckets(id) ON DELETE RESTRICT,
  reserved_credits INTEGER NOT NULL CHECK (reserved_credits > 0),
  consumed_credits INTEGER NOT NULL DEFAULT 0 CHECK (consumed_credits >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (reservation_id, bucket_id),
  CHECK (consumed_credits <= reserved_credits)
);

CREATE OR REPLACE FUNCTION public.radar_credit_balance(p_account_id UUID)
RETURNS INTEGER
LANGUAGE SQL
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT COALESCE(SUM(credits_remaining), 0)::INTEGER
  FROM public.radar_credit_buckets
  WHERE account_id = p_account_id
    AND credits_remaining > 0
    AND (expires_at IS NULL OR expires_at > NOW());
$$;

CREATE OR REPLACE FUNCTION public.grant_radar_credits(
  p_account_id UUID,
  p_source_type TEXT,
  p_credits INTEGER,
  p_reference_key TEXT,
  p_expires_at TIMESTAMPTZ DEFAULT NULL,
  p_metadata JSONB DEFAULT '{}'::JSONB
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_bucket_id UUID;
  v_balance INTEGER;
BEGIN
  IF p_credits <= 0 THEN
    RAISE EXCEPTION 'credit quantity must be positive';
  END IF;

  INSERT INTO public.radar_credit_buckets (
    account_id, source_type, credits_granted, credits_remaining,
    reference_key, expires_at, metadata
  ) VALUES (
    p_account_id, p_source_type, p_credits, p_credits,
    p_reference_key, p_expires_at, COALESCE(p_metadata, '{}'::JSONB)
  )
  ON CONFLICT (account_id, reference_key) DO NOTHING
  RETURNING id INTO v_bucket_id;

  IF v_bucket_id IS NULL THEN
    SELECT id INTO v_bucket_id
    FROM public.radar_credit_buckets
    WHERE account_id = p_account_id AND reference_key = p_reference_key;
    RETURN v_bucket_id;
  END IF;

  v_balance := public.radar_credit_balance(p_account_id);
  INSERT INTO public.radar_credit_ledger (
    account_id, bucket_id, event_type, credit_delta, balance_after,
    reference_key, metadata
  ) VALUES (
    p_account_id, v_bucket_id, 'grant', p_credits, v_balance,
    'grant:' || p_reference_key, COALESCE(p_metadata, '{}'::JSONB)
  );
  RETURN v_bucket_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.reserve_radar_credits(
  p_account_id UUID,
  p_requested INTEGER,
  p_idempotency_key TEXT
)
RETURNS TABLE (reservation_id UUID, reserved_credits INTEGER)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_reservation_id UUID;
  v_available INTEGER;
  v_take INTEGER;
  v_remaining INTEGER;
  v_bucket RECORD;
BEGIN
  IF p_requested <= 0 THEN
    RAISE EXCEPTION 'requested credits must be positive';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended(p_account_id::TEXT, 0));

  SELECT id, r.reserved_credits
  INTO v_reservation_id, v_available
  FROM public.radar_credit_reservations r
  WHERE r.account_id = p_account_id AND r.idempotency_key = p_idempotency_key;

  IF v_reservation_id IS NOT NULL THEN
    RETURN QUERY SELECT v_reservation_id, v_available;
    RETURN;
  END IF;

  v_available := LEAST(p_requested, public.radar_credit_balance(p_account_id));
  IF v_available <= 0 THEN
    RAISE EXCEPTION 'insufficient_radar_credits';
  END IF;

  INSERT INTO public.radar_credit_reservations (
    account_id, requested_credits, reserved_credits, idempotency_key
  ) VALUES (
    p_account_id, p_requested, v_available, p_idempotency_key
  ) RETURNING id INTO v_reservation_id;

  v_remaining := v_available;
  FOR v_bucket IN
    SELECT id, credits_remaining
    FROM public.radar_credit_buckets
    WHERE account_id = p_account_id
      AND credits_remaining > 0
      AND (expires_at IS NULL OR expires_at > NOW())
    ORDER BY expires_at ASC NULLS LAST, granted_at ASC, id ASC
    FOR UPDATE
  LOOP
    EXIT WHEN v_remaining = 0;
    v_take := LEAST(v_remaining, v_bucket.credits_remaining);

    UPDATE public.radar_credit_buckets
    SET credits_remaining = credits_remaining - v_take
    WHERE id = v_bucket.id;

    INSERT INTO public.radar_credit_reservation_items (
      reservation_id, bucket_id, reserved_credits
    ) VALUES (v_reservation_id, v_bucket.id, v_take);

    v_remaining := v_remaining - v_take;
  END LOOP;

  INSERT INTO public.radar_credit_ledger (
    account_id, event_type, credit_delta, balance_after, reference_key, metadata
  ) VALUES (
    p_account_id, 'reserve', -v_available, public.radar_credit_balance(p_account_id),
    'reserve:' || p_idempotency_key,
    jsonb_build_object('reservation_id', v_reservation_id)
  );

  RETURN QUERY SELECT v_reservation_id, v_available;
END;
$$;

CREATE OR REPLACE FUNCTION public.finalize_radar_credit_reservation(
  p_reservation_id UUID,
  p_consumed INTEGER
)
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_reservation public.radar_credit_reservations%ROWTYPE;
  v_item RECORD;
  v_to_consume INTEGER;
  v_item_consumed INTEGER;
  v_release INTEGER;
  v_released_total INTEGER := 0;
BEGIN
  SELECT * INTO v_reservation
  FROM public.radar_credit_reservations
  WHERE id = p_reservation_id
  FOR UPDATE;

  IF NOT FOUND THEN RAISE EXCEPTION 'reservation not found'; END IF;
  IF v_reservation.status <> 'reserved' THEN RETURN v_reservation.consumed_credits; END IF;

  v_to_consume := GREATEST(0, LEAST(p_consumed, v_reservation.reserved_credits));

  FOR v_item IN
    SELECT * FROM public.radar_credit_reservation_items
    WHERE reservation_id = p_reservation_id
    ORDER BY created_at, id
    FOR UPDATE
  LOOP
    v_item_consumed := LEAST(v_to_consume, v_item.reserved_credits);
    v_release := v_item.reserved_credits - v_item_consumed;

    UPDATE public.radar_credit_reservation_items
    SET consumed_credits = v_item_consumed
    WHERE id = v_item.id;

    IF v_release > 0 THEN
      UPDATE public.radar_credit_buckets
      SET credits_remaining = credits_remaining + v_release
      WHERE id = v_item.bucket_id;
      v_released_total := v_released_total + v_release;
    END IF;

    v_to_consume := v_to_consume - v_item_consumed;
  END LOOP;

  UPDATE public.radar_credit_reservations
  SET consumed_credits = GREATEST(0, LEAST(p_consumed, reserved_credits)),
      status = 'finalized',
      finalized_at = NOW()
  WHERE id = p_reservation_id;

  INSERT INTO public.radar_credit_ledger (
    account_id, event_type, credit_delta, balance_after, reference_key, metadata
  ) VALUES (
    v_reservation.account_id, 'consume', 0,
    public.radar_credit_balance(v_reservation.account_id),
    'consume:' || p_reservation_id::TEXT,
    jsonb_build_object(
      'reservation_id', p_reservation_id,
      'consumed', GREATEST(0, LEAST(p_consumed, v_reservation.reserved_credits)),
      'released', v_released_total
    )
  );

  RETURN GREATEST(0, LEAST(p_consumed, v_reservation.reserved_credits));
END;
$$;

CREATE OR REPLACE FUNCTION public.reject_radar_ledger_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'radar credit ledger is immutable';
END;
$$;

DROP TRIGGER IF EXISTS trg_radar_credit_ledger_immutable ON public.radar_credit_ledger;
CREATE TRIGGER trg_radar_credit_ledger_immutable
BEFORE UPDATE OR DELETE ON public.radar_credit_ledger
FOR EACH ROW EXECUTE FUNCTION public.reject_radar_ledger_mutation();

ALTER TABLE public.pipelines
  ADD COLUMN IF NOT EXISTS is_active BOOLEAN NOT NULL DEFAULT TRUE,
  ADD COLUMN IF NOT EXISTS intake_stage_id UUID REFERENCES public.pipeline_stages(id) ON DELETE SET NULL;

CREATE TABLE IF NOT EXISTS public.lead_intake_queue (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  contact_id UUID NOT NULL REFERENCES public.contacts(id) ON DELETE CASCADE,
  conversation_id UUID REFERENCES public.conversations(id) ON DELETE SET NULL,
  latest_message_text TEXT,
  latest_message_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'classified', 'dismissed')),
  classified_pipeline_id UUID REFERENCES public.pipelines(id) ON DELETE SET NULL,
  created_deal_id UUID REFERENCES public.deals(id) ON DELETE SET NULL,
  classified_by_user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  classified_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_lead_intake_pending_contact
  ON public.lead_intake_queue (account_id, contact_id)
  WHERE status = 'pending';

CREATE INDEX IF NOT EXISTS idx_lead_intake_account_status
  ON public.lead_intake_queue (account_id, status, created_at);

CREATE OR REPLACE FUNCTION public.process_first_inbound_lead(
  p_account_id UUID,
  p_contact_id UUID,
  p_conversation_id UUID,
  p_message_text TEXT,
  p_owner_user_id UUID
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
BEGIN
  SELECT lead_intake_enabled INTO v_enabled
  FROM public.accounts WHERE id = p_account_id;
  IF NOT COALESCE(v_enabled, FALSE) THEN
    RETURN jsonb_build_object('action', 'disabled');
  END IF;

  PERFORM pg_advisory_xact_lock(
    hashtextextended(p_account_id::TEXT || ':' || p_contact_id::TEXT, 0)
  );

  SELECT id INTO v_open_deal
  FROM public.deals
  WHERE account_id = p_account_id
    AND contact_id = p_contact_id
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
    AND status IN ('won', 'lost');

  IF v_last_closed IS NOT NULL AND v_last_closed > NOW() - INTERVAL '30 days' THEN
    RETURN jsonb_build_object('action', 'recently_closed');
  END IF;

  SELECT COUNT(*)
  INTO v_pipeline_count
  FROM public.pipelines
  WHERE account_id = p_account_id AND is_active = TRUE;

  IF v_pipeline_count = 1 THEN
    SELECT id INTO v_pipeline_id
    FROM public.pipelines
    WHERE account_id = p_account_id AND is_active = TRUE
    LIMIT 1;

    SELECT intake_stage_id INTO v_stage_id
    FROM public.pipelines
    WHERE id = v_pipeline_id;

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
        conversation_id, title, value, currency, status
      ) VALUES (
        p_owner_user_id, p_account_id, v_pipeline_id, v_stage_id, p_contact_id,
        p_conversation_id, v_contact_name, 0, 'BRL', 'open'
      )
      RETURNING id INTO v_deal_id;

      RETURN jsonb_build_object('action', 'created', 'deal_id', v_deal_id);
    END IF;
  END IF;

  INSERT INTO public.lead_intake_queue (
    account_id, contact_id, conversation_id, latest_message_text, latest_message_at
  ) VALUES (
    p_account_id, p_contact_id, p_conversation_id, p_message_text, NOW()
  )
  ON CONFLICT (account_id, contact_id) WHERE status = 'pending'
  DO UPDATE SET
    conversation_id = COALESCE(EXCLUDED.conversation_id, public.lead_intake_queue.conversation_id),
    latest_message_text = EXCLUDED.latest_message_text,
    latest_message_at = EXCLUDED.latest_message_at,
    updated_at = NOW()
  RETURNING id INTO v_queue_id;

  RETURN jsonb_build_object(
    'action', 'queued',
    'queue_id', v_queue_id,
    'reason', CASE WHEN v_pipeline_count = 0 THEN 'no_pipeline' ELSE 'multiple_pipelines' END
  );
END;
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
    AND status = 'open'
  ORDER BY created_at DESC LIMIT 1;

  IF v_deal_id IS NULL THEN
    INSERT INTO public.deals (
      user_id, account_id, pipeline_id, stage_id, contact_id,
      conversation_id, title, value, currency, status
    ) VALUES (
      p_user_id, v_queue.account_id, p_pipeline_id, v_stage_id, v_queue.contact_id,
      v_queue.conversation_id, v_name, 0, 'BRL', 'open'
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

-- Existing accounts keep every rollout flag disabled. Only accounts created
-- after this migration receive the new defaults.
ALTER TABLE public.accounts
  ALTER COLUMN essential_billing_enabled SET DEFAULT TRUE,
  ALTER COLUMN radar_credits_enabled SET DEFAULT TRUE,
  ALTER COLUMN lead_intake_enabled SET DEFAULT TRUE;

CREATE OR REPLACE FUNCTION public.grant_initial_radar_trial()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  PERFORM public.grant_radar_credits(
    NEW.id,
    'trial',
    100,
    'trial:' || NEW.id::TEXT,
    COALESCE(NEW.trial_ends_at, NOW() + INTERVAL '14 days'),
    jsonb_build_object('plan', 'trial', 'one_time', TRUE)
  );
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_grant_initial_radar_trial ON public.accounts;
CREATE TRIGGER trg_grant_initial_radar_trial
AFTER INSERT ON public.accounts
FOR EACH ROW
WHEN (NEW.radar_credits_enabled = TRUE)
EXECUTE FUNCTION public.grant_initial_radar_trial();

CREATE OR REPLACE FUNCTION public.grant_monthly_radar_credits(
  p_account_id UUID,
  p_cycle_key TEXT,
  p_cycle_ends_at TIMESTAMPTZ
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_bucket RECORD;
  v_bucket_id UUID;
  v_balance INTEGER;
BEGIN
  IF p_cycle_key IS NULL OR BTRIM(p_cycle_key) = '' THEN
    RAISE EXCEPTION 'cycle key is required';
  END IF;
  IF p_cycle_ends_at IS NULL OR p_cycle_ends_at <= NOW() THEN
    RAISE EXCEPTION 'cycle end must be in the future';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended('radar-monthly:' || p_account_id::TEXT, 0));

  FOR v_bucket IN
    SELECT id, credits_remaining
    FROM public.radar_credit_buckets
    WHERE account_id = p_account_id
      AND source_type = 'monthly'
      AND credits_remaining > 0
    FOR UPDATE
  LOOP
    UPDATE public.radar_credit_buckets
    SET credits_remaining = 0
    WHERE id = v_bucket.id;

    v_balance := public.radar_credit_balance(p_account_id);
    INSERT INTO public.radar_credit_ledger (
      account_id, bucket_id, event_type, credit_delta, balance_after,
      reference_key, metadata
    ) VALUES (
      p_account_id, v_bucket.id, 'expire', -v_bucket.credits_remaining, v_balance,
      'expire:monthly:' || v_bucket.id::TEXT,
      jsonb_build_object('reason', 'monthly_cycle_replaced')
    )
    ON CONFLICT (account_id, reference_key) DO NOTHING;
  END LOOP;

  v_bucket_id := public.grant_radar_credits(
    p_account_id,
    'monthly',
    20,
    'monthly:' || p_cycle_key,
    p_cycle_ends_at,
    jsonb_build_object('cycle_key', p_cycle_key)
  );
  RETURN v_bucket_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.grant_radar_package_credits(
  p_account_id UUID,
  p_order_id UUID,
  p_credits INTEGER,
  p_idempotency_key TEXT
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF p_order_id IS NULL OR p_idempotency_key IS NULL OR BTRIM(p_idempotency_key) = '' THEN
    RAISE EXCEPTION 'order and idempotency key are required';
  END IF;

  RETURN public.grant_radar_credits(
    p_account_id,
    'package',
    p_credits,
    p_idempotency_key,
    NOW() + INTERVAL '12 months',
    jsonb_build_object('billing_order_id', p_order_id)
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.activate_domina_subscription(
  p_account_id UUID,
  p_plan_code TEXT,
  p_provider_customer_id TEXT,
  p_provider_subscription_id TEXT,
  p_cycle_key TEXT
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_bucket RECORD;
  v_cycle_started_at TIMESTAMPTZ := NOW();
  v_cycle_ends_at TIMESTAMPTZ := NOW() + INTERVAL '1 month';
  v_balance INTEGER;
BEGIN
  IF p_plan_code NOT IN ('essential', 'complete') THEN
    RAISE EXCEPTION 'invalid DOMINA subscription plan';
  END IF;
  IF p_cycle_key IS NULL OR BTRIM(p_cycle_key) = '' THEN
    RAISE EXCEPTION 'cycle key is required';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended('domina-subscription:' || p_account_id::TEXT, 0));

  UPDATE public.accounts
  SET billing_status = 'active',
      plan_code = p_plan_code,
      billing_provider = 'asaas',
      billing_provider_customer_id = p_provider_customer_id,
      billing_provider_subscription_id = p_provider_subscription_id,
      billing_period = 'monthly',
      billing_cycle_started_at = v_cycle_started_at,
      billing_cycle_ends_at = v_cycle_ends_at,
      subscription_started_at = COALESCE(subscription_started_at, v_cycle_started_at),
      subscription_ends_at = v_cycle_ends_at,
      billing_updated_at = NOW(),
      essential_billing_enabled = TRUE,
      radar_credits_enabled = TRUE,
      lead_intake_enabled = TRUE,
      mirror_send_enabled = CASE
        WHEN p_plan_code = 'complete' AND mirror_send_beta_enabled THEN TRUE
        ELSE FALSE
      END
  WHERE id = p_account_id;

  FOR v_bucket IN
    SELECT id, credits_remaining
    FROM public.radar_credit_buckets
    WHERE account_id = p_account_id
      AND source_type = 'trial'
      AND credits_remaining > 0
    FOR UPDATE
  LOOP
    UPDATE public.radar_credit_buckets
    SET credits_remaining = 0
    WHERE id = v_bucket.id;

    v_balance := public.radar_credit_balance(p_account_id);
    INSERT INTO public.radar_credit_ledger (
      account_id, bucket_id, event_type, credit_delta, balance_after,
      reference_key, metadata
    ) VALUES (
      p_account_id, v_bucket.id, 'expire', -v_bucket.credits_remaining, v_balance,
      'expire:trial:subscription:' || v_bucket.id::TEXT,
      jsonb_build_object('reason', 'paid_subscription_started')
    )
    ON CONFLICT (account_id, reference_key) DO NOTHING;
  END LOOP;

  PERFORM public.grant_monthly_radar_credits(
    p_account_id,
    p_cycle_key,
    v_cycle_ends_at
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.enforce_account_member_limit()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_max_members INTEGER;
  v_member_count INTEGER;
BEGIN
  IF TG_OP = 'UPDATE' AND OLD.account_id IS NOT DISTINCT FROM NEW.account_id THEN
    RETURN NEW;
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended('account-members:' || NEW.account_id::TEXT, 0));

  SELECT max_members INTO v_max_members
  FROM public.accounts
  WHERE id = NEW.account_id;

  SELECT COUNT(*) INTO v_member_count
  FROM public.profiles
  WHERE account_id = NEW.account_id
    AND (TG_OP = 'INSERT' OR user_id <> NEW.user_id);

  IF v_member_count >= COALESCE(v_max_members, 3) THEN
    RAISE EXCEPTION 'account_member_limit_reached'
      USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_enforce_account_member_limit ON public.profiles;
CREATE TRIGGER trg_enforce_account_member_limit
BEFORE INSERT OR UPDATE OF account_id ON public.profiles
FOR EACH ROW EXECUTE FUNCTION public.enforce_account_member_limit();

CREATE OR REPLACE FUNCTION public.protect_account_billing_columns()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_jwt_role TEXT;
BEGIN
  IF
    OLD.billing_status IS DISTINCT FROM NEW.billing_status OR
    OLD.billing_period IS DISTINCT FROM NEW.billing_period OR
    OLD.trial_started_at IS DISTINCT FROM NEW.trial_started_at OR
    OLD.trial_ends_at IS DISTINCT FROM NEW.trial_ends_at OR
    OLD.subscription_started_at IS DISTINCT FROM NEW.subscription_started_at OR
    OLD.subscription_ends_at IS DISTINCT FROM NEW.subscription_ends_at OR
    OLD.manual_billing_note IS DISTINCT FROM NEW.manual_billing_note OR
    OLD.billing_updated_at IS DISTINCT FROM NEW.billing_updated_at OR
    OLD.plan_code IS DISTINCT FROM NEW.plan_code OR
    OLD.billing_provider IS DISTINCT FROM NEW.billing_provider OR
    OLD.billing_provider_customer_id IS DISTINCT FROM NEW.billing_provider_customer_id OR
    OLD.billing_provider_subscription_id IS DISTINCT FROM NEW.billing_provider_subscription_id OR
    OLD.billing_cycle_started_at IS DISTINCT FROM NEW.billing_cycle_started_at OR
    OLD.billing_cycle_ends_at IS DISTINCT FROM NEW.billing_cycle_ends_at OR
    OLD.max_members IS DISTINCT FROM NEW.max_members OR
    OLD.essential_billing_enabled IS DISTINCT FROM NEW.essential_billing_enabled OR
    OLD.radar_credits_enabled IS DISTINCT FROM NEW.radar_credits_enabled OR
    OLD.lead_intake_enabled IS DISTINCT FROM NEW.lead_intake_enabled OR
    OLD.mirror_send_enabled IS DISTINCT FROM NEW.mirror_send_enabled OR
    OLD.mirror_send_beta_enabled IS DISTINCT FROM NEW.mirror_send_beta_enabled
  THEN
    v_jwt_role := current_setting('request.jwt.claim.role', TRUE);

    IF auth.uid() IS NOT NULL
      AND COALESCE(v_jwt_role, '') <> 'service_role'
      AND NOT public.is_platform_admin()
    THEN
      RAISE EXCEPTION 'Only platform administrators can change billing fields';
    END IF;

    NEW.billing_updated_at := NOW();
  END IF;

  RETURN NEW;
END;
$$;

ALTER FUNCTION public.protect_account_billing_columns() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.protect_account_billing_columns() FROM PUBLIC;

DROP TRIGGER IF EXISTS protect_account_billing_columns ON public.accounts;
CREATE TRIGGER protect_account_billing_columns
BEFORE UPDATE ON public.accounts
FOR EACH ROW EXECUTE FUNCTION public.protect_account_billing_columns();

ALTER TABLE public.billing_orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.billing_webhook_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.radar_credit_buckets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.radar_credit_ledger ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.radar_credit_reservations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.radar_credit_reservation_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.lead_intake_queue ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS billing_orders_account_read ON public.billing_orders;
CREATE POLICY billing_orders_account_read ON public.billing_orders
FOR SELECT USING (public.is_account_member(account_id));

DROP POLICY IF EXISTS radar_credit_buckets_account_read ON public.radar_credit_buckets;
CREATE POLICY radar_credit_buckets_account_read ON public.radar_credit_buckets
FOR SELECT USING (public.is_account_member(account_id));

DROP POLICY IF EXISTS radar_credit_ledger_account_read ON public.radar_credit_ledger;
CREATE POLICY radar_credit_ledger_account_read ON public.radar_credit_ledger
FOR SELECT USING (public.is_account_member(account_id));

DROP POLICY IF EXISTS radar_credit_reservations_account_read ON public.radar_credit_reservations;
CREATE POLICY radar_credit_reservations_account_read ON public.radar_credit_reservations
FOR SELECT USING (public.is_account_member(account_id));

DROP POLICY IF EXISTS lead_intake_queue_account_read ON public.lead_intake_queue;
CREATE POLICY lead_intake_queue_account_read ON public.lead_intake_queue
FOR SELECT USING (public.is_account_member(account_id));

REVOKE ALL ON FUNCTION public.grant_radar_credits(UUID, TEXT, INTEGER, TEXT, TIMESTAMPTZ, JSONB) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.reserve_radar_credits(UUID, INTEGER, TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.finalize_radar_credit_reservation(UUID, INTEGER) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.process_first_inbound_lead(UUID, UUID, UUID, TEXT, UUID) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.classify_lead_intake(UUID, UUID, UUID) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.grant_monthly_radar_credits(UUID, TEXT, TIMESTAMPTZ) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.grant_radar_package_credits(UUID, UUID, INTEGER, TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.activate_domina_subscription(UUID, TEXT, TEXT, TEXT, TEXT) FROM PUBLIC;

GRANT EXECUTE ON FUNCTION public.radar_credit_balance(UUID) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.grant_radar_credits(UUID, TEXT, INTEGER, TEXT, TIMESTAMPTZ, JSONB) TO service_role;
GRANT EXECUTE ON FUNCTION public.reserve_radar_credits(UUID, INTEGER, TEXT) TO service_role;
GRANT EXECUTE ON FUNCTION public.finalize_radar_credit_reservation(UUID, INTEGER) TO service_role;
GRANT EXECUTE ON FUNCTION public.process_first_inbound_lead(UUID, UUID, UUID, TEXT, UUID) TO service_role;
GRANT EXECUTE ON FUNCTION public.classify_lead_intake(UUID, UUID, UUID) TO service_role;
GRANT EXECUTE ON FUNCTION public.grant_monthly_radar_credits(UUID, TEXT, TIMESTAMPTZ) TO service_role;
GRANT EXECUTE ON FUNCTION public.grant_radar_package_credits(UUID, UUID, INTEGER, TEXT) TO service_role;
GRANT EXECUTE ON FUNCTION public.activate_domina_subscription(UUID, TEXT, TEXT, TEXT, TEXT) TO service_role;

COMMENT ON COLUMN public.accounts.lead_intake_enabled IS
  'Feature flag. Existing accounts remain unchanged until explicitly enabled.';
COMMENT ON COLUMN public.accounts.radar_credits_enabled IS
  'Feature flag. When false, Radar keeps the legacy unmetered behavior.';
COMMENT ON COLUMN public.accounts.mirror_send_beta_enabled IS
  'Allows controlled testing of Mirror send in an isolated worker.';
