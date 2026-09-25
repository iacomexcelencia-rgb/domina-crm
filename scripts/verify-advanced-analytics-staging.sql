BEGIN;

DO $$
DECLARE
  v_user_id UUID;
  v_profile_id UUID;
  v_account_id UUID;
  v_pipeline_id UUID;
  v_stage_one UUID;
  v_stage_two UUID;
  v_contact_id UUID;
  v_conversation_id UUID;
  v_open_deal UUID;
  v_won_deal UUID;
  v_payload JSONB;
BEGIN
  SELECT u.id, p.id, p.account_id
  INTO v_user_id, v_profile_id, v_account_id
  FROM auth.users u
  JOIN public.profiles p ON p.user_id = u.id
  WHERE LOWER(u.email) = 'iacomexcelencia@gmail.com'
  LIMIT 1;

  IF v_account_id IS NULL THEN
    RAISE EXCEPTION 'Internal staging account was not found';
  END IF;

  PERFORM set_config(
    'request.jwt.claims',
    jsonb_build_object('sub', v_user_id, 'role', 'authenticated')::TEXT,
    TRUE
  );

  INSERT INTO public.account_feature_rollouts (
    account_id, feature_key, is_enabled, limits, updated_by
  ) VALUES (
    v_account_id, 'advanced_analytics', FALSE, '{}'::JSONB, v_user_id
  )
  ON CONFLICT (account_id, feature_key) DO UPDATE SET
    is_enabled = FALSE,
    updated_by = EXCLUDED.updated_by;

  BEGIN
    PERFORM public.get_advanced_analytics(v_account_id, CURRENT_DATE - 7, CURRENT_DATE);
    RAISE EXCEPTION 'Feature gate failed to block analytics';
  EXCEPTION WHEN insufficient_privilege THEN
    NULL;
  END;

  UPDATE public.account_feature_rollouts
  SET is_enabled = TRUE, updated_by = v_user_id
  WHERE account_id = v_account_id AND feature_key = 'advanced_analytics';

  INSERT INTO public.pipelines (account_id, user_id, name, is_active)
  VALUES (v_account_id, v_user_id, '__analytics_verification__', TRUE)
  RETURNING id INTO v_pipeline_id;

  INSERT INTO public.pipeline_stages (
    pipeline_id, name, position, color, win_probability
  ) VALUES (
    v_pipeline_id, 'Entrada teste', 10, '#64748b', 20
  ) RETURNING id INTO v_stage_one;
  INSERT INTO public.pipeline_stages (
    pipeline_id, name, position, color, win_probability
  ) VALUES (
    v_pipeline_id, 'Proposta teste', 20, '#7c3aed', 50
  ) RETURNING id INTO v_stage_two;

  INSERT INTO public.contacts (account_id, user_id, phone, name)
  VALUES (v_account_id, v_user_id, '+5599999990001', '__analytics_contact__')
  RETURNING id INTO v_contact_id;

  INSERT INTO public.conversations (
    account_id, user_id, contact_id, status, created_at
  ) VALUES (
    v_account_id, v_user_id, v_contact_id, 'open', NOW() - INTERVAL '2 hours'
  ) RETURNING id INTO v_conversation_id;
  INSERT INTO public.messages (
    conversation_id, sender_type, content_type, content_text, created_at
  ) VALUES
    (v_conversation_id, 'customer', 'text', 'Olá', NOW() - INTERVAL '110 minutes'),
    (v_conversation_id, 'agent', 'text', 'Olá, como posso ajudar?', NOW() - INTERVAL '100 minutes');

  INSERT INTO public.deals (
    account_id, user_id, pipeline_id, stage_id, contact_id,
    conversation_id, assigned_to, title, status, created_at
  ) VALUES (
    v_account_id, v_user_id, v_pipeline_id, v_stage_one, v_contact_id,
    v_conversation_id, v_profile_id, '__analytics_open__', 'open',
    NOW() - INTERVAL '2 days'
  ) RETURNING id INTO v_open_deal;
  INSERT INTO public.deal_financials (deal_id, account_id, value, currency)
  VALUES (v_open_deal, v_account_id, 1000, 'BRL')
  ON CONFLICT (deal_id) DO UPDATE SET value = EXCLUDED.value, currency = EXCLUDED.currency;
  UPDATE public.deals SET stage_id = v_stage_two WHERE id = v_open_deal;

  INSERT INTO public.deals (
    account_id, user_id, pipeline_id, stage_id, contact_id,
    assigned_to, title, status, created_at
  ) VALUES (
    v_account_id, v_user_id, v_pipeline_id, v_stage_one, v_contact_id,
    v_profile_id, '__analytics_won__', 'open', NOW() - INTERVAL '3 days'
  ) RETURNING id INTO v_won_deal;
  INSERT INTO public.deal_financials (deal_id, account_id, value, currency)
  VALUES (v_won_deal, v_account_id, 2000, 'BRL')
  ON CONFLICT (deal_id) DO UPDATE SET value = EXCLUDED.value, currency = EXCLUDED.currency;
  UPDATE public.deals SET stage_id = v_stage_two WHERE id = v_won_deal;
  UPDATE public.deals SET status = 'won' WHERE id = v_won_deal;

  INSERT INTO public.analytics_goals (
    account_id, month, revenue_target, won_deals_target,
    created_by, updated_by
  ) VALUES (
    v_account_id, DATE_TRUNC('month', CURRENT_DATE)::DATE,
    3000, 2, v_user_id, v_user_id
  );

  v_payload := public.get_advanced_analytics(
    v_account_id,
    CURRENT_DATE - 7,
    CURRENT_DATE,
    v_pipeline_id,
    v_profile_id,
    NULL,
    NULL
  );

  IF (v_payload #>> '{summary,totalDeals}')::INTEGER <> 2 THEN
    RAISE EXCEPTION 'Expected two deals, received %', v_payload #>> '{summary,totalDeals}';
  END IF;
  IF (v_payload #>> '{summary,wonRevenue}')::NUMERIC <> 2000 THEN
    RAISE EXCEPTION 'Won revenue did not reconcile: %', v_payload #>> '{summary,wonRevenue}';
  END IF;
  IF (v_payload #>> '{summary,weightedForecast}')::NUMERIC <> 500 THEN
    RAISE EXCEPTION 'Weighted forecast did not reconcile: %', v_payload #>> '{summary,weightedForecast}';
  END IF;
  IF (v_payload #>> '{summary,goalRevenueTarget}')::NUMERIC <> 3000 THEN
    RAISE EXCEPTION 'Revenue goal did not reconcile: %', v_payload #>> '{summary,goalRevenueTarget}';
  END IF;
  IF v_payload #>> '{forecast,formula}' <> 'valor_aberto × probabilidade_da_etapa ÷ 100' THEN
    RAISE EXCEPTION 'Forecast formula is not explicit';
  END IF;
  IF NOT EXISTS (
    SELECT 1
    FROM jsonb_array_elements(v_payload->'origins') origin
    WHERE origin->>'origin' = 'unknown'
      AND (origin->>'dealCount')::INTEGER = 2
  ) THEN
    RAISE EXCEPTION 'Unknown origin was not preserved';
  END IF;

  BEGIN
    PERFORM public.get_advanced_analytics(gen_random_uuid(), CURRENT_DATE - 7, CURRENT_DATE);
    RAISE EXCEPTION 'Cross-account guard did not reject an unrelated account';
  EXCEPTION WHEN insufficient_privilege THEN
    NULL;
  END;

  RAISE NOTICE 'advanced analytics verification passed: %', jsonb_build_object(
    'accountScoped', TRUE,
    'featureGate', TRUE,
    'totalDeals', v_payload #>> '{summary,totalDeals}',
    'wonRevenue', v_payload #>> '{summary,wonRevenue}',
    'weightedForecast', v_payload #>> '{summary,weightedForecast}',
    'unknownOriginPreserved', TRUE
  );
END;
$$;

ROLLBACK;
