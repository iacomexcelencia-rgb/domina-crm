BEGIN;
SET LOCAL lock_timeout='5s';
-- Each profile is a seat in one company. Existing seats are the home company.
-- Only the designated platform owner's UUID can hold secondary seats.
ALTER TABLE public.profiles ADD COLUMN secondary_owner boolean NOT NULL DEFAULT false;
ALTER TABLE public.profiles ADD CONSTRAINT secondary_owner_identity CHECK
  (NOT secondary_owner OR (user_id = 'b5550390-24f2-469b-8744-06115fba6f0f' AND account_role = 'owner'));

-- Radar stores auth user IDs. Keep historical attribution when a member moves.
ALTER TABLE public.profiles ADD UNIQUE (account_id,user_id);
DO $$
DECLARE fk record; col text;
BEGIN
  FOR fk IN SELECT c.*, c.conrelid::regclass AS tbl
    FROM pg_constraint c WHERE c.contype='f' AND c.confrelid='public.profiles'::regclass
    AND c.confkey=ARRAY[(SELECT attnum FROM pg_attribute WHERE attrelid='public.profiles'::regclass AND attname='user_id')]::smallint[]
  LOOP
    SELECT attname INTO STRICT col FROM pg_attribute WHERE attrelid=fk.conrelid AND attnum=fk.conkey[1];
    -- These are optional owner/assignee fields. Reject unexpected FK semantics.
    IF fk.confdeltype <> 'n' OR fk.confupdtype <> 'a' THEN RAISE EXCEPTION 'Unexpected profile FK %', fk.conname; END IF;
    IF fk.tbl::text NOT LIKE '%radar_%' THEN RAISE EXCEPTION 'Unexpected profile FK %', fk.conname; END IF;
    EXECUTE format('ALTER TABLE %s DROP CONSTRAINT %I, ADD CONSTRAINT %I FOREIGN KEY (%I) REFERENCES auth.users(id) ON DELETE SET NULL',fk.tbl,fk.conname,fk.conname,col);
  END LOOP;
END $$;
ALTER TABLE public.profiles DROP CONSTRAINT profiles_user_id_key;
CREATE UNIQUE INDEX profiles_one_home ON public.profiles(user_id) WHERE NOT secondary_owner;
DROP INDEX public.idx_accounts_one_per_owner;
CREATE INDEX accounts_owner_lookup ON public.accounts(owner_user_id);
CREATE UNIQUE INDEX accounts_one_per_regular_owner ON public.accounts(owner_user_id)
  WHERE owner_user_id <> 'b5550390-24f2-469b-8744-06115fba6f0f';

-- Never let a client manufacture a seat, promote a role or reassign ownership.
REVOKE INSERT, UPDATE ON public.profiles FROM PUBLIC, anon, authenticated;
GRANT UPDATE(full_name,avatar_url) ON public.profiles TO authenticated;
CREATE FUNCTION public.guard_company_owner() RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
  IF current_user IN ('authenticated','anon') AND NEW.owner_user_id IS DISTINCT FROM OLD.owner_user_id THEN
    RAISE insufficient_privilege;
  END IF;
  -- Legacy transfer/redeem RPCs assume a single seat. Protect both companies.
  IF OLD.owner_user_id <> NEW.owner_user_id AND EXISTS
     (SELECT 1 FROM public.profiles WHERE user_id IN (OLD.owner_user_id, NEW.owner_user_id) AND secondary_owner) THEN
    RAISE EXCEPTION 'Proprietário com acesso a várias empresas' USING ERRCODE='42501';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER guard_company_owner BEFORE UPDATE OF owner_user_id ON public.accounts
  FOR EACH ROW EXECUTE FUNCTION public.guard_company_owner();
CREATE FUNCTION public.guard_managed_seat() RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
  IF (OLD.user_id,OLD.account_id,OLD.account_role,OLD.secondary_owner) IS DISTINCT FROM
     (NEW.user_id,NEW.account_id,NEW.account_role,NEW.secondary_owner)
     AND EXISTS(SELECT 1 FROM public.profiles WHERE user_id=OLD.user_id AND secondary_owner) THEN
    RAISE EXCEPTION 'Vínculo do proprietário gerenciado' USING ERRCODE='42501';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER guard_managed_seat BEFORE UPDATE ON public.profiles FOR EACH ROW EXECUTE FUNCTION public.guard_managed_seat();

CREATE SCHEMA IF NOT EXISTS domina_private;
REVOKE ALL ON SCHEMA domina_private FROM PUBLIC, anon, authenticated;
CREATE TABLE domina_private.company_sessions (
  session_id uuid PRIMARY KEY REFERENCES auth.sessions(id) ON DELETE CASCADE,
  user_id uuid NOT NULL, account_id uuid NOT NULL,
  FOREIGN KEY(account_id,user_id) REFERENCES public.profiles(account_id,user_id) ON DELETE CASCADE
);
ALTER TABLE domina_private.company_sessions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON domina_private.company_sessions FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.session_company_id() RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT p.account_id FROM public.profiles p
  LEFT JOIN domina_private.company_sessions s ON s.session_id=(auth.jwt()->>'session_id')::uuid AND s.user_id=p.user_id
  WHERE p.user_id=auth.uid() AND
    (CASE WHEN s.account_id IS NULL THEN NOT p.secondary_owner ELSE p.account_id=s.account_id END)
    AND (NOT p.secondary_owner OR EXISTS (SELECT 1 FROM public.accounts a WHERE a.id=p.account_id AND a.owner_user_id=p.user_id))
$$;
-- The client pins the company it rendered. An old tab trying to mutate after
-- a switch receives no rows, even after an access token refresh.
CREATE FUNCTION public.request_company_matches() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  WITH expected AS (SELECT nullif(current_setting('request.headers',true),'')::jsonb->>'x-domina-company' AS id)
  SELECT NOT EXISTS (SELECT 1 FROM public.profiles WHERE user_id=auth.uid() AND secondary_owner)
    OR (SELECT CASE WHEN id IS NULL THEN true WHEN id='home' THEN EXISTS
      (SELECT 1 FROM public.profiles WHERE user_id=auth.uid() AND NOT secondary_owner AND account_id=public.session_company_id())
      ELSE id=public.session_company_id()::text END FROM expected)
$$;

CREATE OR REPLACE FUNCTION public.is_account_member(target_account_id uuid,min_role public.account_role_enum DEFAULT 'viewer')
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT public.request_company_matches() AND target_account_id=public.session_company_id() AND EXISTS (SELECT 1 FROM public.profiles p
    WHERE p.user_id=auth.uid() AND p.account_id=target_account_id
    AND array_position(ARRAY['viewer','agent','admin','owner'],p.account_role::text) >=
        array_position(ARRAY['viewer','agent','admin','owner'],min_role::text))
$$;

-- Restrictive policies also cover older user_id-based permissions.
-- Global platform administration is available in the owner's home workspace.
CREATE OR REPLACE FUNCTION public.is_platform_admin() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT EXISTS (SELECT 1 FROM public.platform_admins pa JOIN public.profiles p ON p.user_id=pa.user_id
    WHERE pa.user_id=auth.uid() AND pa.is_active AND NOT p.secondary_owner
    AND p.account_id=public.session_company_id() AND public.request_company_matches())
$$;
CREATE POLICY home_platform_administration ON public.platform_admins AS RESTRICTIVE FOR SELECT TO authenticated
  USING ((SELECT public.is_platform_admin()));
DO $$
DECLARE r record;
BEGIN
  FOR r IN SELECT c.oid::regclass tbl FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
    JOIN pg_attribute a ON a.attrelid=c.oid AND a.attname='account_id' AND NOT a.attisdropped
    WHERE n.nspname='public' AND c.relkind='r' AND c.relrowsecurity
      AND c.relname NOT IN ('billing_events','account_product_entitlements','account_feature_rollouts','account_capability_events')
  LOOP
    EXECUTE format('CREATE POLICY session_company_boundary ON %s AS RESTRICTIVE FOR ALL TO authenticated USING (account_id=(SELECT public.session_company_id()) AND (SELECT public.request_company_matches())) WITH CHECK (account_id=(SELECT public.session_company_id()) AND (SELECT public.request_company_matches()))',r.tbl);
  END LOOP;
END $$;
CREATE POLICY session_company_boundary ON public.accounts AS RESTRICTIVE FOR ALL TO authenticated
  USING(id=(SELECT public.session_company_id()) AND (SELECT public.request_company_matches()))
  WITH CHECK(id=(SELECT public.session_company_id()) AND (SELECT public.request_company_matches()));

CREATE FUNCTION public.owner_company_choices() RETURNS TABLE(id uuid,name text,active boolean,home boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT a.id,a.name,a.id=public.session_company_id(),NOT p.secondary_owner
  FROM public.profiles p JOIN public.accounts a ON a.id=p.account_id AND a.owner_user_id=p.user_id
  WHERE p.user_id=auth.uid() AND p.account_role='owner' AND EXISTS
    (SELECT 1 FROM public.profiles s WHERE s.user_id=p.user_id AND s.secondary_owner)
  ORDER BY p.secondary_owner,a.name
$$;
CREATE FUNCTION public.switch_owner_company(target_id uuid, expected_id uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE sid uuid := (auth.jwt()->>'session_id')::uuid;
BEGIN
  IF NOT EXISTS(SELECT 1 FROM auth.sessions WHERE id=sid AND user_id=auth.uid()) THEN RAISE insufficient_privilege; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(sid::text,0));
  IF NOT EXISTS(SELECT 1 FROM public.owner_company_choices() c WHERE c.id=target_id) THEN RAISE insufficient_privilege; END IF;
  IF public.session_company_id() IS DISTINCT FROM expected_id THEN RAISE EXCEPTION 'Empresa ativa alterada' USING ERRCODE='40001'; END IF;
  INSERT INTO domina_private.company_sessions VALUES(sid,auth.uid(),target_id)
  ON CONFLICT(session_id) DO UPDATE SET account_id=excluded.account_id;
END $$;
REVOKE ALL ON FUNCTION public.session_company_id(), public.request_company_matches(), public.owner_company_choices(), public.switch_owner_company(uuid,uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.session_company_id(), public.request_company_matches(), public.owner_company_choices(), public.switch_owner_company(uuid,uuid) TO authenticated,service_role;
REVOKE ALL ON FUNCTION public.guard_company_owner(), public.guard_managed_seat() FROM PUBLIC,anon,authenticated;

CREATE OR REPLACE FUNCTION public.set_member_role(
  p_user_id UUID,
  p_new_role account_role_enum
) RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller_account_id UUID;
  v_caller_role account_role_enum;
  v_target_account_id UUID;
  v_target_role account_role_enum;
BEGIN
  -- Caller must be authenticated.
  IF auth.uid() IS NULL OR NOT public.request_company_matches() THEN
    RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501';
  END IF;

  -- Resolve caller's account + role.
  SELECT account_id, account_role
  INTO v_caller_account_id, v_caller_role
  FROM profiles
  WHERE user_id = auth.uid() AND account_id = public.session_company_id();

  IF v_caller_account_id IS NULL THEN
    RAISE EXCEPTION 'Caller has no account' USING ERRCODE = '42501';
  END IF;

  -- Caller must be admin+.
  IF v_caller_role NOT IN ('owner', 'admin') THEN
    RAISE EXCEPTION 'This action requires the admin role or higher'
      USING ERRCODE = '42501';
  END IF;

  -- Can't change own role via this endpoint.
  IF p_user_id = auth.uid() THEN
    RAISE EXCEPTION 'Cannot change your own role'
      USING ERRCODE = '22023';
  END IF;

  -- Resolve target.
  SELECT account_id, account_role
  INTO v_target_account_id, v_target_role
  FROM profiles
  WHERE user_id = p_user_id AND account_id = v_caller_account_id;

  IF v_target_account_id IS NULL THEN
    RAISE EXCEPTION 'Target user not found' USING ERRCODE = '22023';
  END IF;

  -- Target must be in caller's account.
  IF v_target_account_id <> v_caller_account_id THEN
    RAISE EXCEPTION 'Target user is not a member of your account'
      USING ERRCODE = '42501';
  END IF;

  -- Owner role changes go through transfer_account_ownership.
  IF v_target_role = 'owner' THEN
    RAISE EXCEPTION 'Use transfer_account_ownership to demote an owner'
      USING ERRCODE = '22023';
  END IF;
  IF p_new_role = 'owner' THEN
    RAISE EXCEPTION 'Use transfer_account_ownership to promote to owner'
      USING ERRCODE = '22023';
  END IF;

  UPDATE profiles
  SET account_role = p_new_role
  WHERE user_id = p_user_id AND account_id = v_caller_account_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.remove_account_member(
  p_user_id UUID
) RETURNS UUID  -- the new personal account id
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller_account_id UUID;
  v_caller_role account_role_enum;
  v_target_account_id UUID;
  v_target_role account_role_enum;
  v_target_name TEXT;
  v_target_email TEXT;
  v_new_account_id UUID;
BEGIN
  IF auth.uid() IS NULL OR NOT public.request_company_matches() THEN
    RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501';
  END IF;

  SELECT account_id, account_role
  INTO v_caller_account_id, v_caller_role
  FROM profiles
  WHERE user_id = auth.uid() AND account_id = public.session_company_id();

  IF v_caller_account_id IS NULL THEN
    RAISE EXCEPTION 'Caller has no account' USING ERRCODE = '42501';
  END IF;

  IF v_caller_role NOT IN ('owner', 'admin') THEN
    RAISE EXCEPTION 'This action requires the admin role or higher'
      USING ERRCODE = '42501';
  END IF;

  IF p_user_id = auth.uid() THEN
    RAISE EXCEPTION 'Cannot remove yourself; transfer ownership or leave the account instead'
      USING ERRCODE = '22023';
  END IF;

  SELECT account_id, account_role, full_name, email
  INTO v_target_account_id, v_target_role, v_target_name, v_target_email
  FROM profiles
  WHERE user_id = p_user_id AND account_id = v_caller_account_id;

  IF v_target_account_id IS NULL THEN
    RAISE EXCEPTION 'Target user not found' USING ERRCODE = '22023';
  END IF;

  IF v_target_account_id <> v_caller_account_id THEN
    RAISE EXCEPTION 'Target user is not a member of your account'
      USING ERRCODE = '42501';
  END IF;

  IF v_target_role = 'owner' THEN
    RAISE EXCEPTION 'Cannot remove the account owner; transfer ownership first'
      USING ERRCODE = '22023';
  END IF;

  -- Spin up a fresh personal account for the removed user. Mirror
  -- of handle_new_user's logic — keep them whole, just relocated.
  INSERT INTO accounts (name, owner_user_id)
  VALUES (
    COALESCE(NULLIF(v_target_name, ''), v_target_email, 'My account'),
    p_user_id
  )
  RETURNING id INTO v_new_account_id;

  UPDATE profiles
  SET account_id = v_new_account_id,
      account_role = 'owner'
  WHERE user_id = p_user_id AND account_id = v_caller_account_id;

  RETURN v_new_account_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.transfer_account_ownership(
  p_new_owner_user_id UUID
) RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller_account_id UUID;
  v_caller_role account_role_enum;
  v_target_account_id UUID;
  v_target_role account_role_enum;
BEGIN
  IF auth.uid() IS NULL OR NOT public.request_company_matches() THEN
    RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501';
  END IF;

  SELECT account_id, account_role
  INTO v_caller_account_id, v_caller_role
  FROM profiles
  WHERE user_id = auth.uid() AND account_id = public.session_company_id();

  IF v_caller_account_id IS NULL THEN
    RAISE EXCEPTION 'Caller has no account' USING ERRCODE = '42501';
  END IF;

  IF v_caller_role <> 'owner' THEN
    RAISE EXCEPTION 'Only the account owner can transfer ownership'
      USING ERRCODE = '42501';
  END IF;

  IF p_new_owner_user_id = auth.uid() THEN
    RAISE EXCEPTION 'You are already the owner'
      USING ERRCODE = '22023';
  END IF;

  SELECT account_id, account_role
  INTO v_target_account_id, v_target_role
  FROM profiles
  WHERE user_id = p_new_owner_user_id AND account_id = v_caller_account_id;

  IF v_target_account_id IS NULL THEN
    RAISE EXCEPTION 'Target user not found' USING ERRCODE = '22023';
  END IF;

  IF v_target_account_id <> v_caller_account_id THEN
    RAISE EXCEPTION 'Target user is not a member of your account'
      USING ERRCODE = '42501';
  END IF;

  -- Demote current owner first so the temporary state where the
  -- account has zero owners is never visible — both writes happen
  -- in the same function transaction.
  UPDATE profiles SET account_role = 'admin'
  WHERE user_id = auth.uid() AND account_id = public.session_company_id();

  UPDATE profiles SET account_role = 'owner'
  WHERE user_id = p_new_owner_user_id AND account_id = v_caller_account_id;

  UPDATE accounts SET owner_user_id = p_new_owner_user_id
  WHERE id = v_caller_account_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.touch_presence(
  p_status TEXT DEFAULT 'online'
) RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_account_id UUID;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501';
  END IF;

  IF p_status NOT IN ('online', 'away') THEN
    RAISE EXCEPTION 'Invalid presence status: %', p_status
      USING ERRCODE = '22023';
  END IF;

  SELECT account_id INTO v_account_id
  FROM profiles
  WHERE user_id = auth.uid() AND account_id = public.session_company_id() AND public.request_company_matches();

  IF v_account_id IS NULL THEN
    RAISE EXCEPTION 'No account for caller' USING ERRCODE = '22023';
  END IF;

  INSERT INTO member_presence (user_id, account_id, status, last_seen_at)
  VALUES (auth.uid(), v_account_id, p_status, now())
  ON CONFLICT (user_id) DO UPDATE
    SET status       = excluded.status,
        last_seen_at = now(),
        account_id   = excluded.account_id;
END;
$$;

CREATE OR REPLACE FUNCTION notify_conversation_assigned()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_contact_name TEXT;
  v_actor_name TEXT;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.assigned_agent_id IS NULL THEN
      RETURN NEW;
    END IF;
  ELSE
    IF NEW.assigned_agent_id IS NULL
       OR NEW.assigned_agent_id IS NOT DISTINCT FROM OLD.assigned_agent_id THEN
      RETURN NEW;
    END IF;
  END IF;

  -- Skip self-assignment — nothing to notify the agent about.
  IF auth.uid() IS NOT NULL AND auth.uid() = NEW.assigned_agent_id THEN
    RETURN NEW;
  END IF;

  SELECT COALESCE(NULLIF(name, ''), phone) INTO v_contact_name
  FROM contacts WHERE id = NEW.contact_id;

  IF auth.uid() IS NOT NULL THEN
    SELECT full_name INTO v_actor_name
    FROM profiles WHERE user_id = auth.uid() AND account_id = NEW.account_id;
  END IF;

  INSERT INTO notifications (
    account_id, user_id, type, conversation_id, contact_id,
    actor_user_id, title, body
  ) VALUES (
    NEW.account_id,
    NEW.assigned_agent_id,
    'conversation_assigned',
    NEW.id,
    NEW.contact_id,
    auth.uid(),
    'New conversation assigned',
    COALESCE(v_actor_name, 'Someone') || ' assigned you a conversation with '
      || COALESCE(v_contact_name, 'a contact')
  );

  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  -- Never let a notification failure block the assignment itself.
  RAISE WARNING 'Failed to create assignment notification for conversation %: %', NEW.id, SQLERRM;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.refresh_appointment_reminders()
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id UUID := auth.uid();
  v_inserted INTEGER := 0;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'authentication required';
  END IF;

  INSERT INTO public.notifications (
    account_id,
    user_id,
    type,
    contact_id,
    appointment_id,
    actor_user_id,
    title,
    body
  )
  SELECT
    appointment.account_id,
    appointment.user_id,
    'appointment_reminder',
    appointment.contact_id,
    appointment.id,
    NULL,
    CASE
      WHEN appointment.scheduled_at < NOW()
        THEN 'Agendamento atrasado'
      ELSE 'Agendamento próximo'
    END,
    COALESCE(NULLIF(contact.name, ''), contact.phone, 'Contato') ||
      ' · ' || appointment.title || ' · ' ||
      TO_CHAR(
        appointment.scheduled_at AT TIME ZONE appointment.timezone,
        'DD/MM às HH24:MI'
      )
  FROM public.contact_appointments AS appointment
  JOIN public.contacts AS contact ON contact.id = appointment.contact_id
  WHERE appointment.account_id = public.session_company_id() AND public.request_company_matches()
    AND appointment.user_id = v_user_id
    AND appointment.status = 'scheduled'
    AND appointment.scheduled_at <= NOW() + INTERVAL '1 hour'
    AND appointment.scheduled_at >= NOW() - INTERVAL '24 hours'
  ON CONFLICT (user_id, appointment_id, type)
    WHERE appointment_id IS NOT NULL AND type = 'appointment_reminder'
  DO NOTHING;

  GET DIAGNOSTICS v_inserted = ROW_COUNT;
  RETURN v_inserted;
END;
$$;

NOTIFY pgrst, 'reload schema';
COMMIT;
