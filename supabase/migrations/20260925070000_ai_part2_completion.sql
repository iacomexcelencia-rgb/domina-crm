-- DOMINA Advanced / Part 2: remaining managed-AI surfaces.
-- Additive and fail-closed. Provider execution still requires the account
-- feature, managed policy, credits and the server-only readiness switch.

CREATE TABLE IF NOT EXISTS public.ai_audio_transcriptions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  conversation_id UUID NOT NULL REFERENCES public.conversations(id) ON DELETE CASCADE,
  message_id UUID NOT NULL REFERENCES public.messages(id) ON DELETE CASCADE,
  usage_id UUID REFERENCES public.ai_usage_ledger(id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'queued'
    CHECK (status IN ('queued', 'processing', 'completed', 'failed')),
  transcript TEXT,
  language TEXT,
  duration_seconds NUMERIC(18, 3),
  model TEXT,
  error_code TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  completed_at TIMESTAMPTZ,
  UNIQUE (account_id, message_id),
  CHECK (duration_seconds IS NULL OR duration_seconds >= 0)
);

CREATE INDEX IF NOT EXISTS ai_audio_transcriptions_conversation_idx
  ON public.ai_audio_transcriptions(conversation_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.ai_manager_daily_summaries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  summary_date DATE NOT NULL,
  usage_id UUID REFERENCES public.ai_usage_ledger(id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'queued'
    CHECK (status IN ('queued', 'processing', 'completed', 'failed')),
  summary TEXT,
  metrics JSONB NOT NULL DEFAULT '{}'::JSONB,
  model TEXT,
  error_code TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  completed_at TIMESTAMPTZ,
  UNIQUE (account_id, summary_date),
  CHECK (jsonb_typeof(metrics) = 'object')
);

CREATE INDEX IF NOT EXISTS ai_manager_daily_summaries_account_date_idx
  ON public.ai_manager_daily_summaries(account_id, summary_date DESC);

CREATE TABLE IF NOT EXISTS public.ai_crm_questions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  requested_by UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  usage_id UUID REFERENCES public.ai_usage_ledger(id) ON DELETE SET NULL,
  question TEXT NOT NULL,
  answer TEXT,
  status TEXT NOT NULL DEFAULT 'queued'
    CHECK (status IN ('queued', 'processing', 'completed', 'failed')),
  model TEXT,
  error_code TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  completed_at TIMESTAMPTZ,
  CHECK (NULLIF(BTRIM(question), '') IS NOT NULL),
  CHECK (CHAR_LENGTH(question) <= 2000)
);

CREATE INDEX IF NOT EXISTS ai_crm_questions_account_created_idx
  ON public.ai_crm_questions(account_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.ai_rate_limit_buckets (
  account_id UUID NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  operation_key TEXT NOT NULL,
  window_started_at TIMESTAMPTZ NOT NULL,
  request_count INTEGER NOT NULL DEFAULT 0 CHECK (request_count >= 0),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (account_id, operation_key)
);

CREATE TABLE IF NOT EXISTS public.ai_spend_alert_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  balance_id UUID NOT NULL REFERENCES public.ai_credit_balances(id) ON DELETE CASCADE,
  threshold_percent SMALLINT NOT NULL CHECK (threshold_percent BETWEEN 1 AND 100),
  consumed_percent NUMERIC(8, 3) NOT NULL CHECK (consumed_percent >= 0),
  consumed_credits BIGINT NOT NULL CHECK (consumed_credits >= 0),
  total_credits BIGINT NOT NULL CHECK (total_credits > 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (balance_id, threshold_percent)
);

ALTER TABLE public.ai_action_events
  ADD COLUMN IF NOT EXISTS idempotency_key TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS ai_action_events_idempotency_idx
  ON public.ai_action_events(account_id, action_key, idempotency_key)
  WHERE idempotency_key IS NOT NULL;

ALTER TABLE public.notifications
  ADD COLUMN IF NOT EXISTS ai_spend_alert_event_id UUID
    REFERENCES public.ai_spend_alert_events(id) ON DELETE CASCADE;

ALTER TABLE public.notifications
  DROP CONSTRAINT IF EXISTS notifications_type_check;
ALTER TABLE public.notifications
  ADD CONSTRAINT notifications_type_check
  CHECK (type IN ('conversation_assigned', 'appointment_reminder', 'ai_spend_alert'));

CREATE UNIQUE INDEX IF NOT EXISTS notifications_ai_spend_alert_unique
  ON public.notifications(user_id, ai_spend_alert_event_id, type)
  WHERE ai_spend_alert_event_id IS NOT NULL AND type = 'ai_spend_alert';

DROP TRIGGER IF EXISTS set_updated_at ON public.ai_audio_transcriptions;
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.ai_audio_transcriptions
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
DROP TRIGGER IF EXISTS set_updated_at ON public.ai_manager_daily_summaries;
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.ai_manager_daily_summaries
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
DROP TRIGGER IF EXISTS set_updated_at ON public.ai_crm_questions;
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.ai_crm_questions
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

ALTER TABLE public.ai_audio_transcriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_manager_daily_summaries ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_crm_questions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_rate_limit_buckets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_spend_alert_events ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.ai_audio_transcriptions FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.ai_manager_daily_summaries FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.ai_crm_questions FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.ai_rate_limit_buckets FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.ai_spend_alert_events FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.ai_audio_transcriptions TO authenticated;
GRANT SELECT ON public.ai_manager_daily_summaries TO authenticated;
GRANT SELECT ON public.ai_crm_questions TO authenticated;
GRANT SELECT ON public.ai_spend_alert_events TO authenticated;
GRANT ALL ON public.ai_audio_transcriptions TO service_role;
GRANT ALL ON public.ai_manager_daily_summaries TO service_role;
GRANT ALL ON public.ai_crm_questions TO service_role;
GRANT ALL ON public.ai_rate_limit_buckets TO service_role;
GRANT ALL ON public.ai_spend_alert_events TO service_role;

CREATE POLICY ai_audio_transcriptions_select ON public.ai_audio_transcriptions FOR SELECT
  USING (public.is_account_member(account_id));
CREATE POLICY ai_manager_daily_summaries_select ON public.ai_manager_daily_summaries FOR SELECT
  USING (public.is_account_member(account_id));
CREATE POLICY ai_crm_questions_select ON public.ai_crm_questions FOR SELECT
  USING (public.is_account_member(account_id) AND requested_by = auth.uid());
CREATE POLICY ai_spend_alert_events_select ON public.ai_spend_alert_events FOR SELECT
  USING (public.is_account_member(account_id, 'admin'));

CREATE OR REPLACE FUNCTION public.consume_ai_rate_limit(
  target_account_id UUID,
  target_operation_key TEXT,
  target_limit INTEGER,
  target_window_seconds INTEGER
) RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_now TIMESTAMPTZ := clock_timestamp();
  v_bucket public.ai_rate_limit_buckets%ROWTYPE;
BEGIN
  IF BTRIM(COALESCE(target_operation_key, '')) = ''
     OR target_limit < 1 OR target_window_seconds < 1 THEN
    RAISE EXCEPTION 'invalid AI rate limit configuration' USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.ai_rate_limit_buckets (
    account_id, operation_key, window_started_at, request_count
  ) VALUES (target_account_id, target_operation_key, v_now, 0)
  ON CONFLICT (account_id, operation_key) DO NOTHING;

  SELECT * INTO v_bucket
  FROM public.ai_rate_limit_buckets
  WHERE account_id = target_account_id AND operation_key = target_operation_key
  FOR UPDATE;

  IF v_bucket.window_started_at + make_interval(secs => target_window_seconds) <= v_now THEN
    UPDATE public.ai_rate_limit_buckets
    SET window_started_at = v_now, request_count = 1, updated_at = v_now
    WHERE account_id = target_account_id AND operation_key = target_operation_key;
    RETURN TRUE;
  END IF;

  IF v_bucket.request_count >= target_limit THEN
    RETURN FALSE;
  END IF;

  UPDATE public.ai_rate_limit_buckets
  SET request_count = request_count + 1, updated_at = v_now
  WHERE account_id = target_account_id AND operation_key = target_operation_key;
  RETURN TRUE;
END;
$$;

CREATE OR REPLACE FUNCTION public.notify_ai_spend_threshold()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_threshold SMALLINT;
  v_total BIGINT;
  v_percent NUMERIC(8, 3);
  v_event_id UUID;
BEGIN
  IF NEW.consumed_credits IS NOT DISTINCT FROM OLD.consumed_credits THEN
    RETURN NEW;
  END IF;
  SELECT spend_alert_percent INTO v_threshold
  FROM public.ai_account_policies WHERE account_id = NEW.account_id;
  v_total := NEW.included_credits + NEW.purchased_credits;
  IF v_threshold IS NULL OR v_total <= 0 THEN RETURN NEW; END IF;
  v_percent := (NEW.consumed_credits::NUMERIC * 100) / v_total;
  IF v_percent < v_threshold THEN RETURN NEW; END IF;

  INSERT INTO public.ai_spend_alert_events (
    account_id, balance_id, threshold_percent, consumed_percent,
    consumed_credits, total_credits
  ) VALUES (
    NEW.account_id, NEW.id, v_threshold, v_percent,
    NEW.consumed_credits, v_total
  )
  ON CONFLICT (balance_id, threshold_percent) DO NOTHING
  RETURNING id INTO v_event_id;

  IF v_event_id IS NOT NULL THEN
    INSERT INTO public.notifications (
      account_id, user_id, type, title, body, ai_spend_alert_event_id
    )
    SELECT
      NEW.account_id, profile.user_id, 'ai_spend_alert',
      'Alerta de créditos de IA',
      FORMAT('O consumo de IA chegou a %s%% do saldo mensal.', FLOOR(v_percent)),
      v_event_id
    FROM public.profiles AS profile
    WHERE profile.account_id = NEW.account_id
      AND profile.account_role IN ('owner', 'admin')
    ON CONFLICT DO NOTHING;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS notify_ai_spend_threshold ON public.ai_credit_balances;
CREATE TRIGGER notify_ai_spend_threshold
AFTER UPDATE OF consumed_credits ON public.ai_credit_balances
FOR EACH ROW EXECUTE FUNCTION public.notify_ai_spend_threshold();

CREATE OR REPLACE FUNCTION public.enqueue_due_ai_daily_summary_jobs()
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_inserted INTEGER := 0;
BEGIN
  INSERT INTO public.ai_manager_daily_summaries (account_id, summary_date)
  SELECT policy.account_id, (NOW() AT TIME ZONE 'UTC')::DATE
  FROM public.ai_account_policies AS policy
  WHERE policy.managed_ai_enabled = TRUE
    AND public.account_has_feature(policy.account_id, 'crm_ai')
  ON CONFLICT (account_id, summary_date) DO NOTHING;

  INSERT INTO public.background_jobs (
    account_id, feature_key, job_type, idempotency_key, payload, priority
  )
  SELECT
    summary.account_id,
    'crm_ai',
    'ai_manager_daily_summary',
    'daily-summary:' || summary.summary_date::TEXT,
    jsonb_build_object('summary_id', summary.id, 'summary_date', summary.summary_date),
    70
  FROM public.ai_manager_daily_summaries AS summary
  WHERE summary.summary_date = (NOW() AT TIME ZONE 'UTC')::DATE
    AND summary.status = 'queued'
  ON CONFLICT (account_id, job_type, idempotency_key) DO NOTHING;
  GET DIAGNOSTICS v_inserted = ROW_COUNT;
  RETURN v_inserted;
END;
$$;

-- Exactly four low-risk actions are executable here. Stage/status/value,
-- proposals, charges, deletion and post-handoff reactivation are absent by
-- design and therefore cannot be performed automatically through this RPC.
CREATE OR REPLACE FUNCTION public.apply_ai_conversation_actions(
  target_insight_id UUID,
  target_idempotency_prefix TEXT
) RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_insight public.ai_conversation_insights%ROWTYPE;
  v_policy public.ai_account_policies%ROWTYPE;
  v_conversation public.conversations%ROWTYPE;
  v_contact public.contacts%ROWTYPE;
  v_deal public.deals%ROWTYPE;
  v_created_task UUID;
  v_assignee UUID;
  v_contact_changes JSONB := '{}'::JSONB;
  v_actions JSONB := '[]'::JSONB;
  v_name TEXT;
  v_company TEXT;
  v_email TEXT;
BEGIN
  IF BTRIM(COALESCE(target_idempotency_prefix, '')) = '' THEN
    RAISE EXCEPTION 'AI action idempotency prefix is required' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_insight FROM public.ai_conversation_insights
  WHERE id = target_insight_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'AI insight not found' USING ERRCODE = 'P0002'; END IF;

  SELECT * INTO v_policy FROM public.ai_account_policies
  WHERE account_id = v_insight.account_id;
  IF NOT FOUND OR v_policy.managed_ai_enabled IS NOT TRUE
     OR NOT public.account_has_feature(v_insight.account_id, 'crm_ai') THEN
    RETURN jsonb_build_object('applied', v_actions, 'reason', 'managed_ai_disabled');
  END IF;

  SELECT * INTO v_conversation FROM public.conversations
  WHERE id = v_insight.conversation_id AND account_id = v_insight.account_id;
  IF NOT FOUND OR v_conversation.ai_disabled THEN
    RETURN jsonb_build_object('applied', v_actions, 'reason', 'conversation_disabled');
  END IF;

  SELECT * INTO v_contact FROM public.contacts
  WHERE id = v_conversation.contact_id AND account_id = v_insight.account_id
  FOR UPDATE;
  SELECT * INTO v_deal FROM public.deals
  WHERE account_id = v_insight.account_id
    AND (conversation_id = v_conversation.id OR contact_id = v_conversation.contact_id)
    AND status NOT IN ('won', 'lost')
  ORDER BY created_at DESC LIMIT 1 FOR UPDATE;

  IF v_policy.allow_fill_empty_fields
     AND NOT EXISTS (
       SELECT 1 FROM public.ai_action_events
       WHERE account_id = v_insight.account_id AND action_key = 'fill_empty_fields'
         AND idempotency_key = target_idempotency_prefix || ':fill_empty_fields'
     ) THEN
    v_name := COALESCE(v_insight.extracted_fields->>'name', v_insight.extracted_fields->>'nome');
    v_company := COALESCE(v_insight.extracted_fields->>'company', v_insight.extracted_fields->>'empresa');
    v_email := v_insight.extracted_fields->>'email';
    IF NULLIF(BTRIM(v_contact.name), '') IS NULL AND NULLIF(BTRIM(v_name), '') IS NOT NULL THEN
      v_contact_changes := v_contact_changes || jsonb_build_object('name', LEFT(BTRIM(v_name), 300));
    END IF;
    IF NULLIF(BTRIM(v_contact.company), '') IS NULL AND NULLIF(BTRIM(v_company), '') IS NOT NULL THEN
      v_contact_changes := v_contact_changes || jsonb_build_object('company', LEFT(BTRIM(v_company), 300));
    END IF;
    IF NULLIF(BTRIM(v_contact.email), '') IS NULL AND NULLIF(BTRIM(v_email), '') IS NOT NULL THEN
      v_contact_changes := v_contact_changes || jsonb_build_object('email', LEFT(BTRIM(v_email), 320));
    END IF;
    IF v_contact_changes <> '{}'::JSONB THEN
      UPDATE public.contacts SET
        name = COALESCE(v_contact_changes->>'name', name),
        company = COALESCE(v_contact_changes->>'company', company),
        email = COALESCE(v_contact_changes->>'email', email)
      WHERE id = v_contact.id;
      INSERT INTO public.ai_action_events (
        account_id, usage_id, conversation_id, action_key, execution_mode,
        target_type, target_id, previous_value, new_value, idempotency_key
      ) VALUES (
        v_insight.account_id, v_insight.usage_id, v_insight.conversation_id,
        'fill_empty_fields', 'automatic', 'contact', v_contact.id,
        jsonb_build_object('name', v_contact.name, 'company', v_contact.company, 'email', v_contact.email),
        v_contact_changes, target_idempotency_prefix || ':fill_empty_fields'
      );
      v_actions := v_actions || '"fill_empty_fields"'::JSONB;
    END IF;
  END IF;

  IF v_policy.allow_create_tasks AND v_insight.suggested_next_task IS NOT NULL
     AND public.account_has_feature(v_insight.account_id, 'sales_actions')
     AND NOT EXISTS (
       SELECT 1 FROM public.ai_action_events
       WHERE account_id = v_insight.account_id AND action_key = 'create_task'
         AND idempotency_key = target_idempotency_prefix || ':create_task'
     ) THEN
    INSERT INTO public.sales_tasks (
      account_id, contact_id, deal_id, conversation_id, created_by,
      assigned_to, title, task_type, priority, origin, due_at, is_primary
    ) VALUES (
      v_insight.account_id, v_conversation.contact_id, v_deal.id,
      v_conversation.id, v_conversation.user_id, v_deal.assigned_to,
      LEFT(v_insight.suggested_next_task, 500), 'follow_up', 'normal', 'ai',
      NOW() + INTERVAL '1 day', FALSE
    ) RETURNING id INTO v_created_task;
    INSERT INTO public.ai_action_events (
      account_id, usage_id, conversation_id, action_key, execution_mode,
      target_type, target_id, new_value, idempotency_key
    ) VALUES (
      v_insight.account_id, v_insight.usage_id, v_insight.conversation_id,
      'create_task', 'automatic', 'sales_task', v_created_task,
      jsonb_build_object('title', v_insight.suggested_next_task),
      target_idempotency_prefix || ':create_task'
    );
    v_actions := v_actions || '"create_task"'::JSONB;
  END IF;

  IF v_policy.allow_update_score AND v_deal.id IS NOT NULL
     AND public.account_has_feature(v_insight.account_id, 'sales_actions')
     AND NOT EXISTS (
       SELECT 1 FROM public.ai_action_events
       WHERE account_id = v_insight.account_id AND action_key = 'update_score'
         AND idempotency_key = target_idempotency_prefix || ':update_score'
     ) THEN
    UPDATE public.deals SET score = v_insight.qualification_score WHERE id = v_deal.id;
    INSERT INTO public.ai_action_events (
      account_id, usage_id, conversation_id, action_key, execution_mode,
      target_type, target_id, previous_value, new_value, idempotency_key
    ) VALUES (
      v_insight.account_id, v_insight.usage_id, v_insight.conversation_id,
      'update_score', 'automatic', 'deal', v_deal.id,
      jsonb_build_object('score', v_deal.score),
      jsonb_build_object('score', v_insight.qualification_score),
      target_idempotency_prefix || ':update_score'
    );
    v_actions := v_actions || '"update_score"'::JSONB;
  END IF;

  IF v_policy.allow_assign_responsible AND v_deal.id IS NOT NULL
     AND v_deal.assigned_to IS NULL
     AND public.account_has_feature(v_insight.account_id, 'sales_actions')
     AND NOT EXISTS (
       SELECT 1 FROM public.ai_action_events
       WHERE account_id = v_insight.account_id AND action_key = 'assign_responsible'
         AND idempotency_key = target_idempotency_prefix || ':assign_responsible'
     ) THEN
    v_assignee := public.assign_deal_round_robin(v_deal.id);
    INSERT INTO public.ai_action_events (
      account_id, usage_id, conversation_id, action_key, execution_mode,
      target_type, target_id, previous_value, new_value, idempotency_key
    ) VALUES (
      v_insight.account_id, v_insight.usage_id, v_insight.conversation_id,
      'assign_responsible', 'automatic', 'deal', v_deal.id,
      jsonb_build_object('assigned_to', NULL),
      jsonb_build_object('assigned_to', v_assignee),
      target_idempotency_prefix || ':assign_responsible'
    );
    v_actions := v_actions || '"assign_responsible"'::JSONB;
  END IF;

  RETURN jsonb_build_object('applied', v_actions);
END;
$$;

ALTER FUNCTION public.consume_ai_rate_limit(UUID, TEXT, INTEGER, INTEGER) OWNER TO postgres;
ALTER FUNCTION public.notify_ai_spend_threshold() OWNER TO postgres;
ALTER FUNCTION public.enqueue_due_ai_daily_summary_jobs() OWNER TO postgres;
ALTER FUNCTION public.apply_ai_conversation_actions(UUID, TEXT) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.consume_ai_rate_limit(UUID, TEXT, INTEGER, INTEGER) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.enqueue_due_ai_daily_summary_jobs() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.apply_ai_conversation_actions(UUID, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.consume_ai_rate_limit(UUID, TEXT, INTEGER, INTEGER) TO service_role;
GRANT EXECUTE ON FUNCTION public.enqueue_due_ai_daily_summary_jobs() TO service_role;
GRANT EXECUTE ON FUNCTION public.apply_ai_conversation_actions(UUID, TEXT) TO service_role;

COMMENT ON TABLE public.ai_audio_transcriptions IS 'Audited transcript per CRM audio message.';
COMMENT ON TABLE public.ai_manager_daily_summaries IS 'One managed-AI manager brief per account and UTC day.';
COMMENT ON TABLE public.ai_crm_questions IS 'Natural-language CRM questions answered from a server-built read-only snapshot; never SQL.';
COMMENT ON FUNCTION public.apply_ai_conversation_actions(UUID, TEXT) IS 'Closed allowlist for four low-risk, policy-controlled automatic actions.';
