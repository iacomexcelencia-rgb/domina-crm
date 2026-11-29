BEGIN;
SET LOCAL lock_timeout='5s';
CREATE TABLE public.managed_service_contracts (
  account_id uuid PRIMARY KEY REFERENCES public.accounts(id) ON DELETE CASCADE,
  monthly_fee_cents integer NOT NULL CHECK (monthly_fee_cents > 0),
  currency text NOT NULL DEFAULT 'BRL' CHECK(currency='BRL'),
  product_name text NOT NULL,
  agent_instructions text
);
ALTER TABLE public.managed_service_contracts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.managed_service_contracts FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.managed_service_contracts TO service_role;
GRANT SELECT(account_id,agent_instructions) ON public.managed_service_contracts TO authenticated;
CREATE POLICY own_managed_service ON public.managed_service_contracts FOR SELECT TO authenticated
  USING (public.is_account_member(account_id));

CREATE FUNCTION domina_private.managed_schedules(company uuid) RETURNS boolean
LANGUAGE plpgsql STABLE SET search_path='' AS $$
BEGIN
  IF company='871ea986-9d9b-4d7b-a0f8-da44687a1de3' THEN RETURN true; END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.managed_service_contracts c JOIN public.accounts a ON a.id=c.account_id
    WHERE c.account_id=company AND a.billing_status='active') THEN RETURN false; END IF;
  RETURN true;
END
$$;
REVOKE ALL ON FUNCTION domina_private.managed_schedules(uuid) FROM PUBLIC,anon,authenticated;
DO $migration$
DECLARE
  fn regprocedure;
  def text;
  old_rule constant text := 'p_account_id <> ''871ea986-9d9b-4d7b-a0f8-da44687a1de3''::uuid';
  old_var constant text := 'v_account constant uuid := ''871ea986-9d9b-4d7b-a0f8-da44687a1de3''::uuid;';
BEGIN
  FOREACH fn IN ARRAY ARRAY[
    'public.preview_scheduled_mirror_audience(uuid,text,uuid[],uuid[],uuid,uuid[])'::regprocedure,
    'public.preview_scheduled_mirror_data(uuid,text,uuid[],uuid[],uuid,uuid[])'::regprocedure,
    'public.create_scheduled_mirror_batch(uuid,uuid,uuid,text,text,timestamptz,uuid[],uuid[],uuid,uuid[])'::regprocedure,
    'public.create_scheduled_mirror_batch_reviewed(uuid,uuid,uuid,text,text,timestamptz,uuid[],uuid[],uuid,uuid[],jsonb)'::regprocedure,
    'public.set_scheduled_mirror_batch_status(uuid,uuid,text)'::regprocedure
  ] LOOP
    def := pg_get_functiondef(fn);
    IF strpos(def,old_rule)=0 THEN RAISE EXCEPTION 'Unexpected scheduling function %',fn; END IF;
    EXECUTE replace(def,old_rule,'NOT domina_private.managed_schedules(p_account_id)');
  END LOOP;
  def:=pg_get_functiondef('public.dispatch_scheduled_mirror_messages()'::regprocedure);
  IF strpos(def,old_var)=0 OR strpos(def,'make_interval(mins => v_batch.send_interval_minutes)')=0 THEN
    RAISE EXCEPTION 'Unexpected scheduling dispatcher';
  END IF;
  EXECUTE replace(replace(def,old_var,''),'public.dispatch_scheduled_mirror_messages()',
    'domina_private.dispatch_company(v_account uuid)');
END $migration$;
REVOKE ALL ON FUNCTION domina_private.dispatch_company(uuid) FROM PUBLIC,anon,authenticated;
CREATE OR REPLACE FUNCTION public.dispatch_scheduled_mirror_messages()
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  company uuid;
  dispatched uuid;
  first_recipient uuid;
BEGIN
  FOR company IN
    SELECT '871ea986-9d9b-4d7b-a0f8-da44687a1de3'::uuid
    UNION ALL SELECT c.account_id FROM public.managed_service_contracts c
      WHERE domina_private.managed_schedules(c.account_id)
      AND c.account_id <> '871ea986-9d9b-4d7b-a0f8-da44687a1de3'
  LOOP
    BEGIN
      dispatched := domina_private.dispatch_company(company);
      first_recipient := coalesce(first_recipient, dispatched);
    EXCEPTION WHEN OTHERS THEN
      RAISE WARNING 'Scheduled dispatch failed for company % (%)',company,SQLSTATE;
    END;
  END LOOP;
  RETURN first_recipient;
END $$;
NOTIFY pgrst, 'reload schema';
COMMIT;
