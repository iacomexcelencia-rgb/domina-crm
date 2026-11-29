BEGIN;
SET LOCAL lock_timeout = '5s';

-- Secondary profiles can represent ownership (e.g. Moving) or platform support.
ALTER TABLE public.profiles DROP CONSTRAINT secondary_owner_identity;
ALTER TABLE public.profiles ADD CONSTRAINT secondary_owner_identity CHECK (
  NOT secondary_owner OR (
    user_id = 'b5550390-24f2-469b-8744-06115fba6f0f'
    AND account_role IN ('owner', 'admin')
  )
);

-- Platform support is independent of the customer’s contracted team capacity.
CREATE OR REPLACE FUNCTION public.enforce_account_member_limit()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_max_members integer;
  v_member_count integer;
BEGIN
  IF (NEW.secondary_owner AND NEW.account_role = 'admin')
    OR (TG_OP = 'UPDATE' AND OLD.account_id IS NOT DISTINCT FROM NEW.account_id) THEN
    RETURN NEW;
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended('account-members:' || NEW.account_id::text, 0));
  SELECT max_members INTO v_max_members FROM public.accounts WHERE id = NEW.account_id;
  SELECT count(*) INTO v_member_count FROM public.profiles
  WHERE account_id = NEW.account_id
    AND (TG_OP = 'INSERT' OR user_id <> NEW.user_id)
    AND NOT (secondary_owner AND account_role = 'admin');

  IF v_member_count >= COALESCE(v_max_members, 3) THEN
    RAISE EXCEPTION 'account_member_limit_reached' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

CREATE FUNCTION domina_private.can_switch_any_company()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT auth.uid() IS NOT DISTINCT FROM 'b5550390-24f2-469b-8744-06115fba6f0f'::uuid
    AND EXISTS (
      SELECT 1 FROM public.platform_admins
      WHERE user_id = auth.uid() AND is_active
    )
    AND EXISTS (
      SELECT 1 FROM auth.sessions
      WHERE id = (auth.jwt()->>'session_id')::uuid AND user_id = auth.uid()
    )
$$;
REVOKE ALL ON FUNCTION domina_private.can_switch_any_company() FROM PUBLIC, anon, authenticated;

-- A revoked platform admin falls back to their home company. Existing owner
-- seats still require actual ownership, independent of the platform role.
CREATE OR REPLACE FUNCTION public.session_company_id()
RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT COALESCE((
    SELECT p.account_id
    FROM domina_private.company_sessions s
    JOIN public.profiles p ON p.account_id = s.account_id AND p.user_id = s.user_id
    JOIN public.accounts a ON a.id = p.account_id
    WHERE s.session_id = (auth.jwt()->>'session_id')::uuid AND s.user_id = auth.uid()
      AND (
        NOT p.secondary_owner
        OR (p.account_role = 'owner' AND a.owner_user_id = p.user_id)
        OR (p.account_role = 'admin' AND domina_private.can_switch_any_company())
      )
  ), (
    SELECT account_id FROM public.profiles
    WHERE user_id = auth.uid() AND NOT secondary_owner
  ))
$$;

-- Return a JSON array so the Data API's row limit does not truncate choices.
DROP FUNCTION public.owner_company_choices();
CREATE FUNCTION public.owner_company_choices()
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', a.id,
    'name', a.name,
    'active', a.id = (SELECT public.session_company_id()),
    'home', a.id = home.account_id
  ) ORDER BY (a.id = home.account_id) DESC, a.name, a.id), '[]'::jsonb)
  FROM public.accounts a
  CROSS JOIN (
    SELECT account_id FROM public.profiles
    WHERE user_id = auth.uid() AND NOT secondary_owner
  ) home
  WHERE (SELECT domina_private.can_switch_any_company())
$$;
REVOKE ALL ON FUNCTION public.owner_company_choices() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.owner_company_choices() TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.switch_owner_company(target_id uuid, expected_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  sid uuid := (auth.jwt()->>'session_id')::uuid;
BEGIN
  IF NOT domina_private.can_switch_any_company() THEN RAISE insufficient_privilege; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(sid::text, 0));
  IF public.session_company_id() IS DISTINCT FROM expected_id THEN
    RAISE EXCEPTION 'Empresa ativa alterada' USING ERRCODE = '40001';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.accounts WHERE id = target_id) THEN
    RAISE insufficient_privilege;
  END IF;

  -- Reuse existing seats. New seats grant admin, leaving account ownership
  -- with the customer. Two different sessions may enter at the same time.
  INSERT INTO public.profiles (user_id, full_name, email, account_id, account_role, secondary_owner)
  SELECT user_id, full_name, email, target_id, 'admin', true
  FROM public.profiles
  WHERE user_id = auth.uid() AND NOT secondary_owner
    AND NOT EXISTS (
      SELECT 1 FROM public.profiles seat WHERE seat.user_id = auth.uid() AND seat.account_id = target_id
    )
  ON CONFLICT (account_id, user_id) DO NOTHING;

  INSERT INTO domina_private.company_sessions (session_id, user_id, account_id)
  VALUES (sid, auth.uid(), target_id)
  ON CONFLICT (session_id) DO UPDATE SET account_id = excluded.account_id;
END;
$$;

-- Platform support access must not add a person to a customer's visible team.
CREATE POLICY hide_platform_support_profile ON public.profiles AS RESTRICTIVE FOR SELECT TO authenticated
  USING (NOT secondary_owner OR account_role <> 'admin' OR user_id = (SELECT auth.uid()));

NOTIFY pgrst, 'reload schema';
COMMIT;
