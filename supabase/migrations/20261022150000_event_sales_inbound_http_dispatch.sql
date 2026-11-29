-- The Fabi queue is consumed by a scoped Vercel endpoint. pg_net only sends a
-- wake-up request; durable jobs, retries and deduplication stay in Postgres.
CREATE SCHEMA IF NOT EXISTS extensions;
CREATE EXTENSION IF NOT EXISTS pg_net WITH SCHEMA extensions;
CREATE EXTENSION IF NOT EXISTS pg_cron;

CREATE OR REPLACE FUNCTION public.claim_event_sales_inbound_job(
  p_account_id uuid, p_worker_id text
) RETURNS SETOF public.event_sales_inbound_jobs
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT public.is_service_role_request() THEN RAISE EXCEPTION 'service_role required'; END IF;
  IF p_account_id <> '871ea986-9d9b-4d7b-a0f8-da44687a1de3'::uuid THEN
    RAISE EXCEPTION 'Queue is restricted to the Fabi account';
  END IF;
  -- Serialize claims across overlapping HTTP ticks and cap total active work.
  PERFORM pg_advisory_xact_lock(871, 20261022);
  UPDATE public.event_sales_inbound_jobs
  SET status = 'queued', locked_at = NULL, locked_by = NULL, available_at = now()
  WHERE account_id = p_account_id AND status = 'processing'
    AND locked_at < now() - interval '2 minutes' AND attempts < max_attempts;
  UPDATE public.event_sales_inbound_jobs
  SET status = 'failed', locked_at = NULL, locked_by = NULL,
      last_error = coalesce(last_error, 'Worker stopped before completing the response')
  WHERE account_id = p_account_id AND status = 'processing'
    AND locked_at < now() - interval '2 minutes' AND attempts >= max_attempts;

  IF (SELECT count(*) FROM public.event_sales_inbound_jobs
      WHERE account_id = p_account_id AND status = 'processing') >= 3 THEN
    RETURN;
  END IF;

  RETURN QUERY
  WITH candidate AS (
    SELECT j.id FROM public.event_sales_inbound_jobs j
    WHERE j.account_id = p_account_id AND j.status = 'queued'
      AND j.available_at <= now() AND j.attempts < j.max_attempts
      AND NOT EXISTS (
        SELECT 1 FROM public.event_sales_inbound_jobs active
        WHERE active.conversation_id = j.conversation_id AND active.status = 'processing'
      )
    ORDER BY j.created_at
    FOR UPDATE SKIP LOCKED LIMIT 1
  )
  UPDATE public.event_sales_inbound_jobs j
  SET status = 'processing', attempts = j.attempts + 1,
      locked_at = now(), locked_by = p_worker_id
  FROM candidate WHERE j.id = candidate.id RETURNING j.*;
END;
$$;
REVOKE ALL ON FUNCTION public.claim_event_sales_inbound_job(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_event_sales_inbound_job(uuid, text) TO service_role;

CREATE OR REPLACE FUNCTION public.dispatch_fabi_inbound_queue()
RETURNS bigint LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  endpoint_secret text;
  request_id bigint;
BEGIN
  -- An idle operation must not burn a Vercel invocation every ten seconds.
  IF NOT EXISTS (
    SELECT 1 FROM public.event_sales_inbound_jobs j
    WHERE j.account_id = '871ea986-9d9b-4d7b-a0f8-da44687a1de3'::uuid
      AND (
        (j.status = 'queued' AND j.available_at <= now())
        OR (j.status = 'processing' AND j.locked_at < now() - interval '2 minutes')
        OR (j.status = 'failed' AND j.escalated_at IS NULL)
      )
  ) THEN RETURN NULL; END IF;
  SELECT decrypted_secret INTO endpoint_secret
  FROM vault.decrypted_secrets WHERE name = 'fabi_inbound_queue_secret'
  LIMIT 1;
  IF endpoint_secret IS NULL THEN RETURN NULL; END IF;

  SELECT net.http_post(
    url := 'https://dominacrm.vercel.app/api/event-sales/inbound-queue',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-event-sales-worker-secret', endpoint_secret
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 60000
  ) INTO request_id;
  RETURN request_id;
END;
$$;
REVOKE ALL ON FUNCTION public.dispatch_fabi_inbound_queue() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.wake_fabi_inbound_queue()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  PERFORM public.dispatch_fabi_inbound_queue();
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.wake_fabi_inbound_queue() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS wake_fabi_inbound_queue ON public.event_sales_inbound_jobs;
CREATE TRIGGER wake_fabi_inbound_queue
  AFTER INSERT ON public.event_sales_inbound_jobs
  FOR EACH ROW EXECUTE FUNCTION public.wake_fabi_inbound_queue();

SELECT cron.schedule(
  'fabi-inbound-queue', '10 seconds',
  'SELECT public.dispatch_fabi_inbound_queue();'
);
