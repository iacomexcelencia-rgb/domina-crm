-- Every new WhatsApp contact must enter the commercial workflow.
-- Existing contacts and deals are not backfilled: this only enables the
-- idempotent first-inbound routine for messages received after rollout.

ALTER TABLE public.accounts
  ALTER COLUMN lead_intake_enabled SET DEFAULT TRUE;

UPDATE public.accounts
SET lead_intake_enabled = TRUE
WHERE lead_intake_enabled IS DISTINCT FROM TRUE;

COMMENT ON COLUMN public.accounts.lead_intake_enabled IS
  'Creates an opportunity on first inbound when one pipeline is active; queues the contact for a pipeline decision when several are active.';
