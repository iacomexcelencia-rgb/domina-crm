-- A sales operation is scoped to one account, one pipeline and one WhatsApp
-- channel. It is deliberately dormant until an administrator configures it.
ALTER TABLE public.deals
  ADD COLUMN IF NOT EXISTS event_sales_summary text;

CREATE TABLE IF NOT EXISTS public.event_sales_operations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id uuid NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  pipeline_id uuid NOT NULL REFERENCES public.pipelines(id) ON DELETE CASCADE,
  whatsapp_config_id uuid REFERENCES public.whatsapp_config(id),
  name text NOT NULL,
  event_url text NOT NULL,
  pix_url text NOT NULL,
  card_url text NOT NULL,
  pix_price numeric(12,2) NOT NULL CHECK (pix_price >= 0),
  card_price numeric(12,2) NOT NULL CHECK (card_price >= 0),
  commercial_verified_at timestamptz,
  knowledge_text text NOT NULL DEFAULT '',
  agent_brief text NOT NULL DEFAULT '' CHECK (agent_brief = '' OR length(agent_brief) BETWEEN 100 AND 6000),
  stage_ids jsonb NOT NULL DEFAULT '{}'::jsonb,
  status text NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft', 'paused', 'running', 'completed')),
  ai_enabled boolean NOT NULL DEFAULT false,
  outreach_enabled boolean NOT NULL DEFAULT false,
  campaign_mode text NOT NULL DEFAULT 'none'
    CHECK (campaign_mode IN ('none', 'test', 'base', 'manual', 'all', 'tags')),
  campaign_run_id uuid,
  scheduled_start_at timestamptz,
  audience_stage_id uuid REFERENCES public.pipeline_stages(id),
  audience_tag_id uuid REFERENCES public.tags(id),
  audience_tag_ids uuid[] NOT NULL DEFAULT '{}',
  manual_contact_ids uuid[] NOT NULL DEFAULT '{}',
  message_template text NOT NULL DEFAULT '',
  test_contact_id uuid REFERENCES public.contacts(id),
  timezone text NOT NULL DEFAULT 'America/Fortaleza',
  send_after time NOT NULL DEFAULT '09:00',
  send_before time NOT NULL DEFAULT '20:00',
  minimum_interval_seconds integer NOT NULL DEFAULT 120
    CHECK (minimum_interval_seconds >= 120),
  last_claimed_at timestamptz,
  last_actual_send_at timestamptz,
  created_by uuid NOT NULL REFERENCES auth.users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (send_after < send_before)
);

CREATE UNIQUE INDEX IF NOT EXISTS event_sales_operation_channel_key
  ON public.event_sales_operations(account_id, whatsapp_config_id)
  WHERE status <> 'completed' AND whatsapp_config_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS event_sales_operation_pipeline_key
  ON public.event_sales_operations(account_id, pipeline_id, name)
  WHERE status <> 'completed';

CREATE OR REPLACE FUNCTION public.validate_event_sales_operation()
RETURNS trigger LANGUAGE plpgsql SET search_path = public
AS $$
DECLARE
  stage_key text;
  stage_value text;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.accounts a
    JOIN public.profiles p ON p.user_id = a.owner_user_id
      AND p.account_id = a.id
    WHERE a.id = NEW.account_id
      AND a.id = '871ea986-9d9b-4d7b-a0f8-da44687a1de3'::uuid
      AND lower(p.email) = 'omaestrodaia@gmail.com'
  ) THEN
    RAISE EXCEPTION 'SS27 is restricted to the Fabrica owner account';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.pipelines p
      WHERE p.id = NEW.pipeline_id AND p.account_id = NEW.account_id)
     OR (NEW.whatsapp_config_id IS NOT NULL AND NOT EXISTS
      (SELECT 1 FROM public.whatsapp_config w
        WHERE w.id = NEW.whatsapp_config_id AND w.account_id = NEW.account_id))
  THEN RAISE EXCEPTION 'Pipeline and channel must belong to the operation account';
  END IF;
  IF NEW.event_url NOT LIKE 'https://%'
     OR (NEW.pix_url NOT LIKE 'https://pagamento.pagbank.com.br/%'
       AND NEW.pix_url NOT LIKE 'https://pag.ae/%')
     OR (NEW.card_url NOT LIKE 'https://pagamento.pagbank.com.br/%'
       AND NEW.card_url NOT LIKE 'https://pag.ae/%') THEN
    RAISE EXCEPTION 'Operation links must be approved HTTPS destinations';
  END IF;
  IF NEW.status = 'running' THEN
    IF NEW.whatsapp_config_id IS NULL THEN
      RAISE EXCEPTION 'Attach the event WhatsApp channel before activation';
    END IF;
    FOREACH stage_key IN ARRAY ARRAY[
      'base', 'new_lead', 'conversation', 'interested', 'link_sent',
      'payment_pending', 'purchased', 'disqualified'
    ] LOOP
      stage_value := NEW.stage_ids->>stage_key;
      IF stage_value IS NULL OR NOT EXISTS (
        SELECT 1 FROM public.pipeline_stages s
          WHERE s.id = stage_value::uuid AND s.pipeline_id = NEW.pipeline_id
      ) THEN
        RAISE EXCEPTION 'Missing or invalid stage mapping: %', stage_key;
      END IF;
    END LOOP;
    IF length(trim(NEW.knowledge_text)) < 100 THEN
      RAISE EXCEPTION 'Approved event knowledge is required before activation';
    END IF;
    IF length(trim(NEW.agent_brief)) < 100 THEN
      RAISE EXCEPTION 'Review the event agent brief before activation';
    END IF;
  END IF;
  IF NEW.outreach_enabled AND (NEW.status <> 'running' OR NEW.scheduled_start_at IS NULL
      OR NEW.campaign_mode = 'none') THEN
    RAISE EXCEPTION 'Scheduled outreach requires a running operation and audience';
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS validate_event_sales_operation ON public.event_sales_operations;
CREATE TRIGGER validate_event_sales_operation
  BEFORE INSERT OR UPDATE ON public.event_sales_operations
  FOR EACH ROW EXECUTE FUNCTION public.validate_event_sales_operation();

CREATE TABLE IF NOT EXISTS public.event_sales_recipients (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  operation_id uuid NOT NULL REFERENCES public.event_sales_operations(id) ON DELETE CASCADE,
  contact_id uuid NOT NULL REFERENCES public.contacts(id) ON DELETE CASCADE,
  consent_at timestamptz,
  consent_source text,
  campaign_run_id uuid,
  not_before timestamptz NOT NULL DEFAULT now(),
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'sending', 'queued', 'sent', 'replied', 'opted_out', 'no_response', 'failed', 'skipped')),
  claimed_at timestamptz,
  sent_at timestamptz,
  queued_message_id uuid REFERENCES public.messages(id),
  error_message text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (operation_id, contact_id),
  CHECK (consent_at IS NULL OR NULLIF(trim(consent_source), '') IS NOT NULL)
);

CREATE INDEX IF NOT EXISTS event_sales_pending_idx
  ON public.event_sales_recipients(operation_id, created_at)
  WHERE status = 'pending' AND consent_at IS NOT NULL;

ALTER TABLE public.mirror_outbound_jobs
  ADD COLUMN IF NOT EXISTS event_sales_recipient_id uuid
  REFERENCES public.event_sales_recipients(id) ON DELETE SET NULL;
ALTER TABLE public.mirror_outbound_jobs
  ADD COLUMN IF NOT EXISTS event_sales_operation_id uuid
  REFERENCES public.event_sales_operations(id) ON DELETE SET NULL;
ALTER TABLE public.mirror_outbound_jobs
  ADD COLUMN IF NOT EXISTS event_sales_expires_at timestamptz;
CREATE UNIQUE INDEX IF NOT EXISTS mirror_event_sales_recipient_key
  ON public.mirror_outbound_jobs(event_sales_recipient_id)
  WHERE event_sales_recipient_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.event_sales_opt_outs (
  account_id uuid NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  contact_id uuid NOT NULL REFERENCES public.contacts(id) ON DELETE CASCADE,
  reason text NOT NULL DEFAULT 'requested',
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (account_id, contact_id)
);

CREATE TABLE IF NOT EXISTS public.event_sales_followups (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  operation_id uuid NOT NULL REFERENCES public.event_sales_operations(id) ON DELETE CASCADE,
  account_id uuid NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  deal_id uuid NOT NULL REFERENCES public.deals(id) ON DELETE CASCADE,
  conversation_id uuid NOT NULL REFERENCES public.conversations(id) ON DELETE CASCADE,
  contact_id uuid NOT NULL REFERENCES public.contacts(id) ON DELETE CASCADE,
  step integer NOT NULL CHECK (step IN (1, 2)),
  due_at timestamptz NOT NULL,
  source_inbound_at timestamptz NOT NULL,
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'sending', 'queued', 'sent', 'cancelled', 'skipped', 'failed')),
  sent_at timestamptz,
  error_message text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (operation_id, conversation_id, source_inbound_at, step)
);
CREATE INDEX IF NOT EXISTS event_sales_followups_due_idx
  ON public.event_sales_followups(due_at)
  WHERE status = 'pending';
ALTER TABLE public.mirror_outbound_jobs
  ADD COLUMN IF NOT EXISTS event_sales_followup_id uuid
  REFERENCES public.event_sales_followups(id) ON DELETE SET NULL;
ALTER TABLE public.mirror_outbound_jobs
  ADD COLUMN IF NOT EXISTS event_sales_deal_id uuid
  REFERENCES public.deals(id) ON DELETE SET NULL;
ALTER TABLE public.mirror_outbound_jobs
  ADD COLUMN IF NOT EXISTS event_sales_expected_stage_id uuid;
ALTER TABLE public.mirror_outbound_jobs
  ADD COLUMN IF NOT EXISTS event_sales_target_stage_id uuid;
ALTER TABLE public.mirror_outbound_jobs
  ADD COLUMN IF NOT EXISTS event_sales_source_inbound_at timestamptz;
ALTER TABLE public.mirror_outbound_jobs
  ADD COLUMN IF NOT EXISTS event_sales_schedule_followups boolean NOT NULL DEFAULT false;
ALTER TABLE public.mirror_outbound_jobs
  ADD COLUMN IF NOT EXISTS event_sales_finalized_at timestamptz;

CREATE OR REPLACE FUNCTION public.finalize_event_sales_reply(p_job_id uuid)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  outbound public.mirror_outbound_jobs%ROWTYPE;
  changed_deal uuid;
BEGIN
  IF NOT public.is_service_role_request() THEN
    RAISE EXCEPTION 'service_role required';
  END IF;
  SELECT * INTO outbound FROM public.mirror_outbound_jobs
    WHERE id = p_job_id FOR UPDATE;
  IF NOT FOUND OR outbound.event_sales_operation_id IS NULL
     OR outbound.status <> 'sent' THEN RETURN false; END IF;
  IF outbound.event_sales_finalized_at IS NOT NULL THEN RETURN true; END IF;
  IF outbound.event_sales_deal_id IS NOT NULL
     AND outbound.event_sales_target_stage_id IS NOT NULL
     AND outbound.event_sales_expected_stage_id IS NOT NULL THEN
    UPDATE public.deals d SET stage_id = outbound.event_sales_target_stage_id
      WHERE d.id = outbound.event_sales_deal_id
        AND d.account_id = outbound.account_id
        AND d.stage_id = outbound.event_sales_expected_stage_id
        AND d.status = 'open'
      RETURNING d.id INTO changed_deal;
  END IF;
  IF changed_deal IS NOT NULL AND outbound.event_sales_schedule_followups
     AND outbound.event_sales_source_inbound_at IS NOT NULL THEN
    INSERT INTO public.event_sales_followups (
      operation_id, account_id, deal_id, conversation_id, contact_id,
      step, due_at, source_inbound_at
    )
    SELECT outbound.event_sales_operation_id, outbound.account_id,
      changed_deal, outbound.conversation_id, outbound.contact_id,
      steps.step, now() + steps.delay,
      outbound.event_sales_source_inbound_at
    FROM (VALUES (1, interval '4 hours'), (2, interval '20 hours'))
      AS steps(step, delay)
    WHERE now() < outbound.event_sales_source_inbound_at + interval '24 hours'
    ON CONFLICT DO NOTHING;
  END IF;
  IF outbound.event_sales_deal_id IS NOT NULL
     AND outbound.event_sales_source_inbound_at IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM public.messages incoming
       WHERE incoming.conversation_id = outbound.conversation_id
         AND incoming.sender_type = 'customer'
         AND incoming.created_at > outbound.event_sales_source_inbound_at) THEN
    UPDATE public.deals d SET event_sales_summary = left(
      CASE WHEN outbound.event_sales_schedule_followups
        THEN 'Link de pagamento enviado · '
        ELSE 'IA respondeu · ' END || coalesce(d.event_sales_summary, ''), 400)
      WHERE d.id = outbound.event_sales_deal_id
        AND d.account_id = outbound.account_id;
  END IF;
  UPDATE public.mirror_outbound_jobs
    SET event_sales_finalized_at = now() WHERE id = outbound.id;
  RETURN true;
END;
$$;
REVOKE ALL ON FUNCTION public.finalize_event_sales_reply(uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.finalize_event_sales_reply(uuid)
  TO service_role;

CREATE TABLE IF NOT EXISTS public.event_sales_payment_confirmations (
  deal_id uuid PRIMARY KEY REFERENCES public.deals(id) ON DELETE CASCADE,
  operation_id uuid NOT NULL REFERENCES public.event_sales_operations(id) ON DELETE CASCADE,
  account_id uuid NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  verified_by uuid NOT NULL REFERENCES auth.users(id),
  payment_reference text NOT NULL CHECK (length(trim(payment_reference)) >= 4),
  payment_method text NOT NULL CHECK (payment_method IN ('pix', 'card', 'other')),
  confirmed_amount numeric(12,2) NOT NULL CHECK (confirmed_amount > 0),
  ticket_quantity integer NOT NULL CHECK (ticket_quantity >= 1),
  verified_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.event_sales_worker_heartbeats (
  account_id uuid PRIMARY KEY REFERENCES public.accounts(id) ON DELETE CASCADE,
  last_seen_at timestamptz NOT NULL,
  outreach_ready boolean NOT NULL DEFAULT false,
  followup_ready boolean NOT NULL DEFAULT false
);

ALTER TABLE public.event_sales_operations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.event_sales_recipients ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.event_sales_opt_outs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.event_sales_followups ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.event_sales_payment_confirmations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.event_sales_worker_heartbeats ENABLE ROW LEVEL SECURITY;

CREATE POLICY event_sales_operations_read ON public.event_sales_operations
  FOR SELECT TO authenticated USING (public.is_account_member(account_id));
CREATE POLICY event_sales_operations_admin ON public.event_sales_operations
  FOR ALL TO authenticated
  USING (public.is_account_member(account_id, 'admin'))
  WITH CHECK (public.is_account_member(account_id, 'admin'));
CREATE POLICY event_sales_recipients_read ON public.event_sales_recipients
  FOR SELECT TO authenticated USING (
    EXISTS (SELECT 1 FROM public.event_sales_operations o
      WHERE o.id = operation_id AND public.is_account_member(o.account_id))
  );
CREATE POLICY event_sales_recipients_admin ON public.event_sales_recipients
  FOR ALL TO authenticated
  USING (EXISTS (SELECT 1 FROM public.event_sales_operations o
    WHERE o.id = operation_id AND public.is_account_member(o.account_id, 'admin')))
  WITH CHECK (EXISTS (SELECT 1 FROM public.event_sales_operations o
    WHERE o.id = operation_id AND public.is_account_member(o.account_id, 'admin')));
CREATE POLICY event_sales_opt_outs_read ON public.event_sales_opt_outs
  FOR SELECT TO authenticated USING (public.is_account_member(account_id));
CREATE POLICY event_sales_followups_read ON public.event_sales_followups
  FOR SELECT TO authenticated USING (public.is_account_member(account_id));
CREATE POLICY event_sales_payment_confirmations_read ON public.event_sales_payment_confirmations
  FOR SELECT TO authenticated USING (public.is_account_member(account_id));
CREATE POLICY event_sales_worker_heartbeats_read ON public.event_sales_worker_heartbeats
  FOR SELECT TO authenticated USING (public.is_account_member(account_id));

-- The application authorizes the admin first; this atomic service-role RPC
-- selects an already permissioned audience. Participation in an older event
-- is never silently converted into consent.
CREATE OR REPLACE FUNCTION public.schedule_event_sales_outreach(
  p_operation_id uuid, p_mode text, p_start_at timestamptz,
  p_stage_id uuid DEFAULT NULL, p_tag_id uuid DEFAULT NULL,
  p_test_contact_id uuid DEFAULT NULL
)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  selected_operation public.event_sales_operations%ROWTYPE;
  eligible_count integer;
  new_run_id uuid := gen_random_uuid();
BEGIN
  IF NOT public.is_service_role_request() THEN
    RAISE EXCEPTION 'service role required';
  END IF;
  SELECT * INTO selected_operation FROM public.event_sales_operations
    WHERE id = p_operation_id FOR UPDATE;
  IF selected_operation.id IS NULL
     OR selected_operation.account_id <> '871ea986-9d9b-4d7b-a0f8-da44687a1de3'::uuid
     OR selected_operation.status <> 'running'
     OR NOT selected_operation.ai_enabled
     OR selected_operation.outreach_enabled
     OR p_mode NOT IN ('test', 'base')
     OR p_start_at < now() + interval '2 minutes' THEN
    RAISE EXCEPTION 'Operation is not ready or schedule must be at least 2 minutes ahead';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.whatsapp_config w
      WHERE w.id = selected_operation.whatsapp_config_id
        AND w.account_id = selected_operation.account_id
        AND w.provider = 'baileys' AND w.status = 'connected') THEN
    RAISE EXCEPTION 'DOMINA Mirror channel is not connected';
  END IF;

  IF p_mode = 'test' THEN
    IF p_stage_id IS NOT NULL OR p_tag_id IS NOT NULL OR p_test_contact_id IS NULL
       OR NOT EXISTS (SELECT 1 FROM public.contacts c
          WHERE c.id = p_test_contact_id
            AND c.account_id = selected_operation.account_id
            AND regexp_replace(c.phone, '\D', '', 'g') IN
              ('5579991189938', '79991189938')) THEN
      RAISE EXCEPTION 'Test must target only the verified owner number';
    END IF;
    INSERT INTO public.event_sales_recipients (
      operation_id, contact_id, consent_at, consent_source, not_before, campaign_run_id
    ) VALUES (
      p_operation_id, p_test_contact_id, now(), 'owner_requested_self_test', p_start_at, new_run_id
    ) ON CONFLICT (operation_id, contact_id) DO NOTHING;
    GET DIAGNOSTICS eligible_count = ROW_COUNT;
    IF eligible_count <> 1 THEN
      RAISE EXCEPTION 'This operation has already tested that contact';
    END IF;
  ELSE
    IF p_test_contact_id IS NOT NULL OR p_stage_id IS NULL
       OR NOT EXISTS (SELECT 1 FROM public.pipeline_stages s
          WHERE s.id = p_stage_id
            AND s.pipeline_id = selected_operation.pipeline_id)
       OR (p_tag_id IS NOT NULL AND NOT EXISTS
         (SELECT 1 FROM public.tags t WHERE t.id = p_tag_id
          AND t.account_id = selected_operation.account_id)) THEN
      RAISE EXCEPTION 'Invalid stage or tag for this account';
    END IF;
    SELECT count(DISTINCT r.id) INTO eligible_count
      FROM public.event_sales_recipients r
      JOIN public.contacts c ON c.id = r.contact_id
      JOIN public.deals d ON d.contact_id = c.id
      WHERE r.operation_id = p_operation_id AND r.status = 'pending'
        AND r.consent_at IS NOT NULL
        AND NULLIF(trim(r.consent_source), '') IS NOT NULL
        AND c.account_id = selected_operation.account_id
        AND d.account_id = selected_operation.account_id
        AND d.pipeline_id = selected_operation.pipeline_id
        AND d.stage_id = p_stage_id
        AND (p_tag_id IS NULL OR EXISTS (SELECT 1 FROM public.contact_tags ct
          WHERE ct.contact_id = c.id AND ct.tag_id = p_tag_id))
        AND NOT EXISTS (SELECT 1 FROM public.event_sales_opt_outs x
          WHERE x.account_id = c.account_id AND x.contact_id = c.id);
    IF eligible_count = 0 THEN
      RAISE EXCEPTION 'No contacts in this audience have recorded WhatsApp permission';
    END IF;
    UPDATE public.event_sales_recipients r SET
      campaign_run_id = new_run_id, not_before = p_start_at
      FROM public.contacts c
      WHERE c.id = r.contact_id AND c.account_id = selected_operation.account_id
        AND r.operation_id = p_operation_id AND r.status = 'pending'
        AND r.consent_at IS NOT NULL AND r.consent_source IS NOT NULL
        AND NOT EXISTS (SELECT 1 FROM public.event_sales_opt_outs x
          WHERE x.account_id = c.account_id AND x.contact_id = c.id)
        AND EXISTS (SELECT 1 FROM public.deals d
          WHERE d.contact_id = c.id AND d.account_id = c.account_id
            AND d.pipeline_id = selected_operation.pipeline_id AND d.stage_id = p_stage_id)
        AND (p_tag_id IS NULL OR EXISTS (SELECT 1 FROM public.contact_tags ct
          WHERE ct.contact_id = c.id AND ct.tag_id = p_tag_id));
  END IF;

  UPDATE public.event_sales_operations SET
    campaign_mode = p_mode, campaign_run_id = new_run_id,
    scheduled_start_at = p_start_at,
    audience_stage_id = p_stage_id, audience_tag_id = p_tag_id,
    test_contact_id = p_test_contact_id, outreach_enabled = true
    WHERE id = p_operation_id;
  RETURN eligible_count;
END;
$$;
REVOKE ALL ON FUNCTION public.schedule_event_sales_outreach(
  uuid, text, timestamptz, uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.schedule_event_sales_outreach(
  uuid, text, timestamptz, uuid, uuid, uuid) TO service_role;

-- Free-text DOMINA Mirror campaign. Explicit manual tests are capped at
-- three contacts; broad audiences use only previously recorded permissions.
CREATE OR REPLACE FUNCTION public.schedule_event_sales_campaign(
  p_operation_id uuid, p_mode text, p_start_at timestamptz,
  p_message text, p_contact_ids uuid[] DEFAULT '{}', p_tag_ids uuid[] DEFAULT '{}'
)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  selected_operation public.event_sales_operations%ROWTYPE;
  eligible_count integer;
  selected_count integer;
  new_run_id uuid := gen_random_uuid();
BEGIN
  IF NOT public.is_service_role_request() THEN
    RAISE EXCEPTION 'service role required';
  END IF;
  SELECT * INTO selected_operation FROM public.event_sales_operations
    WHERE id = p_operation_id FOR UPDATE;
  IF selected_operation.id IS NULL
     OR selected_operation.account_id <> '871ea986-9d9b-4d7b-a0f8-da44687a1de3'::uuid
     OR selected_operation.status <> 'running'
     OR NOT selected_operation.ai_enabled OR selected_operation.outreach_enabled
     OR p_mode NOT IN ('manual', 'all', 'tags')
     OR p_start_at < now() + interval '2 minutes'
     OR length(trim(p_message)) NOT BETWEEN 20 AND 1000 THEN
    RAISE EXCEPTION 'Invalid campaign or operation not ready';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.whatsapp_config w
      WHERE w.id = selected_operation.whatsapp_config_id
        AND w.account_id = selected_operation.account_id
        AND w.provider = 'baileys' AND w.status = 'connected') THEN
    RAISE EXCEPTION 'DOMINA Mirror channel is not connected';
  END IF;
  IF p_mode = 'manual' THEN
    selected_count := coalesce(array_length(p_contact_ids, 1), 0);
    IF selected_count NOT BETWEEN 1 AND 3000 OR cardinality(p_tag_ids) <> 0
       OR selected_count <> (SELECT count(DISTINCT c.id)
         FROM public.contacts c WHERE c.id = ANY(p_contact_ids)
           AND c.account_id = selected_operation.account_id
           AND NULLIF(trim(c.phone), '') IS NOT NULL
           AND NOT EXISTS (SELECT 1 FROM public.event_sales_opt_outs x
             WHERE x.account_id = c.account_id AND x.contact_id = c.id)) THEN
      RAISE EXCEPTION 'Manual selection contains invalid, duplicate or opted-out contacts';
    END IF;
    IF selected_count <= 3 THEN
      INSERT INTO public.event_sales_recipients
        (operation_id, contact_id, consent_at, consent_source, not_before, campaign_run_id)
      SELECT p_operation_id, c.id, now(), 'owner_manual_family_test', p_start_at, new_run_id
      FROM public.contacts c WHERE c.id = ANY(p_contact_ids)
        AND c.account_id = selected_operation.account_id
      ON CONFLICT (operation_id, contact_id) DO NOTHING;
      GET DIAGNOSTICS eligible_count = ROW_COUNT;
    ELSE
      SELECT count(*) INTO eligible_count
        FROM public.event_sales_recipients r
        WHERE r.operation_id = p_operation_id AND r.contact_id = ANY(p_contact_ids)
          AND r.status = 'pending' AND r.consent_at IS NOT NULL
          AND NULLIF(trim(r.consent_source), '') IS NOT NULL
          AND r.consent_source NOT IN ('owner_requested_self_test', 'owner_manual_family_test');
    END IF;
    IF eligible_count <> selected_count THEN
      RAISE EXCEPTION 'One or more selected contacts lack permission or already received this operation';
    END IF;
    IF selected_count > 3 THEN
      UPDATE public.event_sales_recipients SET
        campaign_run_id = new_run_id, not_before = p_start_at
        WHERE operation_id = p_operation_id AND contact_id = ANY(p_contact_ids)
          AND status = 'pending' AND consent_at IS NOT NULL;
    END IF;
  ELSE
    IF cardinality(p_contact_ids) <> 0
       OR (p_mode = 'all' AND cardinality(p_tag_ids) <> 0)
       OR (p_mode = 'tags' AND cardinality(p_tag_ids) NOT BETWEEN 1 AND 10)
       OR EXISTS (SELECT 1 FROM unnest(p_tag_ids) tag_id
         WHERE NOT EXISTS (SELECT 1 FROM public.tags t
           WHERE t.id = tag_id AND t.account_id = selected_operation.account_id)) THEN
      RAISE EXCEPTION 'Invalid broad audience selection';
    END IF;
    SELECT count(*) INTO eligible_count
      FROM public.event_sales_recipients r
      JOIN public.contacts c ON c.id = r.contact_id
      WHERE r.operation_id = p_operation_id AND r.status = 'pending'
        AND r.consent_at IS NOT NULL
        AND NULLIF(trim(r.consent_source), '') IS NOT NULL
        AND r.consent_source NOT IN ('owner_requested_self_test', 'owner_manual_family_test')
        AND c.account_id = selected_operation.account_id
        AND NULLIF(trim(c.phone), '') IS NOT NULL
        AND NOT EXISTS (SELECT 1 FROM public.event_sales_opt_outs x
          WHERE x.account_id = c.account_id AND x.contact_id = c.id)
        AND (p_mode = 'all' OR EXISTS (SELECT 1 FROM public.contact_tags ct
          WHERE ct.contact_id = c.id AND ct.tag_id = ANY(p_tag_ids)));
    IF eligible_count = 0 THEN
      RAISE EXCEPTION 'No contacts in this audience have recorded WhatsApp permission';
    END IF;
    UPDATE public.event_sales_recipients r SET
      campaign_run_id = new_run_id, not_before = p_start_at
      FROM public.contacts c
      WHERE c.id = r.contact_id AND c.account_id = selected_operation.account_id
        AND r.operation_id = p_operation_id AND r.status = 'pending'
        AND r.consent_at IS NOT NULL
        AND r.consent_source NOT IN ('owner_requested_self_test', 'owner_manual_family_test')
        AND NOT EXISTS (SELECT 1 FROM public.event_sales_opt_outs x
          WHERE x.account_id = c.account_id AND x.contact_id = c.id)
        AND (p_mode = 'all' OR EXISTS (SELECT 1 FROM public.contact_tags ct
          WHERE ct.contact_id = c.id AND ct.tag_id = ANY(p_tag_ids)));
  END IF;
  UPDATE public.event_sales_operations SET
    campaign_mode = p_mode, campaign_run_id = new_run_id,
    scheduled_start_at = p_start_at,
    audience_stage_id = NULL, audience_tag_id = NULL,
    audience_tag_ids = p_tag_ids, manual_contact_ids = p_contact_ids,
    test_contact_id = NULL, message_template = trim(p_message),
    outreach_enabled = true
    WHERE id = p_operation_id;
  RETURN eligible_count;
END;
$$;
REVOKE ALL ON FUNCTION public.schedule_event_sales_campaign(
  uuid, text, timestamptz, text, uuid[], uuid[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.schedule_event_sales_campaign(
  uuid, text, timestamptz, text, uuid[], uuid[]) TO service_role;

-- Atomic, single-recipient claim. A stalled 'sending' row intentionally
-- requires human reconciliation: automatically retrying could duplicate a
-- WhatsApp message if the external send succeeded before the worker crashed.
CREATE OR REPLACE FUNCTION public.claim_event_sales_recipient()
RETURNS TABLE (
  recipient_id uuid,
  operation_id uuid,
  account_id uuid,
  contact_id uuid,
  contact_name text,
  contact_phone text,
  channel_id uuid,
  owner_user_id uuid
)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  selected_operation public.event_sales_operations%ROWTYPE;
  selected_recipient public.event_sales_recipients%ROWTYPE;
BEGIN
  IF NOT public.is_service_role_request() THEN
    RAISE EXCEPTION 'service role required';
  END IF;

  SELECT o.* INTO selected_operation
  FROM public.event_sales_operations o
  WHERE o.status = 'running' AND o.outreach_enabled
    AND o.scheduled_start_at <= now()
    AND (o.last_claimed_at IS NULL OR
         o.last_claimed_at <= now() - make_interval(secs => o.minimum_interval_seconds))
    AND (now() AT TIME ZONE o.timezone)::time >= o.send_after
    AND (now() AT TIME ZONE o.timezone)::time < o.send_before
    AND NOT EXISTS (SELECT 1 FROM public.event_sales_recipients busy
      WHERE busy.operation_id = o.id AND busy.status = 'sending')
    AND EXISTS (SELECT 1 FROM public.event_sales_recipients pending
      WHERE pending.operation_id = o.id AND pending.status = 'pending'
        AND pending.consent_at IS NOT NULL AND pending.not_before <= now()
        AND pending.campaign_run_id = o.campaign_run_id
        AND (o.campaign_mode <> 'test' OR pending.contact_id = o.test_contact_id))
  ORDER BY o.last_claimed_at NULLS FIRST, o.created_at
  FOR UPDATE OF o SKIP LOCKED
  LIMIT 1;

  IF selected_operation.id IS NULL THEN RETURN; END IF;

  SELECT r.* INTO selected_recipient
  FROM public.event_sales_recipients r
  JOIN public.contacts c ON c.id = r.contact_id
  WHERE r.operation_id = selected_operation.id
    AND r.status = 'pending' AND r.consent_at IS NOT NULL
    AND r.not_before <= now()
    AND r.campaign_run_id = selected_operation.campaign_run_id
    AND (selected_operation.campaign_mode <> 'test'
      OR r.contact_id = selected_operation.test_contact_id)
    AND (selected_operation.campaign_mode <> 'manual'
      OR r.contact_id = ANY(selected_operation.manual_contact_ids))
    AND (selected_operation.campaign_mode <> 'tags'
      OR EXISTS (SELECT 1 FROM public.contact_tags ct
        WHERE ct.contact_id = r.contact_id
          AND ct.tag_id = ANY(selected_operation.audience_tag_ids)))
    AND (selected_operation.campaign_mode NOT IN ('all', 'tags')
      OR r.consent_source NOT IN ('owner_requested_self_test', 'owner_manual_family_test'))
    AND (selected_operation.campaign_mode <> 'base'
      OR (EXISTS (SELECT 1 FROM public.deals d
          WHERE d.account_id = selected_operation.account_id
            AND d.pipeline_id = selected_operation.pipeline_id
            AND d.contact_id = r.contact_id
            AND d.stage_id = selected_operation.audience_stage_id)
        AND (selected_operation.audience_tag_id IS NULL OR EXISTS
          (SELECT 1 FROM public.contact_tags ct
           WHERE ct.contact_id = r.contact_id
             AND ct.tag_id = selected_operation.audience_tag_id))))
    AND c.account_id = selected_operation.account_id
    AND NULLIF(trim(c.phone), '') IS NOT NULL
    AND NOT EXISTS (SELECT 1 FROM public.event_sales_opt_outs x
      WHERE x.account_id = selected_operation.account_id
        AND x.contact_id = r.contact_id)
  ORDER BY r.created_at, r.id
  FOR UPDATE OF r SKIP LOCKED
  LIMIT 1;

  IF selected_recipient.id IS NULL THEN RETURN; END IF;
  UPDATE public.event_sales_recipients
  SET status = 'sending', claimed_at = now()
  WHERE id = selected_recipient.id;
  UPDATE public.event_sales_operations
  SET last_claimed_at = now(), updated_at = now()
  WHERE id = selected_operation.id;

  RETURN QUERY SELECT selected_recipient.id, selected_operation.id,
    selected_operation.account_id, c.id, c.name, c.phone,
    selected_operation.whatsapp_config_id, selected_operation.created_by
  FROM public.contacts c WHERE c.id = selected_recipient.contact_id;
END;
$$;

REVOKE ALL ON FUNCTION public.claim_event_sales_recipient() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_event_sales_recipient() TO service_role;

-- Called immediately before the Mirror worker sends, not merely when a
-- message is queued. A delayed/reconnected worker cannot flush the queue in
-- a burst. It also rechecks opt-out and replies that arrived in the interim.
CREATE OR REPLACE FUNCTION public.authorize_event_sales_send(p_recipient_id uuid)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  selected_recipient public.event_sales_recipients%ROWTYPE;
  selected_operation public.event_sales_operations%ROWTYPE;
  local_time time;
BEGIN
  IF NOT public.is_service_role_request() THEN
    RAISE EXCEPTION 'service role required';
  END IF;
  SELECT r.* INTO selected_recipient FROM public.event_sales_recipients r
    WHERE r.id = p_recipient_id;
  IF selected_recipient.id IS NULL THEN RETURN 'blocked'; END IF;
  SELECT o.* INTO selected_operation FROM public.event_sales_operations o
    WHERE o.id = selected_recipient.operation_id FOR UPDATE;
  IF selected_operation.id IS NULL OR selected_operation.status <> 'running'
     OR NOT selected_operation.outreach_enabled
     OR selected_recipient.status <> 'queued'
     OR selected_recipient.consent_at IS NULL
     OR selected_recipient.campaign_run_id IS DISTINCT FROM selected_operation.campaign_run_id
     OR selected_operation.scheduled_start_at > now()
     OR (selected_operation.campaign_mode = 'test'
       AND selected_recipient.contact_id <> selected_operation.test_contact_id)
     OR (selected_operation.campaign_mode = 'manual'
       AND NOT selected_recipient.contact_id = ANY(selected_operation.manual_contact_ids))
     OR (selected_operation.campaign_mode = 'tags'
       AND NOT EXISTS (SELECT 1 FROM public.contact_tags ct
         WHERE ct.contact_id = selected_recipient.contact_id
           AND ct.tag_id = ANY(selected_operation.audience_tag_ids)))
     OR (selected_operation.campaign_mode IN ('all', 'tags')
       AND selected_recipient.consent_source IN ('owner_requested_self_test', 'owner_manual_family_test'))
     OR EXISTS (SELECT 1 FROM public.event_sales_opt_outs x
       WHERE x.account_id = selected_operation.account_id
         AND x.contact_id = selected_recipient.contact_id)
  THEN RETURN 'blocked'; END IF;
  local_time := (now() AT TIME ZONE selected_operation.timezone)::time;
  IF local_time < selected_operation.send_after
     OR local_time >= selected_operation.send_before
     OR (selected_operation.last_actual_send_at IS NOT NULL
       AND selected_operation.last_actual_send_at >
         now() - make_interval(secs => selected_operation.minimum_interval_seconds))
  THEN RETURN 'wait'; END IF;
  UPDATE public.event_sales_operations
    SET last_actual_send_at = now(), updated_at = now()
    WHERE id = selected_operation.id;
  RETURN 'allowed';
END;
$$;
REVOKE ALL ON FUNCTION public.authorize_event_sales_send(uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.authorize_event_sales_send(uuid)
  TO service_role;

CREATE OR REPLACE FUNCTION public.claim_due_event_sales_followup()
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
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE selected_followup public.event_sales_followups%ROWTYPE;
BEGIN
  IF NOT public.is_service_role_request() THEN
    RAISE EXCEPTION 'service role required';
  END IF;
  UPDATE public.event_sales_followups f SET status = 'skipped'
    WHERE f.status = 'pending' AND now() >= f.source_inbound_at + interval '24 hours';

  SELECT f.* INTO selected_followup
  FROM public.event_sales_followups f
  JOIN public.event_sales_operations o ON o.id = f.operation_id
  JOIN public.deals d ON d.id = f.deal_id
  JOIN public.conversations c ON c.id = f.conversation_id
  WHERE f.status = 'pending' AND f.due_at <= now()
    AND now() < f.source_inbound_at + interval '24 hours'
    AND o.status = 'running' AND o.ai_enabled
    AND d.status = 'open'
    AND d.stage_id IN ((o.stage_ids->>'link_sent')::uuid,
                       (o.stage_ids->>'payment_pending')::uuid)
    AND c.assigned_agent_id IS NULL AND NOT c.ai_autoreply_disabled
    AND (now() AT TIME ZONE o.timezone)::time >= o.send_after
    AND (now() AT TIME ZONE o.timezone)::time < o.send_before
    AND NOT EXISTS (SELECT 1 FROM public.event_sales_opt_outs x
      WHERE x.account_id = f.account_id AND x.contact_id = f.contact_id)
    AND NOT EXISTS (SELECT 1 FROM public.messages m
      WHERE m.conversation_id = f.conversation_id AND m.sender_type = 'customer'
        AND m.created_at > f.source_inbound_at)
  ORDER BY f.due_at, f.id
  FOR UPDATE OF f SKIP LOCKED LIMIT 1;
  IF selected_followup.id IS NULL THEN RETURN; END IF;
  UPDATE public.event_sales_followups SET status = 'sending'
    WHERE id = selected_followup.id;
  RETURN QUERY SELECT selected_followup.id, selected_followup.operation_id,
    selected_followup.account_id, selected_followup.deal_id,
    selected_followup.conversation_id, selected_followup.contact_id,
    o.created_by, selected_followup.step
  FROM public.event_sales_operations o WHERE o.id = selected_followup.operation_id;
END;
$$;
REVOKE ALL ON FUNCTION public.claim_due_event_sales_followup()
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_due_event_sales_followup()
  TO service_role;

CREATE OR REPLACE FUNCTION public.mark_event_sales_no_response()
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE marked_count integer;
BEGIN
  IF NOT public.is_service_role_request() THEN
    RAISE EXCEPTION 'service role required';
  END IF;
  UPDATE public.event_sales_recipients
    SET status = 'no_response'
    WHERE status = 'sent' AND sent_at <= now() - interval '7 days';
  GET DIAGNOSTICS marked_count = ROW_COUNT;
  RETURN marked_count;
END;
$$;
REVOKE ALL ON FUNCTION public.mark_event_sales_no_response()
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mark_event_sales_no_response()
  TO service_role;

-- Even direct deal updates cannot declare an event sale won without a
-- human-recorded payment confirmation. This does not affect other funnels.
CREATE OR REPLACE FUNCTION public.require_event_payment_confirmation()
RETURNS trigger LANGUAGE plpgsql SET search_path = public
AS $$
BEGIN
  IF NEW.status = 'won' AND OLD.status IS DISTINCT FROM 'won'
     AND NEW.event_sales_summary IS NOT NULL
     AND EXISTS (SELECT 1 FROM public.event_sales_operations o
       WHERE o.pipeline_id = NEW.pipeline_id AND o.account_id = NEW.account_id)
     AND NOT EXISTS (SELECT 1 FROM public.event_sales_payment_confirmations p
       WHERE p.deal_id = NEW.id AND p.account_id = NEW.account_id)
  THEN
    RAISE EXCEPTION 'Event sale needs human payment confirmation';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS require_event_payment_confirmation ON public.deals;
CREATE TRIGGER require_event_payment_confirmation
  BEFORE UPDATE OF status ON public.deals
  FOR EACH ROW EXECUTE FUNCTION public.require_event_payment_confirmation();

CREATE OR REPLACE FUNCTION public.confirm_event_sale(
  p_deal_id uuid,
  p_reference text,
  p_method text,
  p_amount numeric,
  p_quantity integer
)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  selected_deal public.deals%ROWTYPE;
  selected_operation public.event_sales_operations%ROWTYPE;
BEGIN
  IF NULLIF(trim(p_reference), '') IS NULL OR length(trim(p_reference)) < 4
     OR p_method NOT IN ('pix', 'card', 'other')
     OR p_amount IS NULL OR p_amount <= 0
     OR p_quantity IS NULL OR p_quantity < 1 OR p_quantity > 100 THEN
    RAISE EXCEPTION 'Invalid payment confirmation';
  END IF;
  SELECT * INTO selected_deal FROM public.deals
    WHERE id = p_deal_id FOR UPDATE;
  IF selected_deal.id IS NULL OR
     NOT public.is_account_member(selected_deal.account_id, 'admin') THEN
    RAISE EXCEPTION 'Not authorized to confirm this deal';
  END IF;
  SELECT * INTO selected_operation FROM public.event_sales_operations
    WHERE pipeline_id = selected_deal.pipeline_id
      AND account_id = selected_deal.account_id
    ORDER BY created_at DESC LIMIT 1;
  IF selected_operation.id IS NULL OR selected_deal.status = 'won'
     OR selected_deal.stage_id IS DISTINCT FROM
       (selected_operation.stage_ids->>'payment_pending')::uuid
     OR selected_operation.stage_ids->>'purchased' IS NULL THEN
    RAISE EXCEPTION 'Deal is not pending payment in this event operation';
  END IF;

  INSERT INTO public.event_sales_payment_confirmations (
    deal_id, operation_id, account_id, verified_by,
    payment_reference, payment_method, confirmed_amount, ticket_quantity
  ) VALUES (
    selected_deal.id, selected_operation.id, selected_deal.account_id, auth.uid(),
    trim(p_reference), p_method, p_amount, p_quantity
  );

  UPDATE public.deals SET
    stage_id = (selected_operation.stage_ids->>'purchased')::uuid,
    status = 'won', value = p_amount, currency = 'BRL'
  WHERE id = selected_deal.id;
END;
$$;

REVOKE ALL ON FUNCTION public.confirm_event_sale(uuid, text, text, numeric, integer)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.confirm_event_sale(uuid, text, text, numeric, integer)
  TO authenticated;
