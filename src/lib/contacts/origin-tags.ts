import type { SupabaseClient } from '@supabase/supabase-js';

export const FABRICA_ACCOUNT_ID = '871ea986-9d9b-4d7b-a0f8-da44687a1de3';
export const BASE_CONTACTS_TAG = 'BASE DE CONTATOS';
export const PAID_TRAFFIC_TAG = 'TRÁFEGO PAGO';

const PAID_TRAFFIC_KEYS = new Set([
  'externaladreply',
  'referral',
]);

function normalizedText(value: string | null | undefined) {
  return (value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9]+/g, ' ')
    .trim()
    .toLowerCase();
}

function containsPaidTrafficMetadata(value: unknown, depth = 0): boolean {
  if (!value || depth > 10) return false;
  if (Array.isArray(value)) {
    return value.some((item) => containsPaidTrafficMetadata(item, depth + 1));
  }
  if (typeof value !== 'object') return false;
  for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
    if (PAID_TRAFFIC_KEYS.has(key.toLowerCase())) return true;
    if (containsPaidTrafficMetadata(child, depth + 1)) return true;
  }
  return false;
}

/**
 * Paid traffic is an origin, not a sales stage. Prefer provider referral/ad
 * metadata; the stable click-to-WhatsApp copy is a fallback for providers
 * that omit that metadata. Only the first inbound turn can establish origin.
 */
export function isPaidTrafficFirstInbound(args: {
  isFirstInbound: boolean;
  text: string | null | undefined;
  raw: unknown;
}) {
  if (!args.isFirstInbound) return false;
  if (containsPaidTrafficMetadata(args.raw)) return true;
  return normalizedText(args.text).startsWith(
    'ola tenho interesse e quero mais informacoes sobre o evento',
  );
}

async function accountTagId(
  db: SupabaseClient,
  accountId: string,
  tagName: string,
) {
  const { data, error } = await db
    .from('tags')
    .select('id')
    .eq('account_id', accountId)
    .ilike('name', tagName)
    .limit(2);
  if (error) throw error;
  if (data.length !== 1) {
    throw new Error(`Origin tag ${tagName} is missing or duplicated`);
  }
  return data[0].id as string;
}

export async function tagContactOrigin(
  db: SupabaseClient,
  args: { accountId: string; contactId: string; tagName: string },
) {
  if (args.accountId !== FABRICA_ACCOUNT_ID) return false;
  const [{ data: contact, error: contactError }, tagId] = await Promise.all([
    db
      .from('contacts')
      .select('id')
      .eq('account_id', args.accountId)
      .eq('id', args.contactId)
      .maybeSingle(),
    accountTagId(db, args.accountId, args.tagName),
  ]);
  if (contactError) throw contactError;
  if (!contact) return false;
  const { error } = await db.from('contact_tags').upsert(
    { contact_id: args.contactId, tag_id: tagId },
    { onConflict: 'contact_id,tag_id', ignoreDuplicates: true },
  );
  if (error) throw error;
  return true;
}

export async function tagScheduledBatchContacts(
  db: SupabaseClient,
  args: { accountId: string; batchId: string },
) {
  if (args.accountId !== FABRICA_ACCOUNT_ID) return 0;
  const tagId = await accountTagId(db, args.accountId, BASE_CONTACTS_TAG);
  let offset = 0;
  let tagged = 0;
  while (true) {
    const { data, error } = await db
      .from('scheduled_mirror_recipients')
      .select('contact_id')
      .eq('account_id', args.accountId)
      .eq('batch_id', args.batchId)
      .not('contact_id', 'is', null)
      .range(offset, offset + 499);
    if (error) throw error;
    const contactIds = [...new Set((data || []).map((row) => row.contact_id as string))];
    if (contactIds.length) {
      const { error: tagError } = await db.from('contact_tags').upsert(
        contactIds.map((contactId) => ({ contact_id: contactId, tag_id: tagId })),
        { onConflict: 'contact_id,tag_id', ignoreDuplicates: true },
      );
      if (tagError) throw tagError;
      tagged += contactIds.length;
    }
    if ((data || []).length < 500) break;
    offset += 500;
  }
  return tagged;
}
