-- DOMINA Radar
-- Native prospecting module for account-scoped manual and automatic discovery.

CREATE TABLE IF NOT EXISTS radar_stages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  position INTEGER NOT NULL DEFAULT 0,
  color TEXT NOT NULL DEFAULT '#2563eb',
  is_default BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (account_id, name),
  UNIQUE (account_id, position)
);

CREATE TABLE IF NOT EXISTS radar_discovery_runs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  user_id UUID REFERENCES profiles(user_id) ON DELETE SET NULL,
  mode TEXT NOT NULL CHECK (mode IN ('manual', 'import', 'automatic')),
  source_provider TEXT NOT NULL CHECK (source_provider IN ('manual', 'import', 'google_places')),
  query_niche TEXT,
  query_location TEXT,
  target_count INTEGER NOT NULL DEFAULT 20 CHECK (target_count BETWEEN 1 AND 60),
  status TEXT NOT NULL DEFAULT 'completed' CHECK (status IN ('queued', 'running', 'completed', 'failed')),
  requested_fields JSONB NOT NULL DEFAULT '{}'::jsonb,
  results_count INTEGER NOT NULL DEFAULT 0 CHECK (results_count >= 0),
  saved_count INTEGER NOT NULL DEFAULT 0 CHECK (saved_count >= 0),
  error_message TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  completed_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS radar_prospects (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  user_id UUID REFERENCES profiles(user_id) ON DELETE SET NULL,
  assigned_to UUID REFERENCES profiles(user_id) ON DELETE SET NULL,
  stage_id UUID NOT NULL REFERENCES radar_stages(id) ON DELETE RESTRICT,
  business_name TEXT NOT NULL,
  contact_name TEXT,
  niche TEXT,
  city TEXT,
  region TEXT,
  country TEXT NOT NULL DEFAULT 'Brasil',
  phone TEXT,
  phone_normalized TEXT GENERATED ALWAYS AS (regexp_replace(coalesce(phone, ''), '\D', '', 'g')) STORED,
  whatsapp TEXT,
  email TEXT,
  instagram TEXT,
  website TEXT,
  address TEXT,
  source_type TEXT NOT NULL DEFAULT 'manual' CHECK (source_type IN ('manual', 'import', 'google_places')),
  source_label TEXT,
  source_url TEXT,
  source_external_id TEXT,
  source_run_id UUID REFERENCES radar_discovery_runs(id) ON DELETE SET NULL,
  confidence_score INTEGER NOT NULL DEFAULT 50 CHECK (confidence_score BETWEEN 0 AND 100),
  ai_summary TEXT,
  suggested_message TEXT,
  notes TEXT,
  last_contacted_at TIMESTAMPTZ,
  next_follow_up_at TIMESTAMPTZ,
  discarded_at TIMESTAMPTZ,
  converted_contact_id UUID REFERENCES contacts(id) ON DELETE SET NULL,
  converted_deal_id UUID REFERENCES deals(id) ON DELETE SET NULL,
  converted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS radar_discovery_candidates (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  run_id UUID NOT NULL REFERENCES radar_discovery_runs(id) ON DELETE CASCADE,
  prospect_id UUID REFERENCES radar_prospects(id) ON DELETE SET NULL,
  business_name TEXT NOT NULL,
  contact_name TEXT,
  niche TEXT,
  city TEXT,
  region TEXT,
  country TEXT NOT NULL DEFAULT 'Brasil',
  phone TEXT,
  whatsapp TEXT,
  email TEXT,
  instagram TEXT,
  website TEXT,
  address TEXT,
  source_type TEXT NOT NULL DEFAULT 'google_places' CHECK (source_type IN ('manual', 'import', 'google_places')),
  source_url TEXT,
  source_external_id TEXT,
  source_payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  confidence_score INTEGER NOT NULL DEFAULT 50 CHECK (confidence_score BETWEEN 0 AND 100),
  ai_summary TEXT,
  suggested_message TEXT,
  status TEXT NOT NULL DEFAULT 'saved' CHECK (status IN ('pending_review', 'approved', 'rejected', 'saved', 'duplicate')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS radar_activities (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  prospect_id UUID REFERENCES radar_prospects(id) ON DELETE CASCADE,
  run_id UUID REFERENCES radar_discovery_runs(id) ON DELETE SET NULL,
  user_id UUID REFERENCES profiles(user_id) ON DELETE SET NULL,
  type TEXT NOT NULL CHECK (
    type IN (
      'created',
      'automatic_search',
      'manual_search',
      'import',
      'stage_changed',
      'note',
      'whatsapp_opened',
      'instagram_opened',
      'discarded',
      'restored',
      'converted',
      'script_generated'
    )
  ),
  title TEXT NOT NULL,
  body TEXT,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS radar_ai_scripts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  user_id UUID REFERENCES profiles(user_id) ON DELETE SET NULL,
  prospect_id UUID REFERENCES radar_prospects(id) ON DELETE SET NULL,
  kind TEXT NOT NULL CHECK (kind IN ('abertura', 'follow_up', 'reativacao', 'agendamento', 'personalizado')),
  title TEXT NOT NULL,
  content TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS radar_usage_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  user_id UUID REFERENCES profiles(user_id) ON DELETE SET NULL,
  event_type TEXT NOT NULL CHECK (event_type IN ('automatic_search', 'manual_search', 'import', 'ai_script', 'convert')),
  quantity INTEGER NOT NULL DEFAULT 1 CHECK (quantity > 0),
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_radar_stages_account_position
  ON radar_stages (account_id, position);
CREATE INDEX IF NOT EXISTS idx_radar_runs_account_created
  ON radar_discovery_runs (account_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_radar_runs_account_status
  ON radar_discovery_runs (account_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_radar_prospects_account_stage
  ON radar_prospects (account_id, stage_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_radar_prospects_account_assigned
  ON radar_prospects (account_id, assigned_to, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_radar_prospects_account_next_followup
  ON radar_prospects (account_id, next_follow_up_at)
  WHERE next_follow_up_at IS NOT NULL AND converted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_radar_prospects_account_source_run
  ON radar_prospects (account_id, source_run_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_radar_prospects_account_source_external
  ON radar_prospects (account_id, source_external_id)
  WHERE source_external_id IS NOT NULL AND source_external_id <> '';
CREATE UNIQUE INDEX IF NOT EXISTS idx_radar_prospects_account_phone_normalized
  ON radar_prospects (account_id, phone_normalized)
  WHERE phone_normalized <> '';
CREATE INDEX IF NOT EXISTS idx_radar_candidates_run
  ON radar_discovery_candidates (run_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_radar_candidates_account_status
  ON radar_discovery_candidates (account_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_radar_activities_prospect_created
  ON radar_activities (prospect_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_radar_activities_account_created
  ON radar_activities (account_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_radar_scripts_account_created
  ON radar_ai_scripts (account_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_radar_usage_account_event_created
  ON radar_usage_events (account_id, event_type, created_at DESC);

DROP TRIGGER IF EXISTS set_updated_at ON radar_prospects;
CREATE TRIGGER set_updated_at BEFORE UPDATE ON radar_prospects
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

ALTER TABLE radar_stages ENABLE ROW LEVEL SECURITY;
ALTER TABLE radar_discovery_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE radar_prospects ENABLE ROW LEVEL SECURITY;
ALTER TABLE radar_discovery_candidates ENABLE ROW LEVEL SECURITY;
ALTER TABLE radar_activities ENABLE ROW LEVEL SECURITY;
ALTER TABLE radar_ai_scripts ENABLE ROW LEVEL SECURITY;
ALTER TABLE radar_usage_events ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS radar_stages_select ON radar_stages;
DROP POLICY IF EXISTS radar_stages_insert ON radar_stages;
DROP POLICY IF EXISTS radar_stages_update ON radar_stages;
DROP POLICY IF EXISTS radar_stages_delete ON radar_stages;
CREATE POLICY radar_stages_select ON radar_stages
  FOR SELECT TO authenticated
  USING (is_account_member(account_id));
CREATE POLICY radar_stages_insert ON radar_stages
  FOR INSERT TO authenticated
  WITH CHECK (is_account_member(account_id));
CREATE POLICY radar_stages_update ON radar_stages
  FOR UPDATE TO authenticated
  USING (is_account_member(account_id, 'admin'))
  WITH CHECK (is_account_member(account_id, 'admin'));
CREATE POLICY radar_stages_delete ON radar_stages
  FOR DELETE TO authenticated
  USING (is_account_member(account_id, 'admin'));

DROP POLICY IF EXISTS radar_runs_select ON radar_discovery_runs;
DROP POLICY IF EXISTS radar_runs_insert ON radar_discovery_runs;
DROP POLICY IF EXISTS radar_runs_update ON radar_discovery_runs;
DROP POLICY IF EXISTS radar_runs_delete ON radar_discovery_runs;
CREATE POLICY radar_runs_select ON radar_discovery_runs
  FOR SELECT TO authenticated
  USING (is_account_member(account_id));
CREATE POLICY radar_runs_insert ON radar_discovery_runs
  FOR INSERT TO authenticated
  WITH CHECK (is_account_member(account_id, 'agent'));
CREATE POLICY radar_runs_update ON radar_discovery_runs
  FOR UPDATE TO authenticated
  USING (is_account_member(account_id, 'agent'))
  WITH CHECK (is_account_member(account_id, 'agent'));
CREATE POLICY radar_runs_delete ON radar_discovery_runs
  FOR DELETE TO authenticated
  USING (is_account_member(account_id, 'admin'));

DROP POLICY IF EXISTS radar_prospects_select ON radar_prospects;
DROP POLICY IF EXISTS radar_prospects_insert ON radar_prospects;
DROP POLICY IF EXISTS radar_prospects_update ON radar_prospects;
DROP POLICY IF EXISTS radar_prospects_delete ON radar_prospects;
CREATE POLICY radar_prospects_select ON radar_prospects
  FOR SELECT TO authenticated
  USING (is_account_member(account_id));
CREATE POLICY radar_prospects_insert ON radar_prospects
  FOR INSERT TO authenticated
  WITH CHECK (is_account_member(account_id, 'agent'));
CREATE POLICY radar_prospects_update ON radar_prospects
  FOR UPDATE TO authenticated
  USING (is_account_member(account_id, 'agent'))
  WITH CHECK (is_account_member(account_id, 'agent'));
CREATE POLICY radar_prospects_delete ON radar_prospects
  FOR DELETE TO authenticated
  USING (is_account_member(account_id, 'admin'));

DROP POLICY IF EXISTS radar_candidates_select ON radar_discovery_candidates;
DROP POLICY IF EXISTS radar_candidates_insert ON radar_discovery_candidates;
DROP POLICY IF EXISTS radar_candidates_update ON radar_discovery_candidates;
DROP POLICY IF EXISTS radar_candidates_delete ON radar_discovery_candidates;
CREATE POLICY radar_candidates_select ON radar_discovery_candidates
  FOR SELECT TO authenticated
  USING (is_account_member(account_id));
CREATE POLICY radar_candidates_insert ON radar_discovery_candidates
  FOR INSERT TO authenticated
  WITH CHECK (is_account_member(account_id, 'agent'));
CREATE POLICY radar_candidates_update ON radar_discovery_candidates
  FOR UPDATE TO authenticated
  USING (is_account_member(account_id, 'agent'))
  WITH CHECK (is_account_member(account_id, 'agent'));
CREATE POLICY radar_candidates_delete ON radar_discovery_candidates
  FOR DELETE TO authenticated
  USING (is_account_member(account_id, 'admin'));

DROP POLICY IF EXISTS radar_activities_select ON radar_activities;
DROP POLICY IF EXISTS radar_activities_insert ON radar_activities;
DROP POLICY IF EXISTS radar_activities_update ON radar_activities;
DROP POLICY IF EXISTS radar_activities_delete ON radar_activities;
CREATE POLICY radar_activities_select ON radar_activities
  FOR SELECT TO authenticated
  USING (is_account_member(account_id));
CREATE POLICY radar_activities_insert ON radar_activities
  FOR INSERT TO authenticated
  WITH CHECK (is_account_member(account_id, 'agent'));
CREATE POLICY radar_activities_update ON radar_activities
  FOR UPDATE TO authenticated
  USING (is_account_member(account_id, 'admin'))
  WITH CHECK (is_account_member(account_id, 'admin'));
CREATE POLICY radar_activities_delete ON radar_activities
  FOR DELETE TO authenticated
  USING (is_account_member(account_id, 'admin'));

DROP POLICY IF EXISTS radar_scripts_select ON radar_ai_scripts;
DROP POLICY IF EXISTS radar_scripts_insert ON radar_ai_scripts;
DROP POLICY IF EXISTS radar_scripts_update ON radar_ai_scripts;
DROP POLICY IF EXISTS radar_scripts_delete ON radar_ai_scripts;
CREATE POLICY radar_scripts_select ON radar_ai_scripts
  FOR SELECT TO authenticated
  USING (is_account_member(account_id));
CREATE POLICY radar_scripts_insert ON radar_ai_scripts
  FOR INSERT TO authenticated
  WITH CHECK (is_account_member(account_id, 'agent'));
CREATE POLICY radar_scripts_update ON radar_ai_scripts
  FOR UPDATE TO authenticated
  USING (is_account_member(account_id, 'agent'))
  WITH CHECK (is_account_member(account_id, 'agent'));
CREATE POLICY radar_scripts_delete ON radar_ai_scripts
  FOR DELETE TO authenticated
  USING (is_account_member(account_id, 'admin'));

DROP POLICY IF EXISTS radar_usage_select ON radar_usage_events;
DROP POLICY IF EXISTS radar_usage_insert ON radar_usage_events;
DROP POLICY IF EXISTS radar_usage_update ON radar_usage_events;
DROP POLICY IF EXISTS radar_usage_delete ON radar_usage_events;
CREATE POLICY radar_usage_select ON radar_usage_events
  FOR SELECT TO authenticated
  USING (is_account_member(account_id, 'admin'));
CREATE POLICY radar_usage_insert ON radar_usage_events
  FOR INSERT TO authenticated
  WITH CHECK (is_account_member(account_id, 'agent'));
CREATE POLICY radar_usage_update ON radar_usage_events
  FOR UPDATE TO authenticated
  USING (false)
  WITH CHECK (false);
CREATE POLICY radar_usage_delete ON radar_usage_events
  FOR DELETE TO authenticated
  USING (is_account_member(account_id, 'admin'));

GRANT SELECT, INSERT, UPDATE, DELETE ON
  radar_stages,
  radar_discovery_runs,
  radar_prospects,
  radar_discovery_candidates,
  radar_activities,
  radar_ai_scripts,
  radar_usage_events
TO authenticated;
