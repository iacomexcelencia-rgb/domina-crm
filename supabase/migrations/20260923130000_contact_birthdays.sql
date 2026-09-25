-- Store birthdays as day/month plus an optional year. The year is optional
-- because many contact lists only know the recurring anniversary date.
ALTER TABLE public.contacts
  ADD COLUMN IF NOT EXISTS birthday_day SMALLINT,
  ADD COLUMN IF NOT EXISTS birthday_month SMALLINT,
  ADD COLUMN IF NOT EXISTS birthday_year SMALLINT;

DO $$
BEGIN
  ALTER TABLE public.contacts
    ADD CONSTRAINT contacts_birthday_day_month_together
    CHECK ((birthday_day IS NULL) = (birthday_month IS NULL));
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
  ALTER TABLE public.contacts
    ADD CONSTRAINT contacts_birthday_valid_month
    CHECK (birthday_month IS NULL OR birthday_month BETWEEN 1 AND 12);
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
  ALTER TABLE public.contacts
    ADD CONSTRAINT contacts_birthday_valid_day
    CHECK (
      birthday_day IS NULL
      OR birthday_day BETWEEN 1 AND CASE birthday_month
        WHEN 2 THEN 29
        WHEN 4 THEN 30
        WHEN 6 THEN 30
        WHEN 9 THEN 30
        WHEN 11 THEN 30
        ELSE 31
      END
    );
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
  ALTER TABLE public.contacts
    ADD CONSTRAINT contacts_birthday_valid_year
    CHECK (birthday_year IS NULL OR birthday_year BETWEEN 1900 AND 2100);
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
  ALTER TABLE public.contacts
    ADD CONSTRAINT contacts_birthday_valid_leap_day
    CHECK (
      birthday_year IS NULL
      OR birthday_month IS DISTINCT FROM 2
      OR birthday_day IS DISTINCT FROM 29
      OR (
        birthday_year % 400 = 0
        OR (birthday_year % 4 = 0 AND birthday_year % 100 <> 0)
      )
    );
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

CREATE INDEX IF NOT EXISTS idx_contacts_account_birthday
  ON public.contacts (account_id, birthday_month, birthday_day)
  WHERE birthday_day IS NOT NULL AND birthday_month IS NOT NULL;

COMMENT ON COLUMN public.contacts.birthday_day IS
  'Day of the recurring birthday. Set together with birthday_month.';
COMMENT ON COLUMN public.contacts.birthday_month IS
  'Month of the recurring birthday. Set together with birthday_day.';
COMMENT ON COLUMN public.contacts.birthday_year IS
  'Optional birth year. Null when only day and month are known.';
