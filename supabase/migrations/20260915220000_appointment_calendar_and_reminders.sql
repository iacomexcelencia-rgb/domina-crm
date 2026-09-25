-- Central calendar, appointment audit trail and in-app reminders.

ALTER TABLE public.contact_appointments REPLICA IDENTITY FULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime'
      AND schemaname = 'public'
      AND tablename = 'contact_appointments'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.contact_appointments;
  END IF;
END;
$$;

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

  IF NOT EXISTS (
    SELECT 1
    FROM public.profiles AS profile
    WHERE profile.user_id = NEW.user_id
      AND profile.account_id = NEW.account_id
  ) THEN
    RAISE EXCEPTION 'responsible user does not belong to appointment account';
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

CREATE OR REPLACE FUNCTION public.add_appointment_change_note()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_kind_label TEXT;
  v_note_prefix TEXT;
  v_local_time TIMESTAMP;
BEGIN
  IF NEW.status IS NOT DISTINCT FROM OLD.status
     AND NEW.scheduled_at IS NOT DISTINCT FROM OLD.scheduled_at
     AND NEW.kind IS NOT DISTINCT FROM OLD.kind
     AND NEW.title IS NOT DISTINCT FROM OLD.title
     AND NEW.details IS NOT DISTINCT FROM OLD.details THEN
    RETURN NEW;
  END IF;

  v_kind_label := CASE NEW.kind
    WHEN 'call' THEN 'Ligação'
    WHEN 'meeting' THEN 'Reunião'
    WHEN 'follow_up' THEN 'Retorno'
    ELSE 'Outro compromisso'
  END;
  v_local_time := NEW.scheduled_at AT TIME ZONE NEW.timezone;

  v_note_prefix := CASE
    WHEN NEW.status = 'completed' AND OLD.status IS DISTINCT FROM NEW.status
      THEN '[Agendamento concluído] '
    WHEN NEW.status = 'cancelled' AND OLD.status IS DISTINCT FROM NEW.status
      THEN '[Agendamento cancelado] '
    WHEN NEW.status = 'scheduled' AND OLD.status IS DISTINCT FROM NEW.status
      THEN '[Agendamento reaberto] '
    ELSE '[Agendamento reagendado] '
  END;

  INSERT INTO public.contact_notes (
    contact_id,
    account_id,
    user_id,
    note_text
  )
  VALUES (
    NEW.contact_id,
    NEW.account_id,
    COALESCE(auth.uid(), NEW.user_id),
    v_note_prefix || v_kind_label || ': ' || NEW.title ||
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

DROP TRIGGER IF EXISTS add_appointment_change_note
  ON public.contact_appointments;
CREATE TRIGGER add_appointment_change_note
AFTER UPDATE ON public.contact_appointments
FOR EACH ROW EXECUTE FUNCTION public.add_appointment_change_note();

ALTER TABLE public.notifications
  ADD COLUMN IF NOT EXISTS appointment_id UUID
  REFERENCES public.contact_appointments(id) ON DELETE CASCADE;

ALTER TABLE public.notifications
  DROP CONSTRAINT IF EXISTS notifications_type_check;
ALTER TABLE public.notifications
  ADD CONSTRAINT notifications_type_check
  CHECK (type IN ('conversation_assigned', 'appointment_reminder'));

CREATE UNIQUE INDEX IF NOT EXISTS notifications_appointment_reminder_unique
  ON public.notifications(user_id, appointment_id, type)
  WHERE appointment_id IS NOT NULL AND type = 'appointment_reminder';

CREATE OR REPLACE FUNCTION public.refresh_appointment_reminders()
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id UUID := auth.uid();
  v_inserted INTEGER := 0;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'authentication required';
  END IF;

  INSERT INTO public.notifications (
    account_id,
    user_id,
    type,
    contact_id,
    appointment_id,
    actor_user_id,
    title,
    body
  )
  SELECT
    appointment.account_id,
    appointment.user_id,
    'appointment_reminder',
    appointment.contact_id,
    appointment.id,
    NULL,
    CASE
      WHEN appointment.scheduled_at < NOW()
        THEN 'Agendamento atrasado'
      ELSE 'Agendamento próximo'
    END,
    COALESCE(NULLIF(contact.name, ''), contact.phone, 'Contato') ||
      ' · ' || appointment.title || ' · ' ||
      TO_CHAR(
        appointment.scheduled_at AT TIME ZONE appointment.timezone,
        'DD/MM às HH24:MI'
      )
  FROM public.contact_appointments AS appointment
  JOIN public.contacts AS contact ON contact.id = appointment.contact_id
  WHERE appointment.user_id = v_user_id
    AND appointment.status = 'scheduled'
    AND appointment.scheduled_at <= NOW() + INTERVAL '1 hour'
    AND appointment.scheduled_at >= NOW() - INTERVAL '24 hours'
  ON CONFLICT (user_id, appointment_id, type)
    WHERE appointment_id IS NOT NULL AND type = 'appointment_reminder'
  DO NOTHING;

  GET DIAGNOSTICS v_inserted = ROW_COUNT;
  RETURN v_inserted;
END;
$$;

REVOKE ALL ON FUNCTION public.refresh_appointment_reminders() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.refresh_appointment_reminders() TO authenticated;

NOTIFY pgrst, 'reload schema';
