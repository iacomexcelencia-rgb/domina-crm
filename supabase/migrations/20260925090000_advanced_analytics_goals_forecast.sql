-- DOMINA Advanced / Part 3: account-scoped analytics, goals and forecast.
-- Additive only. Runtime reads and attribution capture are gated by
-- advanced_analytics, which remains disabled for every existing account.

CREATE TABLE IF NOT EXISTS public.analytics_goals (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  month DATE NOT NULL,
  pipeline_id UUID REFERENCES public.pipelines(id) ON DELETE CASCADE,
  assignee_id UUID REFERENCES public.profiles(id) ON DELETE CASCADE,
  revenue_target NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (revenue_target >= 0),
  won_deals_target INTEGER NOT NULL DEFAULT 0 CHECK (won_deals_target >= 0),
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  updated_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (month = DATE_TRUNC('month', month)::DATE)
);

CREATE UNIQUE INDEX IF NOT EXISTS analytics_goals_scope_month_key
  ON public.analytics_goals(account_id, month, pipeline_id, assignee_id)
  NULLS NOT DISTINCT;
CREATE INDEX IF NOT EXISTS analytics_goals_account_month_idx
  ON public.analytics_goals(account_id, month DESC);

CREATE TABLE IF NOT EXISTS public.deal_attributions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  deal_id UUID NOT NULL REFERENCES public.deals(id) ON DELETE CASCADE,
  source_type TEXT NOT NULL CHECK (source_type IN (
    'radar', 'campaign', 'whatsapp', 'manual', 'import', 'webchat',
    'instagram', 'messenger', 'email', 'unknown'
  )),
  source_id UUID,
  channel_key TEXT,
  evidence_type TEXT NOT NULL,
  confidence SMALLINT NOT NULL DEFAULT 100 CHECK (confidence BETWEEN 0 AND 100),
  evidence JSONB NOT NULL DEFAULT '{}'::JSONB CHECK (jsonb_typeof(evidence) = 'object'),
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(deal_id)
);

CREATE INDEX IF NOT EXISTS deal_attributions_account_source_idx
  ON public.deal_attributions(account_id, source_type, created_at DESC);
CREATE INDEX IF NOT EXISTS deal_attributions_source_id_idx
  ON public.deal_attributions(account_id, source_id)
  WHERE source_id IS NOT NULL;

ALTER TABLE public.analytics_goals ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.deal_attributions ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.analytics_goals, public.deal_attributions
  FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.analytics_goals TO authenticated;
GRANT SELECT ON public.deal_attributions TO authenticated;
GRANT ALL ON public.analytics_goals, public.deal_attributions TO service_role;

CREATE POLICY analytics_goals_select ON public.analytics_goals FOR SELECT
  USING (
    public.is_account_member(account_id, 'admin')
    AND public.account_has_feature(account_id, 'advanced_analytics')
  );
CREATE POLICY analytics_goals_insert ON public.analytics_goals FOR INSERT
  WITH CHECK (
    public.is_account_member(account_id, 'admin')
    AND created_by = auth.uid()
    AND updated_by = auth.uid()
    AND public.account_has_feature(account_id, 'advanced_analytics')
  );
CREATE POLICY analytics_goals_update ON public.analytics_goals FOR UPDATE
  USING (
    public.is_account_member(account_id, 'admin')
    AND public.account_has_feature(account_id, 'advanced_analytics')
  )
  WITH CHECK (
    public.is_account_member(account_id, 'admin')
    AND updated_by = auth.uid()
    AND public.account_has_feature(account_id, 'advanced_analytics')
  );
CREATE POLICY analytics_goals_delete ON public.analytics_goals FOR DELETE
  USING (
    public.is_account_member(account_id, 'admin')
    AND public.account_has_feature(account_id, 'advanced_analytics')
  );

CREATE POLICY deal_attributions_select ON public.deal_attributions FOR SELECT
  USING (
    public.is_account_member(account_id, 'admin')
    AND public.account_has_feature(account_id, 'advanced_analytics')
  );

DROP TRIGGER IF EXISTS set_updated_at ON public.analytics_goals;
CREATE TRIGGER set_updated_at
  BEFORE UPDATE ON public.analytics_goals
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
DROP TRIGGER IF EXISTS set_updated_at ON public.deal_attributions;
CREATE TRIGGER set_updated_at
  BEFORE UPDATE ON public.deal_attributions
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

CREATE OR REPLACE FUNCTION public.validate_analytics_goal_scope()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF NEW.pipeline_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.pipelines p
    WHERE p.id = NEW.pipeline_id AND p.account_id = NEW.account_id
  ) THEN
    RAISE EXCEPTION 'pipeline does not belong to goal account' USING ERRCODE = '23514';
  END IF;
  IF NEW.assignee_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.profiles p
    WHERE p.id = NEW.assignee_id AND p.account_id = NEW.account_id
  ) THEN
    RAISE EXCEPTION 'assignee does not belong to goal account' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS validate_analytics_goal_scope ON public.analytics_goals;
CREATE TRIGGER validate_analytics_goal_scope
  BEFORE INSERT OR UPDATE ON public.analytics_goals
  FOR EACH ROW EXECUTE FUNCTION public.validate_analytics_goal_scope();

CREATE OR REPLACE FUNCTION public.record_deal_attribution(
  target_deal_id UUID,
  target_source_type TEXT,
  target_source_id UUID DEFAULT NULL,
  target_channel_key TEXT DEFAULT NULL,
  target_evidence_type TEXT DEFAULT 'explicit',
  target_confidence SMALLINT DEFAULT 100,
  target_evidence JSONB DEFAULT '{}'::JSONB
) RETURNS public.deal_attributions
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_deal public.deals%ROWTYPE;
  v_result public.deal_attributions%ROWTYPE;
  v_is_service BOOLEAN := public.is_service_role_request();
BEGIN
  IF target_source_type NOT IN (
    'radar', 'campaign', 'whatsapp', 'manual', 'import', 'webchat',
    'instagram', 'messenger', 'email', 'unknown'
  ) THEN
    RAISE EXCEPTION 'invalid attribution source' USING ERRCODE = '22023';
  END IF;
  IF target_confidence < 0 OR target_confidence > 100 THEN
    RAISE EXCEPTION 'invalid attribution confidence' USING ERRCODE = '22023';
  END IF;
  IF jsonb_typeof(COALESCE(target_evidence, '{}'::JSONB)) <> 'object' THEN
    RAISE EXCEPTION 'attribution evidence must be an object' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_deal FROM public.deals WHERE id = target_deal_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'deal not found' USING ERRCODE = 'P0002';
  END IF;

  -- Attribution collection is a no-op until the company explicitly receives
  -- the feature. This preserves all Base accounts, including Kleisso.
  IF NOT public.account_has_feature(v_deal.account_id, 'advanced_analytics') THEN
    RETURN NULL;
  END IF;
  IF NOT v_is_service AND NOT public.is_account_member(v_deal.account_id, 'agent') THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;

  IF target_source_type = 'radar' AND target_source_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.radar_prospects r
    WHERE r.id = target_source_id
      AND r.account_id = v_deal.account_id
      AND r.converted_deal_id = v_deal.id
  ) THEN
    RAISE EXCEPTION 'radar evidence does not match deal' USING ERRCODE = '23514';
  END IF;
  IF target_source_type = 'campaign' AND target_source_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.broadcasts b
    WHERE b.id = target_source_id AND b.account_id = v_deal.account_id
  ) THEN
    RAISE EXCEPTION 'campaign does not belong to deal account' USING ERRCODE = '23514';
  END IF;
  IF target_source_type = 'whatsapp' AND target_source_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.whatsapp_config w
    WHERE w.id = target_source_id AND w.account_id = v_deal.account_id
  ) THEN
    RAISE EXCEPTION 'channel does not belong to deal account' USING ERRCODE = '23514';
  END IF;

  INSERT INTO public.deal_attributions (
    account_id, deal_id, source_type, source_id, channel_key,
    evidence_type, confidence, evidence, created_by
  ) VALUES (
    v_deal.account_id, v_deal.id, target_source_type, target_source_id,
    NULLIF(BTRIM(target_channel_key), ''),
    COALESCE(NULLIF(BTRIM(target_evidence_type), ''), 'explicit'),
    target_confidence, COALESCE(target_evidence, '{}'::JSONB), auth.uid()
  )
  ON CONFLICT (deal_id) DO UPDATE SET
    source_type = EXCLUDED.source_type,
    source_id = EXCLUDED.source_id,
    channel_key = EXCLUDED.channel_key,
    evidence_type = EXCLUDED.evidence_type,
    confidence = EXCLUDED.confidence,
    evidence = EXCLUDED.evidence,
    created_by = COALESCE(EXCLUDED.created_by, public.deal_attributions.created_by),
    updated_at = NOW()
  WHERE EXCLUDED.confidence >= public.deal_attributions.confidence
  RETURNING * INTO v_result;

  IF v_result.id IS NULL THEN
    SELECT * INTO v_result FROM public.deal_attributions WHERE deal_id = v_deal.id;
  END IF;
  RETURN v_result;
END;
$$;

ALTER FUNCTION public.record_deal_attribution(UUID, TEXT, UUID, TEXT, TEXT, SMALLINT, JSONB)
  OWNER TO postgres;
REVOKE ALL ON FUNCTION public.record_deal_attribution(UUID, TEXT, UUID, TEXT, TEXT, SMALLINT, JSONB)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.record_deal_attribution(UUID, TEXT, UUID, TEXT, TEXT, SMALLINT, JSONB)
  TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.capture_deal_channel_attribution()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_channel_id UUID;
BEGIN
  IF NOT public.account_has_feature(NEW.account_id, 'advanced_analytics') THEN
    RETURN NEW;
  END IF;
  v_channel_id := NEW.whatsapp_config_id;
  IF v_channel_id IS NULL AND NEW.conversation_id IS NOT NULL THEN
    SELECT c.whatsapp_config_id INTO v_channel_id
    FROM public.conversations c
    WHERE c.id = NEW.conversation_id AND c.account_id = NEW.account_id;
  END IF;
  IF v_channel_id IS NOT NULL THEN
    PERFORM public.record_deal_attribution(
      NEW.id, 'whatsapp', v_channel_id, 'whatsapp:' || v_channel_id::TEXT,
      'conversation_linked_at_creation', 80,
      jsonb_build_object('conversation_id', NEW.conversation_id)
    );
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS capture_deal_channel_attribution ON public.deals;
CREATE TRIGGER capture_deal_channel_attribution
  AFTER INSERT ON public.deals
  FOR EACH ROW EXECUTE FUNCTION public.capture_deal_channel_attribution();

CREATE OR REPLACE FUNCTION public.backfill_account_deal_attributions(
  target_account_id UUID
) RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_count INTEGER := 0;
  v_added INTEGER := 0;
BEGIN
  IF NOT public.account_has_feature(target_account_id, 'advanced_analytics') THEN
    RETURN 0;
  END IF;

  INSERT INTO public.deal_attributions (
    account_id, deal_id, source_type, source_id, channel_key,
    evidence_type, confidence, evidence
  )
  SELECT
    r.account_id, r.converted_deal_id, 'radar', r.id, NULL,
    'radar_conversion_reference', 100,
    jsonb_build_object('converted_at', r.converted_at)
  FROM public.radar_prospects r
  WHERE r.account_id = target_account_id
    AND r.converted_deal_id IS NOT NULL
  ON CONFLICT (deal_id) DO UPDATE SET
    source_type = EXCLUDED.source_type,
    source_id = EXCLUDED.source_id,
    channel_key = EXCLUDED.channel_key,
    evidence_type = EXCLUDED.evidence_type,
    confidence = EXCLUDED.confidence,
    evidence = EXCLUDED.evidence,
    updated_at = NOW()
  WHERE EXCLUDED.confidence >= public.deal_attributions.confidence;
  GET DIAGNOSTICS v_added = ROW_COUNT;
  v_count := v_count + v_added;

  INSERT INTO public.deal_attributions (
    account_id, deal_id, source_type, source_id, channel_key,
    evidence_type, confidence, evidence
  )
  SELECT
    d.account_id, d.id, 'whatsapp',
    COALESCE(d.whatsapp_config_id, c.whatsapp_config_id),
    'whatsapp:' || COALESCE(d.whatsapp_config_id, c.whatsapp_config_id)::TEXT,
    'existing_conversation_link', 80,
    jsonb_build_object('conversation_id', d.conversation_id)
  FROM public.deals d
  LEFT JOIN public.conversations c ON c.id = d.conversation_id
  WHERE d.account_id = target_account_id
    AND COALESCE(d.whatsapp_config_id, c.whatsapp_config_id) IS NOT NULL
  ON CONFLICT (deal_id) DO UPDATE SET
    source_type = EXCLUDED.source_type,
    source_id = EXCLUDED.source_id,
    channel_key = EXCLUDED.channel_key,
    evidence_type = EXCLUDED.evidence_type,
    confidence = EXCLUDED.confidence,
    evidence = EXCLUDED.evidence,
    updated_at = NOW()
  WHERE EXCLUDED.confidence >= public.deal_attributions.confidence;
  GET DIAGNOSTICS v_added = ROW_COUNT;
  v_count := v_count + v_added;

  RETURN v_count;
END;
$$;

ALTER FUNCTION public.backfill_account_deal_attributions(UUID) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.backfill_account_deal_attributions(UUID)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.backfill_account_deal_attributions(UUID)
  TO service_role;

CREATE OR REPLACE FUNCTION public.backfill_analytics_on_feature_enable()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.feature_key = 'advanced_analytics'
     AND NEW.is_enabled = TRUE
     AND (TG_OP = 'INSERT' OR OLD.is_enabled IS DISTINCT FROM TRUE) THEN
    PERFORM public.backfill_account_deal_attributions(NEW.account_id);
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS backfill_analytics_on_feature_enable
  ON public.account_feature_rollouts;
CREATE TRIGGER backfill_analytics_on_feature_enable
  AFTER INSERT OR UPDATE OF is_enabled ON public.account_feature_rollouts
  FOR EACH ROW EXECUTE FUNCTION public.backfill_analytics_on_feature_enable();

CREATE OR REPLACE FUNCTION public.get_advanced_analytics(
  target_account_id UUID,
  target_date_from DATE DEFAULT NULL,
  target_date_to DATE DEFAULT NULL,
  target_pipeline_id UUID DEFAULT NULL,
  target_assignee_id UUID DEFAULT NULL,
  target_origin TEXT DEFAULT NULL,
  target_channel TEXT DEFAULT NULL
) RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_from DATE := COALESCE(target_date_from, CURRENT_DATE - 29);
  v_to DATE := COALESCE(target_date_to, CURRENT_DATE);
  v_timezone TEXT := 'America/Fortaleza';
  v_start TIMESTAMPTZ;
  v_end TIMESTAMPTZ;
  v_sla_minutes INTEGER := 15;
  v_stalled_days INTEGER := 7;
  v_result JSONB;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'authentication required' USING ERRCODE = '42501';
  END IF;
  IF NOT public.is_account_member(target_account_id, 'admin') THEN
    RAISE EXCEPTION 'admin role required' USING ERRCODE = '42501';
  END IF;
  IF NOT public.account_has_feature(target_account_id, 'advanced_analytics') THEN
    RAISE EXCEPTION 'advanced_analytics is disabled' USING ERRCODE = '42501';
  END IF;
  IF v_to < v_from OR v_to - v_from > 730 THEN
    RAISE EXCEPTION 'analytics range must be between 1 and 731 days' USING ERRCODE = '22023';
  END IF;
  IF target_pipeline_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.pipelines p
    WHERE p.id = target_pipeline_id AND p.account_id = target_account_id
  ) THEN
    RAISE EXCEPTION 'invalid pipeline filter' USING ERRCODE = '22023';
  END IF;
  IF target_assignee_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.profiles p
    WHERE p.id = target_assignee_id AND p.account_id = target_account_id
  ) THEN
    RAISE EXCEPTION 'invalid assignee filter' USING ERRCODE = '22023';
  END IF;

  SELECT s.timezone, s.first_response_sla_minutes, s.stalled_after_days
  INTO v_timezone, v_sla_minutes, v_stalled_days
  FROM public.sales_action_settings s
  WHERE s.account_id = target_account_id;
  v_timezone := COALESCE(v_timezone, 'America/Fortaleza');
  v_sla_minutes := COALESCE(v_sla_minutes, 15);
  v_stalled_days := COALESCE(v_stalled_days, 7);
  v_start := v_from::TIMESTAMP AT TIME ZONE v_timezone;
  v_end := (v_to + 1)::TIMESTAMP AT TIME ZONE v_timezone;

  WITH
  deal_base AS (
    SELECT
      d.id, d.pipeline_id, d.stage_id, d.contact_id, d.conversation_id,
      d.assigned_to, d.status, d.created_at, d.updated_at,
      d.stage_entered_at, d.last_activity_at,
      COALESCE(f.value, 0)::NUMERIC AS value,
      COALESCE(f.currency, 'BRL') AS currency,
      s.position AS stage_position, s.name AS stage_name,
      s.win_probability, p.name AS pipeline_name,
      COALESCE(a.source_type, 'unknown') AS origin,
      a.source_id AS origin_id,
      COALESCE(d.whatsapp_config_id, c.whatsapp_config_id) AS channel_id,
      CASE
        WHEN COALESCE(d.whatsapp_config_id, c.whatsapp_config_id) IS NULL THEN 'unknown'
        ELSE 'whatsapp:' || COALESCE(d.whatsapp_config_id, c.whatsapp_config_id)::TEXT
      END AS channel_key,
      COALESCE(w.display_name, 'Canal não identificado') AS channel_label,
      COALESCE(pr.full_name, 'Sem responsável') AS assignee_name,
      COALESCE(dc.name,
        CASE WHEN d.status IN ('won', 'lost') THEN 'Motivo não informado' ELSE NULL END
      ) AS outcome_reason
    FROM public.deals d
    JOIN public.pipelines p ON p.id = d.pipeline_id AND p.account_id = d.account_id
    JOIN public.pipeline_stages s ON s.id = d.stage_id
    LEFT JOIN public.deal_financials f ON f.deal_id = d.id
    LEFT JOIN public.deal_attributions a ON a.deal_id = d.id
    LEFT JOIN public.conversations c ON c.id = d.conversation_id
    LEFT JOIN public.whatsapp_config w
      ON w.id = COALESCE(d.whatsapp_config_id, c.whatsapp_config_id)
    LEFT JOIN public.profiles pr ON pr.id = d.assigned_to
    LEFT JOIN public.deal_outcome_criteria dc
      ON dc.id = d.disqualification_criterion_id
    WHERE d.account_id = target_account_id
      AND d.created_at >= v_start AND d.created_at < v_end
      AND (target_pipeline_id IS NULL OR d.pipeline_id = target_pipeline_id)
      AND (target_assignee_id IS NULL OR d.assigned_to = target_assignee_id)
      AND (target_origin IS NULL OR COALESCE(a.source_type, 'unknown') = target_origin)
      AND (
        target_channel IS NULL OR
        CASE
          WHEN COALESCE(d.whatsapp_config_id, c.whatsapp_config_id) IS NULL THEN 'unknown'
          ELSE 'whatsapp:' || COALESCE(d.whatsapp_config_id, c.whatsapp_config_id)::TEXT
        END = target_channel
      )
  ),
  close_events AS (
    SELECT
      de.deal_id,
      MIN(de.created_at) FILTER (WHERE de.new_data->>'status' = 'won') AS won_at,
      MIN(de.created_at) FILTER (WHERE de.new_data->>'status' = 'lost') AS lost_at
    FROM public.deal_events de
    JOIN deal_base d ON d.id = de.deal_id
    WHERE de.event_type = 'status_changed'
    GROUP BY de.deal_id
  ),
  facts AS (
    SELECT d.*,
      CASE
        WHEN d.status = 'won' THEN COALESCE(e.won_at, d.updated_at)
        WHEN d.status = 'lost' THEN COALESCE(e.lost_at, d.updated_at)
        ELSE NULL
      END AS closed_at,
      CASE
        WHEN d.status IN ('won', 'lost') THEN GREATEST(
          0, EXTRACT(EPOCH FROM (
            COALESCE(
              CASE WHEN d.status = 'won' THEN e.won_at ELSE e.lost_at END,
              d.updated_at
            ) - d.created_at
          )) / 86400.0
        )
        ELSE NULL
      END AS cycle_days,
      CASE WHEN d.status = 'open'
        THEN d.value * d.win_probability / 100.0 ELSE 0 END AS weighted_value,
      COALESCE(d.last_activity_at, d.updated_at, d.created_at)
        < NOW() - make_interval(days => v_stalled_days) AS is_stalled
    FROM deal_base d
    LEFT JOIN close_events e ON e.deal_id = d.id
  ),
  stage_events AS (
    SELECT
      de.deal_id,
      NULLIF(de.new_data->>'stage_id', '')::UUID AS stage_id,
      de.created_at AS entered_at
    FROM public.deal_events de
    JOIN facts d ON d.id = de.deal_id
    WHERE de.event_type IN ('created', 'stage_changed')
      AND de.new_data ? 'stage_id'
    UNION ALL
    SELECT
      d.id, d.stage_id,
      COALESCE(d.stage_entered_at, d.created_at) AS entered_at
    FROM facts d
    WHERE NOT EXISTS (
      SELECT 1 FROM public.deal_events de
      WHERE de.deal_id = d.id
        AND de.event_type IN ('created', 'stage_changed')
        AND de.new_data ? 'stage_id'
    )
  ),
  stage_visits AS (
    SELECT
      e.deal_id, e.stage_id, e.entered_at,
      LEAD(e.entered_at) OVER (PARTITION BY e.deal_id ORDER BY e.entered_at) AS left_at,
      ps.position
    FROM stage_events e
    JOIN public.pipeline_stages ps ON ps.id = e.stage_id
  ),
  response_scope AS (
    SELECT m.*
    FROM public.conversation_first_response_metrics m
    JOIN public.conversations c ON c.id = m.conversation_id
    WHERE m.account_id = target_account_id
      AND m.first_inbound_at >= v_start AND m.first_inbound_at < v_end
      AND (
        target_channel IS NULL OR
        CASE WHEN c.whatsapp_config_id IS NULL THEN 'unknown'
          ELSE 'whatsapp:' || c.whatsapp_config_id::TEXT END = target_channel
      )
      AND (
        (target_pipeline_id IS NULL AND target_assignee_id IS NULL AND target_origin IS NULL)
        OR EXISTS (SELECT 1 FROM facts d WHERE d.conversation_id = m.conversation_id)
      )
  ),
  applicable_goals AS (
    SELECT g.*
    FROM public.analytics_goals g
    WHERE g.account_id = target_account_id
      AND g.month >= DATE_TRUNC('month', v_from)::DATE
      AND g.month <= DATE_TRUNC('month', v_to)::DATE
      AND (target_pipeline_id IS NULL OR g.pipeline_id IS NULL OR g.pipeline_id = target_pipeline_id)
      AND (target_assignee_id IS NULL OR g.assignee_id IS NULL OR g.assignee_id = target_assignee_id)
  )
  SELECT jsonb_build_object(
    'period', jsonb_build_object(
      'from', v_from, 'to', v_to, 'timezone', v_timezone,
      'slaMinutes', v_sla_minutes, 'stalledAfterDays', v_stalled_days
    ),
    'summary', jsonb_build_object(
      'totalDeals', COUNT(*)::INTEGER,
      'openDeals', COUNT(*) FILTER (WHERE status = 'open')::INTEGER,
      'wonDeals', COUNT(*) FILTER (WHERE status = 'won')::INTEGER,
      'lostDeals', COUNT(*) FILTER (WHERE status = 'lost')::INTEGER,
      'openPipelineValue', COALESCE(SUM(value) FILTER (WHERE status = 'open'), 0),
      'wonRevenue', COALESCE(SUM(value) FILTER (WHERE status = 'won'), 0),
      'weightedForecast', COALESCE(SUM(weighted_value), 0),
      'averageCycleDays', ROUND(AVG(cycle_days) FILTER (WHERE cycle_days IS NOT NULL), 1),
      'stalledDeals', COUNT(*) FILTER (WHERE status = 'open' AND is_stalled)::INTEGER,
      'goalRevenueTarget', COALESCE((SELECT SUM(revenue_target) FROM applicable_goals), 0),
      'goalWonDealsTarget', COALESCE((SELECT SUM(won_deals_target) FROM applicable_goals), 0),
      'averageFirstResponseMinutes', ROUND((
        SELECT AVG(first_response_seconds) / 60.0 FROM response_scope
        WHERE first_response_seconds IS NOT NULL
      ), 1),
      'slaCompliancePercent', ROUND((
        SELECT 100.0 * COUNT(*) FILTER (
          WHERE first_response_seconds IS NOT NULL
            AND first_response_seconds <= v_sla_minutes * 60
        ) / NULLIF(COUNT(*) FILTER (WHERE first_response_seconds IS NOT NULL), 0)
        FROM response_scope
      ), 1),
      'unansweredConversations', (
        SELECT COUNT(*)::INTEGER FROM response_scope WHERE first_response_seconds IS NULL
      )
    ),
    'forecast', jsonb_build_object(
      'formula', 'valor_aberto × probabilidade_da_etapa ÷ 100',
      'stages', COALESCE((
        SELECT jsonb_agg(jsonb_build_object(
          'stageId', stage_id,
          'stageName', stage_name,
          'pipelineId', pipeline_id,
          'pipelineName', pipeline_name,
          'probability', win_probability,
          'dealCount', deal_count,
          'openValue', open_value,
          'weightedValue', weighted_value
        ) ORDER BY pipeline_name, stage_position)
        FROM (
          SELECT stage_id, stage_name, pipeline_id, pipeline_name,
            stage_position, win_probability,
            COUNT(*)::INTEGER AS deal_count,
            COALESCE(SUM(value), 0) AS open_value,
            COALESCE(SUM(weighted_value), 0) AS weighted_value
          FROM facts WHERE status = 'open'
          GROUP BY stage_id, stage_name, pipeline_id, pipeline_name,
            stage_position, win_probability
        ) forecast_rows
      ), '[]'::JSONB)
    ),
    'stageConversion', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'stageId', stage_id,
        'stageName', stage_name,
        'pipelineId', pipeline_id,
        'pipelineName', pipeline_name,
        'position', position,
        'enteredDeals', entered_deals,
        'advancedDeals', advanced_deals,
        'conversionPercent', CASE WHEN entered_deals = 0 THEN NULL
          ELSE ROUND(100.0 * advanced_deals / entered_deals, 1) END,
        'averageHours', average_hours
      ) ORDER BY pipeline_name, position)
      FROM (
        SELECT
          ps.id AS stage_id, ps.name AS stage_name, ps.pipeline_id,
          p.name AS pipeline_name, ps.position,
          COUNT(DISTINCT sv.deal_id)::INTEGER AS entered_deals,
          COUNT(DISTINCT sv.deal_id) FILTER (
            WHERE f.status = 'won' OR EXISTS (
              SELECT 1 FROM stage_visits later
              WHERE later.deal_id = sv.deal_id AND later.position > sv.position
            )
          )::INTEGER AS advanced_deals,
          ROUND(AVG(GREATEST(0, EXTRACT(EPOCH FROM (
            COALESCE(sv.left_at, f.closed_at, NOW()) - sv.entered_at
          )) / 3600.0)), 1) AS average_hours
        FROM public.pipeline_stages ps
        JOIN public.pipelines p ON p.id = ps.pipeline_id
        LEFT JOIN stage_visits sv ON sv.stage_id = ps.id
        LEFT JOIN facts f ON f.id = sv.deal_id
        WHERE p.account_id = target_account_id
          AND (target_pipeline_id IS NULL OR p.id = target_pipeline_id)
        GROUP BY ps.id, ps.name, ps.pipeline_id, p.name, ps.position
      ) stage_rows
    ), '[]'::JSONB),
    'outcomes', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'status', status, 'reason', outcome_reason,
        'dealCount', deal_count, 'value', value
      ) ORDER BY status, deal_count DESC)
      FROM (
        SELECT status, outcome_reason,
          COUNT(*)::INTEGER AS deal_count, COALESCE(SUM(value), 0) AS value
        FROM facts
        WHERE status IN ('won', 'lost')
        GROUP BY status, outcome_reason
      ) outcome_rows
    ), '[]'::JSONB),
    'performance', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'assigneeId', assigned_to, 'assigneeName', assignee_name,
        'totalDeals', total_deals, 'openDeals', open_deals,
        'wonDeals', won_deals, 'lostDeals', lost_deals,
        'wonRevenue', won_revenue, 'weightedForecast', weighted_forecast,
        'averageCycleDays', average_cycle_days
      ) ORDER BY won_revenue DESC, won_deals DESC)
      FROM (
        SELECT assigned_to, assignee_name,
          COUNT(*)::INTEGER AS total_deals,
          COUNT(*) FILTER (WHERE status = 'open')::INTEGER AS open_deals,
          COUNT(*) FILTER (WHERE status = 'won')::INTEGER AS won_deals,
          COUNT(*) FILTER (WHERE status = 'lost')::INTEGER AS lost_deals,
          COALESCE(SUM(value) FILTER (WHERE status = 'won'), 0) AS won_revenue,
          COALESCE(SUM(weighted_value), 0) AS weighted_forecast,
          ROUND(AVG(cycle_days) FILTER (WHERE cycle_days IS NOT NULL), 1)
            AS average_cycle_days
        FROM facts GROUP BY assigned_to, assignee_name
      ) performance_rows
    ), '[]'::JSONB),
    'origins', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'origin', origin, 'dealCount', deal_count,
        'wonDeals', won_deals, 'wonRevenue', won_revenue
      ) ORDER BY deal_count DESC, origin)
      FROM (
        SELECT origin, COUNT(*)::INTEGER AS deal_count,
          COUNT(*) FILTER (WHERE status = 'won')::INTEGER AS won_deals,
          COALESCE(SUM(value) FILTER (WHERE status = 'won'), 0) AS won_revenue
        FROM facts GROUP BY origin
      ) origin_rows
    ), '[]'::JSONB),
    'channels', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'channelKey', channel_key, 'channelLabel', channel_label,
        'dealCount', deal_count, 'wonDeals', won_deals,
        'wonRevenue', won_revenue
      ) ORDER BY deal_count DESC, channel_label)
      FROM (
        SELECT channel_key, channel_label, COUNT(*)::INTEGER AS deal_count,
          COUNT(*) FILTER (WHERE status = 'won')::INTEGER AS won_deals,
          COALESCE(SUM(value) FILTER (WHERE status = 'won'), 0) AS won_revenue
        FROM facts GROUP BY channel_key, channel_label
      ) channel_rows
    ), '[]'::JSONB),
    'radar', jsonb_build_object(
      'prospects', (
        SELECT COUNT(*)::INTEGER FROM public.radar_prospects r
        WHERE r.account_id = target_account_id
          AND r.created_at >= v_start AND r.created_at < v_end
      ),
      'convertedDeals', COUNT(*) FILTER (WHERE origin = 'radar')::INTEGER,
      'wonDeals', COUNT(*) FILTER (WHERE origin = 'radar' AND status = 'won')::INTEGER,
      'wonRevenue', COALESCE(SUM(value) FILTER (WHERE origin = 'radar' AND status = 'won'), 0)
    ),
    'campaigns', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'campaignId', b.id, 'name', b.name, 'status', b.status,
        'totalRecipients', b.total_recipients,
        'delivered', b.delivered_count, 'read', b.read_count,
        'replied', b.replied_count,
        'attributedWonDeals', COALESCE(a.won_deals, 0),
        'attributedRevenue', COALESCE(a.won_revenue, 0)
      ) ORDER BY b.created_at DESC)
      FROM public.broadcasts b
      LEFT JOIN (
        SELECT origin_id,
          COUNT(*) FILTER (WHERE status = 'won')::INTEGER AS won_deals,
          COALESCE(SUM(value) FILTER (WHERE status = 'won'), 0) AS won_revenue
        FROM facts WHERE origin = 'campaign' GROUP BY origin_id
      ) a ON a.origin_id = b.id
      WHERE b.account_id = target_account_id
        AND b.created_at >= v_start AND b.created_at < v_end
    ), '[]'::JSONB),
    'goals', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'id', g.id, 'month', g.month,
        'pipelineId', g.pipeline_id, 'pipelineName', p.name,
        'assigneeId', g.assignee_id, 'assigneeName', pr.full_name,
        'revenueTarget', g.revenue_target,
        'wonDealsTarget', g.won_deals_target
      ) ORDER BY g.month DESC, p.name NULLS FIRST, pr.full_name NULLS FIRST)
      FROM applicable_goals g
      LEFT JOIN public.pipelines p ON p.id = g.pipeline_id
      LEFT JOIN public.profiles pr ON pr.id = g.assignee_id
    ), '[]'::JSONB),
    'filterOptions', jsonb_build_object(
      'pipelines', COALESCE((
        SELECT jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name) ORDER BY p.name)
        FROM public.pipelines p WHERE p.account_id = target_account_id
      ), '[]'::JSONB),
      'assignees', COALESCE((
        SELECT jsonb_agg(jsonb_build_object('id', p.id, 'name', COALESCE(p.full_name, p.email)) ORDER BY COALESCE(p.full_name, p.email))
        FROM public.profiles p WHERE p.account_id = target_account_id
      ), '[]'::JSONB),
      'origins', jsonb_build_array('unknown', 'radar', 'campaign', 'whatsapp', 'manual', 'import', 'webchat', 'instagram', 'messenger', 'email'),
      'channels', COALESCE((
        SELECT jsonb_agg(row_data ORDER BY label)
        FROM (
          SELECT jsonb_build_object(
            'key', 'whatsapp:' || w.id::TEXT,
            'label', w.display_name
          ) AS row_data, w.display_name AS label
          FROM public.whatsapp_config w WHERE w.account_id = target_account_id
          UNION ALL
          SELECT jsonb_build_object('key', 'unknown', 'label', 'Canal não identificado'), 'Canal não identificado'
        ) channel_options
      ), '[]'::JSONB)
    )
  ) INTO v_result
  FROM facts;

  RETURN v_result;
END;
$$;

ALTER FUNCTION public.get_advanced_analytics(UUID, DATE, DATE, UUID, UUID, TEXT, TEXT)
  OWNER TO postgres;
REVOKE ALL ON FUNCTION public.get_advanced_analytics(UUID, DATE, DATE, UUID, UUID, TEXT, TEXT)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_advanced_analytics(UUID, DATE, DATE, UUID, UUID, TEXT, TEXT)
  TO authenticated;

COMMENT ON TABLE public.analytics_goals IS
  'Monthly revenue and won-deal goals, optionally scoped by pipeline and assignee.';
COMMENT ON TABLE public.deal_attributions IS
  'Evidence-backed primary origin for a deal. Missing evidence is reported as unknown.';
COMMENT ON FUNCTION public.get_advanced_analytics(UUID, DATE, DATE, UUID, UUID, TEXT, TEXT) IS
  'Account-scoped Part 3 analytics. Forecast = open value x stage probability / 100.';
