-- DOMINA Advanced / Part 5: commercial catalog, immutable quotes and
-- account-owned Asaas payments.
--
-- Additive and fail-closed:
--   * every existing account keeps commercial_proposals disabled;
--   * values are stored in integer cents and line quantities in thousandths;
--   * quote versions and acceptances are immutable audit records;
--   * Asaas credentials are encrypted by the application and server-only;
--   * webhook deliveries are account-scoped and idempotent;
--   * no buyer payment ever uses the DOMINA subscription Asaas account.

CREATE TABLE IF NOT EXISTS public.commercial_settings (
  account_id UUID PRIMARY KEY REFERENCES public.accounts(id) ON DELETE CASCADE,
  quote_prefix TEXT NOT NULL DEFAULT 'PROP'
    CHECK (quote_prefix ~ '^[A-Z0-9-]{1,12}$'),
  next_quote_number INTEGER NOT NULL DEFAULT 1 CHECK (next_quote_number > 0),
  default_currency TEXT NOT NULL DEFAULT 'BRL'
    CHECK (default_currency ~ '^[A-Z]{3}$'),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO public.commercial_settings (account_id)
SELECT account.id FROM public.accounts AS account
ON CONFLICT (account_id) DO NOTHING;

CREATE OR REPLACE FUNCTION public.seed_commercial_settings()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  INSERT INTO public.commercial_settings (account_id)
  VALUES (NEW.id)
  ON CONFLICT (account_id) DO NOTHING;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS seed_commercial_settings_after_account_insert
  ON public.accounts;
CREATE TRIGGER seed_commercial_settings_after_account_insert
AFTER INSERT ON public.accounts
FOR EACH ROW EXECUTE FUNCTION public.seed_commercial_settings();

CREATE TABLE IF NOT EXISTS public.commercial_catalog_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  updated_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  item_type TEXT NOT NULL DEFAULT 'service'
    CHECK (item_type IN ('product', 'service')),
  name TEXT NOT NULL CHECK (NULLIF(BTRIM(name), '') IS NOT NULL),
  description TEXT,
  unit TEXT NOT NULL DEFAULT 'unidade'
    CHECK (NULLIF(BTRIM(unit), '') IS NOT NULL),
  unit_price_cents BIGINT NOT NULL DEFAULT 0 CHECK (unit_price_cents >= 0),
  currency TEXT NOT NULL DEFAULT 'BRL' CHECK (currency ~ '^[A-Z]{3}$'),
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS commercial_catalog_items_account_status_idx
  ON public.commercial_catalog_items(account_id, is_active, name);

CREATE TABLE IF NOT EXISTS public.deal_line_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  deal_id UUID NOT NULL REFERENCES public.deals(id) ON DELETE CASCADE,
  catalog_item_id UUID REFERENCES public.commercial_catalog_items(id)
    ON DELETE SET NULL,
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  updated_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  description TEXT NOT NULL CHECK (NULLIF(BTRIM(description), '') IS NOT NULL),
  unit TEXT NOT NULL DEFAULT 'unidade'
    CHECK (NULLIF(BTRIM(unit), '') IS NOT NULL),
  quantity_milli INTEGER NOT NULL DEFAULT 1000 CHECK (quantity_milli > 0),
  unit_price_cents BIGINT NOT NULL DEFAULT 0 CHECK (unit_price_cents >= 0),
  discount_bps INTEGER NOT NULL DEFAULT 0
    CHECK (discount_bps BETWEEN 0 AND 10000),
  subtotal_cents BIGINT GENERATED ALWAYS AS (
    ROUND(
      (unit_price_cents::NUMERIC * quantity_milli::NUMERIC / 1000) *
      (10000 - discount_bps)::NUMERIC / 10000
    )::BIGINT
  ) STORED,
  position INTEGER NOT NULL DEFAULT 0 CHECK (position >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS deal_line_items_deal_position_idx
  ON public.deal_line_items(deal_id, position, created_at);
CREATE INDEX IF NOT EXISTS deal_line_items_account_idx
  ON public.deal_line_items(account_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.commercial_quotes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  deal_id UUID NOT NULL REFERENCES public.deals(id) ON DELETE RESTRICT,
  contact_id UUID REFERENCES public.contacts(id) ON DELETE SET NULL,
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  updated_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  quote_number INTEGER NOT NULL CHECK (quote_number > 0),
  current_version INTEGER NOT NULL DEFAULT 0 CHECK (current_version >= 0),
  status TEXT NOT NULL DEFAULT 'draft'
    CHECK (status IN (
      'draft', 'sent', 'viewed', 'accepted', 'expired', 'cancelled'
    )),
  currency TEXT NOT NULL DEFAULT 'BRL' CHECK (currency ~ '^[A-Z]{3}$'),
  subtotal_cents BIGINT NOT NULL DEFAULT 0 CHECK (subtotal_cents >= 0),
  discount_cents BIGINT NOT NULL DEFAULT 0 CHECK (discount_cents >= 0),
  total_cents BIGINT NOT NULL DEFAULT 0 CHECK (total_cents >= 0),
  expires_on DATE,
  notes TEXT,
  sent_at TIMESTAMPTZ,
  viewed_at TIMESTAMPTZ,
  accepted_at TIMESTAMPTZ,
  cancelled_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (account_id, quote_number)
);

CREATE INDEX IF NOT EXISTS commercial_quotes_account_status_idx
  ON public.commercial_quotes(account_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS commercial_quotes_deal_idx
  ON public.commercial_quotes(deal_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.commercial_quote_versions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  quote_id UUID NOT NULL REFERENCES public.commercial_quotes(id)
    ON DELETE CASCADE,
  version INTEGER NOT NULL CHECK (version > 0),
  snapshot JSONB NOT NULL CHECK (jsonb_typeof(snapshot) = 'object'),
  subtotal_cents BIGINT NOT NULL CHECK (subtotal_cents >= 0),
  discount_cents BIGINT NOT NULL DEFAULT 0 CHECK (discount_cents >= 0),
  total_cents BIGINT NOT NULL CHECK (total_cents >= 0),
  expires_on DATE,
  notes TEXT,
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (quote_id, version)
);

CREATE INDEX IF NOT EXISTS commercial_quote_versions_account_created_idx
  ON public.commercial_quote_versions(account_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.commercial_quote_acceptances (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  quote_id UUID NOT NULL REFERENCES public.commercial_quotes(id)
    ON DELETE CASCADE,
  quote_version_id UUID NOT NULL REFERENCES public.commercial_quote_versions(id)
    ON DELETE RESTRICT,
  signer_name TEXT NOT NULL CHECK (NULLIF(BTRIM(signer_name), '') IS NOT NULL),
  signer_email TEXT NOT NULL CHECK (NULLIF(BTRIM(signer_email), '') IS NOT NULL),
  ip_hash TEXT,
  user_agent TEXT,
  accepted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (quote_id)
);

CREATE TABLE IF NOT EXISTS public.commercial_quote_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  quote_id UUID NOT NULL REFERENCES public.commercial_quotes(id)
    ON DELETE CASCADE,
  quote_version_id UUID REFERENCES public.commercial_quote_versions(id)
    ON DELETE SET NULL,
  actor_user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  event_type TEXT NOT NULL CHECK (event_type IN (
    'created', 'version_published', 'viewed', 'accepted', 'cancelled',
    'payment_created', 'payment_updated'
  )),
  details JSONB NOT NULL DEFAULT '{}'::JSONB
    CHECK (jsonb_typeof(details) = 'object'),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS commercial_quote_events_quote_created_idx
  ON public.commercial_quote_events(quote_id, created_at DESC);

-- This table is intentionally independent from DOMINA's own billing client.
-- One account connects exactly one of its own Asaas accounts.
CREATE TABLE IF NOT EXISTS public.asaas_connections (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL UNIQUE REFERENCES public.accounts(id)
    ON DELETE CASCADE,
  connected_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  environment TEXT NOT NULL DEFAULT 'sandbox'
    CHECK (environment IN ('sandbox', 'production')),
  status TEXT NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'error', 'revoked')),
  api_key_encrypted TEXT NOT NULL
    CHECK (NULLIF(BTRIM(api_key_encrypted), '') IS NOT NULL),
  webhook_token_hash TEXT NOT NULL
    CHECK (NULLIF(BTRIM(webhook_token_hash), '') IS NOT NULL),
  external_account_id TEXT,
  webhook_id TEXT,
  last_error_code TEXT,
  last_error_at TIMESTAMPTZ,
  revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.commercial_payments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  quote_id UUID NOT NULL REFERENCES public.commercial_quotes(id)
    ON DELETE RESTRICT,
  quote_version_id UUID NOT NULL REFERENCES public.commercial_quote_versions(id)
    ON DELETE RESTRICT,
  connection_id UUID NOT NULL REFERENCES public.asaas_connections(id)
    ON DELETE RESTRICT,
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  idempotency_key TEXT NOT NULL,
  provider_customer_id TEXT,
  provider_payment_id TEXT,
  provider_installment_id TEXT,
  billing_type TEXT NOT NULL
    CHECK (billing_type IN ('UNDEFINED', 'PIX', 'BOLETO', 'CREDIT_CARD')),
  installment_count INTEGER NOT NULL DEFAULT 1
    CHECK (installment_count BETWEEN 1 AND 21),
  amount_cents BIGINT NOT NULL CHECK (amount_cents > 0),
  due_date DATE NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN (
      'pending', 'confirmed', 'received', 'overdue', 'cancelled', 'refunded'
    )),
  invoice_url TEXT,
  bank_slip_url TEXT,
  provider_payload JSONB NOT NULL DEFAULT '{}'::JSONB
    CHECK (jsonb_typeof(provider_payload) = 'object'),
  paid_at TIMESTAMPTZ,
  refunded_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (account_id, idempotency_key),
  UNIQUE (account_id, provider_payment_id)
);

CREATE INDEX IF NOT EXISTS commercial_payments_quote_idx
  ON public.commercial_payments(quote_id, created_at DESC);
CREATE INDEX IF NOT EXISTS commercial_payments_account_status_idx
  ON public.commercial_payments(account_id, status, created_at DESC);

CREATE TABLE IF NOT EXISTS public.asaas_webhook_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  connection_id UUID NOT NULL REFERENCES public.asaas_connections(id)
    ON DELETE CASCADE,
  external_event_id TEXT NOT NULL,
  event_type TEXT NOT NULL,
  payment_id TEXT,
  payload_hash TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'received'
    CHECK (status IN ('received', 'processed', 'ignored', 'failed')),
  error_code TEXT,
  received_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  processed_at TIMESTAMPTZ,
  UNIQUE (account_id, external_event_id)
);

CREATE INDEX IF NOT EXISTS asaas_webhook_events_account_received_idx
  ON public.asaas_webhook_events(account_id, received_at DESC);

CREATE OR REPLACE FUNCTION public.validate_commercial_scope()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF TG_TABLE_NAME = 'deal_line_items' THEN
    IF NOT EXISTS (
      SELECT 1 FROM public.deals deal
      WHERE deal.id = NEW.deal_id AND deal.account_id = NEW.account_id
    ) THEN
      RAISE EXCEPTION 'deal does not belong to item account'
        USING ERRCODE = '23514';
    END IF;
    IF NEW.catalog_item_id IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM public.commercial_catalog_items item
      WHERE item.id = NEW.catalog_item_id
        AND item.account_id = NEW.account_id
    ) THEN
      RAISE EXCEPTION 'catalog item does not belong to item account'
        USING ERRCODE = '23514';
    END IF;
  ELSIF TG_TABLE_NAME = 'commercial_quotes' THEN
    IF NOT EXISTS (
      SELECT 1 FROM public.deals deal
      WHERE deal.id = NEW.deal_id AND deal.account_id = NEW.account_id
    ) THEN
      RAISE EXCEPTION 'deal does not belong to quote account'
        USING ERRCODE = '23514';
    END IF;
    IF NEW.contact_id IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM public.contacts contact
      WHERE contact.id = NEW.contact_id AND contact.account_id = NEW.account_id
    ) THEN
      RAISE EXCEPTION 'contact does not belong to quote account'
        USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS validate_deal_line_item_scope
  ON public.deal_line_items;
CREATE TRIGGER validate_deal_line_item_scope
BEFORE INSERT OR UPDATE ON public.deal_line_items
FOR EACH ROW EXECUTE FUNCTION public.validate_commercial_scope();

DROP TRIGGER IF EXISTS validate_commercial_quote_scope
  ON public.commercial_quotes;
CREATE TRIGGER validate_commercial_quote_scope
BEFORE INSERT OR UPDATE ON public.commercial_quotes
FOR EACH ROW EXECUTE FUNCTION public.validate_commercial_scope();

CREATE OR REPLACE FUNCTION public.prevent_commercial_audit_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  RAISE EXCEPTION '% is immutable', TG_TABLE_NAME USING ERRCODE = '55000';
END;
$$;

DROP TRIGGER IF EXISTS prevent_quote_version_mutation
  ON public.commercial_quote_versions;
CREATE TRIGGER prevent_quote_version_mutation
BEFORE UPDATE ON public.commercial_quote_versions
FOR EACH ROW EXECUTE FUNCTION public.prevent_commercial_audit_mutation();

DROP TRIGGER IF EXISTS prevent_quote_acceptance_mutation
  ON public.commercial_quote_acceptances;
CREATE TRIGGER prevent_quote_acceptance_mutation
BEFORE UPDATE ON public.commercial_quote_acceptances
FOR EACH ROW EXECUTE FUNCTION public.prevent_commercial_audit_mutation();

CREATE OR REPLACE FUNCTION public.publish_commercial_quote_version(
  target_quote_id UUID,
  target_expires_on DATE DEFAULT NULL,
  target_notes TEXT DEFAULT NULL,
  target_discount_cents BIGINT DEFAULT 0
) RETURNS public.commercial_quote_versions
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_quote public.commercial_quotes%ROWTYPE;
  v_deal public.deals%ROWTYPE;
  v_contact public.contacts%ROWTYPE;
  v_account public.accounts%ROWTYPE;
  v_settings public.commercial_settings%ROWTYPE;
  v_items JSONB;
  v_subtotal BIGINT;
  v_version INTEGER;
  v_result public.commercial_quote_versions%ROWTYPE;
  v_actor UUID := auth.uid();
BEGIN
  SELECT * INTO v_quote FROM public.commercial_quotes
  WHERE id = target_quote_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'quote not found' USING ERRCODE = 'P0002';
  END IF;
  IF NOT public.account_has_feature(v_quote.account_id, 'commercial_proposals')
     OR NOT public.is_account_member(v_quote.account_id, 'agent') THEN
    RAISE EXCEPTION 'commercial proposals are unavailable'
      USING ERRCODE = '42501';
  END IF;
  IF v_quote.status IN ('accepted', 'cancelled') THEN
    RAISE EXCEPTION 'accepted or cancelled quote cannot be versioned'
      USING ERRCODE = '55000';
  END IF;
  IF COALESCE(target_discount_cents, 0) < 0 THEN
    RAISE EXCEPTION 'quote discount cannot be negative'
      USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_deal FROM public.deals
  WHERE id = v_quote.deal_id AND account_id = v_quote.account_id;
  SELECT * INTO v_contact FROM public.contacts WHERE id = v_quote.contact_id;
  SELECT * INTO v_account FROM public.accounts WHERE id = v_quote.account_id;
  SELECT * INTO v_settings FROM public.commercial_settings
  WHERE account_id = v_quote.account_id;

  SELECT
    COALESCE(
      jsonb_agg(
        jsonb_build_object(
          'id', item.id,
          'catalogItemId', item.catalog_item_id,
          'description', item.description,
          'unit', item.unit,
          'quantityMilli', item.quantity_milli,
          'unitPriceCents', item.unit_price_cents,
          'discountBps', item.discount_bps,
          'subtotalCents', item.subtotal_cents,
          'position', item.position
        ) ORDER BY item.position, item.created_at, item.id
      ),
      '[]'::JSONB
    ),
    COALESCE(SUM(item.subtotal_cents), 0)::BIGINT
  INTO v_items, v_subtotal
  FROM public.deal_line_items item
  WHERE item.deal_id = v_quote.deal_id
    AND item.account_id = v_quote.account_id;

  IF jsonb_array_length(v_items) = 0 THEN
    RAISE EXCEPTION 'quote requires at least one deal item'
      USING ERRCODE = '22023';
  END IF;
  IF target_discount_cents > v_subtotal THEN
    RAISE EXCEPTION 'quote discount exceeds subtotal'
      USING ERRCODE = '22023';
  END IF;

  v_version := v_quote.current_version + 1;
  INSERT INTO public.commercial_quote_versions (
    account_id, quote_id, version, snapshot, subtotal_cents,
    discount_cents, total_cents, expires_on, notes, created_by
  ) VALUES (
    v_quote.account_id,
    v_quote.id,
    v_version,
    jsonb_build_object(
      'quoteNumber', COALESCE(v_settings.quote_prefix, 'PROP') || '-' ||
        LPAD(v_quote.quote_number::TEXT, 6, '0'),
      'issuer', jsonb_build_object(
        'accountId', v_account.id,
        'name', v_account.name
      ),
      'recipient', jsonb_build_object(
        'contactId', v_contact.id,
        'name', COALESCE(v_contact.name, v_contact.phone),
        'email', v_contact.email,
        'company', v_contact.company,
        'phone', v_contact.phone
      ),
      'deal', jsonb_build_object(
        'id', v_deal.id,
        'title', v_deal.title
      ),
      'currency', v_quote.currency,
      'items', v_items
    ),
    v_subtotal,
    target_discount_cents,
    v_subtotal - target_discount_cents,
    target_expires_on,
    NULLIF(BTRIM(COALESCE(target_notes, '')), ''),
    v_actor
  ) RETURNING * INTO v_result;

  UPDATE public.commercial_quotes
  SET current_version = v_version,
      status = 'sent',
      subtotal_cents = v_subtotal,
      discount_cents = target_discount_cents,
      total_cents = v_subtotal - target_discount_cents,
      expires_on = target_expires_on,
      notes = NULLIF(BTRIM(COALESCE(target_notes, '')), ''),
      sent_at = NOW(),
      updated_by = v_actor
  WHERE id = v_quote.id;

  INSERT INTO public.commercial_quote_events (
    account_id, quote_id, quote_version_id, actor_user_id,
    event_type, details
  ) VALUES (
    v_quote.account_id, v_quote.id, v_result.id, v_actor,
    'version_published', jsonb_build_object('version', v_version)
  );

  RETURN v_result;
END;
$$;

CREATE OR REPLACE FUNCTION public.create_commercial_quote(
  target_deal_id UUID,
  target_expires_on DATE DEFAULT NULL,
  target_notes TEXT DEFAULT NULL,
  target_discount_cents BIGINT DEFAULT 0
) RETURNS public.commercial_quote_versions
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_deal public.deals%ROWTYPE;
  v_settings public.commercial_settings%ROWTYPE;
  v_quote public.commercial_quotes%ROWTYPE;
  v_result public.commercial_quote_versions%ROWTYPE;
  v_actor UUID := auth.uid();
BEGIN
  SELECT * INTO v_deal FROM public.deals WHERE id = target_deal_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'deal not found' USING ERRCODE = 'P0002';
  END IF;
  IF v_deal.contact_id IS NULL THEN
    RAISE EXCEPTION 'quote requires a deal contact' USING ERRCODE = '22023';
  END IF;
  IF NOT public.account_has_feature(v_deal.account_id, 'commercial_proposals')
     OR NOT public.is_account_member(v_deal.account_id, 'agent') THEN
    RAISE EXCEPTION 'commercial proposals are unavailable'
      USING ERRCODE = '42501';
  END IF;

  INSERT INTO public.commercial_settings (account_id)
  VALUES (v_deal.account_id)
  ON CONFLICT (account_id) DO NOTHING;
  SELECT * INTO v_settings FROM public.commercial_settings
  WHERE account_id = v_deal.account_id FOR UPDATE;

  INSERT INTO public.commercial_quotes (
    account_id, deal_id, contact_id, created_by, updated_by,
    quote_number, currency
  ) VALUES (
    v_deal.account_id, v_deal.id, v_deal.contact_id, v_actor, v_actor,
    v_settings.next_quote_number, COALESCE(v_deal.currency, v_settings.default_currency)
  ) RETURNING * INTO v_quote;

  UPDATE public.commercial_settings
  SET next_quote_number = next_quote_number + 1
  WHERE account_id = v_deal.account_id;

  INSERT INTO public.commercial_quote_events (
    account_id, quote_id, actor_user_id, event_type
  ) VALUES (v_deal.account_id, v_quote.id, v_actor, 'created');

  SELECT * INTO v_result FROM public.publish_commercial_quote_version(
    v_quote.id, target_expires_on, target_notes, target_discount_cents
  );
  RETURN v_result;
END;
$$;

CREATE OR REPLACE FUNCTION public.record_commercial_quote_view(
  target_quote_id UUID,
  target_quote_version_id UUID
) RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_quote public.commercial_quotes%ROWTYPE;
BEGIN
  SELECT * INTO v_quote FROM public.commercial_quotes
  WHERE id = target_quote_id FOR UPDATE;
  IF NOT FOUND OR NOT public.account_has_feature(
    v_quote.account_id, 'commercial_proposals'
  ) THEN
    RETURN;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.commercial_quote_versions version
    WHERE version.id = target_quote_version_id
      AND version.quote_id = v_quote.id
  ) THEN
    RETURN;
  END IF;
  IF v_quote.viewed_at IS NULL THEN
    UPDATE public.commercial_quotes
    SET viewed_at = NOW(),
        status = CASE WHEN status = 'sent' THEN 'viewed' ELSE status END
    WHERE id = v_quote.id;
    INSERT INTO public.commercial_quote_events (
      account_id, quote_id, quote_version_id, event_type
    ) VALUES (
      v_quote.account_id, v_quote.id, target_quote_version_id, 'viewed'
    );
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.accept_commercial_quote(
  target_quote_id UUID,
  target_quote_version_id UUID,
  target_signer_name TEXT,
  target_signer_email TEXT,
  target_ip_hash TEXT DEFAULT NULL,
  target_user_agent TEXT DEFAULT NULL
) RETURNS public.commercial_quote_acceptances
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_quote public.commercial_quotes%ROWTYPE;
  v_version public.commercial_quote_versions%ROWTYPE;
  v_result public.commercial_quote_acceptances%ROWTYPE;
BEGIN
  SELECT * INTO v_quote FROM public.commercial_quotes
  WHERE id = target_quote_id FOR UPDATE;
  IF NOT FOUND OR NOT public.account_has_feature(
    v_quote.account_id, 'commercial_proposals'
  ) THEN
    RAISE EXCEPTION 'quote unavailable' USING ERRCODE = 'P0002';
  END IF;
  SELECT * INTO v_version FROM public.commercial_quote_versions
  WHERE id = target_quote_version_id
    AND quote_id = v_quote.id
    AND version = v_quote.current_version;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'quote version is no longer current'
      USING ERRCODE = '55000';
  END IF;
  IF v_quote.status = 'accepted' THEN
    SELECT * INTO v_result FROM public.commercial_quote_acceptances
    WHERE quote_id = v_quote.id;
    RETURN v_result;
  END IF;
  IF v_quote.status = 'cancelled'
     OR (v_version.expires_on IS NOT NULL AND v_version.expires_on < CURRENT_DATE) THEN
    RAISE EXCEPTION 'quote is expired or cancelled' USING ERRCODE = '55000';
  END IF;
  IF NULLIF(BTRIM(target_signer_name), '') IS NULL
     OR NULLIF(BTRIM(target_signer_email), '') IS NULL THEN
    RAISE EXCEPTION 'signer name and email are required'
      USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.commercial_quote_acceptances (
    account_id, quote_id, quote_version_id, signer_name, signer_email,
    ip_hash, user_agent
  ) VALUES (
    v_quote.account_id, v_quote.id, v_version.id,
    BTRIM(target_signer_name), LOWER(BTRIM(target_signer_email)),
    NULLIF(BTRIM(COALESCE(target_ip_hash, '')), ''),
    LEFT(NULLIF(BTRIM(COALESCE(target_user_agent, '')), ''), 500)
  )
  ON CONFLICT (quote_id) DO NOTHING
  RETURNING * INTO v_result;

  IF v_result.id IS NULL THEN
    SELECT * INTO v_result FROM public.commercial_quote_acceptances
    WHERE quote_id = v_quote.id;
    RETURN v_result;
  END IF;

  UPDATE public.commercial_quotes
  SET status = 'accepted', accepted_at = v_result.accepted_at
  WHERE id = v_quote.id;
  INSERT INTO public.commercial_quote_events (
    account_id, quote_id, quote_version_id, event_type,
    details
  ) VALUES (
    v_quote.account_id, v_quote.id, v_version.id, 'accepted',
    jsonb_build_object('signerEmail', LOWER(BTRIM(target_signer_email)))
  );
  RETURN v_result;
END;
$$;

ALTER TABLE public.commercial_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.commercial_catalog_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.deal_line_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.commercial_quotes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.commercial_quote_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.commercial_quote_acceptances ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.commercial_quote_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.asaas_connections ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.commercial_payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.asaas_webhook_events ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.commercial_settings,
  public.commercial_catalog_items, public.deal_line_items,
  public.commercial_quotes, public.commercial_quote_versions,
  public.commercial_quote_acceptances, public.commercial_quote_events,
  public.commercial_payments
FROM PUBLIC, anon, authenticated;

GRANT SELECT, UPDATE ON public.commercial_settings TO authenticated;
GRANT SELECT, INSERT, UPDATE ON public.commercial_catalog_items TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.deal_line_items TO authenticated;
GRANT SELECT ON public.commercial_quotes,
  public.commercial_quote_versions, public.commercial_quote_acceptances,
  public.commercial_quote_events, public.commercial_payments
TO authenticated;

GRANT ALL ON public.commercial_settings,
  public.commercial_catalog_items, public.deal_line_items,
  public.commercial_quotes, public.commercial_quote_versions,
  public.commercial_quote_acceptances, public.commercial_quote_events,
  public.asaas_connections, public.commercial_payments,
  public.asaas_webhook_events
TO service_role;

REVOKE ALL ON public.asaas_connections, public.asaas_webhook_events
FROM PUBLIC, anon, authenticated;

CREATE POLICY commercial_settings_select ON public.commercial_settings
FOR SELECT TO authenticated USING (
  public.is_account_member(account_id, 'agent')
  AND public.account_has_feature(account_id, 'commercial_proposals')
);
CREATE POLICY commercial_settings_update ON public.commercial_settings
FOR UPDATE TO authenticated USING (
  public.is_account_member(account_id, 'admin')
  AND public.account_has_feature(account_id, 'commercial_proposals')
) WITH CHECK (
  public.is_account_member(account_id, 'admin')
  AND public.account_has_feature(account_id, 'commercial_proposals')
);

CREATE POLICY commercial_catalog_items_select
ON public.commercial_catalog_items FOR SELECT TO authenticated USING (
  public.is_account_member(account_id, 'agent')
  AND public.account_has_feature(account_id, 'commercial_proposals')
);
CREATE POLICY commercial_catalog_items_insert
ON public.commercial_catalog_items FOR INSERT TO authenticated WITH CHECK (
  public.is_account_member(account_id, 'admin')
  AND created_by = auth.uid() AND updated_by = auth.uid()
  AND public.account_has_feature(account_id, 'commercial_proposals')
);
CREATE POLICY commercial_catalog_items_update
ON public.commercial_catalog_items FOR UPDATE TO authenticated USING (
  public.is_account_member(account_id, 'admin')
  AND public.account_has_feature(account_id, 'commercial_proposals')
) WITH CHECK (
  public.is_account_member(account_id, 'admin')
  AND updated_by = auth.uid()
  AND public.account_has_feature(account_id, 'commercial_proposals')
);

CREATE POLICY deal_line_items_select ON public.deal_line_items
FOR SELECT TO authenticated USING (
  public.is_account_member(account_id, 'agent')
  AND public.account_has_feature(account_id, 'commercial_proposals')
);
CREATE POLICY deal_line_items_insert ON public.deal_line_items
FOR INSERT TO authenticated WITH CHECK (
  public.is_account_member(account_id, 'agent')
  AND created_by = auth.uid() AND updated_by = auth.uid()
  AND public.account_has_feature(account_id, 'commercial_proposals')
);
CREATE POLICY deal_line_items_update ON public.deal_line_items
FOR UPDATE TO authenticated USING (
  public.is_account_member(account_id, 'agent')
  AND public.account_has_feature(account_id, 'commercial_proposals')
) WITH CHECK (
  public.is_account_member(account_id, 'agent')
  AND updated_by = auth.uid()
  AND public.account_has_feature(account_id, 'commercial_proposals')
);
CREATE POLICY deal_line_items_delete ON public.deal_line_items
FOR DELETE TO authenticated USING (
  public.is_account_member(account_id, 'agent')
  AND public.account_has_feature(account_id, 'commercial_proposals')
);

DO $$
DECLARE
  v_table TEXT;
BEGIN
  FOREACH v_table IN ARRAY ARRAY[
    'commercial_quotes', 'commercial_quote_versions',
    'commercial_quote_acceptances', 'commercial_quote_events',
    'commercial_payments'
  ] LOOP
    EXECUTE format(
      'CREATE POLICY %I ON public.%I FOR SELECT TO authenticated USING (
        public.is_account_member(account_id, ''agent'')
        AND public.account_has_feature(account_id, ''commercial_proposals'')
      )',
      v_table || '_select', v_table
    );
  END LOOP;
END;
$$;

DROP TRIGGER IF EXISTS set_updated_at ON public.commercial_settings;
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.commercial_settings
FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
DROP TRIGGER IF EXISTS set_updated_at ON public.commercial_catalog_items;
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.commercial_catalog_items
FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
DROP TRIGGER IF EXISTS set_updated_at ON public.deal_line_items;
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.deal_line_items
FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
DROP TRIGGER IF EXISTS set_updated_at ON public.commercial_quotes;
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.commercial_quotes
FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
DROP TRIGGER IF EXISTS set_updated_at ON public.asaas_connections;
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.asaas_connections
FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
DROP TRIGGER IF EXISTS set_updated_at ON public.commercial_payments;
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.commercial_payments
FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

ALTER FUNCTION public.seed_commercial_settings() OWNER TO postgres;
ALTER FUNCTION public.validate_commercial_scope() OWNER TO postgres;
ALTER FUNCTION public.prevent_commercial_audit_mutation() OWNER TO postgres;
ALTER FUNCTION public.publish_commercial_quote_version(UUID, DATE, TEXT, BIGINT)
  OWNER TO postgres;
ALTER FUNCTION public.create_commercial_quote(UUID, DATE, TEXT, BIGINT)
  OWNER TO postgres;
ALTER FUNCTION public.record_commercial_quote_view(UUID, UUID)
  OWNER TO postgres;
ALTER FUNCTION public.accept_commercial_quote(UUID, UUID, TEXT, TEXT, TEXT, TEXT)
  OWNER TO postgres;

REVOKE ALL ON FUNCTION public.publish_commercial_quote_version(
  UUID, DATE, TEXT, BIGINT
) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.create_commercial_quote(
  UUID, DATE, TEXT, BIGINT
) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.publish_commercial_quote_version(
  UUID, DATE, TEXT, BIGINT
) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.create_commercial_quote(
  UUID, DATE, TEXT, BIGINT
) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.record_commercial_quote_view(UUID, UUID)
FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.accept_commercial_quote(
  UUID, UUID, TEXT, TEXT, TEXT, TEXT
) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_commercial_quote_view(UUID, UUID)
TO service_role;
GRANT EXECUTE ON FUNCTION public.accept_commercial_quote(
  UUID, UUID, TEXT, TEXT, TEXT, TEXT
) TO service_role;

NOTIFY pgrst, 'reload schema';
