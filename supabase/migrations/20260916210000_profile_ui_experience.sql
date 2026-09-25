-- DOMINA Nova: per-user presentation preference.
--
-- This is intentionally independent from light/dark mode and from account
-- permissions. Existing users stay on the classic interface until they opt in.

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS ui_experience TEXT
    NOT NULL
    DEFAULT 'classic';

ALTER TABLE public.profiles
  DROP CONSTRAINT IF EXISTS profiles_ui_experience_check;

ALTER TABLE public.profiles
  ADD CONSTRAINT profiles_ui_experience_check
  CHECK (ui_experience IN ('classic', 'nova'));

COMMENT ON COLUMN public.profiles.ui_experience IS
  'Visual presentation preference: classic or nova. Independent from light/dark mode.';

-- Existing profile RLS permits account-member reads but only self-service
-- updates, so no broader write policy is introduced for this preference.
