-- Shared lead notes and scheduled follow-ups.
--
-- Notes continue to live in contact_notes so Inbox, Contacts and Pipelines
-- show one history. Deals cache only the latest note for an efficient Kanban
-- query; database triggers keep that cache consistent.

ALTER TABLE public.deals
  ADD COLUMN IF NOT EXISTS latest_note_text TEXT,
  ADD COLUMN IF NOT EXISTS latest_note_at TIMESTAMPTZ;

-- Financial values are deliberately separated from the operational deal row.
-- Agents need access to deals to move cards and add notes, but must not receive
-- commercial values in PostgREST responses. Only admins/owners can read or
-- write this one-to-one table.
CREATE TABLE IF NOT EXISTS public.deal_financials (
  deal_id UUID PRIMARY KEY REFERENCES public.deals(id) ON DELETE CASCADE,
  account_id UUID NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  value NUMERIC(12,2) NOT NULL DEFAULT 0,
  currency TEXT NOT NULL DEFAULT 'BRL',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO public.deal_financials (deal_id, account_id, value, currency)
SELECT id, account_id, COALESCE(value, 0), COALESCE(currency, 'BRL')
FROM public.deals
ON CONFLICT (deal_id) DO NOTHING;

-- The old columns remain for compatibility with existing integrations, but
-- never contain a confidential amount after this migration.
UPDATE public.deals SET value = 0 WHERE value IS DISTINCT FROM 0;

CREATE OR REPLACE FUNCTION public.mask_deal_operational_value()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  NEW.value := 0;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS mask_deal_operational_value ON public.deals;
CREATE TRIGGER mask_deal_operational_value
BEFORE INSERT OR UPDATE OF value ON public.deals
FOR EACH ROW EXECUTE FUNCTION public.mask_deal_operational_value();

CREATE INDEX IF NOT EXISTS deal_financials_account_idx
  ON public.deal_financials(account_id);

ALTER TABLE public.deal_financials ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS deal_financials_select ON public.deal_financials;
CREATE POLICY deal_financials_select
  ON public.deal_financials
  FOR SELECT
  USING (public.is_account_member(account_id, 'admin'));

DROP POLICY IF EXISTS deal_financials_insert ON public.deal_financials;
CREATE POLICY deal_financials_insert
  ON public.deal_financials
  FOR INSERT
  WITH CHECK (public.is_account_member(account_id, 'admin'));

DROP POLICY IF EXISTS deal_financials_update ON public.deal_financials;
CREATE POLICY deal_financials_update
  ON public.deal_financials
  FOR UPDATE
  USING (public.is_account_member(account_id, 'admin'))
  WITH CHECK (public.is_account_member(account_id, 'admin'));

DROP POLICY IF EXISTS deal_financials_delete ON public.deal_financials;
CREATE POLICY deal_financials_delete
  ON public.deal_financials
  FOR DELETE
  USING (public.is_account_member(account_id, 'admin'));

DROP TRIGGER IF EXISTS set_updated_at ON public.deal_financials;
CREATE TRIGGER set_updated_at
BEFORE UPDATE ON public.deal_financials
FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

GRANT SELECT, INSERT, UPDATE, DELETE ON public.deal_financials TO authenticated;

CREATE INDEX IF NOT EXISTS deals_pipeline_latest_note_idx
  ON public.deals(pipeline_id, latest_note_at DESC);

CREATE OR REPLACE FUNCTION public.refresh_deal_latest_contact_note(
  p_account_id UUID,
  p_contact_id UUID
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_note_text TEXT;
  v_note_at TIMESTAMPTZ;
BEGIN
  SELECT note.note_text, note.created_at
  INTO v_note_text, v_note_at
  FROM public.contact_notes AS note
  WHERE note.account_id = p_account_id
    AND note.contact_id = p_contact_id
  ORDER BY note.created_at DESC, note.id DESC
  LIMIT 1;

  UPDATE public.deals
  SET latest_note_text = v_note_text,
      latest_note_at = v_note_at
  WHERE account_id = p_account_id
    AND contact_id = p_contact_id;
END;
$$;

REVOKE ALL ON FUNCTION public.refresh_deal_latest_contact_note(UUID, UUID)
  FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.sync_deal_latest_contact_note()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    PERFORM public.refresh_deal_latest_contact_note(
      OLD.account_id,
      OLD.contact_id
    );
    RETURN OLD;
  END IF;

  IF TG_OP = 'UPDATE'
     AND (OLD.account_id, OLD.contact_id) IS DISTINCT FROM
         (NEW.account_id, NEW.contact_id) THEN
    PERFORM public.refresh_deal_latest_contact_note(
      OLD.account_id,
      OLD.contact_id
    );
  END IF;

  PERFORM public.refresh_deal_latest_contact_note(
    NEW.account_id,
    NEW.contact_id
  );

  RETURN NEW;
END;
$$;

-- Preserve observations entered through the previous deal field by moving
-- them into the shared contact history once.
INSERT INTO public.contact_notes (
  contact_id,
  account_id,
  user_id,
  note_text,
  created_at
)
SELECT
  deal.contact_id,
  deal.account_id,
  deal.user_id,
  '[Observação anterior - ' || deal.title || E']\n' || BTRIM(deal.notes),
  COALESCE(deal.updated_at, deal.created_at, NOW())
FROM public.deals AS deal
WHERE deal.contact_id IS NOT NULL
  AND NULLIF(BTRIM(deal.notes), '') IS NOT NULL
  AND NOT EXISTS (
    SELECT 1
    FROM public.contact_notes AS note
    WHERE note.account_id = deal.account_id
      AND note.contact_id = deal.contact_id
      AND note.note_text =
        '[Observação anterior - ' || deal.title || E']\n' || BTRIM(deal.notes)
  );

DROP TRIGGER IF EXISTS sync_deal_latest_contact_note
  ON public.contact_notes;
CREATE TRIGGER sync_deal_latest_contact_note
AFTER INSERT OR UPDATE OR DELETE ON public.contact_notes
FOR EACH ROW EXECUTE FUNCTION public.sync_deal_latest_contact_note();

WITH latest_notes AS (
  SELECT DISTINCT ON (account_id, contact_id)
    account_id,
    contact_id,
    note_text,
    created_at
  FROM public.contact_notes
  ORDER BY account_id, contact_id, created_at DESC, id DESC
)
UPDATE public.deals AS deal
SET latest_note_text = latest.note_text,
    latest_note_at = latest.created_at
FROM latest_notes AS latest
WHERE deal.account_id = latest.account_id
  AND deal.contact_id = latest.contact_id;

CREATE TABLE IF NOT EXISTS public.contact_appointments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  contact_id UUID NOT NULL REFERENCES public.contacts(id) ON DELETE CASCADE,
  deal_id UUID REFERENCES public.deals(id) ON DELETE SET NULL,
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL DEFAULT 'call'
    CHECK (kind IN ('call', 'meeting', 'follow_up', 'other')),
  title TEXT NOT NULL,
  scheduled_at TIMESTAMPTZ NOT NULL,
  timezone TEXT NOT NULL DEFAULT 'America/Fortaleza',
  details TEXT,
  status TEXT NOT NULL DEFAULT 'scheduled'
    CHECK (status IN ('scheduled', 'completed', 'cancelled')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS contact_appointments_contact_schedule_idx
  ON public.contact_appointments(contact_id, scheduled_at DESC);
CREATE INDEX IF NOT EXISTS contact_appointments_account_schedule_idx
  ON public.contact_appointments(account_id, status, scheduled_at);
CREATE INDEX IF NOT EXISTS contact_appointments_deal_idx
  ON public.contact_appointments(deal_id);

ALTER TABLE public.contact_appointments ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS contact_appointments_select
  ON public.contact_appointments;
CREATE POLICY contact_appointments_select
  ON public.contact_appointments
  FOR SELECT
  USING (public.is_account_member(account_id));

DROP POLICY IF EXISTS contact_appointments_insert
  ON public.contact_appointments;
CREATE POLICY contact_appointments_insert
  ON public.contact_appointments
  FOR INSERT
  WITH CHECK (public.is_account_member(account_id, 'agent'));

DROP POLICY IF EXISTS contact_appointments_update
  ON public.contact_appointments;
CREATE POLICY contact_appointments_update
  ON public.contact_appointments
  FOR UPDATE
  USING (public.is_account_member(account_id, 'agent'))
  WITH CHECK (public.is_account_member(account_id, 'agent'));

DROP POLICY IF EXISTS contact_appointments_delete
  ON public.contact_appointments;
CREATE POLICY contact_appointments_delete
  ON public.contact_appointments
  FOR DELETE
  USING (public.is_account_member(account_id, 'agent'));

DROP TRIGGER IF EXISTS set_updated_at ON public.contact_appointments;
CREATE TRIGGER set_updated_at
BEFORE UPDATE ON public.contact_appointments
FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

CREATE OR REPLACE FUNCTION public.validate_contact_appointment_links()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM public.contacts AS contact
    WHERE contact.id = NEW.contact_id
      AND contact.account_id = NEW.account_id
  ) THEN
    RAISE EXCEPTION 'contact does not belong to appointment account';
  END IF;

  IF NEW.deal_id IS NOT NULL AND NOT EXISTS (
    SELECT 1
    FROM public.deals AS deal
    WHERE deal.id = NEW.deal_id
      AND deal.account_id = NEW.account_id
      AND deal.contact_id = NEW.contact_id
  ) THEN
    RAISE EXCEPTION 'deal does not belong to appointment contact';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS validate_contact_appointment_links
  ON public.contact_appointments;
CREATE TRIGGER validate_contact_appointment_links
BEFORE INSERT OR UPDATE ON public.contact_appointments
FOR EACH ROW EXECUTE FUNCTION public.validate_contact_appointment_links();

CREATE OR REPLACE FUNCTION public.add_appointment_note()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_kind_label TEXT;
  v_local_time TIMESTAMP;
BEGIN
  v_kind_label := CASE NEW.kind
    WHEN 'call' THEN 'Ligação'
    WHEN 'meeting' THEN 'Reunião'
    WHEN 'follow_up' THEN 'Retorno'
    ELSE 'Outro compromisso'
  END;
  v_local_time := NEW.scheduled_at AT TIME ZONE NEW.timezone;

  INSERT INTO public.contact_notes (
    contact_id,
    account_id,
    user_id,
    note_text
  )
  VALUES (
    NEW.contact_id,
    NEW.account_id,
    NEW.user_id,
    '[Agendamento] ' || v_kind_label || ': ' || NEW.title ||
      ' em ' || TO_CHAR(v_local_time, 'DD/MM/YYYY') ||
      ' às ' || TO_CHAR(v_local_time, 'HH24:MI') ||
      CASE
        WHEN NULLIF(BTRIM(NEW.details), '') IS NOT NULL
          THEN E'\n' || BTRIM(NEW.details)
        ELSE ''
      END
  );

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS add_appointment_note
  ON public.contact_appointments;
CREATE TRIGGER add_appointment_note
AFTER INSERT ON public.contact_appointments
FOR EACH ROW EXECUTE FUNCTION public.add_appointment_note();

GRANT SELECT, INSERT, UPDATE, DELETE
  ON public.contact_appointments TO authenticated;

NOTIFY pgrst, 'reload schema';
