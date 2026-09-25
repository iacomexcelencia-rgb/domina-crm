-- PostgREST versions may expose JWT claims either as individual settings or
-- as one JSON setting. Accept both so the isolated jobs worker can call the
-- Part 1 helpers without granting broader client access.

CREATE OR REPLACE FUNCTION public.is_service_role_request()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SET search_path = public
AS $$
  SELECT COALESCE(
    NULLIF(current_setting('request.jwt.claim.role', TRUE), ''),
    (NULLIF(current_setting('request.jwt.claims', TRUE), '')::JSONB)->>'role',
    ''
  ) = 'service_role';
$$;

CREATE OR REPLACE FUNCTION public.assign_deal_round_robin(target_deal_id UUID)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_deal public.deals%ROWTYPE;
  v_profile_id UUID;
BEGIN
  SELECT * INTO v_deal FROM public.deals WHERE id = target_deal_id FOR UPDATE;
  IF NOT FOUND OR (
    NOT public.is_service_role_request()
    AND NOT public.is_account_member(v_deal.account_id, 'agent')
  ) THEN
    RAISE EXCEPTION 'deal not found or access denied';
  END IF;
  IF NOT public.account_has_feature(v_deal.account_id, 'sales_actions') THEN
    RAISE EXCEPTION 'sales_actions is disabled for this account';
  END IF;
  IF v_deal.assigned_to IS NOT NULL THEN RETURN v_deal.assigned_to; END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.sales_assignment_pool WHERE account_id = v_deal.account_id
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
  WHERE pool.account_id = v_deal.account_id AND pool.is_active = TRUE
  ORDER BY pool.last_assigned_at ASC NULLS FIRST,
           (pool.assignment_count::NUMERIC / pool.weight) ASC,
           pool.profile_id
  LIMIT 1 FOR UPDATE SKIP LOCKED;
  IF v_profile_id IS NULL THEN RAISE EXCEPTION 'no active round-robin assignee'; END IF;

  UPDATE public.deals SET assigned_to = v_profile_id WHERE id = v_deal.id;
  UPDATE public.sales_assignment_pool
  SET assignment_count = assignment_count + 1, last_assigned_at = NOW()
  WHERE account_id = v_deal.account_id AND profile_id = v_profile_id;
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
BEGIN
  SELECT * INTO v_deal FROM public.deals WHERE id = target_deal_id FOR UPDATE;
  IF NOT FOUND OR (
    NOT public.is_service_role_request()
    AND NOT public.is_account_member(v_deal.account_id, 'agent')
  ) THEN
    RAISE EXCEPTION 'deal not found or access denied';
  END IF;
  IF NOT public.account_has_feature(v_deal.account_id, 'sales_actions') THEN
    RAISE EXCEPTION 'sales_actions is disabled for this account';
  END IF;

  SELECT stage.win_probability INTO v_probability
  FROM public.pipeline_stages AS stage WHERE stage.id = v_deal.stage_id;
  v_score := COALESCE(v_probability, 0);
  IF v_deal.assigned_to IS NOT NULL THEN v_score := v_score + 10; END IF;
  IF v_deal.expected_close_date IS NOT NULL THEN v_score := v_score + 5; END IF;
  IF EXISTS (
    SELECT 1 FROM public.sales_tasks t
    WHERE t.deal_id = v_deal.id AND t.status IN ('open', 'in_progress')
      AND t.is_primary = TRUE AND (t.due_at IS NULL OR t.due_at >= NOW())
  ) THEN v_score := v_score + 15; END IF;
  IF EXISTS (
    SELECT 1 FROM public.sales_tasks t
    WHERE t.deal_id = v_deal.id AND t.status IN ('open', 'in_progress')
      AND t.due_at < NOW()
  ) THEN v_score := v_score - 20; END IF;

  v_score := GREATEST(0, LEAST(100, v_score));
  UPDATE public.deals SET score = v_score WHERE id = v_deal.id;
  RETURN v_score::SMALLINT;
END;
$$;

ALTER FUNCTION public.is_service_role_request() OWNER TO postgres;
ALTER FUNCTION public.assign_deal_round_robin(UUID) OWNER TO postgres;
ALTER FUNCTION public.recalculate_deal_score(UUID) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.is_service_role_request() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.assign_deal_round_robin(UUID) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.recalculate_deal_score(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.assign_deal_round_robin(UUID) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.recalculate_deal_score(UUID) TO authenticated, service_role;

COMMENT ON FUNCTION public.is_service_role_request() IS
  'Recognizes service-role PostgREST calls across legacy and JSON JWT claim settings.';
