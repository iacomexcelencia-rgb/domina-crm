-- Durable, account-scoped inbound queue. The message insert and enqueue share
-- one database transaction, so a timed-out webhook cannot lose an AI turn.
ALTER TABLE public.event_sales_operations
  ADD COLUMN IF NOT EXISTS async_inbound_enabled boolean NOT NULL DEFAULT false;
CREATE TABLE IF NOT EXISTS public.event_sales_inbound_jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id uuid NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  operation_id uuid NOT NULL REFERENCES public.event_sales_operations(id) ON DELETE CASCADE,
  conversation_id uuid NOT NULL REFERENCES public.conversations(id) ON DELETE CASCADE,
  message_id uuid NOT NULL UNIQUE REFERENCES public.messages(id) ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'queued'
    CHECK (status IN ('queued', 'processing', 'completed', 'failed', 'cancelled')),
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  max_attempts integer NOT NULL DEFAULT 3 CHECK (max_attempts > 0),
  available_at timestamptz NOT NULL DEFAULT now(),
  locked_at timestamptz,
  locked_by text,
  last_error text,
  prepared_reply jsonb,
  escalated_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz
);

CREATE INDEX IF NOT EXISTS event_sales_inbound_jobs_due_idx
  ON public.event_sales_inbound_jobs(account_id, available_at, created_at)
  WHERE status = 'queued';
CREATE UNIQUE INDEX IF NOT EXISTS event_sales_inbound_jobs_active_conversation_idx
  ON public.event_sales_inbound_jobs(conversation_id)
  WHERE status = 'processing';
ALTER TABLE public.event_sales_inbound_jobs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.event_sales_inbound_jobs FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.event_sales_inbound_jobs TO service_role;

ALTER TABLE public.mirror_outbound_jobs
  ADD COLUMN IF NOT EXISTS event_sales_inbound_job_id uuid
  REFERENCES public.event_sales_inbound_jobs(id) ON DELETE SET NULL;
ALTER TABLE public.mirror_outbound_jobs
  ADD COLUMN IF NOT EXISTS event_sales_bubble_index smallint;
CREATE UNIQUE INDEX IF NOT EXISTS mirror_event_sales_inbound_bubble_idx
  ON public.mirror_outbound_jobs(event_sales_inbound_job_id, event_sales_bubble_index)
  WHERE event_sales_inbound_job_id IS NOT NULL;

CREATE OR REPLACE FUNCTION public.enqueue_event_sales_inbound_message()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  target_record record;
BEGIN
  IF NEW.sender_type <> 'customer' OR NEW.provider_direction IS DISTINCT FROM 'customer_inbound' THEN
    RETURN NEW;
  END IF;
  SELECT c.account_id, c.whatsapp_config_id, o.id AS operation_id
  INTO target_record
  FROM public.conversations c
  JOIN public.event_sales_operations o
    ON o.account_id = c.account_id
   AND o.whatsapp_config_id = c.whatsapp_config_id
   AND o.status = 'running'
   AND o.ai_enabled = true
   AND o.async_inbound_enabled = true
  WHERE c.id = NEW.conversation_id
    AND c.account_id = '871ea986-9d9b-4d7b-a0f8-da44687a1de3'::uuid
  LIMIT 1;
  IF FOUND THEN
    INSERT INTO public.event_sales_inbound_jobs
      (account_id, operation_id, conversation_id, message_id)
    VALUES
      (target_record.account_id, target_record.operation_id, NEW.conversation_id, NEW.id)
    ON CONFLICT (message_id) DO NOTHING;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.enqueue_event_sales_inbound_message() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS enqueue_event_sales_inbound_message ON public.messages;
CREATE TRIGGER enqueue_event_sales_inbound_message
  AFTER INSERT ON public.messages
  FOR EACH ROW EXECUTE FUNCTION public.enqueue_event_sales_inbound_message();

CREATE OR REPLACE FUNCTION public.claim_event_sales_inbound_job(
  p_account_id uuid, p_worker_id text
) RETURNS SETOF public.event_sales_inbound_jobs
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT public.is_service_role_request() THEN RAISE EXCEPTION 'service_role required'; END IF;
  -- Reclaim a crashed process. The persisted reply plan and bubble keys make
  -- enqueueing idempotent even if a process died after the first bubble.
  UPDATE public.event_sales_inbound_jobs
  SET status = 'queued', locked_at = NULL, locked_by = NULL, available_at = now()
  WHERE account_id = p_account_id AND status = 'processing'
    AND locked_at < now() - interval '2 minutes' AND attempts < max_attempts;
  UPDATE public.event_sales_inbound_jobs
  SET status = 'failed', locked_at = NULL, locked_by = NULL,
      last_error = coalesce(last_error, 'Worker stopped before completing the response')
  WHERE account_id = p_account_id AND status = 'processing'
    AND locked_at < now() - interval '2 minutes' AND attempts >= max_attempts;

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
