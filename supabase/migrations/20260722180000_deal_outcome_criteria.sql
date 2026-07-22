-- ============================================================
-- Lead qualification and disqualification
-- ============================================================

CREATE TABLE IF NOT EXISTS deal_outcome_criteria (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  outcome_type TEXT NOT NULL
    CHECK (outcome_type IN ('qualification', 'disqualification')),
  name TEXT NOT NULL CHECK (char_length(btrim(name)) BETWEEN 2 AND 80),
  description TEXT,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  is_default BOOLEAN NOT NULL DEFAULT FALSE,
  position INTEGER NOT NULL DEFAULT 0,
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_deal_outcome_criteria_unique_name
  ON deal_outcome_criteria(account_id, outcome_type, lower(btrim(name)));
CREATE INDEX IF NOT EXISTS idx_deal_outcome_criteria_account_type
  ON deal_outcome_criteria(account_id, outcome_type, is_active, position);

ALTER TABLE deal_outcome_criteria ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS deal_outcome_criteria_select ON deal_outcome_criteria;
DROP POLICY IF EXISTS deal_outcome_criteria_insert ON deal_outcome_criteria;
DROP POLICY IF EXISTS deal_outcome_criteria_update ON deal_outcome_criteria;
DROP POLICY IF EXISTS deal_outcome_criteria_delete ON deal_outcome_criteria;

CREATE POLICY deal_outcome_criteria_select ON deal_outcome_criteria
  FOR SELECT USING (is_account_member(account_id));
CREATE POLICY deal_outcome_criteria_insert ON deal_outcome_criteria
  FOR INSERT WITH CHECK (is_account_member(account_id, 'admin'));
CREATE POLICY deal_outcome_criteria_update ON deal_outcome_criteria
  FOR UPDATE USING (is_account_member(account_id, 'admin'))
  WITH CHECK (is_account_member(account_id, 'admin'));
CREATE POLICY deal_outcome_criteria_delete ON deal_outcome_criteria
  FOR DELETE USING (is_account_member(account_id, 'admin'));

DROP TRIGGER IF EXISTS set_updated_at ON deal_outcome_criteria;
CREATE TRIGGER set_updated_at
  BEFORE UPDATE ON deal_outcome_criteria
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

ALTER TABLE deals
  ADD COLUMN IF NOT EXISTS qualification_criterion_id UUID
    REFERENCES deal_outcome_criteria(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS disqualification_criterion_id UUID
    REFERENCES deal_outcome_criteria(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS qualified_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS disqualified_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS stage_before_disqualification_id UUID
    REFERENCES pipeline_stages(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_deals_qualification_criterion
  ON deals(account_id, qualification_criterion_id);
CREATE INDEX IF NOT EXISTS idx_deals_disqualification_criterion
  ON deals(account_id, disqualification_criterion_id);

CREATE TABLE IF NOT EXISTS deal_outcome_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  pipeline_id UUID NOT NULL REFERENCES pipelines(id) ON DELETE CASCADE,
  deal_id UUID NOT NULL REFERENCES deals(id) ON DELETE CASCADE,
  contact_id UUID REFERENCES contacts(id) ON DELETE SET NULL,
  criterion_id UUID REFERENCES deal_outcome_criteria(id) ON DELETE SET NULL,
  outcome_type TEXT NOT NULL
    CHECK (outcome_type IN ('qualification', 'disqualification')),
  previous_stage_id UUID REFERENCES pipeline_stages(id) ON DELETE SET NULL,
  target_stage_id UUID REFERENCES pipeline_stages(id) ON DELETE SET NULL,
  actor_user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_deal_outcome_events_account_created
  ON deal_outcome_events(account_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_deal_outcome_events_pipeline_created
  ON deal_outcome_events(account_id, pipeline_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_deal_outcome_events_criterion_created
  ON deal_outcome_events(criterion_id, created_at DESC);

ALTER TABLE deal_outcome_events ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS deal_outcome_events_select ON deal_outcome_events;
CREATE POLICY deal_outcome_events_select ON deal_outcome_events
  FOR SELECT USING (is_account_member(account_id));

CREATE TABLE IF NOT EXISTS lead_quality_report_settings (
  account_id UUID PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
  enabled BOOLEAN NOT NULL DEFAULT FALSE,
  recipients TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  timezone TEXT NOT NULL DEFAULT 'America/Fortaleza',
  send_hour SMALLINT NOT NULL DEFAULT 8 CHECK (send_hour BETWEEN 0 AND 23),
  updated_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE lead_quality_report_settings ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS lead_quality_report_settings_select ON lead_quality_report_settings;
DROP POLICY IF EXISTS lead_quality_report_settings_insert ON lead_quality_report_settings;
DROP POLICY IF EXISTS lead_quality_report_settings_update ON lead_quality_report_settings;

CREATE POLICY lead_quality_report_settings_select ON lead_quality_report_settings
  FOR SELECT USING (is_account_member(account_id, 'admin'));
CREATE POLICY lead_quality_report_settings_insert ON lead_quality_report_settings
  FOR INSERT WITH CHECK (is_account_member(account_id, 'admin'));
CREATE POLICY lead_quality_report_settings_update ON lead_quality_report_settings
  FOR UPDATE USING (is_account_member(account_id, 'admin'))
  WITH CHECK (is_account_member(account_id, 'admin'));

DROP TRIGGER IF EXISTS set_updated_at ON lead_quality_report_settings;
CREATE TRIGGER set_updated_at
  BEFORE UPDATE ON lead_quality_report_settings
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

CREATE TABLE IF NOT EXISTS lead_quality_report_deliveries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  report_date DATE NOT NULL,
  recipients TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  status TEXT NOT NULL DEFAULT 'processing'
    CHECK (status IN ('processing', 'sent', 'failed', 'skipped')),
  qualification_count INTEGER NOT NULL DEFAULT 0,
  disqualification_count INTEGER NOT NULL DEFAULT 0,
  provider_message_id TEXT,
  error_message TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  sent_at TIMESTAMPTZ,
  UNIQUE(account_id, report_date)
);

CREATE INDEX IF NOT EXISTS idx_lead_quality_deliveries_account_date
  ON lead_quality_report_deliveries(account_id, report_date DESC);

ALTER TABLE lead_quality_report_deliveries ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS lead_quality_report_deliveries_select ON lead_quality_report_deliveries;
CREATE POLICY lead_quality_report_deliveries_select ON lead_quality_report_deliveries
  FOR SELECT USING (is_account_member(account_id, 'admin'));

-- Seed the same professional baseline for every existing and future account.
CREATE OR REPLACE FUNCTION seed_default_deal_outcome_criteria(target_account_id UUID)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  INSERT INTO deal_outcome_criteria (
    account_id, outcome_type, name, description, is_default, position
  ) VALUES
    (target_account_id, 'qualification', 'Perfil ideal', 'Lead alinhado ao perfil de cliente ideal.', TRUE, 10),
    (target_account_id, 'qualification', 'Interesse confirmado', 'Demonstrou interesse real na solucao.', TRUE, 20),
    (target_account_id, 'qualification', 'Necessidade clara', 'Possui uma necessidade que a oferta resolve.', TRUE, 30),
    (target_account_id, 'qualification', 'Orcamento compativel', 'Possui capacidade de investimento compativel.', TRUE, 40),
    (target_account_id, 'qualification', 'Decisor identificado', 'A pessoa decisora participa da oportunidade.', TRUE, 50),
    (target_account_id, 'qualification', 'Prazo de compra definido', 'Existe uma janela de compra ou implementacao.', TRUE, 60),
    (target_account_id, 'disqualification', 'Sem perfil adequado', 'Nao atende ao perfil de cliente ideal.', TRUE, 10),
    (target_account_id, 'disqualification', 'Sem interesse', 'Informou que nao tem interesse na oferta.', TRUE, 20),
    (target_account_id, 'disqualification', 'Sem orcamento', 'Nao possui orcamento neste momento.', TRUE, 30),
    (target_account_id, 'disqualification', 'Contato invalido', 'Telefone ou dados de contato invalidos.', TRUE, 40),
    (target_account_id, 'disqualification', 'Lead duplicado', 'Oportunidade duplicada no CRM.', TRUE, 50),
    (target_account_id, 'disqualification', 'Fora da regiao atendida', 'Localidade fora da area de atendimento.', TRUE, 60),
    (target_account_id, 'disqualification', 'Momento inadequado', 'Pode ter aderencia, mas nao no momento atual.', TRUE, 70),
    (target_account_id, 'disqualification', 'Sem resposta apos tentativas', 'Nao respondeu depois da cadencia definida.', TRUE, 80)
  ON CONFLICT DO NOTHING;
END;
$$;

ALTER FUNCTION seed_default_deal_outcome_criteria(UUID) OWNER TO postgres;
REVOKE ALL ON FUNCTION seed_default_deal_outcome_criteria(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION seed_default_deal_outcome_criteria(UUID) TO service_role;

DO $$
DECLARE
  v_account RECORD;
BEGIN
  FOR v_account IN SELECT id FROM accounts LOOP
    PERFORM seed_default_deal_outcome_criteria(v_account.id);
  END LOOP;
END $$;

CREATE OR REPLACE FUNCTION seed_deal_outcome_criteria_for_new_account()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  PERFORM seed_default_deal_outcome_criteria(NEW.id);
  RETURN NEW;
END;
$$;

ALTER FUNCTION seed_deal_outcome_criteria_for_new_account() OWNER TO postgres;
DROP TRIGGER IF EXISTS seed_deal_outcome_criteria_after_account_insert ON accounts;
CREATE TRIGGER seed_deal_outcome_criteria_after_account_insert
  AFTER INSERT ON accounts
  FOR EACH ROW EXECUTE FUNCTION seed_deal_outcome_criteria_for_new_account();

CREATE OR REPLACE FUNCTION record_deal_outcome(
  p_deal_id UUID,
  p_criterion_id UUID,
  p_outcome_type TEXT
) RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_deal deals%ROWTYPE;
  v_criterion deal_outcome_criteria%ROWTYPE;
  v_target_stage pipeline_stages%ROWTYPE;
  v_stage_names TEXT[];
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;
  IF p_outcome_type NOT IN ('qualification', 'disqualification') THEN
    RAISE EXCEPTION 'Invalid outcome type';
  END IF;

  SELECT * INTO v_deal FROM deals WHERE id = p_deal_id FOR UPDATE;
  IF NOT FOUND OR NOT is_account_member(v_deal.account_id, 'agent') THEN
    RAISE EXCEPTION 'Deal not found or access denied';
  END IF;

  SELECT * INTO v_criterion
  FROM deal_outcome_criteria
  WHERE id = p_criterion_id
    AND account_id = v_deal.account_id
    AND outcome_type = p_outcome_type
    AND is_active = TRUE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Select an active criterion from this account';
  END IF;

  v_stage_names := CASE p_outcome_type
    WHEN 'qualification' THEN ARRAY['qualificado', 'qualificados']
    ELSE ARRAY['desqualificado', 'desqualificados']
  END;

  SELECT * INTO v_target_stage
  FROM pipeline_stages
  WHERE pipeline_id = v_deal.pipeline_id
    AND lower(btrim(name)) = ANY(v_stage_names)
  ORDER BY position
  LIMIT 1;

  IF NOT FOUND THEN
    IF p_outcome_type = 'qualification' THEN
      RAISE EXCEPTION 'Crie a etapa Qualificado neste funil antes de qualificar o lead';
    END IF;
    RAISE EXCEPTION 'Crie a etapa Desqualificados neste funil antes de marcar o lead como perdido';
  END IF;

  IF p_outcome_type = 'qualification' THEN
    UPDATE deals SET
      stage_id = v_target_stage.id,
      status = 'open',
      qualification_criterion_id = v_criterion.id,
      qualified_at = NOW(),
      disqualification_criterion_id = NULL,
      disqualified_at = NULL,
      stage_before_disqualification_id = NULL,
      updated_at = NOW()
    WHERE id = v_deal.id;
  ELSE
    UPDATE deals SET
      stage_id = v_target_stage.id,
      status = 'lost',
      disqualification_criterion_id = v_criterion.id,
      disqualified_at = NOW(),
      stage_before_disqualification_id = CASE
        WHEN v_deal.stage_id <> v_target_stage.id THEN v_deal.stage_id
        ELSE v_deal.stage_before_disqualification_id
      END,
      updated_at = NOW()
    WHERE id = v_deal.id;
  END IF;

  INSERT INTO deal_outcome_events (
    account_id, pipeline_id, deal_id, contact_id, criterion_id, outcome_type,
    previous_stage_id, target_stage_id, actor_user_id
  ) VALUES (
    v_deal.account_id, v_deal.pipeline_id, v_deal.id, v_deal.contact_id, v_criterion.id,
    p_outcome_type, v_deal.stage_id, v_target_stage.id, auth.uid()
  );

  RETURN jsonb_build_object(
    'deal_id', v_deal.id,
    'status', CASE WHEN p_outcome_type = 'disqualification' THEN 'lost' ELSE 'open' END,
    'stage_id', v_target_stage.id,
    'stage_name', v_target_stage.name,
    'criterion_id', v_criterion.id,
    'criterion_name', v_criterion.name,
    'outcome_type', p_outcome_type
  );
END;
$$;

ALTER FUNCTION record_deal_outcome(UUID, UUID, TEXT) OWNER TO postgres;
REVOKE ALL ON FUNCTION record_deal_outcome(UUID, UUID, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION record_deal_outcome(UUID, UUID, TEXT) TO authenticated;

CREATE OR REPLACE FUNCTION reopen_deal(p_deal_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_deal deals%ROWTYPE;
  v_stage_id UUID;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  SELECT * INTO v_deal FROM deals WHERE id = p_deal_id FOR UPDATE;
  IF NOT FOUND OR NOT is_account_member(v_deal.account_id, 'agent') THEN
    RAISE EXCEPTION 'Deal not found or access denied';
  END IF;

  v_stage_id := COALESCE(v_deal.stage_before_disqualification_id, v_deal.stage_id);
  UPDATE deals SET
    status = 'open',
    stage_id = v_stage_id,
    disqualification_criterion_id = NULL,
    disqualified_at = NULL,
    stage_before_disqualification_id = NULL,
    updated_at = NOW()
  WHERE id = v_deal.id;

  RETURN jsonb_build_object('deal_id', v_deal.id, 'status', 'open', 'stage_id', v_stage_id);
END;
$$;

ALTER FUNCTION reopen_deal(UUID) OWNER TO postgres;
REVOKE ALL ON FUNCTION reopen_deal(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION reopen_deal(UUID) TO authenticated;

GRANT SELECT ON deal_outcome_criteria, deal_outcome_events,
  lead_quality_report_settings, lead_quality_report_deliveries TO authenticated;
GRANT INSERT, UPDATE, DELETE ON deal_outcome_criteria TO authenticated;
GRANT INSERT, UPDATE ON lead_quality_report_settings TO authenticated;
GRANT ALL ON deal_outcome_criteria, deal_outcome_events,
  lead_quality_report_settings, lead_quality_report_deliveries TO service_role;
