-- DOMINA Advanced / Part 2: audited platform controls for managed AI.

CREATE TABLE IF NOT EXISTS public.ai_policy_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  actor_user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  previous_value JSONB NOT NULL,
  new_value JSONB NOT NULL,
  reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (jsonb_typeof(previous_value) = 'object'),
  CHECK (jsonb_typeof(new_value) = 'object')
);

CREATE TABLE IF NOT EXISTS public.ai_credit_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  balance_id UUID NOT NULL REFERENCES public.ai_credit_balances(id) ON DELETE RESTRICT,
  actor_user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  event_type TEXT NOT NULL CHECK (event_type IN ('package_credit', 'manual_adjustment')),
  credit_delta BIGINT NOT NULL CHECK (credit_delta <> 0),
  reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_ai_policy_events_account_created
  ON public.ai_policy_events(account_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_ai_credit_events_account_created
  ON public.ai_credit_events(account_id, created_at DESC);

ALTER TABLE public.ai_policy_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_credit_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.ai_policy_events FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.ai_credit_events FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.ai_policy_events TO authenticated;
GRANT SELECT ON public.ai_credit_events TO authenticated;
GRANT ALL ON public.ai_policy_events TO service_role;
GRANT ALL ON public.ai_credit_events TO service_role;

CREATE POLICY ai_policy_events_select ON public.ai_policy_events FOR SELECT
  USING (public.is_account_member(account_id));
CREATE POLICY ai_credit_events_select ON public.ai_credit_events FOR SELECT
  USING (public.is_account_member(account_id));

CREATE OR REPLACE FUNCTION public.set_account_ai_policy(
  target_account_id UUID,
  target_managed_ai_enabled BOOLEAN,
  target_monthly_included_credits BIGINT,
  target_spend_alert_percent SMALLINT,
  target_allow_fill_empty_fields BOOLEAN,
  target_allow_create_tasks BOOLEAN,
  target_allow_update_score BOOLEAN,
  target_allow_assign_responsible BOOLEAN,
  actor_user_id UUID DEFAULT NULL,
  change_reason TEXT DEFAULT NULL
) RETURNS public.ai_account_policies
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_previous JSONB;
  v_policy public.ai_account_policies%ROWTYPE;
BEGIN
  IF target_monthly_included_credits < 0 THEN
    RAISE EXCEPTION 'Monthly AI credits cannot be negative' USING ERRCODE = '22023';
  END IF;
  IF target_spend_alert_percent < 1 OR target_spend_alert_percent > 100 THEN
    RAISE EXCEPTION 'AI spend alert percent must be between 1 and 100' USING ERRCODE = '22023';
  END IF;
  IF target_managed_ai_enabled AND NOT public.account_has_feature(target_account_id, 'crm_ai') THEN
    RAISE EXCEPTION 'crm_ai must be active before managed AI can be enabled' USING ERRCODE = '42501';
  END IF;

  SELECT to_jsonb(p) - 'account_id' - 'created_at' - 'updated_at'
    INTO v_previous
  FROM public.ai_account_policies p
  WHERE p.account_id = target_account_id;

  INSERT INTO public.ai_account_policies (
    account_id, managed_ai_enabled, monthly_included_credits,
    spend_alert_percent, allow_fill_empty_fields, allow_create_tasks,
    allow_update_score, allow_assign_responsible, updated_by
  ) VALUES (
    target_account_id, target_managed_ai_enabled, target_monthly_included_credits,
    target_spend_alert_percent, target_allow_fill_empty_fields,
    target_allow_create_tasks, target_allow_update_score,
    target_allow_assign_responsible, actor_user_id
  )
  ON CONFLICT (account_id) DO UPDATE SET
    managed_ai_enabled = EXCLUDED.managed_ai_enabled,
    monthly_included_credits = EXCLUDED.monthly_included_credits,
    spend_alert_percent = EXCLUDED.spend_alert_percent,
    allow_fill_empty_fields = EXCLUDED.allow_fill_empty_fields,
    allow_create_tasks = EXCLUDED.allow_create_tasks,
    allow_update_score = EXCLUDED.allow_update_score,
    allow_assign_responsible = EXCLUDED.allow_assign_responsible,
    updated_by = EXCLUDED.updated_by
  RETURNING * INTO v_policy;

  INSERT INTO public.ai_policy_events (
    account_id, actor_user_id, previous_value, new_value, reason
  ) VALUES (
    target_account_id,
    actor_user_id,
    COALESCE(v_previous, '{}'::JSONB),
    to_jsonb(v_policy) - 'account_id' - 'created_at' - 'updated_at',
    NULLIF(BTRIM(change_reason), '')
  );

  RETURN v_policy;
END;
$$;

CREATE OR REPLACE FUNCTION public.grant_ai_credit_package(
  target_account_id UUID,
  target_credits BIGINT,
  actor_user_id UUID DEFAULT NULL,
  change_reason TEXT DEFAULT NULL
) RETURNS public.ai_credit_balances
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_policy public.ai_account_policies%ROWTYPE;
  v_balance public.ai_credit_balances%ROWTYPE;
  v_period_start DATE := (date_trunc('month', NOW() AT TIME ZONE 'UTC'))::DATE;
  v_period_end DATE := (date_trunc('month', NOW() AT TIME ZONE 'UTC') + INTERVAL '1 month')::DATE;
BEGIN
  IF target_credits <= 0 THEN
    RAISE EXCEPTION 'AI credit package must be positive' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_policy
  FROM public.ai_account_policies
  WHERE account_id = target_account_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'AI policy does not exist for account' USING ERRCODE = 'P0002';
  END IF;

  INSERT INTO public.ai_credit_balances (
    account_id, period_start, period_end, included_credits
  ) VALUES (
    target_account_id, v_period_start, v_period_end, v_policy.monthly_included_credits
  ) ON CONFLICT (account_id, period_start) DO NOTHING;

  UPDATE public.ai_credit_balances
  SET purchased_credits = purchased_credits + target_credits
  WHERE account_id = target_account_id AND period_start = v_period_start
  RETURNING * INTO v_balance;

  INSERT INTO public.ai_credit_events (
    account_id, balance_id, actor_user_id, event_type, credit_delta, reason
  ) VALUES (
    target_account_id, v_balance.id, actor_user_id, 'package_credit',
    target_credits, NULLIF(BTRIM(change_reason), '')
  );

  RETURN v_balance;
END;
$$;

ALTER FUNCTION public.set_account_ai_policy(UUID, BOOLEAN, BIGINT, SMALLINT, BOOLEAN, BOOLEAN, BOOLEAN, BOOLEAN, UUID, TEXT)
  OWNER TO postgres;
ALTER FUNCTION public.grant_ai_credit_package(UUID, BIGINT, UUID, TEXT)
  OWNER TO postgres;
REVOKE ALL ON FUNCTION public.set_account_ai_policy(UUID, BOOLEAN, BIGINT, SMALLINT, BOOLEAN, BOOLEAN, BOOLEAN, BOOLEAN, UUID, TEXT)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.grant_ai_credit_package(UUID, BIGINT, UUID, TEXT)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.set_account_ai_policy(UUID, BOOLEAN, BIGINT, SMALLINT, BOOLEAN, BOOLEAN, BOOLEAN, BOOLEAN, UUID, TEXT)
  TO service_role;
GRANT EXECUTE ON FUNCTION public.grant_ai_credit_package(UUID, BIGINT, UUID, TEXT)
  TO service_role;

COMMENT ON TABLE public.ai_policy_events IS
  'Append-only platform audit of every managed-AI and autonomy policy change.';
COMMENT ON TABLE public.ai_credit_events IS
  'Append-only audit of extra AI credit packages and future manual adjustments.';
