BEGIN;
SET LOCAL lock_timeout = '4s';

-- Return the same account that is_account_member would accept for this role.
-- A scalar subquery in each policy becomes an initPlan, independent of the row.
CREATE FUNCTION public.session_company_for_role(min_role public.account_role_enum DEFAULT 'viewer')
RETURNS uuid LANGUAGE sql STABLE SECURITY INVOKER SET search_path = '' AS $$
  SELECT CASE WHEN auth.uid() IS NOT NULL THEN
    CASE WHEN public.is_account_member(public.session_company_id(), min_role)
         THEN public.session_company_id() END
  END
$$;
REVOKE ALL ON FUNCTION public.session_company_for_role(public.account_role_enum) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.session_company_for_role(public.account_role_enum) TO anon, authenticated, service_role;

ALTER POLICY contacts_select ON public.contacts USING (account_id = (SELECT public.session_company_for_role()));
ALTER POLICY conversations_select ON public.conversations USING (account_id = (SELECT public.session_company_for_role()));
ALTER POLICY deals_select ON public.deals USING (account_id = (SELECT public.session_company_for_role()));
ALTER POLICY deal_financials_select ON public.deal_financials USING (account_id = (SELECT public.session_company_for_role('admin')));
ALTER POLICY tags_select ON public.tags USING (account_id = (SELECT public.session_company_for_role()));
ALTER POLICY pipelines_select ON public.pipelines USING (account_id = (SELECT public.session_company_for_role()));
ALTER POLICY whatsapp_config_select ON public.whatsapp_config USING (account_id = (SELECT public.session_company_for_role()));
ALTER POLICY profiles_select ON public.profiles USING (
  user_id = (SELECT auth.uid()) OR account_id = (SELECT public.session_company_for_role())
);

-- The original FOR ALL policies also contribute a permissive SELECT condition.
-- Keep their original elevated role and parent-row relationship.
ALTER POLICY contact_tags_select ON public.contact_tags USING (EXISTS (
  SELECT 1 FROM public.contacts c WHERE c.id = contact_tags.contact_id AND c.account_id = (SELECT public.session_company_for_role())
));
ALTER POLICY contact_tags_modify ON public.contact_tags USING (EXISTS (
  SELECT 1 FROM public.contacts c WHERE c.id = contact_tags.contact_id AND c.account_id = (SELECT public.session_company_for_role('agent'))
));
ALTER POLICY messages_select ON public.messages USING (EXISTS (
  SELECT 1 FROM public.conversations c WHERE c.id = messages.conversation_id AND c.account_id = (SELECT public.session_company_for_role())
));
ALTER POLICY messages_modify ON public.messages USING (EXISTS (
  SELECT 1 FROM public.conversations c WHERE c.id = messages.conversation_id AND c.account_id = (SELECT public.session_company_for_role('agent'))
));
ALTER POLICY pipeline_stages_select ON public.pipeline_stages USING (EXISTS (
  SELECT 1 FROM public.pipelines p WHERE p.id = pipeline_stages.pipeline_id AND p.account_id = (SELECT public.session_company_for_role())
));
ALTER POLICY pipeline_stages_modify ON public.pipeline_stages USING (EXISTS (
  SELECT 1 FROM public.pipelines p WHERE p.id = pipeline_stages.pipeline_id AND p.account_id = (SELECT public.session_company_for_role('admin'))
));

COMMIT;
