-- Assignment changes intentionally recalculate the rule-based score in Part 1.
-- When the same AI insight is authorized to update both assignment and score,
-- preserve the explicitly authorized AI score after the assignment finishes.

CREATE OR REPLACE FUNCTION public.preserve_ai_score_after_assignment()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_score_event public.ai_action_events%ROWTYPE;
  v_prefix TEXT;
  v_score INTEGER;
BEGIN
  IF NEW.action_key <> 'assign_responsible'
     OR NEW.execution_mode <> 'automatic'
     OR NEW.target_type <> 'deal'
     OR NEW.target_id IS NULL
     OR NEW.idempotency_key IS NULL THEN
    RETURN NEW;
  END IF;

  v_prefix := LEFT(
    NEW.idempotency_key,
    GREATEST(0, LENGTH(NEW.idempotency_key) - LENGTH(':assign_responsible'))
  );
  SELECT * INTO v_score_event
  FROM public.ai_action_events
  WHERE account_id = NEW.account_id
    AND conversation_id = NEW.conversation_id
    AND action_key = 'update_score'
    AND execution_mode = 'automatic'
    AND idempotency_key = v_prefix || ':update_score'
  ORDER BY created_at DESC
  LIMIT 1;
  IF NOT FOUND THEN RETURN NEW; END IF;

  v_score := (v_score_event.new_value->>'score')::INTEGER;
  IF v_score BETWEEN 0 AND 100 THEN
    UPDATE public.deals
    SET score = v_score
    WHERE id = NEW.target_id AND account_id = NEW.account_id;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS preserve_ai_score_after_assignment ON public.ai_action_events;
CREATE TRIGGER preserve_ai_score_after_assignment
AFTER INSERT ON public.ai_action_events
FOR EACH ROW EXECUTE FUNCTION public.preserve_ai_score_after_assignment();

ALTER FUNCTION public.preserve_ai_score_after_assignment() OWNER TO postgres;
COMMENT ON FUNCTION public.preserve_ai_score_after_assignment() IS
  'Keeps an authorized AI score when the same insight subsequently assigns the deal owner.';
