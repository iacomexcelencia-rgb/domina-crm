-- ============================================================
-- Billing, free trial, and platform superadmins
-- ============================================================

ALTER TABLE accounts
  ADD COLUMN IF NOT EXISTS billing_status TEXT NOT NULL DEFAULT 'trialing',
  ADD COLUMN IF NOT EXISTS trial_started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  ADD COLUMN IF NOT EXISTS trial_ends_at TIMESTAMPTZ NOT NULL DEFAULT (NOW() + INTERVAL '30 days'),
  ADD COLUMN IF NOT EXISTS billing_period TEXT,
  ADD COLUMN IF NOT EXISTS subscription_started_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS subscription_ends_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS manual_billing_note TEXT,
  ADD COLUMN IF NOT EXISTS billing_updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'accounts_billing_status_check'
  ) THEN
    ALTER TABLE accounts
      ADD CONSTRAINT accounts_billing_status_check
      CHECK (billing_status IN ('trialing', 'active', 'past_due', 'expired', 'canceled', 'lifetime'));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'accounts_billing_period_check'
  ) THEN
    ALTER TABLE accounts
      ADD CONSTRAINT accounts_billing_period_check
      CHECK (billing_period IS NULL OR billing_period IN ('monthly', 'annual'));
  END IF;
END $$;

UPDATE accounts
SET
  billing_status = COALESCE(billing_status, 'trialing'),
  trial_started_at = COALESCE(trial_started_at, created_at, NOW()),
  trial_ends_at = COALESCE(trial_ends_at, COALESCE(created_at, NOW()) + INTERVAL '30 days'),
  billing_updated_at = COALESCE(billing_updated_at, NOW());

CREATE INDEX IF NOT EXISTS idx_accounts_billing_status_trial
  ON accounts(billing_status, trial_ends_at);

CREATE INDEX IF NOT EXISTS idx_accounts_billing_status_subscription
  ON accounts(billing_status, subscription_ends_at);

CREATE TABLE IF NOT EXISTS platform_admins (
  user_id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  email TEXT NOT NULL UNIQUE,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL
);

ALTER TABLE platform_admins ENABLE ROW LEVEL SECURITY;
GRANT SELECT ON platform_admins TO authenticated;
GRANT ALL ON platform_admins TO service_role;

CREATE TABLE IF NOT EXISTS billing_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  actor_user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  event_type TEXT NOT NULL DEFAULT 'manual_update',
  previous_status TEXT,
  new_status TEXT NOT NULL,
  previous_period TEXT,
  new_period TEXT,
  previous_subscription_ends_at TIMESTAMPTZ,
  new_subscription_ends_at TIMESTAMPTZ,
  note TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE billing_events ENABLE ROW LEVEL SECURITY;
GRANT SELECT ON billing_events TO authenticated;
GRANT ALL ON billing_events TO service_role;

CREATE INDEX IF NOT EXISTS idx_billing_events_account_created
  ON billing_events(account_id, created_at DESC);

CREATE OR REPLACE FUNCTION public.is_platform_admin()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM platform_admins pa
    WHERE pa.user_id = auth.uid()
      AND pa.is_active = TRUE
  );
$$;

ALTER FUNCTION public.is_platform_admin() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.is_platform_admin() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_platform_admin() TO authenticated, service_role;

DROP POLICY IF EXISTS platform_admins_select_self ON platform_admins;
CREATE POLICY platform_admins_select_self ON platform_admins
  FOR SELECT
  TO authenticated
  USING (user_id = auth.uid());

DROP POLICY IF EXISTS billing_events_select_platform_admin ON billing_events;
CREATE POLICY billing_events_select_platform_admin ON billing_events
  FOR SELECT
  TO authenticated
  USING (public.is_platform_admin());

DROP POLICY IF EXISTS billing_events_select_account_admin ON billing_events;
CREATE POLICY billing_events_select_account_admin ON billing_events
  FOR SELECT
  TO authenticated
  USING (is_account_member(account_id, 'admin'));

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
    OLD.billing_updated_at IS DISTINCT FROM NEW.billing_updated_at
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

DROP TRIGGER IF EXISTS protect_account_billing_columns ON accounts;
CREATE TRIGGER protect_account_billing_columns
  BEFORE UPDATE ON accounts
  FOR EACH ROW
  EXECUTE FUNCTION public.protect_account_billing_columns();

-- Keep the existing signup trigger. The account insert in that trigger
-- now receives trial defaults directly from the accounts columns above.
