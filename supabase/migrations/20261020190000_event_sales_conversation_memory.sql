BEGIN;

ALTER TABLE public.deals
  ADD COLUMN IF NOT EXISTS event_sales_context jsonb NOT NULL DEFAULT '{}'::jsonb;
COMMENT ON COLUMN public.deals.event_sales_context IS
  'Customer-confirmed sales facts; independent of human notes and payment confirmation.';

CREATE OR REPLACE FUNCTION public.finalize_event_sales_reply(p_job_id uuid)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  outbound public.mirror_outbound_jobs%ROWTYPE;
  current_deal public.deals%ROWTYPE;
  latest_reply boolean;
BEGIN
  IF NOT public.is_service_role_request() THEN RAISE EXCEPTION 'service_role required'; END IF;
  SELECT * INTO outbound FROM public.mirror_outbound_jobs WHERE id = p_job_id FOR UPDATE;
  IF NOT FOUND OR outbound.event_sales_operation_id IS NULL OR outbound.status <> 'sent'
    THEN RETURN false; END IF;
  IF outbound.event_sales_finalized_at IS NOT NULL THEN RETURN true; END IF;
  SELECT NOT EXISTS (SELECT 1 FROM public.messages m
    WHERE m.conversation_id = outbound.conversation_id AND m.sender_type = 'customer'
      AND m.created_at > outbound.event_sales_source_inbound_at) INTO latest_reply;

  IF latest_reply AND outbound.event_sales_deal_id IS NOT NULL THEN
    IF outbound.event_sales_target_stage_id IS NOT NULL AND outbound.event_sales_expected_stage_id IS NOT NULL THEN
      UPDATE public.deals SET stage_id = outbound.event_sales_target_stage_id
        WHERE id = outbound.event_sales_deal_id AND account_id = outbound.account_id
          AND stage_id = outbound.event_sales_expected_stage_id AND status = 'open';
    END IF;
    UPDATE public.deals SET event_sales_context =
      event_sales_context || jsonb_build_object('introduced', true),
      event_sales_summary = left(
        CASE WHEN outbound.content_text ~ 'https://(pag\.ae|pagamento\.pagbank\.com\.br)'
          THEN 'Link enviado · ' ELSE 'IA respondeu · ' END ||
        regexp_replace(coalesce(event_sales_summary, ''), '^(Link enviado · |IA respondeu · )+', ''), 1200)
      WHERE id = outbound.event_sales_deal_id AND account_id = outbound.account_id
      RETURNING * INTO current_deal;

    IF outbound.event_sales_schedule_followups AND current_deal.status = 'open'
       AND outbound.event_sales_source_inbound_at IS NOT NULL
       AND EXISTS (SELECT 1 FROM public.conversations c WHERE c.id = outbound.conversation_id
         AND c.account_id = outbound.account_id AND c.assigned_agent_id IS NULL
         AND NOT c.ai_autoreply_disabled)
       AND EXISTS (SELECT 1 FROM public.event_sales_operations o
         WHERE o.id = outbound.event_sales_operation_id AND o.account_id = outbound.account_id
           AND current_deal.stage_id IN ((o.stage_ids->>'new_lead')::uuid,
             (o.stage_ids->>'conversation')::uuid, (o.stage_ids->>'interested')::uuid,
             (o.stage_ids->>'link_sent')::uuid))
    THEN
      INSERT INTO public.event_sales_followups (
        operation_id, account_id, deal_id, conversation_id, contact_id, step, due_at, source_inbound_at)
      SELECT outbound.event_sales_operation_id, outbound.account_id, current_deal.id,
        outbound.conversation_id, outbound.contact_id, steps.step,
        now() + steps.delay, outbound.event_sales_source_inbound_at
      FROM (VALUES (1, interval '2 hours'), (2, interval '20 hours')) steps(step, delay)
      WHERE now() + steps.delay < outbound.event_sales_source_inbound_at + interval '24 hours'
      ON CONFLICT DO NOTHING;
    END IF;
  END IF;
  UPDATE public.mirror_outbound_jobs SET event_sales_finalized_at = now() WHERE id = outbound.id;
  RETURN true;
END;
$$;
REVOKE ALL ON FUNCTION public.finalize_event_sales_reply(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.finalize_event_sales_reply(uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.claim_due_event_sales_followup()
RETURNS TABLE (
  followup_id uuid, operation_id uuid, account_id uuid, deal_id uuid,
  conversation_id uuid, contact_id uuid, owner_user_id uuid, step integer)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE selected_followup public.event_sales_followups%ROWTYPE;
BEGIN
  IF NOT public.is_service_role_request() THEN RAISE EXCEPTION 'service role required'; END IF;
  UPDATE public.event_sales_followups f SET status = 'skipped'
    WHERE f.status = 'pending' AND now() >= f.source_inbound_at + interval '24 hours';
  SELECT f.* INTO selected_followup
  FROM public.event_sales_followups f
  JOIN public.event_sales_operations o ON o.id = f.operation_id AND o.account_id = f.account_id
  JOIN public.deals d ON d.id = f.deal_id AND d.account_id = f.account_id
  JOIN public.conversations c ON c.id = f.conversation_id AND c.account_id = f.account_id
  WHERE f.status = 'pending' AND f.due_at <= now()
    AND now() < f.source_inbound_at + interval '24 hours'
    AND o.status = 'running' AND o.ai_enabled AND d.status = 'open'
    AND d.stage_id IN ((o.stage_ids->>'new_lead')::uuid, (o.stage_ids->>'conversation')::uuid,
      (o.stage_ids->>'interested')::uuid, (o.stage_ids->>'link_sent')::uuid)
    AND c.whatsapp_config_id = o.whatsapp_config_id
    AND c.assigned_agent_id IS NULL AND NOT c.ai_autoreply_disabled
    AND (now() AT TIME ZONE o.timezone)::time >= o.send_after
    AND (now() AT TIME ZONE o.timezone)::time < o.send_before
    AND NOT EXISTS (SELECT 1 FROM public.event_sales_opt_outs x
      WHERE x.account_id = f.account_id AND x.contact_id = f.contact_id)
    AND NOT EXISTS (SELECT 1 FROM public.messages m
      WHERE m.conversation_id = f.conversation_id AND m.sender_type = 'customer'
        AND m.created_at > f.source_inbound_at)
    -- Do not send both overdue steps together after the night-time window.
    AND (f.step = 1 OR EXISTS (SELECT 1 FROM public.event_sales_followups previous
      WHERE previous.operation_id = f.operation_id AND previous.conversation_id = f.conversation_id
        AND previous.source_inbound_at = f.source_inbound_at AND previous.step = 1
        AND previous.status = 'sent' AND previous.sent_at <= now() - interval '4 hours'))
  ORDER BY f.due_at, f.id
  FOR UPDATE OF f SKIP LOCKED LIMIT 1;
  IF selected_followup.id IS NULL THEN RETURN; END IF;
  UPDATE public.event_sales_followups SET status = 'sending' WHERE id = selected_followup.id;
  RETURN QUERY SELECT selected_followup.id, selected_followup.operation_id,
    selected_followup.account_id, selected_followup.deal_id, selected_followup.conversation_id,
    selected_followup.contact_id, o.created_by, selected_followup.step
    FROM public.event_sales_operations o WHERE o.id = selected_followup.operation_id;
END;
$$;
REVOKE ALL ON FUNCTION public.claim_due_event_sales_followup() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_due_event_sales_followup() TO service_role;

COMMIT;
