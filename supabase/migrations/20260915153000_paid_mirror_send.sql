-- Paid DOMINA plan: text send through the multi-session DOMINA Mirror worker.
-- Advanced modules remain restricted to platform_admins in the application.

CREATE TABLE IF NOT EXISTS public.mirror_outbound_jobs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  conversation_id UUID NOT NULL REFERENCES public.conversations(id) ON DELETE CASCADE,
  message_id UUID NOT NULL UNIQUE REFERENCES public.messages(id) ON DELETE CASCADE,
  contact_id UUID NOT NULL REFERENCES public.contacts(id) ON DELETE CASCADE,
  recipient_phone TEXT NOT NULL,
  content_text TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'queued'
    CHECK (status IN ('queued', 'processing', 'sent', 'failed')),
  attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  provider_message_id TEXT,
  last_error TEXT,
  claimed_at TIMESTAMPTZ,
  completed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_mirror_outbound_jobs_pending
  ON public.mirror_outbound_jobs(status, created_at)
  WHERE status IN ('queued', 'processing');

CREATE INDEX IF NOT EXISTS idx_mirror_outbound_jobs_account_created
  ON public.mirror_outbound_jobs(account_id, created_at DESC);

ALTER TABLE public.mirror_outbound_jobs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.mirror_outbound_jobs FROM anon, authenticated;
GRANT ALL ON TABLE public.mirror_outbound_jobs TO service_role;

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
      mirror_send_enabled = (p_plan_code = 'complete')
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

ALTER FUNCTION public.activate_domina_subscription(UUID, TEXT, TEXT, TEXT, TEXT)
  OWNER TO postgres;
REVOKE ALL ON FUNCTION public.activate_domina_subscription(UUID, TEXT, TEXT, TEXT, TEXT)
  FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.activate_domina_subscription(UUID, TEXT, TEXT, TEXT, TEXT)
  TO service_role;

-- Existing active customers on the current plan and accounts containing an
-- active global administrator receive the same entitlement immediately.
UPDATE public.accounts AS account
SET mirror_send_enabled = (
  (account.billing_status = 'active' AND account.plan_code = 'complete')
  OR EXISTS (
    SELECT 1
    FROM public.profiles AS profile
    JOIN public.platform_admins AS platform_admin
      ON platform_admin.user_id = profile.user_id
     AND platform_admin.is_active = TRUE
    WHERE profile.account_id = account.id
  )
),
billing_updated_at = NOW()
WHERE account.mirror_send_enabled IS DISTINCT FROM (
  (account.billing_status = 'active' AND account.plan_code = 'complete')
  OR EXISTS (
    SELECT 1
    FROM public.profiles AS profile
    JOIN public.platform_admins AS platform_admin
      ON platform_admin.user_id = profile.user_id
     AND platform_admin.is_active = TRUE
    WHERE profile.account_id = account.id
  )
);

COMMENT ON TABLE public.mirror_outbound_jobs IS
  'Durable per-account text-send queue consumed by the multi-session DOMINA Mirror worker.';
COMMENT ON COLUMN public.accounts.mirror_send_enabled IS
  'Allows text send through DOMINA Mirror for the active paid plan or a platform-admin account.';
