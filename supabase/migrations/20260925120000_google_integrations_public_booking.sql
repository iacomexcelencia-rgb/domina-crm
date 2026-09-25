-- DOMINA Advanced / Part 4: Google, e-mail, calendar and public booking.
--
-- Additive and fail-closed:
--   * every existing account keeps google_integrations disabled;
--   * OAuth tokens are server-only and encrypted by the application;
--   * public booking writes are exposed only through service-role RPCs;
--   * appointment sync jobs use the dedicated DOMINA jobs queue, never Mirror;
--   * all provider identifiers and idempotency keys are account-scoped.

CREATE TABLE IF NOT EXISTS public.external_connections (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  provider TEXT NOT NULL CHECK (provider IN ('google', 'microsoft')),
  status TEXT NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'expired', 'error', 'revoked')),
  external_account_id TEXT,
  external_email TEXT,
  display_name TEXT,
  scopes TEXT[] NOT NULL DEFAULT '{}',
  access_token_encrypted TEXT,
  refresh_token_encrypted TEXT,
  token_expires_at TIMESTAMPTZ,
  last_error_code TEXT,
  last_error_at TIMESTAMPTZ,
  last_synced_at TIMESTAMPTZ,
  revoked_at TIMESTAMPTZ,
  metadata JSONB NOT NULL DEFAULT '{}'::JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (account_id, user_id, provider),
  CHECK (jsonb_typeof(metadata) = 'object')
);

CREATE INDEX IF NOT EXISTS idx_external_connections_account_provider
  ON public.external_connections(account_id, provider, status);
CREATE INDEX IF NOT EXISTS idx_external_connections_token_expiry
  ON public.external_connections(token_expires_at)
  WHERE status = 'active';

CREATE TABLE IF NOT EXISTS public.external_connection_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  connection_id UUID REFERENCES public.external_connections(id) ON DELETE SET NULL,
  actor_user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  event_type TEXT NOT NULL CHECK (event_type IN (
    'connected', 'refreshed', 'sync_started', 'sync_completed',
    'sync_failed', 'revoked', 'calendar_selected', 'email_sent'
  )),
  details JSONB NOT NULL DEFAULT '{}'::JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (jsonb_typeof(details) = 'object')
);

CREATE INDEX IF NOT EXISTS idx_external_connection_events_account_created
  ON public.external_connection_events(account_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.google_calendar_links (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  connection_id UUID NOT NULL REFERENCES public.external_connections(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  external_calendar_id TEXT NOT NULL,
  calendar_name TEXT NOT NULL,
  timezone TEXT NOT NULL DEFAULT 'America/Fortaleza',
  is_primary BOOLEAN NOT NULL DEFAULT FALSE,
  sync_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  sync_token_encrypted TEXT,
  last_synced_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (connection_id, external_calendar_id)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_google_calendar_links_primary_user
  ON public.google_calendar_links(account_id, user_id)
  WHERE is_primary = TRUE;
CREATE INDEX IF NOT EXISTS idx_google_calendar_links_sync
  ON public.google_calendar_links(account_id, sync_enabled, last_synced_at);

ALTER TABLE public.contact_appointments
  ADD COLUMN IF NOT EXISTS duration_minutes INTEGER NOT NULL DEFAULT 30,
  ADD COLUMN IF NOT EXISTS ends_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS origin TEXT NOT NULL DEFAULT 'domina'
    CHECK (origin IN ('domina', 'google', 'public_booking')),
  ADD COLUMN IF NOT EXISTS last_external_sync_at TIMESTAMPTZ;

UPDATE public.contact_appointments
SET ends_at = scheduled_at + make_interval(mins => duration_minutes)
WHERE ends_at IS NULL;

ALTER TABLE public.contact_appointments
  ALTER COLUMN ends_at SET NOT NULL,
  DROP CONSTRAINT IF EXISTS contact_appointments_duration_check,
  ADD CONSTRAINT contact_appointments_duration_check
    CHECK (duration_minutes BETWEEN 5 AND 1440),
  DROP CONSTRAINT IF EXISTS contact_appointments_end_check,
  ADD CONSTRAINT contact_appointments_end_check CHECK (ends_at > scheduled_at);

CREATE INDEX IF NOT EXISTS idx_contact_appointments_account_window
  ON public.contact_appointments(account_id, user_id, scheduled_at, ends_at)
  WHERE status = 'scheduled';

CREATE OR REPLACE FUNCTION public.set_contact_appointment_end()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    NEW.ends_at := COALESCE(
      NEW.ends_at,
      NEW.scheduled_at + make_interval(mins => NEW.duration_minutes)
    );
  ELSIF NEW.ends_at IS NULL
        OR NEW.scheduled_at IS DISTINCT FROM OLD.scheduled_at
        OR NEW.duration_minutes IS DISTINCT FROM OLD.duration_minutes THEN
    NEW.ends_at := NEW.scheduled_at + make_interval(mins => NEW.duration_minutes);
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS set_contact_appointment_end ON public.contact_appointments;
CREATE TRIGGER set_contact_appointment_end
  BEFORE INSERT OR UPDATE
  ON public.contact_appointments
  FOR EACH ROW EXECUTE FUNCTION public.set_contact_appointment_end();

CREATE TABLE IF NOT EXISTS public.calendar_event_links (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  calendar_link_id UUID NOT NULL REFERENCES public.google_calendar_links(id) ON DELETE CASCADE,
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

CREATE INDEX IF NOT EXISTS idx_calendar_event_links_account_appointment
  ON public.calendar_event_links(account_id, appointment_id);

CREATE TABLE IF NOT EXISTS public.google_email_messages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  connection_id UUID NOT NULL REFERENCES public.external_connections(id) ON DELETE CASCADE,
  external_message_id TEXT NOT NULL,
  external_thread_id TEXT,
  history_id TEXT,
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
  labels TEXT[] NOT NULL DEFAULT '{}',
  provider_payload JSONB NOT NULL DEFAULT '{}'::JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (connection_id, external_message_id),
  CHECK (jsonb_typeof(provider_payload) = 'object')
);

CREATE INDEX IF NOT EXISTS idx_google_email_messages_account_sent
  ON public.google_email_messages(account_id, sent_at DESC);
CREATE INDEX IF NOT EXISTS idx_google_email_messages_contact_sent
  ON public.google_email_messages(contact_id, sent_at DESC)
  WHERE contact_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_google_email_messages_sales_task
  ON public.google_email_messages(sales_task_id)
  WHERE sales_task_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.booking_types (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  owner_user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  calendar_link_id UUID REFERENCES public.google_calendar_links(id) ON DELETE SET NULL,
  name TEXT NOT NULL,
  description TEXT,
  duration_minutes INTEGER NOT NULL DEFAULT 30,
  slot_interval_minutes INTEGER NOT NULL DEFAULT 30,
  buffer_before_minutes INTEGER NOT NULL DEFAULT 0,
  buffer_after_minutes INTEGER NOT NULL DEFAULT 0,
  minimum_notice_minutes INTEGER NOT NULL DEFAULT 120,
  booking_window_days INTEGER NOT NULL DEFAULT 60,
  timezone TEXT NOT NULL DEFAULT 'America/Fortaleza',
  availability JSONB NOT NULL DEFAULT '{
    "1":[["09:00","12:00"],["14:00","18:00"]],
    "2":[["09:00","12:00"],["14:00","18:00"]],
    "3":[["09:00","12:00"],["14:00","18:00"]],
    "4":[["09:00","12:00"],["14:00","18:00"]],
    "5":[["09:00","12:00"],["14:00","18:00"]]
  }'::JSONB,
  confirmation_message TEXT,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (BTRIM(name) <> ''),
  CHECK (duration_minutes BETWEEN 5 AND 480),
  CHECK (slot_interval_minutes BETWEEN 5 AND 240),
  CHECK (buffer_before_minutes BETWEEN 0 AND 240),
  CHECK (buffer_after_minutes BETWEEN 0 AND 240),
  CHECK (minimum_notice_minutes BETWEEN 0 AND 43200),
  CHECK (booking_window_days BETWEEN 1 AND 365),
  CHECK (jsonb_typeof(availability) = 'object')
);

CREATE INDEX IF NOT EXISTS idx_booking_types_account_active
  ON public.booking_types(account_id, is_active);

CREATE TABLE IF NOT EXISTS public.booking_reservations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  booking_type_id UUID NOT NULL REFERENCES public.booking_types(id) ON DELETE RESTRICT,
  appointment_id UUID NOT NULL REFERENCES public.contact_appointments(id) ON DELETE CASCADE,
  contact_id UUID NOT NULL REFERENCES public.contacts(id) ON DELETE CASCADE,
  idempotency_key TEXT NOT NULL,
  manage_nonce_hash TEXT NOT NULL,
  manage_nonce_encrypted TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'confirmed'
    CHECK (status IN ('confirmed', 'cancelled', 'rescheduled')),
  guest_name TEXT NOT NULL,
  guest_email TEXT NOT NULL,
  guest_phone TEXT NOT NULL,
  guest_timezone TEXT NOT NULL,
  notes TEXT,
  cancelled_at TIMESTAMPTZ,
  rescheduled_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (account_id, idempotency_key),
  UNIQUE (appointment_id),
  CHECK (BTRIM(idempotency_key) <> ''),
  CHECK (BTRIM(manage_nonce_hash) <> ''),
  CHECK (BTRIM(manage_nonce_encrypted) <> ''),
  CHECK (BTRIM(guest_name) <> ''),
  CHECK (BTRIM(guest_email) <> ''),
  CHECK (BTRIM(guest_phone) <> '')
);

CREATE INDEX IF NOT EXISTS idx_booking_reservations_account_created
  ON public.booking_reservations(account_id, created_at DESC);

DO $$
DECLARE
  v_table TEXT;
BEGIN
  FOREACH v_table IN ARRAY ARRAY[
    'external_connections', 'external_connection_events',
    'google_calendar_links', 'calendar_event_links',
    'google_email_messages', 'booking_types', 'booking_reservations'
  ] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', v_table);
  END LOOP;
END;
$$;

-- Token-bearing integration tables are server-only. RLS remains enabled as
-- defense in depth even though browser roles receive no table privileges.
REVOKE ALL ON public.external_connections FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.google_calendar_links FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.calendar_event_links FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.external_connections TO service_role;
GRANT ALL ON public.google_calendar_links TO service_role;
GRANT ALL ON public.calendar_event_links TO service_role;

REVOKE ALL ON public.external_connection_events FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.external_connection_events TO authenticated;
GRANT ALL ON public.external_connection_events TO service_role;
CREATE POLICY external_connection_events_select
  ON public.external_connection_events FOR SELECT TO authenticated
  USING (
    public.is_account_member(account_id, 'admin')
    AND public.account_has_feature(account_id, 'google_integrations')
  );

REVOKE ALL ON public.google_email_messages FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.google_email_messages TO authenticated;
GRANT ALL ON public.google_email_messages TO service_role;
CREATE POLICY google_email_messages_select
  ON public.google_email_messages FOR SELECT TO authenticated
  USING (
    public.is_account_member(account_id)
    AND public.account_has_feature(account_id, 'google_integrations')
  );

REVOKE ALL ON public.booking_types FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.booking_types TO authenticated;
GRANT ALL ON public.booking_types TO service_role;
CREATE POLICY booking_types_select
  ON public.booking_types FOR SELECT TO authenticated
  USING (
    public.is_account_member(account_id)
    AND public.account_has_feature(account_id, 'google_integrations')
  );
CREATE POLICY booking_types_insert
  ON public.booking_types FOR INSERT TO authenticated
  WITH CHECK (
    public.is_account_member(account_id, 'admin')
    AND public.account_has_feature(account_id, 'google_integrations')
  );
CREATE POLICY booking_types_update
  ON public.booking_types FOR UPDATE TO authenticated
  USING (
    public.is_account_member(account_id, 'admin')
    AND public.account_has_feature(account_id, 'google_integrations')
  )
  WITH CHECK (
    public.is_account_member(account_id, 'admin')
    AND public.account_has_feature(account_id, 'google_integrations')
  );
CREATE POLICY booking_types_delete
  ON public.booking_types FOR DELETE TO authenticated
  USING (
    public.is_account_member(account_id, 'admin')
    AND public.account_has_feature(account_id, 'google_integrations')
  );

REVOKE ALL ON public.booking_reservations FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.booking_reservations TO authenticated;
GRANT ALL ON public.booking_reservations TO service_role;
CREATE POLICY booking_reservations_select
  ON public.booking_reservations FOR SELECT TO authenticated
  USING (
    public.is_account_member(account_id)
    AND public.account_has_feature(account_id, 'google_integrations')
  );

DROP TRIGGER IF EXISTS set_updated_at ON public.external_connections;
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.external_connections
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
DROP TRIGGER IF EXISTS set_updated_at ON public.google_calendar_links;
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.google_calendar_links
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
DROP TRIGGER IF EXISTS set_updated_at ON public.calendar_event_links;
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.calendar_event_links
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
DROP TRIGGER IF EXISTS set_updated_at ON public.google_email_messages;
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.google_email_messages
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
DROP TRIGGER IF EXISTS set_updated_at ON public.booking_types;
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.booking_types
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
DROP TRIGGER IF EXISTS set_updated_at ON public.booking_reservations;
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.booking_reservations
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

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
BEGIN
  IF TG_OP = 'DELETE' THEN
    v_account_id := OLD.account_id;
    v_appointment_id := OLD.id;
    v_action := 'delete';
    v_revision := EXTRACT(EPOCH FROM COALESCE(OLD.updated_at, NOW()))::BIGINT::TEXT;
  ELSE
    v_account_id := NEW.account_id;
    v_appointment_id := NEW.id;
    v_action := 'upsert';
    v_revision := EXTRACT(EPOCH FROM COALESCE(NEW.updated_at, NOW()))::BIGINT::TEXT;
  END IF;

  IF NOT public.account_has_feature(v_account_id, 'google_integrations') THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE'
     AND NEW.last_external_sync_at IS DISTINCT FROM OLD.last_external_sync_at THEN
    RETURN NEW;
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

DROP TRIGGER IF EXISTS enqueue_google_appointment_sync
  ON public.contact_appointments;
CREATE TRIGGER enqueue_google_appointment_sync
  AFTER INSERT OR UPDATE OR DELETE ON public.contact_appointments
  FOR EACH ROW EXECUTE FUNCTION public.enqueue_google_appointment_sync();

CREATE OR REPLACE FUNCTION public.enqueue_due_google_sync_jobs()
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
    'google_sync',
    'google-sync:' || link.id::TEXT || ':' ||
      FLOOR(EXTRACT(EPOCH FROM NOW()) / 300)::BIGINT::TEXT,
    jsonb_build_object('calendar_link_id', link.id),
    90
  FROM public.google_calendar_links link
  JOIN public.external_connections connection ON connection.id = link.connection_id
  WHERE link.sync_enabled = TRUE
    AND connection.status = 'active'
    AND public.account_has_feature(link.account_id, 'google_integrations')
    AND (link.last_synced_at IS NULL OR link.last_synced_at < NOW() - INTERVAL '5 minutes')
  ON CONFLICT (account_id, job_type, idempotency_key) DO NOTHING;

  GET DIAGNOSTICS v_inserted = ROW_COUNT;
  RETURN v_inserted;
END;
$$;

ALTER FUNCTION public.enqueue_due_google_sync_jobs() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.enqueue_due_google_sync_jobs()
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.enqueue_due_google_sync_jobs() TO service_role;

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

CREATE OR REPLACE FUNCTION public.manage_public_booking_reservation(
  target_reservation_id UUID,
  target_manage_nonce_hash TEXT,
  target_action TEXT,
  target_starts_at TIMESTAMPTZ DEFAULT NULL
) RETURNS public.booking_reservations
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_reservation public.booking_reservations%ROWTYPE;
  v_type public.booking_types%ROWTYPE;
  v_ends_at TIMESTAMPTZ;
BEGIN
  IF target_action NOT IN ('cancel', 'reschedule') THEN
    RAISE EXCEPTION 'invalid booking action' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_reservation
  FROM public.booking_reservations
  WHERE id = target_reservation_id
    AND manage_nonce_hash = target_manage_nonce_hash
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'booking reservation not found' USING ERRCODE = 'P0002';
  END IF;

  SELECT * INTO v_type FROM public.booking_types WHERE id = v_reservation.booking_type_id;
  IF NOT public.account_has_feature(v_reservation.account_id, 'google_integrations') THEN
    RAISE EXCEPTION 'booking is unavailable' USING ERRCODE = '42501';
  END IF;

  IF target_action = 'cancel' THEN
    UPDATE public.contact_appointments
    SET status = 'cancelled'
    WHERE id = v_reservation.appointment_id;
    UPDATE public.booking_reservations
    SET status = 'cancelled', cancelled_at = NOW()
    WHERE id = v_reservation.id
    RETURNING * INTO v_reservation;
    RETURN v_reservation;
  END IF;

  IF target_starts_at IS NULL THEN
    RAISE EXCEPTION 'new start time is required' USING ERRCODE = '22023';
  END IF;
  v_ends_at := target_starts_at + make_interval(mins => v_type.duration_minutes);
  PERFORM pg_advisory_xact_lock(hashtextextended(v_type.account_id::TEXT || ':' || v_type.owner_user_id::TEXT, 0));

  IF EXISTS (
    SELECT 1 FROM public.contact_appointments appointment
    WHERE appointment.account_id = v_type.account_id
      AND appointment.user_id = v_type.owner_user_id
      AND appointment.status = 'scheduled'
      AND appointment.id <> v_reservation.appointment_id
      AND appointment.scheduled_at < v_ends_at + make_interval(mins => v_type.buffer_after_minutes)
      AND appointment.ends_at > target_starts_at - make_interval(mins => v_type.buffer_before_minutes)
  ) THEN
    RAISE EXCEPTION 'selected time is no longer available' USING ERRCODE = '23P01';
  END IF;

  UPDATE public.contact_appointments
  SET scheduled_at = target_starts_at,
      duration_minutes = v_type.duration_minutes,
      ends_at = v_ends_at,
      status = 'scheduled'
  WHERE id = v_reservation.appointment_id;
  UPDATE public.booking_reservations
  SET status = 'rescheduled', rescheduled_at = NOW()
  WHERE id = v_reservation.id
  RETURNING * INTO v_reservation;
  RETURN v_reservation;
END;
$$;

ALTER FUNCTION public.manage_public_booking_reservation(UUID, TEXT, TEXT, TIMESTAMPTZ)
  OWNER TO postgres;
REVOKE ALL ON FUNCTION public.manage_public_booking_reservation(UUID, TEXT, TEXT, TIMESTAMPTZ)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.manage_public_booking_reservation(UUID, TEXT, TEXT, TIMESTAMPTZ)
  TO service_role;

NOTIFY pgrst, 'reload schema';
