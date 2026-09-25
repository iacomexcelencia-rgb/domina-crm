-- ============================================================
-- DOMINA Advanced - Part 1: sales next-action engine
-- Additive only. Every runtime behavior is gated by sales_actions.
-- ============================================================

ALTER TABLE public.pipeline_stages
  ADD COLUMN IF NOT EXISTS win_probability SMALLINT NOT NULL DEFAULT 0
  CHECK (win_probability BETWEEN 0 AND 100);

ALTER TABLE public.deals
  ADD COLUMN IF NOT EXISTS score SMALLINT NOT NULL DEFAULT 0
    CHECK (score BETWEEN 0 AND 100),
  ADD COLUMN IF NOT EXISTS stage_entered_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS last_activity_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS deals_account_status_activity_idx
  ON public.deals(account_id, status, last_activity_at);
CREATE INDEX IF NOT EXISTS deals_account_assignee_open_idx
  ON public.deals(account_id, assigned_to)
  WHERE status = 'open';

CREATE TABLE IF NOT EXISTS public.sales_action_settings (
  account_id UUID PRIMARY KEY REFERENCES public.accounts(id) ON DELETE CASCADE,
  stalled_after_days INTEGER NOT NULL DEFAULT 7
    CHECK (stalled_after_days BETWEEN 1 AND 365),
  first_response_sla_minutes INTEGER NOT NULL DEFAULT 15
    CHECK (first_response_sla_minutes BETWEEN 1 AND 10080),
  score_rules JSONB NOT NULL DEFAULT '{}'::JSONB,
  timezone TEXT NOT NULL DEFAULT 'America/Fortaleza',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO public.sales_action_settings (account_id)
SELECT account.id
FROM public.accounts AS account
ON CONFLICT (account_id) DO NOTHING;

CREATE OR REPLACE FUNCTION public.seed_sales_action_settings()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  INSERT INTO public.sales_action_settings (account_id)
  VALUES (NEW.id)
  ON CONFLICT (account_id) DO NOTHING;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS seed_sales_action_settings_after_account_insert
  ON public.accounts;
CREATE TRIGGER seed_sales_action_settings_after_account_insert
AFTER INSERT ON public.accounts
FOR EACH ROW EXECUTE FUNCTION public.seed_sales_action_settings();

CREATE TABLE IF NOT EXISTS public.sales_tasks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  contact_id UUID REFERENCES public.contacts(id) ON DELETE SET NULL,
  deal_id UUID REFERENCES public.deals(id) ON DELETE CASCADE,
  conversation_id UUID REFERENCES public.conversations(id) ON DELETE SET NULL,
  created_by UUID NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  assigned_to UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  title TEXT NOT NULL CHECK (NULLIF(BTRIM(title), '') IS NOT NULL),
  details TEXT,
  task_type TEXT NOT NULL DEFAULT 'follow_up'
    CHECK (task_type IN ('call', 'message', 'meeting', 'follow_up', 'other')),
  priority TEXT NOT NULL DEFAULT 'normal'
    CHECK (priority IN ('low', 'normal', 'high', 'urgent')),
  status TEXT NOT NULL DEFAULT 'open'
    CHECK (status IN ('open', 'in_progress', 'completed', 'cancelled')),
  origin TEXT NOT NULL DEFAULT 'manual'
    CHECK (origin IN ('manual', 'automation', 'ai', 'system')),
  due_at TIMESTAMPTZ,
  is_primary BOOLEAN NOT NULL DEFAULT FALSE,
  completed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS sales_tasks_account_due_idx
  ON public.sales_tasks(account_id, status, due_at);
CREATE INDEX IF NOT EXISTS sales_tasks_assignee_due_idx
  ON public.sales_tasks(account_id, assigned_to, status, due_at);
CREATE INDEX IF NOT EXISTS sales_tasks_contact_idx
  ON public.sales_tasks(contact_id, created_at DESC);
CREATE INDEX IF NOT EXISTS sales_tasks_conversation_idx
  ON public.sales_tasks(conversation_id, created_at DESC);
CREATE INDEX IF NOT EXISTS sales_tasks_deal_idx
  ON public.sales_tasks(deal_id, created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS sales_tasks_one_open_primary_per_deal_idx
  ON public.sales_tasks(deal_id)
  WHERE deal_id IS NOT NULL
    AND is_primary = TRUE
    AND status IN ('open', 'in_progress');

CREATE TABLE IF NOT EXISTS public.deal_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  deal_id UUID NOT NULL REFERENCES public.deals(id) ON DELETE CASCADE,
  contact_id UUID REFERENCES public.contacts(id) ON DELETE SET NULL,
  actor_user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  event_type TEXT NOT NULL CHECK (
    event_type IN (
      'created', 'stage_changed', 'assignee_changed', 'status_changed',
      'value_changed', 'task_created', 'task_updated', 'task_completed',
      'qualification_changed', 'score_changed'
    )
  ),
  old_data JSONB NOT NULL DEFAULT '{}'::JSONB,
  new_data JSONB NOT NULL DEFAULT '{}'::JSONB,
  metadata JSONB NOT NULL DEFAULT '{}'::JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS deal_events_deal_created_idx
  ON public.deal_events(deal_id, created_at DESC);
CREATE INDEX IF NOT EXISTS deal_events_account_type_created_idx
  ON public.deal_events(account_id, event_type, created_at DESC);

CREATE TABLE IF NOT EXISTS public.sales_assignment_pool (
  account_id UUID NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  profile_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  weight SMALLINT NOT NULL DEFAULT 1 CHECK (weight BETWEEN 1 AND 20),
  assignment_count BIGINT NOT NULL DEFAULT 0,
  last_assigned_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (account_id, profile_id)
);

CREATE INDEX IF NOT EXISTS sales_assignment_pool_next_idx
  ON public.sales_assignment_pool(
    account_id,
    is_active,
    last_assigned_at,
    assignment_count
  );

CREATE OR REPLACE FUNCTION public.validate_sales_task_links()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF NOT public.account_has_feature(NEW.account_id, 'sales_actions') THEN
    RAISE EXCEPTION 'sales_actions is disabled for this account';
  END IF;

  IF NEW.contact_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.contacts c
    WHERE c.id = NEW.contact_id AND c.account_id = NEW.account_id
  ) THEN
    RAISE EXCEPTION 'contact does not belong to task account';
  END IF;

  IF NEW.deal_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.deals d
    WHERE d.id = NEW.deal_id
      AND d.account_id = NEW.account_id
      AND (NEW.contact_id IS NULL OR d.contact_id = NEW.contact_id)
  ) THEN
    RAISE EXCEPTION 'deal does not belong to task account/contact';
  END IF;

  IF NEW.conversation_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.conversations c
    WHERE c.id = NEW.conversation_id
      AND c.account_id = NEW.account_id
      AND (NEW.contact_id IS NULL OR c.contact_id = NEW.contact_id)
  ) THEN
    RAISE EXCEPTION 'conversation does not belong to task account/contact';
  END IF;

  IF NEW.assigned_to IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.profiles p
    WHERE p.id = NEW.assigned_to AND p.account_id = NEW.account_id
  ) THEN
    RAISE EXCEPTION 'assignee does not belong to task account';
  END IF;

  IF NEW.status = 'completed' AND NEW.completed_at IS NULL THEN
    NEW.completed_at := NOW();
  ELSIF NEW.status <> 'completed' THEN
    NEW.completed_at := NULL;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS validate_sales_task_links ON public.sales_tasks;
CREATE TRIGGER validate_sales_task_links
BEFORE INSERT OR UPDATE ON public.sales_tasks
FOR EACH ROW EXECUTE FUNCTION public.validate_sales_task_links();

DROP TRIGGER IF EXISTS set_updated_at ON public.sales_tasks;
CREATE TRIGGER set_updated_at
BEFORE UPDATE ON public.sales_tasks
FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

DROP TRIGGER IF EXISTS set_updated_at ON public.sales_action_settings;
CREATE TRIGGER set_updated_at
BEFORE UPDATE ON public.sales_action_settings
FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

DROP TRIGGER IF EXISTS set_updated_at ON public.sales_assignment_pool;
CREATE TRIGGER set_updated_at
BEFORE UPDATE ON public.sales_assignment_pool
FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

CREATE OR REPLACE FUNCTION public.prepare_deal_sales_activity()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF NOT public.account_has_feature(NEW.account_id, 'sales_actions') THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' THEN
    NEW.stage_entered_at := COALESCE(NEW.stage_entered_at, NOW());
    NEW.last_activity_at := COALESCE(NEW.last_activity_at, NOW());
  ELSE
    IF NEW.stage_id IS DISTINCT FROM OLD.stage_id THEN
      NEW.stage_entered_at := NOW();
    END IF;
    IF ROW(NEW.stage_id, NEW.assigned_to, NEW.status, NEW.value,
           NEW.qualification_criterion_id, NEW.disqualification_criterion_id)
       IS DISTINCT FROM
       ROW(OLD.stage_id, OLD.assigned_to, OLD.status, OLD.value,
           OLD.qualification_criterion_id, OLD.disqualification_criterion_id) THEN
      NEW.last_activity_at := NOW();
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS prepare_deal_sales_activity ON public.deals;
CREATE TRIGGER prepare_deal_sales_activity
BEFORE INSERT OR UPDATE ON public.deals
FOR EACH ROW EXECUTE FUNCTION public.prepare_deal_sales_activity();

CREATE OR REPLACE FUNCTION public.append_deal_events()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_actor UUID := auth.uid();
BEGIN
  IF NOT public.account_has_feature(NEW.account_id, 'sales_actions') THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' THEN
    INSERT INTO public.deal_events (
      account_id, deal_id, contact_id, actor_user_id, event_type, new_data
    ) VALUES (
      NEW.account_id, NEW.id, NEW.contact_id, v_actor, 'created',
      jsonb_build_object('stage_id', NEW.stage_id, 'status', NEW.status,
                         'assigned_to', NEW.assigned_to, 'value', NEW.value)
    );
    RETURN NEW;
  END IF;

  IF NEW.stage_id IS DISTINCT FROM OLD.stage_id THEN
    INSERT INTO public.deal_events (
      account_id, deal_id, contact_id, actor_user_id, event_type,
      old_data, new_data
    ) VALUES (
      NEW.account_id, NEW.id, NEW.contact_id, v_actor, 'stage_changed',
      jsonb_build_object('stage_id', OLD.stage_id),
      jsonb_build_object('stage_id', NEW.stage_id)
    );
  END IF;
  IF NEW.assigned_to IS DISTINCT FROM OLD.assigned_to THEN
    INSERT INTO public.deal_events (
      account_id, deal_id, contact_id, actor_user_id, event_type,
      old_data, new_data
    ) VALUES (
      NEW.account_id, NEW.id, NEW.contact_id, v_actor, 'assignee_changed',
      jsonb_build_object('assigned_to', OLD.assigned_to),
      jsonb_build_object('assigned_to', NEW.assigned_to)
    );
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status THEN
    INSERT INTO public.deal_events (
      account_id, deal_id, contact_id, actor_user_id, event_type,
      old_data, new_data
    ) VALUES (
      NEW.account_id, NEW.id, NEW.contact_id, v_actor, 'status_changed',
      jsonb_build_object('status', OLD.status),
      jsonb_build_object('status', NEW.status)
    );
  END IF;
  IF NEW.value IS DISTINCT FROM OLD.value THEN
    INSERT INTO public.deal_events (
      account_id, deal_id, contact_id, actor_user_id, event_type,
      old_data, new_data
    ) VALUES (
      NEW.account_id, NEW.id, NEW.contact_id, v_actor, 'value_changed',
      jsonb_build_object('value', OLD.value),
      jsonb_build_object('value', NEW.value)
    );
  END IF;
  IF ROW(NEW.qualification_criterion_id, NEW.disqualification_criterion_id)
     IS DISTINCT FROM
     ROW(OLD.qualification_criterion_id, OLD.disqualification_criterion_id) THEN
    INSERT INTO public.deal_events (
      account_id, deal_id, contact_id, actor_user_id, event_type,
      old_data, new_data
    ) VALUES (
      NEW.account_id, NEW.id, NEW.contact_id, v_actor,
      'qualification_changed',
      jsonb_build_object(
        'qualification_criterion_id', OLD.qualification_criterion_id,
        'disqualification_criterion_id', OLD.disqualification_criterion_id
      ),
      jsonb_build_object(
        'qualification_criterion_id', NEW.qualification_criterion_id,
        'disqualification_criterion_id', NEW.disqualification_criterion_id
      )
    );
  END IF;
  IF NEW.score IS DISTINCT FROM OLD.score THEN
    INSERT INTO public.deal_events (
      account_id, deal_id, contact_id, actor_user_id, event_type,
      old_data, new_data
    ) VALUES (
      NEW.account_id, NEW.id, NEW.contact_id, v_actor, 'score_changed',
      jsonb_build_object('score', OLD.score),
      jsonb_build_object('score', NEW.score)
    );
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS append_deal_events ON public.deals;
CREATE TRIGGER append_deal_events
AFTER INSERT OR UPDATE ON public.deals
FOR EACH ROW EXECUTE FUNCTION public.append_deal_events();

CREATE OR REPLACE FUNCTION public.append_sales_task_event()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_event_type TEXT;
BEGIN
  IF NEW.deal_id IS NULL THEN RETURN NEW; END IF;
  v_event_type := CASE
    WHEN TG_OP = 'INSERT' THEN 'task_created'
    WHEN NEW.status = 'completed' AND OLD.status IS DISTINCT FROM 'completed'
      THEN 'task_completed'
    ELSE 'task_updated'
  END;

  INSERT INTO public.deal_events (
    account_id, deal_id, contact_id, actor_user_id, event_type,
    old_data, new_data, metadata
  ) VALUES (
    NEW.account_id, NEW.deal_id, NEW.contact_id, auth.uid(), v_event_type,
    CASE WHEN TG_OP = 'UPDATE' THEN
      jsonb_build_object('status', OLD.status, 'due_at', OLD.due_at,
                         'assigned_to', OLD.assigned_to)
    ELSE '{}'::JSONB END,
    jsonb_build_object('status', NEW.status, 'due_at', NEW.due_at,
                       'assigned_to', NEW.assigned_to),
    jsonb_build_object('task_id', NEW.id, 'origin', NEW.origin,
                       'is_primary', NEW.is_primary)
  );

  UPDATE public.deals
  SET last_activity_at = NOW()
  WHERE id = NEW.deal_id;
  PERFORM public.recalculate_deal_score(NEW.deal_id);
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS append_sales_task_event ON public.sales_tasks;
CREATE TRIGGER append_sales_task_event
AFTER INSERT OR UPDATE ON public.sales_tasks
FOR EACH ROW EXECUTE FUNCTION public.append_sales_task_event();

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

  -- Concurrent retries for the same deal must be idempotent. The row lock
  -- above serializes callers; once the first caller assigns the deal, every
  -- later caller returns the same owner without incrementing the pool again.
  IF v_deal.assigned_to IS NOT NULL THEN
    RETURN v_deal.assigned_to;
  END IF;

  -- A fresh Advanced account works without setup: eligible operational
  -- members are added once, and admins can later pause or weight them.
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

CREATE OR REPLACE FUNCTION public.refresh_deal_score_after_change()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF public.account_has_feature(NEW.account_id, 'sales_actions')
     AND (
       TG_OP = 'INSERT'
       OR NEW.stage_id IS DISTINCT FROM OLD.stage_id
       OR NEW.assigned_to IS DISTINCT FROM OLD.assigned_to
       OR NEW.expected_close_date IS DISTINCT FROM OLD.expected_close_date
     ) THEN
    PERFORM public.recalculate_deal_score(NEW.id);
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS refresh_deal_score_after_change ON public.deals;
CREATE TRIGGER refresh_deal_score_after_change
AFTER INSERT OR UPDATE ON public.deals
FOR EACH ROW EXECUTE FUNCTION public.refresh_deal_score_after_change();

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

DROP TRIGGER IF EXISTS enqueue_deal_automation_event ON public.deal_events;
CREATE TRIGGER enqueue_deal_automation_event
AFTER INSERT ON public.deal_events
FOR EACH ROW EXECUTE FUNCTION public.enqueue_deal_automation_event();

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

ALTER FUNCTION public.enqueue_due_sales_automation_jobs() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.enqueue_due_sales_automation_jobs()
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.enqueue_due_sales_automation_jobs()
  TO service_role;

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

CREATE OR REPLACE VIEW public.conversation_first_response_metrics
WITH (security_invoker = TRUE)
AS
SELECT
  conversation.account_id,
  conversation.id AS conversation_id,
  conversation.contact_id,
  inbound.first_inbound_at,
  outbound.first_response_at,
  CASE
    WHEN outbound.first_response_at IS NULL THEN NULL
    ELSE EXTRACT(EPOCH FROM (outbound.first_response_at - inbound.first_inbound_at))::BIGINT
  END AS first_response_seconds
FROM public.conversations AS conversation
JOIN LATERAL (
  SELECT MIN(message.created_at) AS first_inbound_at
  FROM public.messages AS message
  WHERE message.conversation_id = conversation.id
    AND message.sender_type = 'customer'
) AS inbound ON inbound.first_inbound_at IS NOT NULL
LEFT JOIN LATERAL (
  SELECT MIN(message.created_at) AS first_response_at
  FROM public.messages AS message
  WHERE message.conversation_id = conversation.id
    AND message.sender_type IN ('agent', 'bot')
    AND message.created_at >= inbound.first_inbound_at
) AS outbound ON TRUE
WHERE public.account_has_feature(conversation.account_id, 'sales_actions');

ALTER TABLE public.sales_tasks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.deal_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sales_action_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sales_assignment_pool ENABLE ROW LEVEL SECURITY;

CREATE POLICY sales_tasks_select ON public.sales_tasks FOR SELECT
  USING (public.is_account_member(account_id)
    AND public.account_has_feature(account_id, 'sales_actions'));
CREATE POLICY sales_tasks_insert ON public.sales_tasks FOR INSERT
  WITH CHECK (public.is_account_member(account_id, 'agent')
    AND created_by = auth.uid()
    AND public.account_has_feature(account_id, 'sales_actions'));
CREATE POLICY sales_tasks_update ON public.sales_tasks FOR UPDATE
  USING (public.is_account_member(account_id, 'agent')
    AND public.account_has_feature(account_id, 'sales_actions'))
  WITH CHECK (public.is_account_member(account_id, 'agent')
    AND public.account_has_feature(account_id, 'sales_actions'));
CREATE POLICY sales_tasks_delete ON public.sales_tasks FOR DELETE
  USING (public.is_account_member(account_id, 'admin')
    AND public.account_has_feature(account_id, 'sales_actions'));

CREATE POLICY deal_events_select ON public.deal_events FOR SELECT
  USING (public.is_account_member(account_id)
    AND public.account_has_feature(account_id, 'sales_actions'));

CREATE POLICY sales_action_settings_select ON public.sales_action_settings
  FOR SELECT USING (public.is_account_member(account_id)
    AND public.account_has_feature(account_id, 'sales_actions'));
CREATE POLICY sales_action_settings_update ON public.sales_action_settings
  FOR UPDATE USING (public.is_account_member(account_id, 'admin')
    AND public.account_has_feature(account_id, 'sales_actions'))
  WITH CHECK (public.is_account_member(account_id, 'admin')
    AND public.account_has_feature(account_id, 'sales_actions'));

CREATE POLICY sales_assignment_pool_select ON public.sales_assignment_pool
  FOR SELECT USING (public.is_account_member(account_id)
    AND public.account_has_feature(account_id, 'sales_actions'));
CREATE POLICY sales_assignment_pool_modify ON public.sales_assignment_pool
  FOR ALL USING (public.is_account_member(account_id, 'admin')
    AND public.account_has_feature(account_id, 'sales_actions'))
  WITH CHECK (public.is_account_member(account_id, 'admin')
    AND public.account_has_feature(account_id, 'sales_actions'));

REVOKE INSERT, UPDATE, DELETE ON public.deal_events FROM authenticated;
GRANT SELECT ON public.deal_events,
  public.sales_work_queue,
  public.conversation_first_response_metrics TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.sales_tasks TO authenticated;
GRANT SELECT, UPDATE ON public.sales_action_settings TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.sales_assignment_pool TO authenticated;
GRANT EXECUTE ON FUNCTION public.assign_deal_round_robin(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.recalculate_deal_score(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.assign_deal_round_robin(UUID) TO service_role;
GRANT EXECUTE ON FUNCTION public.recalculate_deal_score(UUID) TO service_role;

NOTIFY pgrst, 'reload schema';
