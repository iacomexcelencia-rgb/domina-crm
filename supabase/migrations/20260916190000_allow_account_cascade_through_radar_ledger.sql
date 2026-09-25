-- Keep the Radar ledger immutable during normal operation while allowing
-- the database to remove ledger rows as part of an intentional account delete.
CREATE OR REPLACE FUNCTION public.reject_radar_ledger_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_OP = 'DELETE'
     AND NOT EXISTS (
       SELECT 1
       FROM public.accounts
       WHERE id = OLD.account_id
     ) THEN
    RETURN OLD;
  END IF;

  RAISE EXCEPTION 'radar credit ledger is immutable';
END;
$$;
