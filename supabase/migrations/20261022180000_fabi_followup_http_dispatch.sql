-- Run only the Fabi account's due follow-ups through the existing authenticated
-- queue endpoint. The Mirror continues to deliver the outbound job; this
-- scheduler never enables campaigns or changes another account's operation.
ALTER TABLE public.event_sales_followups
  ADD COLUMN IF NOT EXISTS claimed_at timestamptz;

CREATE OR REPLACE FUNCTION public.claim_due_event_sales_followup(p_account_id uuid)
RETURNS TABLE (
  followup_id uuid,
  operation_id uuid,
  account_id uuid,
  deal_id uuid,
  conversation_id uuid,
  contact_id uuid,
  owner_user_id uuid,
  step integer
)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE selected_followup public.event_sales_followups%ROWTYPE;
BEGIN
  IF NOT public.is_service_role_request() THEN RAISE EXCEPTION 'service role required'; END IF;
  IF p_account_id IS DISTINCT FROM '871ea986-9d9b-4d7b-a0f8-da44687a1de3'::uuid THEN
    RAISE EXCEPTION 'Follow-up scheduler is restricted to the Fabi account';
  END IF;

  UPDATE public.event_sales_followups f
    SET status = 'skipped', claimed_at = NULL
    WHERE f.account_id = p_account_id AND f.status = 'pending'
      AND now() >= f.source_inbound_at + interval '24 hours';
  UPDATE public.event_sales_followups f
    SET status = 'pending', claimed_at = NULL
    WHERE f.account_id = p_account_id AND f.status = 'sending'
      AND f.claimed_at < now() - interval '2 minutes'
      AND now() < f.source_inbound_at + interval '24 hours';

  SELECT f.* INTO selected_followup
  FROM public.event_sales_followups f
  JOIN public.event_sales_operations o ON o.id = f.operation_id
  JOIN public.deals d ON d.id = f.deal_id
  JOIN public.conversations c ON c.id = f.conversation_id
  WHERE f.account_id = p_account_id
    AND f.status = 'pending' AND f.due_at <= now()
    AND now() < f.source_inbound_at + interval '24 hours'
    AND o.account_id = p_account_id AND o.status = 'running' AND o.ai_enabled
    AND d.account_id = p_account_id AND d.status = 'open'
    AND d.stage_id IN ((o.stage_ids->>'new_lead')::uuid,
      (o.stage_ids->>'conversation')::uuid,
      (o.stage_ids->>'interested')::uuid,
      (o.stage_ids->>'link_sent')::uuid)
    AND c.account_id = p_account_id
    AND c.whatsapp_config_id = o.whatsapp_config_id
    AND c.assigned_agent_id IS NULL AND NOT c.ai_autoreply_disabled
    AND (now() AT TIME ZONE o.timezone)::time >= o.send_after
    AND (now() AT TIME ZONE o.timezone)::time < o.send_before
    AND NOT EXISTS (SELECT 1 FROM public.event_sales_opt_outs x
      WHERE x.account_id = p_account_id AND x.contact_id = f.contact_id)
    AND NOT EXISTS (SELECT 1 FROM public.messages m
      WHERE m.conversation_id = f.conversation_id AND m.sender_type = 'customer'
        AND m.created_at > f.source_inbound_at)
    AND (f.step = 1 OR EXISTS (SELECT 1 FROM public.event_sales_followups previous
      WHERE previous.operation_id = f.operation_id
        AND previous.conversation_id = f.conversation_id
        AND previous.source_inbound_at = f.source_inbound_at
        AND previous.step = 1 AND previous.status = 'sent'
        AND previous.sent_at <= now() - interval '4 hours'))
  ORDER BY f.due_at, f.id
  FOR UPDATE OF f SKIP LOCKED LIMIT 1;
  IF selected_followup.id IS NULL THEN RETURN; END IF;
  UPDATE public.event_sales_followups
    SET status = 'sending', claimed_at = now()
    WHERE id = selected_followup.id AND account_id = p_account_id;
  RETURN QUERY SELECT selected_followup.id, selected_followup.operation_id,
    selected_followup.account_id, selected_followup.deal_id,
    selected_followup.conversation_id, selected_followup.contact_id,
    o.created_by, selected_followup.step
  FROM public.event_sales_operations o WHERE o.id = selected_followup.operation_id;
END;
$$;
REVOKE ALL ON FUNCTION public.claim_due_event_sales_followup(uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_due_event_sales_followup(uuid)
  TO service_role;

CREATE TABLE IF NOT EXISTS public.event_sales_followup_scheduler_status (
  account_id uuid PRIMARY KEY REFERENCES public.accounts(id) ON DELETE CASCADE,
  last_seen_at timestamptz NOT NULL
);
ALTER TABLE public.event_sales_followup_scheduler_status ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS event_sales_followup_scheduler_status_read
  ON public.event_sales_followup_scheduler_status;
CREATE POLICY event_sales_followup_scheduler_status_read
  ON public.event_sales_followup_scheduler_status FOR SELECT TO authenticated
  USING (public.is_account_member(account_id));

CREATE OR REPLACE FUNCTION public.dispatch_fabi_followup_queue()
RETURNS bigint LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE endpoint_secret text; request_id bigint;
BEGIN
  SELECT decrypted_secret INTO endpoint_secret
    FROM vault.decrypted_secrets WHERE name = 'fabi_inbound_queue_secret' LIMIT 1;
  IF endpoint_secret IS NULL THEN RETURN NULL; END IF;

  INSERT INTO public.event_sales_followup_scheduler_status(account_id, last_seen_at)
    VALUES ('871ea986-9d9b-4d7b-a0f8-da44687a1de3'::uuid, now())
    ON CONFLICT (account_id) DO UPDATE SET last_seen_at = EXCLUDED.last_seen_at;

  IF NOT EXISTS (
    SELECT 1 FROM public.event_sales_followups f
    JOIN public.event_sales_operations o ON o.id = f.operation_id
    WHERE f.account_id = '871ea986-9d9b-4d7b-a0f8-da44687a1de3'::uuid
      AND o.status = 'running' AND o.ai_enabled
      AND f.due_at <= now()
      AND f.status IN ('pending', 'sending')
      AND (now() AT TIME ZONE o.timezone)::time >= o.send_after
      AND (now() AT TIME ZONE o.timezone)::time < o.send_before
  ) THEN RETURN NULL; END IF;

  SELECT net.http_post(
    url := 'https://dominacrm.vercel.app/api/event-sales/inbound-queue',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-event-sales-worker-secret', endpoint_secret
    ),
    body := '{"kind":"followup"}'::jsonb,
    timeout_milliseconds := 60000
  ) INTO request_id;
  RETURN request_id;
END;
$$;
REVOKE ALL ON FUNCTION public.dispatch_fabi_followup_queue()
  FROM PUBLIC, anon, authenticated;

SELECT cron.schedule(
  'fabi-followup-queue', '* * * * *',
  'SELECT public.dispatch_fabi_followup_queue();'
);

NOTIFY pgrst, 'reload schema';
