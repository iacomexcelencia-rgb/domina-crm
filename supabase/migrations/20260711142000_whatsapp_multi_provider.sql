-- WhatsApp multi-provider connection settings.
-- Meta remains the official/default provider. Evolution and Z-API use
-- external instances configured by the account admin.

CREATE EXTENSION IF NOT EXISTS pgcrypto;

ALTER TABLE whatsapp_config
  ALTER COLUMN phone_number_id DROP NOT NULL,
  ALTER COLUMN access_token DROP NOT NULL;

ALTER TABLE whatsapp_config
  ADD COLUMN IF NOT EXISTS provider TEXT NOT NULL DEFAULT 'meta',
  ADD COLUMN IF NOT EXISTS provider_status TEXT NOT NULL DEFAULT 'disconnected',
  ADD COLUMN IF NOT EXISTS provider_base_url TEXT,
  ADD COLUMN IF NOT EXISTS provider_instance_id TEXT,
  ADD COLUMN IF NOT EXISTS provider_instance_name TEXT,
  ADD COLUMN IF NOT EXISTS provider_api_key TEXT,
  ADD COLUMN IF NOT EXISTS provider_instance_token TEXT,
  ADD COLUMN IF NOT EXISTS provider_client_token TEXT,
  ADD COLUMN IF NOT EXISTS provider_phone TEXT,
  ADD COLUMN IF NOT EXISTS provider_webhook_token TEXT,
  ADD COLUMN IF NOT EXISTS provider_webhook_url TEXT,
  ADD COLUMN IF NOT EXISTS provider_qr_code TEXT,
  ADD COLUMN IF NOT EXISTS provider_qr_updated_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS provider_last_error TEXT,
  ADD COLUMN IF NOT EXISTS provider_capabilities JSONB NOT NULL DEFAULT '{"official_templates":true,"broadcasts":true,"qr_connection":false}'::jsonb,
  ADD COLUMN IF NOT EXISTS provider_updated_at TIMESTAMPTZ DEFAULT NOW();

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'whatsapp_config_provider_check'
      AND conrelid = 'whatsapp_config'::regclass
  ) THEN
    ALTER TABLE whatsapp_config
      ADD CONSTRAINT whatsapp_config_provider_check
      CHECK (provider IN ('meta', 'evolution', 'zapi'));
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'whatsapp_config_provider_status_check'
      AND conrelid = 'whatsapp_config'::regclass
  ) THEN
    ALTER TABLE whatsapp_config
      ADD CONSTRAINT whatsapp_config_provider_status_check
      CHECK (provider_status IN ('not_configured', 'disconnected', 'connecting', 'qr_pending', 'connected', 'error'));
  END IF;
END $$;

UPDATE whatsapp_config
SET
  provider = COALESCE(provider, 'meta'),
  provider_status = CASE
    WHEN status = 'connected' THEN 'connected'
    ELSE COALESCE(provider_status, 'disconnected')
  END,
  provider_capabilities = CASE
    WHEN COALESCE(provider, 'meta') = 'meta'
      THEN '{"official_templates":true,"broadcasts":true,"qr_connection":false}'::jsonb
    ELSE '{"official_templates":false,"broadcasts":false,"qr_connection":true}'::jsonb
  END,
  provider_webhook_token = COALESCE(provider_webhook_token, encode(extensions.gen_random_bytes(24), 'hex')),
  provider_updated_at = COALESCE(provider_updated_at, updated_at, NOW());

CREATE INDEX IF NOT EXISTS idx_whatsapp_config_provider
  ON whatsapp_config(provider);

CREATE INDEX IF NOT EXISTS idx_whatsapp_config_provider_status
  ON whatsapp_config(provider_status);

CREATE INDEX IF NOT EXISTS idx_whatsapp_config_provider_webhook_token
  ON whatsapp_config(provider_webhook_token);

CREATE INDEX IF NOT EXISTS idx_whatsapp_config_evolution_instance
  ON whatsapp_config(provider_instance_name)
  WHERE provider = 'evolution';

CREATE INDEX IF NOT EXISTS idx_whatsapp_config_zapi_instance
  ON whatsapp_config(provider_instance_id)
  WHERE provider = 'zapi';
