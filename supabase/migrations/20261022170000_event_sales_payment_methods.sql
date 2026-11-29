-- Payment instructions belong to the account-scoped event operation.
-- Keep the legacy Pix URL for old records, but prefer the verified CNPJ key.
ALTER TABLE public.event_sales_operations
  ADD COLUMN IF NOT EXISTS pix_key text,
  ADD COLUMN IF NOT EXISTS pix_recipient_name text,
  ADD COLUMN IF NOT EXISTS card_quantity_selectable boolean NOT NULL DEFAULT false;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'event_sales_pix_key_cnpj_format') THEN
    ALTER TABLE public.event_sales_operations
      ADD CONSTRAINT event_sales_pix_key_cnpj_format
      CHECK (pix_key IS NULL OR pix_key ~ '^[0-9]{14}$');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'event_sales_pix_recipient_name_length') THEN
    ALTER TABLE public.event_sales_operations
      ADD CONSTRAINT event_sales_pix_recipient_name_length
      CHECK (pix_recipient_name IS NULL OR length(trim(pix_recipient_name)) BETWEEN 3 AND 120);
  END IF;
END $$;
