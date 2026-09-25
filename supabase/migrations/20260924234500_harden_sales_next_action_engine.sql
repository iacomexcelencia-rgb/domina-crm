-- Follow-up for environments where 20260924233000 was applied while Part 1
-- was still under gate review. Fresh environments receive the same final
-- definitions from the original migration; this migration is intentionally
-- additive/idempotent.

CREATE OR REPLACE FUNCTION public.assign_deal_round_robin(target_deal_id UUID)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_deal public.deals%ROWTYPE;
  v_profile_id UUID;
  v_jwt_role TEXT := current_setting('request.jwt.claim.role', TRUE);
BEGIN
  SELECT * INTO v_deal
  FROM public.deals
  WHERE id = target_deal_id
  FOR UPDATE;

  IF NOT FOUND OR (
    COALESCE(v_jwt_role, '') <> 'service_role'
    AND NOT public.is_account_member(v_deal.account_id, 'agent')
  ) THEN
    RAISE EXCEPTION 'deal not found or access denied';
  END IF;
  IF NOT public.account_has_feature(v_deal.account_id, 'sales_actions') THEN
    RAISE EXCEPTION 'sales_actions is disabled for this account';
  END IF;

  IF v_deal.assigned_to IS NOT NULL THEN
    RETURN v_deal.assigned_to;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.sales_assignment_pool
    WHERE account_id = v_deal.account_id
  ) THEN
    INSERT INTO public.sales_assignment_pool (account_id, profile_id)
    SELECT profile.account_id, profile.id
    FROM public.profiles AS profile
    WHERE profile.account_id = v_deal.account_id
      AND profile.account_role IN ('owner', 'admin', 'agent')
    ON CONFLICT (account_id, profile_id) DO NOTHING;
  END IF;

  SELECT pool.profile_id INTO v_profile_id
  FROM public.sales_assignment_pool AS pool
  WHERE pool.account_id = v_deal.account_id
    AND pool.is_active = TRUE
  ORDER BY
    pool.last_assigned_at ASC NULLS FIRST,
    (pool.assignment_count::NUMERIC / pool.weight) ASC,
    pool.profile_id
  LIMIT 1
  FOR UPDATE SKIP LOCKED;

  IF v_profile_id IS NULL THEN
    RAISE EXCEPTION 'no active round-robin assignee';
  END IF;

  UPDATE public.deals
  SET assigned_to = v_profile_id
  WHERE id = v_deal.id;

  UPDATE public.sales_assignment_pool
  SET assignment_count = assignment_count + 1,
      last_assigned_at = NOW()
  WHERE account_id = v_deal.account_id
    AND profile_id = v_profile_id;

  RETURN v_profile_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.recalculate_deal_score(target_deal_id UUID)
RETURNS SMALLINT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_deal public.deals%ROWTYPE;
  v_probability INTEGER := 0;
  v_score INTEGER := 0;
  v_jwt_role TEXT := current_setting('request.jwt.claim.role', TRUE);
BEGIN
  SELECT * INTO v_deal FROM public.deals WHERE id = target_deal_id FOR UPDATE;
  IF NOT FOUND OR (
    COALESCE(v_jwt_role, '') <> 'service_role'
    AND NOT public.is_account_member(v_deal.account_id, 'agent')
  ) THEN
    RAISE EXCEPTION 'deal not found or access denied';
  END IF;
  IF NOT public.account_has_feature(v_deal.account_id, 'sales_actions') THEN
    RAISE EXCEPTION 'sales_actions is disabled for this account';
  END IF;

  SELECT stage.win_probability INTO v_probability
  FROM public.pipeline_stages AS stage
  WHERE stage.id = v_deal.stage_id;

  v_score := COALESCE(v_probability, 0);
  IF v_deal.assigned_to IS NOT NULL THEN v_score := v_score + 10; END IF;
  IF v_deal.expected_close_date IS NOT NULL THEN v_score := v_score + 5; END IF;
  IF EXISTS (
    SELECT 1 FROM public.sales_tasks t
    WHERE t.deal_id = v_deal.id
      AND t.status IN ('open', 'in_progress')
      AND t.is_primary = TRUE
      AND (t.due_at IS NULL OR t.due_at >= NOW())
  ) THEN v_score := v_score + 15; END IF;
  IF EXISTS (
    SELECT 1 FROM public.sales_tasks t
    WHERE t.deal_id = v_deal.id
      AND t.status IN ('open', 'in_progress')
      AND t.due_at < NOW()
  ) THEN v_score := v_score - 20; END IF;

  v_score := GREATEST(0, LEAST(100, v_score));
  UPDATE public.deals SET score = v_score WHERE id = v_deal.id;
  RETURN v_score::SMALLINT;
END;
$$;

CREATE OR REPLACE FUNCTION public.enqueue_deal_automation_event()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_trigger_type TEXT;
BEGIN
  IF NOT public.account_has_feature(NEW.account_id, 'sales_actions')
     OR NOT public.account_has_feature(NEW.account_id, 'automations') THEN
    RETURN NEW;
  END IF;

  v_trigger_type := CASE NEW.event_type
    WHEN 'stage_changed' THEN 'deal_stage_changed'
    WHEN 'score_changed' THEN 'deal_score_reached'
    ELSE NULL
  END;
  IF v_trigger_type IS NULL THEN RETURN NEW; END IF;

  INSERT INTO public.background_jobs (
    account_id, feature_key, job_type, idempotency_key, payload, priority
  ) VALUES (
    NEW.account_id,
    'sales_actions',
    'automation_trigger',
    'deal-event:' || NEW.id,
    jsonb_build_object(
      'trigger_type', v_trigger_type,
      'contact_id', NEW.contact_id,
      'context', jsonb_build_object(
        'deal_id', NEW.deal_id,
        'event_id', NEW.id,
        'old_data', NEW.old_data,
        'new_data', NEW.new_data,
        'score', CASE
          WHEN NEW.event_type = 'score_changed'
            THEN NEW.new_data->'score'
          ELSE NULL
        END
      )
    ),
    60
  )
  ON CONFLICT (account_id, job_type, idempotency_key) DO NOTHING;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.enqueue_due_sales_automation_jobs()
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_inserted INTEGER := 0;
  v_count INTEGER := 0;
BEGIN
  INSERT INTO public.background_jobs (
    account_id, feature_key, job_type, idempotency_key, payload, priority
  )
  SELECT
    task.account_id,
    'sales_actions',
    'automation_trigger',
    'task-overdue:' || task.id,
    jsonb_build_object(
      'trigger_type', 'task_overdue',
      'contact_id', task.contact_id,
      'context', jsonb_build_object(
        'task_id', task.id,
        'deal_id', task.deal_id,
        'due_at', task.due_at
      )
    ),
    50
  FROM public.sales_tasks AS task
  WHERE task.status IN ('open', 'in_progress')
    AND task.due_at < NOW()
    AND public.account_has_feature(task.account_id, 'sales_actions')
    AND public.account_has_feature(task.account_id, 'automations')
  ON CONFLICT (account_id, job_type, idempotency_key) DO NOTHING;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  v_inserted := v_inserted + v_count;

  INSERT INTO public.background_jobs (
    account_id, feature_key, job_type, idempotency_key, payload, priority
  )
  SELECT
    deal.account_id,
    'sales_actions',
    'automation_trigger',
    'deal-stalled:' || deal.id || ':' ||
      EXTRACT(EPOCH FROM COALESCE(deal.last_activity_at, deal.updated_at, deal.created_at))::BIGINT,
    jsonb_build_object(
      'trigger_type', 'deal_stalled',
      'contact_id', deal.contact_id,
      'context', jsonb_build_object(
        'deal_id', deal.id,
        'last_activity_at', COALESCE(deal.last_activity_at, deal.updated_at, deal.created_at)
      )
    ),
    70
  FROM public.deals AS deal
  JOIN public.sales_action_settings AS settings
    ON settings.account_id = deal.account_id
  WHERE deal.status = 'open'
    AND COALESCE(deal.last_activity_at, deal.updated_at, deal.created_at)
      < NOW() - make_interval(days => settings.stalled_after_days)
    AND public.account_has_feature(deal.account_id, 'sales_actions')
    AND public.account_has_feature(deal.account_id, 'automations')
  ON CONFLICT (account_id, job_type, idempotency_key) DO NOTHING;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_inserted + v_count;
END;
$$;

CREATE OR REPLACE VIEW public.sales_work_queue
WITH (security_invoker = TRUE)
AS
SELECT
  deal.account_id,
  deal.id AS deal_id,
  deal.contact_id,
  deal.conversation_id,
  deal.assigned_to,
  deal.title AS deal_title,
  deal.pipeline_id,
  deal.stage_id,
  deal.score,
  stage.win_probability,
  COALESCE(deal.last_activity_at, deal.updated_at, deal.created_at) AS last_activity_at,
  task.id AS task_id,
  task.title AS task_title,
  task.priority AS task_priority,
  task.status AS task_status,
  task.due_at,
  CASE
    WHEN deal.assigned_to IS NULL THEN 'unassigned'
    WHEN task.id IS NULL THEN 'no_next_action'
    WHEN task.due_at < NOW() THEN 'overdue'
    WHEN COALESCE(deal.last_activity_at, deal.updated_at, deal.created_at)
      < NOW() - make_interval(days => settings.stalled_after_days)
      THEN 'stalled'
    ELSE 'planned'
  END AS queue_reason,
  deal.assigned_to IS NULL AS is_unassigned,
  task.id IS NULL AS has_no_next_action,
  COALESCE(task.due_at < NOW(), FALSE) AS is_overdue,
  COALESCE(deal.last_activity_at, deal.updated_at, deal.created_at)
    < NOW() - make_interval(days => settings.stalled_after_days) AS is_stalled
FROM public.deals AS deal
JOIN public.pipeline_stages AS stage ON stage.id = deal.stage_id
JOIN public.sales_action_settings AS settings
  ON settings.account_id = deal.account_id
LEFT JOIN LATERAL (
  SELECT t.*
  FROM public.sales_tasks AS t
  WHERE t.deal_id = deal.id
    AND t.status IN ('open', 'in_progress')
  ORDER BY t.is_primary DESC, t.due_at ASC NULLS LAST, t.created_at ASC
  LIMIT 1
) AS task ON TRUE
WHERE deal.status = 'open'
  AND public.account_has_feature(deal.account_id, 'sales_actions');

UPDATE public.background_jobs
SET feature_key = 'sales_actions'
WHERE job_type = 'automation_trigger'
  AND feature_key = 'automations'
  AND (
    idempotency_key LIKE 'deal-event:%'
    OR idempotency_key LIKE 'task-overdue:%'
    OR idempotency_key LIKE 'deal-stalled:%'
  );

ALTER FUNCTION public.assign_deal_round_robin(UUID) OWNER TO postgres;
ALTER FUNCTION public.recalculate_deal_score(UUID) OWNER TO postgres;
ALTER FUNCTION public.enqueue_due_sales_automation_jobs() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.assign_deal_round_robin(UUID) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.recalculate_deal_score(UUID) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.enqueue_due_sales_automation_jobs()
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.assign_deal_round_robin(UUID)
  TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.recalculate_deal_score(UUID)
  TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.enqueue_due_sales_automation_jobs()
  TO service_role;

NOTIFY pgrst, 'reload schema';
