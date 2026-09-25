BEGIN;

DO $$
DECLARE
  v_user_id UUID;
  v_account_id UUID;
  v_booking_type_id UUID;
  v_first public.booking_reservations%ROWTYPE;
  v_repeat public.booking_reservations%ROWTYPE;
  v_rescheduled public.booking_reservations%ROWTYPE;
  v_start TIMESTAMPTZ := DATE_TRUNC('hour', NOW() + INTERVAL '3 days');
  v_jobs INTEGER;
BEGIN
  SELECT users.id, profiles.account_id
  INTO v_user_id, v_account_id
  FROM auth.users users
  JOIN public.profiles profiles ON profiles.user_id = users.id
  WHERE LOWER(users.email) = 'iacomexcelencia@gmail.com'
  LIMIT 1;

  IF v_account_id IS NULL THEN
    RAISE EXCEPTION 'Internal staging account was not found';
  END IF;

  PERFORM set_config(
    'request.jwt.claims',
    jsonb_build_object('sub', v_user_id, 'role', 'authenticated')::TEXT,
    TRUE
  );

  INSERT INTO public.account_feature_rollouts (
    account_id, feature_key, is_enabled, limits, updated_by
  ) VALUES (
    v_account_id, 'google_integrations', FALSE, '{}'::JSONB, v_user_id
  )
  ON CONFLICT (account_id, feature_key) DO UPDATE SET
    is_enabled = FALSE,
    updated_by = EXCLUDED.updated_by;

  INSERT INTO public.booking_types (
    account_id, owner_user_id, name, duration_minutes,
    slot_interval_minutes, minimum_notice_minutes, timezone
  ) VALUES (
    v_account_id, v_user_id, '__google_part4_verification__', 30,
    30, 0, 'America/Fortaleza'
  ) RETURNING id INTO v_booking_type_id;

  BEGIN
    PERFORM public.create_public_booking_reservation(
      v_booking_type_id, 'part4-disabled', 'hash-disabled', 'encrypted-disabled',
      v_start, 'Teste bloqueado', 'blocked@example.com', '+5579999998000',
      'America/Fortaleza', NULL
    );
    RAISE EXCEPTION 'Feature gate failed to block public booking';
  EXCEPTION WHEN insufficient_privilege THEN
    NULL;
  END;

  UPDATE public.account_feature_rollouts
  SET is_enabled = TRUE, updated_by = v_user_id
  WHERE account_id = v_account_id AND feature_key = 'google_integrations';

  IF NOT public.account_has_feature(v_account_id, 'google_integrations') THEN
    RAISE EXCEPTION 'Google integrations rollout did not activate for fixture';
  END IF;

  v_first := public.create_public_booking_reservation(
    v_booking_type_id, 'part4-idempotent', 'hash-one', 'encrypted-one',
    v_start, 'Contato Parte 4', 'part4@example.com', '+5579999998001',
    'America/Fortaleza', 'Reserva de verificação'
  );
  v_repeat := public.create_public_booking_reservation(
    v_booking_type_id, 'part4-idempotent', 'different-hash', 'different-encrypted',
    v_start + INTERVAL '5 hours', 'Outro nome', 'other@example.com',
    '+5579999998002', 'UTC', NULL
  );

  IF v_first.id <> v_repeat.id OR v_repeat.manage_nonce_hash <> 'hash-one' THEN
    RAISE EXCEPTION 'Booking idempotency did not return the original reservation';
  END IF;
  IF (
    SELECT COUNT(*) FROM public.booking_reservations
    WHERE account_id = v_account_id AND idempotency_key = 'part4-idempotent'
  ) <> 1 THEN
    RAISE EXCEPTION 'Idempotent booking created duplicate reservations';
  END IF;

  BEGIN
    PERFORM public.create_public_booking_reservation(
      v_booking_type_id, 'part4-conflict', 'hash-conflict', 'encrypted-conflict',
      v_start, 'Conflito', 'conflict@example.com', '+5579999998003',
      'America/Fortaleza', NULL
    );
    RAISE EXCEPTION 'Concurrent slot conflict was not rejected';
  EXCEPTION WHEN exclusion_violation THEN
    NULL;
  END;

  v_rescheduled := public.manage_public_booking_reservation(
    v_first.id, 'hash-one', 'reschedule', v_start + INTERVAL '2 hours'
  );
  IF v_rescheduled.status <> 'rescheduled' THEN
    RAISE EXCEPTION 'Reservation was not marked as rescheduled';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.contact_appointments
    WHERE id = v_first.appointment_id
      AND scheduled_at = v_start + INTERVAL '2 hours'
      AND ends_at = v_start + INTERVAL '2 hours 30 minutes'
  ) THEN
    RAISE EXCEPTION 'Appointment timezone/duration window did not stay coherent';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.background_jobs
    WHERE account_id = v_account_id
      AND feature_key = 'google_integrations'
      AND job_type = 'google_calendar_push'
      AND payload->>'appointment_id' = v_first.appointment_id::TEXT
  ) THEN
    RAISE EXCEPTION 'Appointment did not enqueue a Google sync job';
  END IF;

  IF has_table_privilege('authenticated', 'public.external_connections', 'SELECT')
     OR has_table_privilege('authenticated', 'public.google_calendar_links', 'SELECT') THEN
    RAISE EXCEPTION 'Token-bearing tables are exposed to the browser role';
  END IF;

  v_jobs := public.enqueue_due_google_sync_jobs();
  IF v_jobs <> 0 THEN
    RAISE EXCEPTION 'A sync job was scheduled without an active Google connection';
  END IF;

  RAISE NOTICE 'Google Part 4 verification passed: %', jsonb_build_object(
    'featureGate', TRUE,
    'idempotentBooking', TRUE,
    'slotConflict', TRUE,
    'rescheduleCoherent', TRUE,
    'tokensServerOnly', TRUE,
    'backgroundQueueSeparatedFromMirror', TRUE
  );
END;
$$;

ROLLBACK;
