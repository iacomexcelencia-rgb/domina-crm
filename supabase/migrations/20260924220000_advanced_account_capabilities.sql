-- DOMINA Advanced foundation
-- Additive, fail-closed product entitlements, feature rollouts, audit trail,
-- and a queue owned by the future background-jobs service (not Mirror).

CREATE TABLE IF NOT EXISTS public.account_product_entitlements (
  account_id UUID NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  product_code TEXT NOT NULL CHECK (product_code IN ('base', 'advanced')),
  is_active BOOLEAN NOT NULL DEFAULT FALSE,
  limits JSONB NOT NULL DEFAULT '{}'::JSONB,
  starts_at TIMESTAMPTZ,
  ends_at TIMESTAMPTZ,
  updated_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (account_id, product_code),
  CHECK (jsonb_typeof(limits) = 'object')
);

CREATE TABLE IF NOT EXISTS public.account_feature_rollouts (
  account_id UUID NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  feature_key TEXT NOT NULL CHECK (feature_key IN (
    'broadcasts',
    'automations',
    'flows',
    'agents',
    'sales_actions',
    'crm_ai',
    'advanced_analytics',
    'google_integrations',
    'commercial_proposals',
    'omnichannel'
  )),
  is_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  limits JSONB NOT NULL DEFAULT '{}'::JSONB,
  updated_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (account_id, feature_key),
  CHECK (jsonb_typeof(limits) = 'object')
);

CREATE TABLE IF NOT EXISTS public.account_capability_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  actor_user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  target_type TEXT NOT NULL CHECK (target_type IN ('product', 'feature')),
  target_key TEXT NOT NULL,
  previous_value JSONB,
  new_value JSONB NOT NULL,
  reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_account_capability_events_account_created
  ON public.account_capability_events(account_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_account_feature_rollouts_enabled
  ON public.account_feature_rollouts(account_id, feature_key)
  WHERE is_enabled = TRUE;

DROP TRIGGER IF EXISTS set_updated_at ON public.account_product_entitlements;
CREATE TRIGGER set_updated_at
  BEFORE UPDATE ON public.account_product_entitlements
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

DROP TRIGGER IF EXISTS set_updated_at ON public.account_feature_rollouts;
CREATE TRIGGER set_updated_at
  BEFORE UPDATE ON public.account_feature_rollouts
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

ALTER TABLE public.account_product_entitlements ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.account_feature_rollouts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.account_capability_events ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS account_product_entitlements_select ON public.account_product_entitlements;
CREATE POLICY account_product_entitlements_select
  ON public.account_product_entitlements FOR SELECT TO authenticated
  USING (public.is_account_member(account_id) OR public.is_platform_admin());

DROP POLICY IF EXISTS account_feature_rollouts_select ON public.account_feature_rollouts;
CREATE POLICY account_feature_rollouts_select
  ON public.account_feature_rollouts FOR SELECT TO authenticated
  USING (public.is_account_member(account_id) OR public.is_platform_admin());

DROP POLICY IF EXISTS account_capability_events_select ON public.account_capability_events;
CREATE POLICY account_capability_events_select
  ON public.account_capability_events FOR SELECT TO authenticated
  USING (
    public.is_account_member(account_id, 'admin') OR public.is_platform_admin()
  );

REVOKE ALL ON public.account_product_entitlements FROM anon, authenticated;
REVOKE ALL ON public.account_feature_rollouts FROM anon, authenticated;
REVOKE ALL ON public.account_capability_events FROM anon, authenticated;
GRANT SELECT ON public.account_product_entitlements TO authenticated;
GRANT SELECT ON public.account_feature_rollouts TO authenticated;
GRANT SELECT ON public.account_capability_events TO authenticated;
GRANT ALL ON public.account_product_entitlements TO service_role;
GRANT ALL ON public.account_feature_rollouts TO service_role;
GRANT ALL ON public.account_capability_events TO service_role;

CREATE OR REPLACE FUNCTION public.seed_account_capabilities()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_feature TEXT;
BEGIN
  INSERT INTO public.account_product_entitlements (
    account_id,
    product_code,
    is_active
  ) VALUES
    (NEW.id, 'base', TRUE),
    (NEW.id, 'advanced', FALSE)
  ON CONFLICT (account_id, product_code) DO NOTHING;

  FOREACH v_feature IN ARRAY ARRAY[
    'broadcasts', 'automations', 'flows', 'agents', 'sales_actions',
    'crm_ai', 'advanced_analytics', 'google_integrations',
    'commercial_proposals', 'omnichannel'
  ] LOOP
    INSERT INTO public.account_feature_rollouts (
      account_id,
      feature_key,
      is_enabled
    ) VALUES (NEW.id, v_feature, FALSE)
    ON CONFLICT (account_id, feature_key) DO NOTHING;
  END LOOP;

  RETURN NEW;
END;
$$;

ALTER FUNCTION public.seed_account_capabilities() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.seed_account_capabilities() FROM PUBLIC;

DROP TRIGGER IF EXISTS seed_account_capabilities_after_insert ON public.accounts;
CREATE TRIGGER seed_account_capabilities_after_insert
  AFTER INSERT ON public.accounts
  FOR EACH ROW EXECUTE FUNCTION public.seed_account_capabilities();

-- Existing companies are deliberately frozen on Base. This includes every
-- paying customer until a platform admin explicitly enables Advanced.
INSERT INTO public.account_product_entitlements (
  account_id,
  product_code,
  is_active
)
SELECT id, 'base', TRUE FROM public.accounts
ON CONFLICT (account_id, product_code) DO NOTHING;

INSERT INTO public.account_product_entitlements (
  account_id,
  product_code,
  is_active
)
SELECT id, 'advanced', FALSE FROM public.accounts
ON CONFLICT (account_id, product_code) DO NOTHING;

INSERT INTO public.account_feature_rollouts (
  account_id,
  feature_key,
  is_enabled
)
SELECT a.id, f.feature_key, FALSE
FROM public.accounts a
CROSS JOIN (
  VALUES
    ('broadcasts'), ('automations'), ('flows'), ('agents'),
    ('sales_actions'), ('crm_ai'), ('advanced_analytics'),
    ('google_integrations'), ('commercial_proposals'), ('omnichannel')
) AS f(feature_key)
ON CONFLICT (account_id, feature_key) DO NOTHING;

CREATE OR REPLACE FUNCTION public.account_has_feature(
  target_account_id UUID,
  target_feature_key TEXT
) RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT
    EXISTS (
      SELECT 1
      FROM public.account_product_entitlements p
      WHERE p.account_id = target_account_id
        AND p.product_code = 'advanced'
        AND p.is_active = TRUE
        AND (p.starts_at IS NULL OR p.starts_at <= NOW())
        AND (p.ends_at IS NULL OR p.ends_at > NOW())
    )
    AND EXISTS (
      SELECT 1
      FROM public.account_feature_rollouts f
      WHERE f.account_id = target_account_id
        AND f.feature_key = target_feature_key
        AND f.is_enabled = TRUE
    );
$$;

ALTER FUNCTION public.account_has_feature(UUID, TEXT) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.account_has_feature(UUID, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.account_has_feature(UUID, TEXT)
  TO authenticated, service_role;

-- Database-level defense in depth. UI and route gates improve the experience;
-- these policies prevent a Base browser from bypassing them with direct
-- Supabase requests. Service-role workers still bypass RLS and must use the
-- central resolver before doing work for an account.
DROP POLICY IF EXISTS broadcasts_select ON public.broadcasts;
DROP POLICY IF EXISTS broadcasts_insert ON public.broadcasts;
DROP POLICY IF EXISTS broadcasts_update ON public.broadcasts;
DROP POLICY IF EXISTS broadcasts_delete ON public.broadcasts;
CREATE POLICY broadcasts_select ON public.broadcasts FOR SELECT
  USING (public.is_account_member(account_id) AND public.account_has_feature(account_id, 'broadcasts'));
CREATE POLICY broadcasts_insert ON public.broadcasts FOR INSERT
  WITH CHECK (public.is_account_member(account_id, 'agent') AND public.account_has_feature(account_id, 'broadcasts'));
CREATE POLICY broadcasts_update ON public.broadcasts FOR UPDATE
  USING (public.is_account_member(account_id, 'agent') AND public.account_has_feature(account_id, 'broadcasts'));
CREATE POLICY broadcasts_delete ON public.broadcasts FOR DELETE
  USING (public.is_account_member(account_id, 'agent') AND public.account_has_feature(account_id, 'broadcasts'));

DROP POLICY IF EXISTS broadcast_recipients_select ON public.broadcast_recipients;
DROP POLICY IF EXISTS broadcast_recipients_modify ON public.broadcast_recipients;
CREATE POLICY broadcast_recipients_select ON public.broadcast_recipients FOR SELECT
  USING (EXISTS (
    SELECT 1 FROM public.broadcasts b
    WHERE b.id = broadcast_recipients.broadcast_id
      AND public.is_account_member(b.account_id)
      AND public.account_has_feature(b.account_id, 'broadcasts')
  ));
CREATE POLICY broadcast_recipients_modify ON public.broadcast_recipients FOR ALL
  USING (EXISTS (
    SELECT 1 FROM public.broadcasts b
    WHERE b.id = broadcast_recipients.broadcast_id
      AND public.is_account_member(b.account_id, 'agent')
      AND public.account_has_feature(b.account_id, 'broadcasts')
  ))
  WITH CHECK (EXISTS (
    SELECT 1 FROM public.broadcasts b
    WHERE b.id = broadcast_recipients.broadcast_id
      AND public.is_account_member(b.account_id, 'agent')
      AND public.account_has_feature(b.account_id, 'broadcasts')
  ));

DROP POLICY IF EXISTS automations_select ON public.automations;
DROP POLICY IF EXISTS automations_insert ON public.automations;
DROP POLICY IF EXISTS automations_update ON public.automations;
DROP POLICY IF EXISTS automations_delete ON public.automations;
CREATE POLICY automations_select ON public.automations FOR SELECT
  USING (public.is_account_member(account_id) AND public.account_has_feature(account_id, 'automations'));
CREATE POLICY automations_insert ON public.automations FOR INSERT
  WITH CHECK (public.is_account_member(account_id, 'agent') AND public.account_has_feature(account_id, 'automations'));
CREATE POLICY automations_update ON public.automations FOR UPDATE
  USING (public.is_account_member(account_id, 'agent') AND public.account_has_feature(account_id, 'automations'));
CREATE POLICY automations_delete ON public.automations FOR DELETE
  USING (public.is_account_member(account_id, 'agent') AND public.account_has_feature(account_id, 'automations'));

DROP POLICY IF EXISTS automation_logs_select ON public.automation_logs;
CREATE POLICY automation_logs_select ON public.automation_logs FOR SELECT
  USING (public.is_account_member(account_id) AND public.account_has_feature(account_id, 'automations'));

DROP POLICY IF EXISTS automation_steps_select ON public.automation_steps;
DROP POLICY IF EXISTS automation_steps_modify ON public.automation_steps;
CREATE POLICY automation_steps_select ON public.automation_steps FOR SELECT
  USING (EXISTS (
    SELECT 1 FROM public.automations a
    WHERE a.id = automation_steps.automation_id
      AND public.is_account_member(a.account_id)
      AND public.account_has_feature(a.account_id, 'automations')
  ));
CREATE POLICY automation_steps_modify ON public.automation_steps FOR ALL
  USING (EXISTS (
    SELECT 1 FROM public.automations a
    WHERE a.id = automation_steps.automation_id
      AND public.is_account_member(a.account_id, 'agent')
      AND public.account_has_feature(a.account_id, 'automations')
  ))
  WITH CHECK (EXISTS (
    SELECT 1 FROM public.automations a
    WHERE a.id = automation_steps.automation_id
      AND public.is_account_member(a.account_id, 'agent')
      AND public.account_has_feature(a.account_id, 'automations')
  ));

DROP POLICY IF EXISTS flows_select ON public.flows;
DROP POLICY IF EXISTS flows_insert ON public.flows;
DROP POLICY IF EXISTS flows_update ON public.flows;
DROP POLICY IF EXISTS flows_delete ON public.flows;
CREATE POLICY flows_select ON public.flows FOR SELECT
  USING (public.is_account_member(account_id) AND public.account_has_feature(account_id, 'flows'));
CREATE POLICY flows_insert ON public.flows FOR INSERT
  WITH CHECK (public.is_account_member(account_id, 'agent') AND public.account_has_feature(account_id, 'flows'));
CREATE POLICY flows_update ON public.flows FOR UPDATE
  USING (public.is_account_member(account_id, 'agent') AND public.account_has_feature(account_id, 'flows'));
CREATE POLICY flows_delete ON public.flows FOR DELETE
  USING (public.is_account_member(account_id, 'agent') AND public.account_has_feature(account_id, 'flows'));

DROP POLICY IF EXISTS flow_runs_select ON public.flow_runs;
CREATE POLICY flow_runs_select ON public.flow_runs FOR SELECT
  USING (public.is_account_member(account_id) AND public.account_has_feature(account_id, 'flows'));

DROP POLICY IF EXISTS flow_nodes_select ON public.flow_nodes;
DROP POLICY IF EXISTS flow_nodes_modify ON public.flow_nodes;
CREATE POLICY flow_nodes_select ON public.flow_nodes FOR SELECT
  USING (EXISTS (
    SELECT 1 FROM public.flows f
    WHERE f.id = flow_nodes.flow_id
      AND public.is_account_member(f.account_id)
      AND public.account_has_feature(f.account_id, 'flows')
  ));
CREATE POLICY flow_nodes_modify ON public.flow_nodes FOR ALL
  USING (EXISTS (
    SELECT 1 FROM public.flows f
    WHERE f.id = flow_nodes.flow_id
      AND public.is_account_member(f.account_id, 'agent')
      AND public.account_has_feature(f.account_id, 'flows')
  ))
  WITH CHECK (EXISTS (
    SELECT 1 FROM public.flows f
    WHERE f.id = flow_nodes.flow_id
      AND public.is_account_member(f.account_id, 'agent')
      AND public.account_has_feature(f.account_id, 'flows')
  ));

DROP POLICY IF EXISTS flow_run_events_select ON public.flow_run_events;
CREATE POLICY flow_run_events_select ON public.flow_run_events FOR SELECT
  USING (EXISTS (
    SELECT 1 FROM public.flow_runs r
    WHERE r.id = flow_run_events.flow_run_id
      AND public.is_account_member(r.account_id)
      AND public.account_has_feature(r.account_id, 'flows')
  ));

DROP POLICY IF EXISTS ai_configs_select ON public.ai_configs;
DROP POLICY IF EXISTS ai_configs_insert ON public.ai_configs;
DROP POLICY IF EXISTS ai_configs_update ON public.ai_configs;
DROP POLICY IF EXISTS ai_configs_delete ON public.ai_configs;
CREATE POLICY ai_configs_select ON public.ai_configs FOR SELECT
  USING (public.is_account_member(account_id) AND public.account_has_feature(account_id, 'agents'));
CREATE POLICY ai_configs_insert ON public.ai_configs FOR INSERT
  WITH CHECK (public.is_account_member(account_id, 'admin') AND public.account_has_feature(account_id, 'agents'));
CREATE POLICY ai_configs_update ON public.ai_configs FOR UPDATE
  USING (public.is_account_member(account_id, 'admin') AND public.account_has_feature(account_id, 'agents'));
CREATE POLICY ai_configs_delete ON public.ai_configs FOR DELETE
  USING (public.is_account_member(account_id, 'admin') AND public.account_has_feature(account_id, 'agents'));

DROP POLICY IF EXISTS ai_knowledge_documents_select ON public.ai_knowledge_documents;
DROP POLICY IF EXISTS ai_knowledge_documents_insert ON public.ai_knowledge_documents;
DROP POLICY IF EXISTS ai_knowledge_documents_update ON public.ai_knowledge_documents;
DROP POLICY IF EXISTS ai_knowledge_documents_delete ON public.ai_knowledge_documents;
CREATE POLICY ai_knowledge_documents_select ON public.ai_knowledge_documents FOR SELECT
  USING (public.is_account_member(account_id) AND public.account_has_feature(account_id, 'agents'));
CREATE POLICY ai_knowledge_documents_insert ON public.ai_knowledge_documents FOR INSERT
  WITH CHECK (public.is_account_member(account_id, 'admin') AND public.account_has_feature(account_id, 'agents'));
CREATE POLICY ai_knowledge_documents_update ON public.ai_knowledge_documents FOR UPDATE
  USING (public.is_account_member(account_id, 'admin') AND public.account_has_feature(account_id, 'agents'));
CREATE POLICY ai_knowledge_documents_delete ON public.ai_knowledge_documents FOR DELETE
  USING (public.is_account_member(account_id, 'admin') AND public.account_has_feature(account_id, 'agents'));

DROP POLICY IF EXISTS ai_knowledge_chunks_select ON public.ai_knowledge_chunks;
DROP POLICY IF EXISTS ai_knowledge_chunks_insert ON public.ai_knowledge_chunks;
DROP POLICY IF EXISTS ai_knowledge_chunks_update ON public.ai_knowledge_chunks;
DROP POLICY IF EXISTS ai_knowledge_chunks_delete ON public.ai_knowledge_chunks;
CREATE POLICY ai_knowledge_chunks_select ON public.ai_knowledge_chunks FOR SELECT
  USING (public.is_account_member(account_id) AND public.account_has_feature(account_id, 'agents'));
CREATE POLICY ai_knowledge_chunks_insert ON public.ai_knowledge_chunks FOR INSERT
  WITH CHECK (public.is_account_member(account_id, 'admin') AND public.account_has_feature(account_id, 'agents'));
CREATE POLICY ai_knowledge_chunks_update ON public.ai_knowledge_chunks FOR UPDATE
  USING (public.is_account_member(account_id, 'admin') AND public.account_has_feature(account_id, 'agents'));
CREATE POLICY ai_knowledge_chunks_delete ON public.ai_knowledge_chunks FOR DELETE
  USING (public.is_account_member(account_id, 'admin') AND public.account_has_feature(account_id, 'agents'));

CREATE OR REPLACE FUNCTION public.set_account_product_entitlement(
  target_account_id UUID,
  target_product_code TEXT,
  target_is_active BOOLEAN,
  target_limits JSONB DEFAULT '{}'::JSONB,
  actor_user_id UUID DEFAULT NULL,
  change_reason TEXT DEFAULT NULL
) RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_previous JSONB;
BEGIN
  IF target_product_code NOT IN ('base', 'advanced') THEN
    RAISE EXCEPTION 'Unknown product code';
  END IF;
  IF target_product_code = 'base' AND target_is_active = FALSE THEN
    RAISE EXCEPTION 'Base product cannot be disabled';
  END IF;
  IF jsonb_typeof(COALESCE(target_limits, '{}'::JSONB)) <> 'object' THEN
    RAISE EXCEPTION 'Limits must be a JSON object';
  END IF;

  SELECT to_jsonb(p) - 'account_id' - 'created_at' - 'updated_at'
    INTO v_previous
  FROM public.account_product_entitlements p
  WHERE p.account_id = target_account_id
    AND p.product_code = target_product_code;

  INSERT INTO public.account_product_entitlements (
    account_id, product_code, is_active, limits, updated_by
  ) VALUES (
    target_account_id,
    target_product_code,
    target_is_active,
    COALESCE(target_limits, '{}'::JSONB),
    actor_user_id
  )
  ON CONFLICT (account_id, product_code) DO UPDATE SET
    is_active = EXCLUDED.is_active,
    limits = EXCLUDED.limits,
    updated_by = EXCLUDED.updated_by;

  INSERT INTO public.account_capability_events (
    account_id,
    actor_user_id,
    target_type,
    target_key,
    previous_value,
    new_value,
    reason
  ) VALUES (
    target_account_id,
    actor_user_id,
    'product',
    target_product_code,
    v_previous,
    jsonb_build_object(
      'is_active', target_is_active,
      'limits', COALESCE(target_limits, '{}'::JSONB)
    ),
    NULLIF(BTRIM(change_reason), '')
  );
END;
$$;

ALTER FUNCTION public.set_account_product_entitlement(UUID, TEXT, BOOLEAN, JSONB, UUID, TEXT)
  OWNER TO postgres;
REVOKE ALL ON FUNCTION public.set_account_product_entitlement(UUID, TEXT, BOOLEAN, JSONB, UUID, TEXT)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.set_account_product_entitlement(UUID, TEXT, BOOLEAN, JSONB, UUID, TEXT)
  TO service_role;

CREATE OR REPLACE FUNCTION public.set_account_feature_rollout(
  target_account_id UUID,
  target_feature_key TEXT,
  target_is_enabled BOOLEAN,
  target_limits JSONB DEFAULT '{}'::JSONB,
  actor_user_id UUID DEFAULT NULL,
  change_reason TEXT DEFAULT NULL
) RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_previous JSONB;
BEGIN
  IF target_feature_key NOT IN (
    'broadcasts', 'automations', 'flows', 'agents', 'sales_actions',
    'crm_ai', 'advanced_analytics', 'google_integrations',
    'commercial_proposals', 'omnichannel'
  ) THEN
    RAISE EXCEPTION 'Unknown feature key';
  END IF;
  IF target_is_enabled AND NOT EXISTS (
    SELECT 1
    FROM public.account_product_entitlements p
    WHERE p.account_id = target_account_id
      AND p.product_code = 'advanced'
      AND p.is_active = TRUE
  ) THEN
    RAISE EXCEPTION 'Advanced product must be active before enabling a feature';
  END IF;
  IF jsonb_typeof(COALESCE(target_limits, '{}'::JSONB)) <> 'object' THEN
    RAISE EXCEPTION 'Limits must be a JSON object';
  END IF;

  SELECT to_jsonb(f) - 'account_id' - 'created_at' - 'updated_at'
    INTO v_previous
  FROM public.account_feature_rollouts f
  WHERE f.account_id = target_account_id
    AND f.feature_key = target_feature_key;

  INSERT INTO public.account_feature_rollouts (
    account_id, feature_key, is_enabled, limits, updated_by
  ) VALUES (
    target_account_id,
    target_feature_key,
    target_is_enabled,
    COALESCE(target_limits, '{}'::JSONB),
    actor_user_id
  )
  ON CONFLICT (account_id, feature_key) DO UPDATE SET
    is_enabled = EXCLUDED.is_enabled,
    limits = EXCLUDED.limits,
    updated_by = EXCLUDED.updated_by;

  INSERT INTO public.account_capability_events (
    account_id,
    actor_user_id,
    target_type,
    target_key,
    previous_value,
    new_value,
    reason
  ) VALUES (
    target_account_id,
    actor_user_id,
    'feature',
    target_feature_key,
    v_previous,
    jsonb_build_object(
      'is_enabled', target_is_enabled,
      'limits', COALESCE(target_limits, '{}'::JSONB)
    ),
    NULLIF(BTRIM(change_reason), '')
  );
END;
$$;

ALTER FUNCTION public.set_account_feature_rollout(UUID, TEXT, BOOLEAN, JSONB, UUID, TEXT)
  OWNER TO postgres;
REVOKE ALL ON FUNCTION public.set_account_feature_rollout(UUID, TEXT, BOOLEAN, JSONB, UUID, TEXT)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.set_account_feature_rollout(UUID, TEXT, BOOLEAN, JSONB, UUID, TEXT)
  TO service_role;

-- Durable queue for non-WhatsApp jobs. No trigger currently produces jobs;
-- features will opt in gradually after their own rollout gates are approved.
CREATE TABLE IF NOT EXISTS public.background_jobs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  feature_key TEXT NOT NULL,
  job_type TEXT NOT NULL,
  idempotency_key TEXT NOT NULL,
  payload JSONB NOT NULL DEFAULT '{}'::JSONB,
  status TEXT NOT NULL DEFAULT 'queued'
    CHECK (status IN ('queued', 'processing', 'completed', 'failed', 'canceled')),
  priority SMALLINT NOT NULL DEFAULT 100,
  attempts INTEGER NOT NULL DEFAULT 0,
  max_attempts INTEGER NOT NULL DEFAULT 5,
  available_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  locked_at TIMESTAMPTZ,
  locked_by TEXT,
  last_error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  completed_at TIMESTAMPTZ,
  UNIQUE (account_id, job_type, idempotency_key),
  CHECK (jsonb_typeof(payload) = 'object'),
  CHECK (attempts >= 0 AND max_attempts > 0)
);

CREATE INDEX IF NOT EXISTS idx_background_jobs_claim
  ON public.background_jobs(status, available_at, priority, created_at)
  WHERE status = 'queued';

DROP TRIGGER IF EXISTS set_updated_at ON public.background_jobs;
CREATE TRIGGER set_updated_at
  BEFORE UPDATE ON public.background_jobs
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

ALTER TABLE public.background_jobs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.background_jobs FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.background_jobs TO service_role;

CREATE OR REPLACE FUNCTION public.claim_background_jobs(
  worker_id TEXT,
  batch_size INTEGER DEFAULT 10
) RETURNS SETOF public.background_jobs
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  RETURN QUERY
  WITH candidates AS (
    SELECT j.id
    FROM public.background_jobs j
    WHERE j.status = 'queued'
      AND j.available_at <= NOW()
      AND j.attempts < j.max_attempts
    ORDER BY j.priority ASC, j.created_at ASC
    FOR UPDATE SKIP LOCKED
    LIMIT LEAST(GREATEST(batch_size, 1), 50)
  )
  UPDATE public.background_jobs j
  SET
    status = 'processing',
    locked_at = NOW(),
    locked_by = worker_id,
    attempts = j.attempts + 1
  FROM candidates c
  WHERE j.id = c.id
  RETURNING j.*;
END;
$$;

ALTER FUNCTION public.claim_background_jobs(TEXT, INTEGER) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.claim_background_jobs(TEXT, INTEGER)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_background_jobs(TEXT, INTEGER)
  TO service_role;

COMMENT ON TABLE public.account_product_entitlements IS
  'Account product access. Existing and new accounts start on Base; Advanced is explicit.';
COMMENT ON TABLE public.account_feature_rollouts IS
  'Fine-grained, fail-closed rollout switches inside DOMINA Advanced.';
COMMENT ON TABLE public.account_capability_events IS
  'Append-only audit trail for product and feature access changes.';
COMMENT ON TABLE public.background_jobs IS
  'Durable queue for the separate DOMINA jobs worker; never processed by Mirror.';
