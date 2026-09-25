-- New DOMINA accounts require a paid subscription. Existing temporary access
-- periods are preserved until their current end date.

ALTER TABLE public.accounts
  ALTER COLUMN billing_status SET DEFAULT 'expired',
  ALTER COLUMN plan_code SET DEFAULT 'complete',
  ALTER COLUMN trial_started_at DROP DEFAULT,
  ALTER COLUMN trial_started_at DROP NOT NULL,
  ALTER COLUMN trial_ends_at DROP DEFAULT,
  ALTER COLUMN trial_ends_at DROP NOT NULL;

-- New accounts no longer receive the former complimentary Radar balance.
DROP TRIGGER IF EXISTS trg_grant_initial_radar_trial ON public.accounts;

COMMENT ON COLUMN public.accounts.billing_status IS
  'New accounts default to expired and are unlocked after payment confirmation.';
