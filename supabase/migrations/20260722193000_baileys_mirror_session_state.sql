-- Reliable DOMINA Mirror session orchestration.
-- The web app declares the desired state and increments the generation for
-- every fresh pairing attempt. The persistent worker owns the runtime state.

ALTER TABLE whatsapp_config
  ADD COLUMN IF NOT EXISTS provider_desired_state TEXT NOT NULL DEFAULT 'disconnected',
  ADD COLUMN IF NOT EXISTS provider_session_generation BIGINT NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS provider_session_clear_requested BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS provider_connection_started_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS provider_worker_heartbeat_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS provider_qr_expires_at TIMESTAMPTZ;

ALTER TABLE whatsapp_config
  DROP CONSTRAINT IF EXISTS whatsapp_config_provider_desired_state_check;

ALTER TABLE whatsapp_config
  ADD CONSTRAINT whatsapp_config_provider_desired_state_check
  CHECK (provider_desired_state IN ('connected', 'disconnected'));

UPDATE whatsapp_config
SET
  provider_desired_state = CASE
    WHEN provider = 'baileys' AND provider_status IN ('connecting', 'qr_pending', 'connected')
      THEN 'connected'
    ELSE 'disconnected'
  END,
  provider_session_generation = COALESCE(provider_session_generation, 0),
  provider_session_clear_requested = FALSE
WHERE provider = 'baileys';

CREATE INDEX IF NOT EXISTS idx_whatsapp_config_mirror_reconciliation
  ON whatsapp_config(provider, provider_desired_state, provider_status)
  WHERE provider = 'baileys';
