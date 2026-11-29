-- Dispatch can start on the 19:30 minute in Aracaju; the next minute is closed.
-- The existing cron will continue pending recipients at 09:00 the following day.
CREATE OR REPLACE FUNCTION public.scheduled_mirror_window_open(p_at timestamptz)
RETURNS boolean LANGUAGE sql STABLE SET search_path = public AS $$
  SELECT (p_at AT TIME ZONE 'America/Fortaleza')::time >= time '09:00'
     AND (p_at AT TIME ZONE 'America/Fortaleza')::time < time '19:31';
$$;
REVOKE ALL ON FUNCTION public.scheduled_mirror_window_open(timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.scheduled_mirror_window_open(timestamptz) TO service_role;
