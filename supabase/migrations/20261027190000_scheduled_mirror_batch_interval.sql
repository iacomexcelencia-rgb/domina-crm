-- Keep the existing recipient snapshot and outbound queue. Only the batch cadence is configurable.
ALTER TABLE public.scheduled_mirror_batches
  ADD COLUMN IF NOT EXISTS send_interval_minutes integer NOT NULL DEFAULT 2
  CHECK (send_interval_minutes BETWEEN 2 AND 1440);

DO $migration$
DECLARE
  definition text;
  old_rule constant text := 'v_last_sent_at > now() - interval ''2 minutes''';
  new_rule constant text := 'v_last_sent_at > now() - make_interval(mins => v_batch.send_interval_minutes)';
BEGIN
  definition := pg_get_functiondef('public.dispatch_scheduled_mirror_messages()'::regprocedure);
  IF definition IS NULL OR length(definition) - length(replace(definition, old_rule, '')) <> length(old_rule) THEN
    RAISE EXCEPTION 'Scheduled dispatch interval rule differs from the reviewed version';
  END IF;
  EXECUTE replace(definition, old_rule, new_rule);
END;
$migration$;

NOTIFY pgrst, 'reload schema';
