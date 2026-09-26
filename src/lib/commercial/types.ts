export type CatalogItemType = 'product' | 'service';
export type QuoteStatus =
  'draft' | 'sent' | 'viewed' | 'accepted' | 'expired' | 'cancelled';

export interface CommercialCatalogItem {
  id: string;
  item_type: CatalogItemType;
  name: string;
  description: string | null;
  unit: string;
  unit_price_cents: number;
  currency: string;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

export interface DealLineItem {
  id: string;
  deal_id: string;
  catalog_item_id: string | null;
  description: string;
  unit: string;
  quantity_milli: number;
  unit_price_cents: number;
  discount_bps: number;
  subtotal_cents: number;
  position: number;
}

export interface QuoteSnapshotItem {
  id: string;
  catalogItemId: string | null;
  description: string;
  unit: string;
  quantityMilli: number;
  unitPriceCents: number;
  discountBps: number;
  subtotalCents: number;
  position: number;
}

export interface QuoteSnapshot {
  quoteNumber: string;
  issuer: { accountId: string; name: string };
  recipient: {
    contactId: string;
    name: string;
    email: string | null;
    company: string | null;
    phone: string;
  };
  deal: { id: string; title: string };
  currency: string;
  items: QuoteSnapshotItem[];
}

export interface CommercialQuoteVersion {
  id: string;
  quote_id: string;
  version: number;
  snapshot: QuoteSnapshot;
  subtotal_cents: number;
  discount_cents: number;
  total_cents: number;
  expires_on: string | null;
  notes: string | null;
  created_at: string;
}

export interface CommercialQuote {
  id: string;
  deal_id: string;
  contact_id: string | null;
  quote_number: number;
  current_version: number;
  status: QuoteStatus;
  currency: string;
  subtotal_cents: number;
  discount_cents: number;
  total_cents: number;
  expires_on: string | null;
  notes: string | null;
  sent_at: string | null;
  viewed_at: string | null;
  accepted_at: string | null;
  created_at: string;
  latest_version?: CommercialQuoteVersion | null;
}
