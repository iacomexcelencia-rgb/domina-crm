-- DOMINA Advanced / Part 2: managed AI safety and accounting foundation.
--
-- Additive and fail-closed:
--   * every account starts with managed AI and every autonomous action off;
--   * no balance means no provider call can be reserved;
--   * reservations are atomic and idempotent per account/request;
--   * the DOMINA provider key remains server-only (it is never stored here);
--   * BYOK ai_configs remain unchanged for temporary compatibility.

CREATE TABLE IF NOT EXISTS public.ai_account_policies (
  account_id UUID PRIMARY KEY REFERENCES public.accounts(id) ON DELETE CASCADE,
  managed_ai_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  monthly_included_credits BIGINT NOT NULL DEFAULT 0,
  spend_alert_percent SMALLINT NOT NULL DEFAULT 80,
  allow_fill_empty_fields BOOLEAN NOT NULL DEFAULT FALSE,
  allow_create_tasks BOOLEAN NOT NULL DEFAULT FALSE,
  allow_update_score BOOLEAN NOT NULL DEFAULT FALSE,
  allow_assign_responsible BOOLEAN NOT NULL DEFAULT FALSE,
  updated_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (monthly_included_credits >= 0),
  CHECK (spend_alert_percent BETWEEN 1 AND 100)
);

CREATE TABLE IF NOT EXISTS public.ai_credit_rates (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  provider TEXT NOT NULL DEFAULT 'openai',
  model_pattern TEXT NOT NULL,
  input_credits_per_million NUMERIC(18, 6) NOT NULL,
  output_credits_per_million NUMERIC(18, 6) NOT NULL,
  audio_credits_per_minute NUMERIC(18, 6) NOT NULL DEFAULT 0,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  effective_from TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  effective_until TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (provider = 'openai'),
  CHECK (BTRIM(model_pattern) <> ''),
  CHECK (input_credits_per_million >= 0),
  CHECK (output_credits_per_million >= 0),
  CHECK (audio_credits_per_minute >= 0),
  CHECK (effective_until IS NULL OR effective_until > effective_from)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_ai_credit_rates_active_pattern
  ON public.ai_credit_rates(provider, model_pattern)
  WHERE is_active = TRUE AND effective_until IS NULL;

CREATE TABLE IF NOT EXISTS public.ai_credit_balances (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  period_start DATE NOT NULL,
  period_end DATE NOT NULL,
  included_credits BIGINT NOT NULL DEFAULT 0,
  purchased_credits BIGINT NOT NULL DEFAULT 0,
  reserved_credits BIGINT NOT NULL DEFAULT 0,
  consumed_credits BIGINT NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (account_id, period_start),
  CHECK (period_end > period_start),
  CHECK (included_credits >= 0),
  CHECK (purchased_credits >= 0),
  CHECK (reserved_credits >= 0),
  CHECK (consumed_credits >= 0),
  CHECK (reserved_credits + consumed_credits <= included_credits + purchased_credits)
);

CREATE INDEX IF NOT EXISTS idx_ai_credit_balances_account_period
  ON public.ai_credit_balances(account_id, period_start DESC);

CREATE TABLE IF NOT EXISTS public.ai_usage_ledger (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  balance_id UUID NOT NULL REFERENCES public.ai_credit_balances(id) ON DELETE RESTRICT,
  conversation_id UUID REFERENCES public.conversations(id) ON DELETE SET NULL,
  background_job_id UUID REFERENCES public.background_jobs(id) ON DELETE SET NULL,
  request_key TEXT NOT NULL,
  purpose TEXT NOT NULL,
  provider TEXT NOT NULL DEFAULT 'openai',
  model TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'reserved'
    CHECK (status IN ('reserved', 'processing', 'succeeded', 'failed', 'canceled')),
  reserved_credits BIGINT NOT NULL,
  charged_credits BIGINT NOT NULL DEFAULT 0,
  input_tokens BIGINT NOT NULL DEFAULT 0,
  output_tokens BIGINT NOT NULL DEFAULT 0,
  audio_seconds NUMERIC(18, 3) NOT NULL DEFAULT 0,
  error_code TEXT,
  metadata JSONB NOT NULL DEFAULT '{}'::JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  finalized_at TIMESTAMPTZ,
  UNIQUE (account_id, request_key),
  CHECK (BTRIM(request_key) <> ''),
  CHECK (BTRIM(purpose) <> ''),
  CHECK (provider = 'openai'),
  CHECK (BTRIM(model) <> ''),
  CHECK (reserved_credits > 0),
  CHECK (charged_credits >= 0 AND charged_credits <= reserved_credits),
  CHECK (input_tokens >= 0 AND output_tokens >= 0 AND audio_seconds >= 0),
  CHECK (jsonb_typeof(metadata) = 'object')
);

CREATE INDEX IF NOT EXISTS idx_ai_usage_ledger_account_created
  ON public.ai_usage_ledger(account_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_ai_usage_ledger_status
  ON public.ai_usage_ledger(status, created_at)
  WHERE status IN ('reserved', 'processing');

CREATE TABLE IF NOT EXISTS public.ai_action_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  usage_id UUID REFERENCES public.ai_usage_ledger(id) ON DELETE SET NULL,
  conversation_id UUID REFERENCES public.conversations(id) ON DELETE SET NULL,
  actor_user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  action_key TEXT NOT NULL,
  execution_mode TEXT NOT NULL CHECK (execution_mode IN ('suggested', 'confirmed', 'automatic')),
  target_type TEXT,
  target_id UUID,
  previous_value JSONB,
  new_value JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (BTRIM(action_key) <> '')
);

CREATE INDEX IF NOT EXISTS idx_ai_action_events_account_created
  ON public.ai_action_events(account_id, created_at DESC);

ALTER TABLE public.conversations
  ADD COLUMN IF NOT EXISTS ai_disabled BOOLEAN NOT NULL DEFAULT FALSE;

-- Existing accounts, including Base accounts, are explicitly fail-closed.
INSERT INTO public.ai_account_policies (account_id)
SELECT id FROM public.accounts
ON CONFLICT (account_id) DO NOTHING;

DROP TRIGGER IF EXISTS set_updated_at ON public.ai_account_policies;
CREATE TRIGGER set_updated_at
  BEFORE UPDATE ON public.ai_account_policies
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

DROP TRIGGER IF EXISTS set_updated_at ON public.ai_credit_balances;
CREATE TRIGGER set_updated_at
  BEFORE UPDATE ON public.ai_credit_balances
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

ALTER TABLE public.ai_account_policies ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_credit_rates ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_credit_balances ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_usage_ledger ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_action_events ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.ai_account_policies FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.ai_credit_rates FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.ai_credit_balances FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.ai_usage_ledger FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.ai_action_events FROM PUBLIC, anon, authenticated;

GRANT SELECT ON public.ai_account_policies TO authenticated;
GRANT SELECT ON public.ai_credit_balances TO authenticated;
GRANT SELECT ON public.ai_usage_ledger TO authenticated;
GRANT SELECT ON public.ai_action_events TO authenticated;
GRANT ALL ON public.ai_account_policies TO service_role;
GRANT ALL ON public.ai_credit_rates TO service_role;
GRANT ALL ON public.ai_credit_balances TO service_role;
GRANT ALL ON public.ai_usage_ledger TO service_role;
GRANT ALL ON public.ai_action_events TO service_role;

CREATE POLICY ai_account_policies_select ON public.ai_account_policies FOR SELECT
  USING (public.is_account_member(account_id));
CREATE POLICY ai_credit_balances_select ON public.ai_credit_balances FOR SELECT
  USING (public.is_account_member(account_id));
CREATE POLICY ai_usage_ledger_select ON public.ai_usage_ledger FOR SELECT
  USING (public.is_account_member(account_id));
CREATE POLICY ai_action_events_select ON public.ai_action_events FOR SELECT
  USING (public.is_account_member(account_id));

CREATE OR REPLACE FUNCTION public.reserve_ai_credits(
  target_account_id UUID,
  target_request_key TEXT,
  target_purpose TEXT,
  target_model TEXT,
  target_reserved_credits BIGINT,
  target_conversation_id UUID DEFAULT NULL,
  target_background_job_id UUID DEFAULT NULL,
  target_metadata JSONB DEFAULT '{}'::JSONB
) RETURNS public.ai_usage_ledger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_policy public.ai_account_policies%ROWTYPE;
  v_balance public.ai_credit_balances%ROWTYPE;
  v_usage public.ai_usage_ledger%ROWTYPE;
  v_period_start DATE := (date_trunc('month', NOW() AT TIME ZONE 'UTC'))::DATE;
  v_period_end DATE := (date_trunc('month', NOW() AT TIME ZONE 'UTC') + INTERVAL '1 month')::DATE;
BEGIN
  IF target_reserved_credits <= 0 THEN
    RAISE EXCEPTION 'AI credit reservation must be positive' USING ERRCODE = '22023';
  END IF;
  IF BTRIM(COALESCE(target_request_key, '')) = '' OR BTRIM(COALESCE(target_purpose, '')) = '' THEN
    RAISE EXCEPTION 'AI request key and purpose are required' USING ERRCODE = '22023';
  END IF;
  IF jsonb_typeof(COALESCE(target_metadata, '{}'::JSONB)) <> 'object' THEN
    RAISE EXCEPTION 'AI metadata must be an object' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_usage
  FROM public.ai_usage_ledger
  WHERE account_id = target_account_id AND request_key = target_request_key;
  IF FOUND THEN
    RETURN v_usage;
  END IF;

  IF NOT public.account_has_feature(target_account_id, 'crm_ai') THEN
    RAISE EXCEPTION 'Managed AI is not enabled for this account' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_policy
  FROM public.ai_account_policies
  WHERE account_id = target_account_id
  FOR UPDATE;
  IF NOT FOUND OR v_policy.managed_ai_enabled IS NOT TRUE THEN
    RAISE EXCEPTION 'Managed AI policy is disabled' USING ERRCODE = '42501';
  END IF;

  IF target_conversation_id IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.conversations c
    WHERE c.id = target_conversation_id
      AND (c.account_id <> target_account_id OR c.ai_disabled = TRUE)
  ) THEN
    RAISE EXCEPTION 'AI is disabled for this conversation' USING ERRCODE = '42501';
  END IF;

  INSERT INTO public.ai_credit_balances (
    account_id, period_start, period_end, included_credits
  ) VALUES (
    target_account_id, v_period_start, v_period_end, v_policy.monthly_included_credits
  ) ON CONFLICT (account_id, period_start) DO NOTHING;

  SELECT * INTO v_balance
  FROM public.ai_credit_balances
  WHERE account_id = target_account_id AND period_start = v_period_start
  FOR UPDATE;

  IF v_balance.included_credits + v_balance.purchased_credits
       - v_balance.reserved_credits - v_balance.consumed_credits
       < target_reserved_credits THEN
    RAISE EXCEPTION 'Insufficient AI credits' USING ERRCODE = 'P0001';
  END IF;

  UPDATE public.ai_credit_balances
  SET reserved_credits = reserved_credits + target_reserved_credits
  WHERE id = v_balance.id;

  INSERT INTO public.ai_usage_ledger (
    account_id, balance_id, conversation_id, background_job_id,
    request_key, purpose, model, reserved_credits, metadata
  ) VALUES (
    target_account_id, v_balance.id, target_conversation_id,
    target_background_job_id, target_request_key, target_purpose,
    target_model, target_reserved_credits, COALESCE(target_metadata, '{}'::JSONB)
  ) RETURNING * INTO v_usage;

  RETURN v_usage;
EXCEPTION
  WHEN unique_violation THEN
    SELECT * INTO v_usage
    FROM public.ai_usage_ledger
    WHERE account_id = target_account_id AND request_key = target_request_key;
    IF FOUND THEN RETURN v_usage; END IF;
    RAISE;
END;
$$;

CREATE OR REPLACE FUNCTION public.finalize_ai_usage(
  target_usage_id UUID,
  target_status TEXT,
  target_charged_credits BIGINT DEFAULT 0,
  target_input_tokens BIGINT DEFAULT 0,
  target_output_tokens BIGINT DEFAULT 0,
  target_audio_seconds NUMERIC DEFAULT 0,
  target_error_code TEXT DEFAULT NULL,
  target_metadata JSONB DEFAULT '{}'::JSONB
) RETURNS public.ai_usage_ledger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_usage public.ai_usage_ledger%ROWTYPE;
BEGIN
  IF target_status NOT IN ('succeeded', 'failed', 'canceled') THEN
    RAISE EXCEPTION 'Invalid AI usage final status' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_usage
  FROM public.ai_usage_ledger
  WHERE id = target_usage_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'AI usage reservation not found' USING ERRCODE = 'P0002';
  END IF;
  IF v_usage.status NOT IN ('reserved', 'processing') THEN
    RETURN v_usage;
  END IF;
  IF target_charged_credits < 0 OR target_charged_credits > v_usage.reserved_credits THEN
    RAISE EXCEPTION 'AI charge exceeds reservation' USING ERRCODE = '23514';
  END IF;

  UPDATE public.ai_credit_balances
  SET
    reserved_credits = reserved_credits - v_usage.reserved_credits,
    consumed_credits = consumed_credits + target_charged_credits
  WHERE id = v_usage.balance_id;

  UPDATE public.ai_usage_ledger
  SET
    status = target_status,
    charged_credits = target_charged_credits,
    input_tokens = GREATEST(target_input_tokens, 0),
    output_tokens = GREATEST(target_output_tokens, 0),
    audio_seconds = GREATEST(target_audio_seconds, 0),
    error_code = NULLIF(BTRIM(target_error_code), ''),
    metadata = v_usage.metadata || COALESCE(target_metadata, '{}'::JSONB),
    finalized_at = NOW()
  WHERE id = target_usage_id
  RETURNING * INTO v_usage;

  RETURN v_usage;
END;
$$;

CREATE OR REPLACE FUNCTION public.claim_ai_usage_execution(
  target_usage_id UUID
) RETURNS BOOLEAN
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  WITH claimed AS (
    UPDATE public.ai_usage_ledger
    SET status = 'processing'
    WHERE id = target_usage_id
      AND status = 'reserved'
    RETURNING 1
  )
  SELECT EXISTS (SELECT 1 FROM claimed);
$$;

ALTER FUNCTION public.reserve_ai_credits(UUID, TEXT, TEXT, TEXT, BIGINT, UUID, UUID, JSONB)
  OWNER TO postgres;
ALTER FUNCTION public.finalize_ai_usage(UUID, TEXT, BIGINT, BIGINT, BIGINT, NUMERIC, TEXT, JSONB)
  OWNER TO postgres;
ALTER FUNCTION public.claim_ai_usage_execution(UUID) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.reserve_ai_credits(UUID, TEXT, TEXT, TEXT, BIGINT, UUID, UUID, JSONB)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.finalize_ai_usage(UUID, TEXT, BIGINT, BIGINT, BIGINT, NUMERIC, TEXT, JSONB)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.claim_ai_usage_execution(UUID)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reserve_ai_credits(UUID, TEXT, TEXT, TEXT, BIGINT, UUID, UUID, JSONB)
  TO service_role;
GRANT EXECUTE ON FUNCTION public.finalize_ai_usage(UUID, TEXT, BIGINT, BIGINT, BIGINT, NUMERIC, TEXT, JSONB)
  TO service_role;
GRANT EXECUTE ON FUNCTION public.claim_ai_usage_execution(UUID)
  TO service_role;

COMMENT ON TABLE public.ai_account_policies IS
  'Fail-closed managed AI and autonomy policy per account. All autonomous actions default off.';
COMMENT ON TABLE public.ai_credit_balances IS
  'Monthly included and purchased AI credits with atomic reserved/consumed counters.';
COMMENT ON TABLE public.ai_usage_ledger IS
  'Auditable managed AI request ledger. A successful reservation must exist before a provider call.';
COMMENT ON TABLE public.ai_action_events IS
  'Append-only audit trail for suggested, confirmed, and automatic CRM actions produced by AI.';
