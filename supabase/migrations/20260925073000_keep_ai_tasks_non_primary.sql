-- AI creates a useful follow-up but never displaces or races the one primary
-- next action chosen by the sales workflow. A human or another deterministic
-- rule can promote it later.

CREATE OR REPLACE FUNCTION public.keep_ai_tasks_non_primary()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF NEW.origin = 'ai' THEN NEW.is_primary := FALSE; END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS keep_ai_tasks_non_primary ON public.sales_tasks;
CREATE TRIGGER keep_ai_tasks_non_primary
BEFORE INSERT OR UPDATE OF is_primary, origin ON public.sales_tasks
FOR EACH ROW EXECUTE FUNCTION public.keep_ai_tasks_non_primary();

COMMENT ON FUNCTION public.keep_ai_tasks_non_primary() IS
  'Prevents concurrent AI suggestions from violating the one-open-primary-task invariant.';
