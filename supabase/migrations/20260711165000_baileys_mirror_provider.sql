-- DOMINA Mirror: WhatsApp Web read-only mirroring through a first-party
-- Baileys worker. Meta remains the official provider; Evolution and Z-API
-- remain external QR providers.

ALTER TABLE whatsapp_config
  ADD COLUMN IF NOT EXISTS provider_mode TEXT NOT NULL DEFAULT 'full';

ALTER TABLE whatsapp_config
  DROP CONSTRAINT IF EXISTS whatsapp_config_provider_check;

ALTER TABLE whatsapp_config
  ADD CONSTRAINT whatsapp_config_provider_check
  CHECK (provider IN ('meta', 'evolution', 'zapi', 'baileys'));

ALTER TABLE whatsapp_config
  DROP CONSTRAINT IF EXISTS whatsapp_config_provider_mode_check;

ALTER TABLE whatsapp_config
  ADD CONSTRAINT whatsapp_config_provider_mode_check
  CHECK (provider_mode IN ('full', 'mirror'));

UPDATE whatsapp_config
SET
  provider_mode = CASE WHEN provider = 'baileys' THEN 'mirror' ELSE 'full' END,
  provider_capabilities = CASE
    WHEN provider = 'baileys'
      THEN '{"official_templates":false,"broadcasts":false,"qr_connection":true,"mirror_only":true,"can_send":false}'::jsonb
    WHEN provider = 'meta'
      THEN '{"official_templates":true,"broadcasts":true,"qr_connection":false,"mirror_only":false,"can_send":true}'::jsonb
    ELSE '{"official_templates":false,"broadcasts":false,"qr_connection":true,"mirror_only":false,"can_send":true}'::jsonb
  END,
  provider_updated_at = NOW();

ALTER TABLE messages
  ADD COLUMN IF NOT EXISTS provider TEXT,
  ADD COLUMN IF NOT EXISTS provider_direction TEXT,
  ADD COLUMN IF NOT EXISTS provider_payload JSONB;

ALTER TABLE messages
  DROP CONSTRAINT IF EXISTS messages_provider_direction_check;

ALTER TABLE messages
  ADD CONSTRAINT messages_provider_direction_check
  CHECK (
    provider_direction IS NULL OR
    provider_direction IN ('customer_inbound', 'phone_outbound', 'crm_outbound')
  );

UPDATE messages
SET provider_direction = CASE
  WHEN sender_type = 'customer' THEN 'customer_inbound'
  ELSE 'crm_outbound'
END
WHERE provider_direction IS NULL;

CREATE INDEX IF NOT EXISTS idx_whatsapp_config_provider_mode
  ON whatsapp_config(provider_mode);

CREATE INDEX IF NOT EXISTS idx_messages_provider_direction
  ON messages(provider_direction);

CREATE INDEX IF NOT EXISTS idx_messages_provider
  ON messages(provider)
  WHERE provider IS NOT NULL;
