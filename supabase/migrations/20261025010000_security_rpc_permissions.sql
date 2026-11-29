-- Security release: permissions only; no customer data or channel settings changed.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

-- Preserve the exact pre-release definitions/ACLs for a reviewed recovery.
-- This schema is not exposed by PostgREST and has no public/user access.
CREATE SCHEMA IF NOT EXISTS domina_security;
REVOKE ALL ON SCHEMA domina_security FROM PUBLIC, anon, authenticated;
CREATE TABLE IF NOT EXISTS domina_security.release_snapshots (
  release text NOT NULL,
  kind text NOT NULL,
  object_key text NOT NULL,
  payload jsonb NOT NULL,
  captured_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (release, kind, object_key)
);
REVOKE ALL ON domina_security.release_snapshots FROM PUBLIC, anon, authenticated;
ALTER TABLE domina_security.release_snapshots ENABLE ROW LEVEL SECURITY;
INSERT INTO domina_security.release_snapshots(release, kind, object_key, payload)
SELECT '20261025010000', 'function', p.oid::regprocedure::text,
  jsonb_build_object('definition', pg_get_functiondef(p.oid), 'acl', p.proacl,
    'owner', pg_get_userbyid(p.proowner), 'anon', has_function_privilege('anon',p.oid,'execute'),
    'authenticated', has_function_privilege('authenticated',p.oid,'execute'),
    'service_role', has_function_privilege('service_role',p.oid,'execute'))
FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
WHERE n.nspname='public' AND p.prokind='f' AND p.prosecdef
ON CONFLICT DO NOTHING;

DO $security$
DECLARE f record;
BEGIN
  -- Each name is called only by a server/service or internally by triggers.
  -- Loops deliberately include every overload, including legacy lead intake.
  FOR f IN SELECT p.oid::regprocedure AS signature FROM pg_proc p
    JOIN pg_namespace n ON n.oid=p.pronamespace
    WHERE n.nspname='public' AND p.proname = ANY(ARRAY[
      '_bcast_bump','activate_domina_subscription','claim_ai_reply_slot',
      'classify_lead_intake','finalize_radar_credit_reservation','grant_monthly_radar_credits',
      'grant_radar_credits','grant_radar_package_credits','increment_automation_execution_count',
      'increment_flow_execution_count','merge_duplicate_contacts','process_first_inbound_lead',
      'radar_credit_balance','recompute_broadcast_counts','record_webhook_failure',
      'reserve_radar_credits','seed_default_deal_outcome_criteria'
    ])
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', f.signature);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', f.signature);
    IF has_function_privilege('anon',f.signature,'execute') OR
       has_function_privilege('authenticated',f.signature,'execute') THEN
      RAISE EXCEPTION 'Unsafe remaining grant on %', f.signature;
    END IF;
  END LOOP;

  -- User-facing functions already validate auth.uid()/membership themselves.
  -- Keep authenticated access; remove the redundant anonymous/direct grants.
  FOR f IN SELECT p.oid::regprocedure AS signature FROM pg_proc p
    JOIN pg_namespace n ON n.oid=p.pronamespace
    WHERE n.nspname='public' AND p.proname = ANY(ARRAY[
      'record_deal_outcome','redeem_invitation','refresh_appointment_reminders',
      'remove_account_member','reopen_deal','set_member_role','touch_presence',
      'transfer_account_ownership','match_ai_knowledge_fts','match_ai_knowledge_semantic'
    ])
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon', f.signature);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated, service_role', f.signature);
  END LOOP;
END;
$security$;

-- RLS now enforces the caller's account even when they supply another UUID.
-- Service-role retrieval still works for background AI.
ALTER FUNCTION public.match_ai_knowledge_fts(uuid,text,integer) SECURITY INVOKER;
ALTER FUNCTION public.match_ai_knowledge_semantic(uuid,text,integer) SECURITY INVOKER;

-- New routines must explicitly opt in to user/public execution.
ALTER DEFAULT PRIVILEGES FOR ROLE postgres REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public REVOKE EXECUTE ON FUNCTIONS FROM anon, authenticated;
NOTIFY pgrst, 'reload schema';
COMMIT;
