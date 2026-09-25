-- DOMINA Advanced / Part 4 completion: Microsoft Outlook + Calendar.
--
-- Additive rollout:
--   * existing Google tables and data remain unchanged;
--   * Microsoft tokens reuse external_connections and remain server-only;
--   * provider-specific calendar/message rows preserve idempotency;
--   * the existing google_integrations feature remains the Part 4 kill switch;
--   * public booking can target exactly one connected calendar provider.

CREATE TABLE IF NOT EXISTS public.microsoft_calendar_links (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  connection_id UUID NOT NULL REFERENCES public.external_connections(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  external_calendar_id TEXT NOT NULL,
  calendar_name TEXT NOT NULL,
  timezone TEXT NOT NULL DEFAULT 'America/Fortaleza',
  is_primary BOOLEAN NOT NULL DEFAULT FALSE,
  sync_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  delta_link_encrypted TEXT,
  last_synced_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (connection_id, external_calendar_id)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_microsoft_calendar_links_primary_user
  ON public.microsoft_calendar_links(account_id, user_id)
  WHERE is_primary = TRUE;
CREATE INDEX IF NOT EXISTS idx_microsoft_calendar_links_sync
  ON public.microsoft_calendar_links(account_id, sync_enabled, last_synced_at);

CREATE TABLE IF NOT EXISTS public.microsoft_calendar_event_links (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  calendar_link_id UUID NOT NULL REFERENCES public.microsoft_calendar_links(id) ON DELETE CASCADE,
  appointment_id UUID REFERENCES public.contact_appointments(id) ON DELETE SET NULL,
  external_event_id TEXT NOT NULL,
  external_etag TEXT,
  external_status TEXT,
  html_link TEXT,
  provider_updated_at TIMESTAMPTZ,
  last_pushed_at TIMESTAMPTZ,
  last_pulled_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (calendar_link_id, external_event_id),
  UNIQUE (calendar_link_id, appointment_id)
);

CREATE INDEX IF NOT EXISTS idx_microsoft_event_links_account_appointment
  ON public.microsoft_calendar_event_links(account_id, appointment_id);

CREATE TABLE IF NOT EXISTS public.microsoft_email_messages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  connection_id UUID NOT NULL REFERENCES public.external_connections(id) ON DELETE CASCADE,
  external_message_id TEXT NOT NULL,
  external_thread_id TEXT,
  internet_message_id TEXT,
  direction TEXT NOT NULL CHECK (direction IN ('inbound', 'outbound')),
  from_email TEXT,
  from_name TEXT,
  to_emails TEXT[] NOT NULL DEFAULT '{}',
  cc_emails TEXT[] NOT NULL DEFAULT '{}',
  subject TEXT,
  snippet TEXT,
  body_text TEXT,
  sent_at TIMESTAMPTZ,
  contact_id UUID REFERENCES public.contacts(id) ON DELETE SET NULL,
  sales_task_id UUID REFERENCES public.sales_tasks(id) ON DELETE SET NULL,
  categories TEXT[] NOT NULL DEFAULT '{}',
  provider_payload JSONB NOT NULL DEFAULT '{}'::JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (connection_id, external_message_id),
  CHECK (jsonb_typeof(provider_payload) = 'object')
);

CREATE INDEX IF NOT EXISTS idx_microsoft_email_messages_account_sent
  ON public.microsoft_email_messages(account_id, sent_at DESC);
CREATE INDEX IF NOT EXISTS idx_microsoft_email_messages_contact_sent
  ON public.microsoft_email_messages(contact_id, sent_at DESC)
  WHERE contact_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_microsoft_email_messages_sales_task
  ON public.microsoft_email_messages(sales_task_id)
  WHERE sales_task_id IS NOT NULL;

ALTER TABLE public.booking_types
  ADD COLUMN IF NOT EXISTS microsoft_calendar_link_id UUID
    REFERENCES public.microsoft_calendar_links(id) ON DELETE SET NULL;

ALTER TABLE public.booking_types
  DROP CONSTRAINT IF EXISTS booking_types_single_calendar_provider,
  ADD CONSTRAINT booking_types_single_calendar_provider
    CHECK (NOT (calendar_link_id IS NOT NULL AND microsoft_calendar_link_id IS NOT NULL));

CREATE INDEX IF NOT EXISTS idx_booking_types_microsoft_calendar
  ON public.booking_types(microsoft_calendar_link_id)
  WHERE microsoft_calendar_link_id IS NOT NULL;

ALTER TABLE public.contact_appointments
  DROP CONSTRAINT IF EXISTS contact_appointments_origin_check,
  ADD CONSTRAINT contact_appointments_origin_check
    CHECK (origin IN ('domina', 'google', 'microsoft', 'public_booking'));

DO $$
DECLARE
  v_table TEXT;
BEGIN
  FOREACH v_table IN ARRAY ARRAY[
    'microsoft_calendar_links', 'microsoft_calendar_event_links',
    'microsoft_email_messages'
  ] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', v_table);
  END LOOP;
END;
$$;

REVOKE ALL ON public.microsoft_calendar_links FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.microsoft_calendar_event_links FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.microsoft_calendar_links TO service_role;
GRANT ALL ON public.microsoft_calendar_event_links TO service_role;

REVOKE ALL ON public.microsoft_email_messages FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.microsoft_email_messages TO authenticated;
GRANT ALL ON public.microsoft_email_messages TO service_role;
DROP POLICY IF EXISTS microsoft_email_messages_select
  ON public.microsoft_email_messages;
CREATE POLICY microsoft_email_messages_select
  ON public.microsoft_email_messages FOR SELECT TO authenticated
  USING (
    public.is_account_member(account_id)
    AND public.account_has_feature(account_id, 'google_integrations')
  );

DROP TRIGGER IF EXISTS set_updated_at ON public.microsoft_calendar_links;
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.microsoft_calendar_links
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
DROP TRIGGER IF EXISTS set_updated_at ON public.microsoft_calendar_event_links;
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.microsoft_calendar_event_links
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
DROP TRIGGER IF EXISTS set_updated_at ON public.microsoft_email_messages;
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.microsoft_email_messages
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

-- Google appointments created by a public booking are pushed only when that
-- booking type selected Google. The initial INSERT is queued explicitly by the
-- booking RPC because the reservation row does not exist yet at trigger time.
CREATE OR REPLACE FUNCTION public.enqueue_google_appointment_sync()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_account_id UUID;
  v_appointment_id UUID;
  v_action TEXT;
  v_revision TEXT;
  v_origin TEXT;
  v_public_uses_google BOOLEAN;
BEGIN
  IF TG_OP = 'DELETE' THEN
    v_account_id := OLD.account_id;
    v_appointment_id := OLD.id;
    v_action := 'delete';
    v_revision := EXTRACT(EPOCH FROM COALESCE(OLD.updated_at, NOW()))::BIGINT::TEXT;
    v_origin := OLD.origin;
  ELSE
    v_account_id := NEW.account_id;
    v_appointment_id := NEW.id;
    v_action := 'upsert';
    v_revision := EXTRACT(EPOCH FROM COALESCE(NEW.updated_at, NOW()))::BIGINT::TEXT;
    v_origin := NEW.origin;
  END IF;

  IF NOT public.account_has_feature(v_account_id, 'google_integrations') THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE'
     AND NEW.last_external_sync_at IS DISTINCT FROM OLD.last_external_sync_at THEN
    RETURN NEW;
  END IF;

  IF v_origin = 'public_booking' THEN
    SELECT EXISTS (
      SELECT 1
      FROM public.booking_reservations reservation
      JOIN public.booking_types booking_type ON booking_type.id = reservation.booking_type_id
      WHERE reservation.appointment_id = v_appointment_id
        AND booking_type.calendar_link_id IS NOT NULL
    ) INTO v_public_uses_google;
    IF NOT v_public_uses_google THEN
      IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
      RETURN NEW;
    END IF;
  END IF;

  INSERT INTO public.background_jobs (
    account_id, feature_key, job_type, idempotency_key, payload, priority
  ) VALUES (
    v_account_id,
    'google_integrations',
    'google_calendar_push',
    'google-calendar-push:' || v_appointment_id::TEXT || ':' || v_action || ':' || v_revision,
    jsonb_build_object(
      'appointment_id', v_appointment_id,
      'user_id', CASE WHEN TG_OP = 'DELETE' THEN OLD.user_id ELSE NEW.user_id END,
      'action', v_action
    ),
    70
  )
  ON CONFLICT (account_id, job_type, idempotency_key) DO NOTHING;

  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.enqueue_microsoft_appointment_sync()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_account_id UUID;
  v_appointment_id UUID;
  v_action TEXT;
  v_revision TEXT;
  v_origin TEXT;
  v_public_uses_microsoft BOOLEAN;
BEGIN
  IF TG_OP = 'DELETE' THEN
    v_account_id := OLD.account_id;
    v_appointment_id := OLD.id;
    v_action := 'delete';
    v_revision := EXTRACT(EPOCH FROM COALESCE(OLD.updated_at, NOW()))::BIGINT::TEXT;
    v_origin := OLD.origin;
  ELSE
    v_account_id := NEW.account_id;
    v_appointment_id := NEW.id;
    v_action := 'upsert';
    v_revision := EXTRACT(EPOCH FROM COALESCE(NEW.updated_at, NOW()))::BIGINT::TEXT;
    v_origin := NEW.origin;
  END IF;

  IF NOT public.account_has_feature(v_account_id, 'google_integrations') THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE'
     AND NEW.last_external_sync_at IS DISTINCT FROM OLD.last_external_sync_at THEN
    RETURN NEW;
  END IF;

  IF v_origin = 'public_booking' THEN
    SELECT EXISTS (
      SELECT 1
      FROM public.booking_reservations reservation
      JOIN public.booking_types booking_type ON booking_type.id = reservation.booking_type_id
      WHERE reservation.appointment_id = v_appointment_id
        AND booking_type.microsoft_calendar_link_id IS NOT NULL
    ) INTO v_public_uses_microsoft;
    IF NOT v_public_uses_microsoft THEN
      IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
      RETURN NEW;
    END IF;
  END IF;

  INSERT INTO public.background_jobs (
    account_id, feature_key, job_type, idempotency_key, payload, priority
  ) VALUES (
    v_account_id,
    'google_integrations',
    'microsoft_calendar_push',
    'microsoft-calendar-push:' || v_appointment_id::TEXT || ':' || v_action || ':' || v_revision,
    jsonb_build_object(
      'appointment_id', v_appointment_id,
      'user_id', CASE WHEN TG_OP = 'DELETE' THEN OLD.user_id ELSE NEW.user_id END,
      'action', v_action
    ),
    70
  )
  ON CONFLICT (account_id, job_type, idempotency_key) DO NOTHING;

  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS enqueue_microsoft_appointment_sync
  ON public.contact_appointments;
CREATE TRIGGER enqueue_microsoft_appointment_sync
  AFTER INSERT OR UPDATE OR DELETE ON public.contact_appointments
  FOR EACH ROW EXECUTE FUNCTION public.enqueue_microsoft_appointment_sync();

CREATE OR REPLACE FUNCTION public.enqueue_due_microsoft_sync_jobs()
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_inserted INTEGER := 0;
BEGIN
  INSERT INTO public.background_jobs (
    account_id, feature_key, job_type, idempotency_key, payload, priority
  )
  SELECT
    link.account_id,
    'google_integrations',
    'microsoft_sync',
    'microsoft-sync:' || link.id::TEXT || ':' ||
      FLOOR(EXTRACT(EPOCH FROM NOW()) / 300)::BIGINT::TEXT,
    jsonb_build_object('calendar_link_id', link.id),
    90
  FROM public.microsoft_calendar_links link
  JOIN public.external_connections connection ON connection.id = link.connection_id
  WHERE link.sync_enabled = TRUE
    AND connection.provider = 'microsoft'
    AND connection.status = 'active'
    AND public.account_has_feature(link.account_id, 'google_integrations')
    AND (link.last_synced_at IS NULL OR link.last_synced_at < NOW() - INTERVAL '5 minutes')
  ON CONFLICT (account_id, job_type, idempotency_key) DO NOTHING;

  GET DIAGNOSTICS v_inserted = ROW_COUNT;
  RETURN v_inserted;
END;
$$;

ALTER FUNCTION public.enqueue_due_microsoft_sync_jobs() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.enqueue_due_microsoft_sync_jobs()
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.enqueue_due_microsoft_sync_jobs() TO service_role;

-- Queue the first provider event after the reservation exists. Subsequent
-- reschedules/cancellations are handled by the provider-aware triggers above.
CREATE OR REPLACE FUNCTION public.create_public_booking_reservation(
  target_booking_type_id UUID,
  target_idempotency_key TEXT,
  target_manage_nonce_hash TEXT,
  target_manage_nonce_encrypted TEXT,
  target_starts_at TIMESTAMPTZ,
  target_guest_name TEXT,
  target_guest_email TEXT,
  target_guest_phone TEXT,
  target_guest_timezone TEXT,
  target_notes TEXT DEFAULT NULL
) RETURNS public.booking_reservations
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_type public.booking_types%ROWTYPE;
  v_contact public.contacts%ROWTYPE;
  v_appointment public.contact_appointments%ROWTYPE;
  v_reservation public.booking_reservations%ROWTYPE;
  v_phone TEXT := BTRIM(COALESCE(target_guest_phone, ''));
  v_email TEXT := LOWER(BTRIM(COALESCE(target_guest_email, '')));
  v_ends_at TIMESTAMPTZ;
  v_job_type TEXT;
  v_job_prefix TEXT;
BEGIN
  IF BTRIM(COALESCE(target_idempotency_key, '')) = ''
     OR BTRIM(COALESCE(target_manage_nonce_hash, '')) = ''
     OR BTRIM(COALESCE(target_manage_nonce_encrypted, '')) = '' THEN
    RAISE EXCEPTION 'idempotency key and manage nonce are required' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_reservation
  FROM public.booking_reservations
  WHERE account_id = (
    SELECT account_id FROM public.booking_types WHERE id = target_booking_type_id
  )
    AND idempotency_key = target_idempotency_key;
  IF FOUND THEN RETURN v_reservation; END IF;

  SELECT * INTO v_type
  FROM public.booking_types
  WHERE id = target_booking_type_id AND is_active = TRUE
  FOR SHARE;
  IF NOT FOUND OR NOT public.account_has_feature(v_type.account_id, 'google_integrations') THEN
    RAISE EXCEPTION 'booking type is unavailable' USING ERRCODE = '42501';
  END IF;

  IF BTRIM(COALESCE(target_guest_name, '')) = ''
     OR v_email = '' OR v_phone = '' THEN
    RAISE EXCEPTION 'guest name, email and phone are required' USING ERRCODE = '22023';
  END IF;

  v_ends_at := target_starts_at + make_interval(mins => v_type.duration_minutes);
  PERFORM pg_advisory_xact_lock(hashtextextended(v_type.account_id::TEXT || ':' || v_type.owner_user_id::TEXT, 0));

  IF EXISTS (
    SELECT 1
    FROM public.contact_appointments appointment
    WHERE appointment.account_id = v_type.account_id
      AND appointment.user_id = v_type.owner_user_id
      AND appointment.status = 'scheduled'
      AND appointment.scheduled_at < v_ends_at + make_interval(mins => v_type.buffer_after_minutes)
      AND appointment.ends_at > target_starts_at - make_interval(mins => v_type.buffer_before_minutes)
  ) THEN
    RAISE EXCEPTION 'selected time is no longer available' USING ERRCODE = '23P01';
  END IF;

  SELECT * INTO v_contact
  FROM public.contacts contact
  WHERE contact.account_id = v_type.account_id
    AND (
      LOWER(BTRIM(COALESCE(contact.email, ''))) = v_email
      OR contact.phone_normalized = regexp_replace(v_phone, '\D', '', 'g')
    )
  ORDER BY CASE WHEN LOWER(BTRIM(COALESCE(contact.email, ''))) = v_email THEN 0 ELSE 1 END
  LIMIT 1;

  IF NOT FOUND THEN
    INSERT INTO public.contacts (
      account_id, user_id, name, email, phone
    ) VALUES (
      v_type.account_id, v_type.owner_user_id,
      BTRIM(target_guest_name), v_email, v_phone
    ) RETURNING * INTO v_contact;
  ELSE
    UPDATE public.contacts
    SET
      name = COALESCE(NULLIF(BTRIM(name), ''), BTRIM(target_guest_name)),
      email = COALESCE(NULLIF(BTRIM(email), ''), v_email),
      phone = COALESCE(NULLIF(BTRIM(phone), ''), v_phone)
    WHERE id = v_contact.id
    RETURNING * INTO v_contact;
  END IF;

  INSERT INTO public.contact_appointments (
    account_id, contact_id, user_id, kind, title,
    scheduled_at, duration_minutes, ends_at, timezone,
    details, status, origin
  ) VALUES (
    v_type.account_id, v_contact.id, v_type.owner_user_id,
    'meeting', v_type.name, target_starts_at,
    v_type.duration_minutes, v_ends_at, v_type.timezone,
    NULLIF(BTRIM(target_notes), ''), 'scheduled', 'public_booking'
  ) RETURNING * INTO v_appointment;

  INSERT INTO public.booking_reservations (
    account_id, booking_type_id, appointment_id, contact_id,
    idempotency_key, manage_nonce_hash, manage_nonce_encrypted, guest_name, guest_email,
    guest_phone, guest_timezone, notes
  ) VALUES (
    v_type.account_id, v_type.id, v_appointment.id, v_contact.id,
    target_idempotency_key, target_manage_nonce_hash, target_manage_nonce_encrypted,
    BTRIM(target_guest_name), v_email, v_phone,
    COALESCE(NULLIF(BTRIM(target_guest_timezone), ''), v_type.timezone),
    NULLIF(BTRIM(target_notes), '')
  ) RETURNING * INTO v_reservation;

  IF v_type.calendar_link_id IS NOT NULL THEN
    v_job_type := 'google_calendar_push';
    v_job_prefix := 'google-calendar-push:';
  ELSIF v_type.microsoft_calendar_link_id IS NOT NULL THEN
    v_job_type := 'microsoft_calendar_push';
    v_job_prefix := 'microsoft-calendar-push:';
  END IF;

  IF v_job_type IS NOT NULL THEN
    INSERT INTO public.background_jobs (
      account_id, feature_key, job_type, idempotency_key, payload, priority
    ) VALUES (
      v_type.account_id,
      'google_integrations',
      v_job_type,
      v_job_prefix || v_appointment.id::TEXT || ':upsert:initial',
      jsonb_build_object(
        'appointment_id', v_appointment.id,
        'user_id', v_type.owner_user_id,
        'action', 'upsert'
      ),
      70
    )
    ON CONFLICT (account_id, job_type, idempotency_key) DO NOTHING;
  END IF;

  RETURN v_reservation;
END;
$$;

ALTER FUNCTION public.create_public_booking_reservation(
  UUID, TEXT, TEXT, TEXT, TIMESTAMPTZ, TEXT, TEXT, TEXT, TEXT, TEXT
) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.create_public_booking_reservation(
  UUID, TEXT, TEXT, TEXT, TIMESTAMPTZ, TEXT, TEXT, TEXT, TEXT, TEXT
) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_public_booking_reservation(
  UUID, TEXT, TEXT, TEXT, TIMESTAMPTZ, TEXT, TEXT, TEXT, TEXT, TEXT
) TO service_role;

NOTIFY pgrst, 'reload schema';
