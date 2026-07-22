import fs from 'node:fs/promises';
import path from 'node:path';

import nextEnv from '@next/env';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';

const { loadEnvConfig } = nextEnv;
loadEnvConfig(process.cwd());

type PreparedContact = {
  phone: string;
  name: string | null;
  email: string | null;
  company: string | null;
  city: string | null;
  state_code: string | null;
  tags: string[];
};

type PreparedImport = {
  generated_at: string;
  expected: {
    contacts: number;
    deals: number;
    tag_links: number;
    missing_phone: number;
    invalid_phone: number;
    duplicate_rows: number;
  };
  contacts: PreparedContact[];
};

const TARGET = {
  pipeline: 'Fábrica de Mentores',
  stage: 'Base de Contatos',
};

function arg(name: string) {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : undefined;
}

function chunks<T>(items: T[], size = 100): T[][] {
  const result: T[][] = [];
  for (let i = 0; i < items.length; i += size) result.push(items.slice(i, i + size));
  return result;
}

function digits(value: string) {
  return value.replace(/\D/g, '');
}

async function requireOne<T extends Record<string, unknown>>(
  label: string,
  query: PromiseLike<{ data: T[] | null; error: { message: string } | null }>,
): Promise<T> {
  const { data, error } = await query;
  if (error) throw new Error(`${label}: ${error.message}`);
  if (!data || data.length !== 1) {
    throw new Error(`${label}: esperado exatamente 1 registro; encontrados ${data?.length ?? 0}`);
  }
  return data[0];
}

async function fetchAll(
  db: SupabaseClient,
  table: string,
  select: string,
  accountId: string,
) {
  const rows: Record<string, unknown>[] = [];
  for (let from = 0; ; from += 1000) {
    const query = db
      .from(table)
      .select(select)
      .eq('account_id', accountId)
      .range(from, from + 999);
    const { data, error } = await query;
    if (error) throw new Error(`${table}: ${error.message}`);
    rows.push(...((data ?? []) as unknown as Record<string, unknown>[]));
    if ((data ?? []).length < 1000) break;
  }
  return rows;
}

async function main() {
  const inputPath = arg('--input');
  const targetEmail = arg('--target-email');
  const commit = process.argv.includes('--commit');
  if (!inputPath || !targetEmail) {
    throw new Error(
      'Use --input <arquivo.json> --target-email <email> e --dry-run ou --commit',
    );
  }
  if (!commit && !process.argv.includes('--dry-run')) {
    throw new Error('Informe explicitamente --dry-run ou --commit');
  }

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceRole = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceRole) throw new Error('Supabase não configurado em .env.local');

  const prepared = JSON.parse(
    await fs.readFile(path.resolve(inputPath), 'utf8'),
  ) as PreparedImport;
  if (prepared.contacts.length !== prepared.expected.contacts) {
    throw new Error('O arquivo preparado não corresponde à contagem esperada de contatos');
  }

  const db = createClient(url, serviceRole, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const profile = await requireOne(
    'perfil alvo',
    db.from('profiles').select('user_id, account_id, email').eq('email', targetEmail),
  );
  const accountId = String(profile.account_id);
  const userId = String(profile.user_id);
  const pipeline = await requireOne(
    'funil alvo',
    db.from('pipelines').select('id, name').eq('account_id', accountId).eq('name', TARGET.pipeline),
  );
  const stage = await requireOne(
    'etapa alvo',
    db.from('pipeline_stages').select('id, name').eq('pipeline_id', pipeline.id).eq('name', TARGET.stage),
  );

  const requiredTagNames = [...new Set(prepared.contacts.flatMap((contact) => contact.tags))].sort();
  const { data: tagRows, error: tagError } = await db
    .from('tags')
    .select('id, name')
    .eq('account_id', accountId)
    .in('name', requiredTagNames);
  if (tagError) throw new Error(`etiquetas: ${tagError.message}`);
  const tagByName = new Map((tagRows ?? []).map((tag) => [tag.name, tag.id]));
  const missingTags = requiredTagNames.filter((name) => !tagByName.has(name));
  if (missingTags.length || tagByName.size !== requiredTagNames.length) {
    throw new Error(`Etiquetas ausentes ou ambíguas: ${missingTags.join(', ') || 'verifique duplicidades'}`);
  }

  const existingBefore = await fetchAll(db, 'contacts', '*', accountId);
  const existingByPhone = new Map(
    existingBefore.map((contact) => [String(contact.phone_normalized), contact]),
  );
  const newContacts = prepared.contacts.filter((contact) => !existingByPhone.has(digits(contact.phone)));
  const fillUpdates = prepared.contacts.filter((contact) => {
    const existing = existingByPhone.get(digits(contact.phone));
    if (!existing) return false;
    return ['name', 'email', 'company', 'city', 'state_code'].some(
      (field) => !existing[field] && contact[field as keyof PreparedContact],
    );
  });

  const plannedTagLinks = prepared.contacts.reduce((sum, contact) => sum + contact.tags.length, 0);
  console.log(JSON.stringify({
    mode: commit ? 'commit' : 'dry-run',
    account_id: accountId,
    pipeline_id: pipeline.id,
    stage_id: stage.id,
    prepared_contacts: prepared.contacts.length,
    prepared_tag_links: plannedTagLinks,
    contacts_to_insert: newContacts.length,
    contacts_to_fill: fillUpdates.length,
  }, null, 2));

  if (!commit) return;

  for (const batch of chunks(newContacts)) {
    const { error } = await db.from('contacts').insert(
      batch.map((contact) => ({
        account_id: accountId,
        user_id: userId,
        phone: contact.phone,
        name: contact.name ?? contact.phone,
        email: contact.email,
        company: contact.company,
        city: contact.city,
        state_code: contact.state_code,
      })),
    );
    if (error) throw new Error(`inserção de contatos: ${error.message}`);
  }

  for (const contact of fillUpdates) {
    const existing = existingByPhone.get(digits(contact.phone));
    if (!existing) continue;
    const update: Record<string, unknown> = {};
    for (const field of ['name', 'email', 'company', 'city', 'state_code'] as const) {
      if (!existing[field] && contact[field]) update[field] = contact[field];
    }
    if (!Object.keys(update).length) continue;
    update.updated_at = new Date().toISOString();
    const { error } = await db.from('contacts').update(update).eq('id', existing.id);
    if (error) throw new Error(`atualização de contato: ${error.message}`);
  }

  const importedContacts = await fetchAll(db, 'contacts', 'id, phone_normalized', accountId);
  const contactIdByPhone = new Map(
    importedContacts.map((contact) => [String(contact.phone_normalized), String(contact.id)]),
  );

  const desiredLinks = prepared.contacts.flatMap((contact) => {
    const contactId = contactIdByPhone.get(digits(contact.phone));
    if (!contactId) throw new Error(`Contato não encontrado após inserção: ${contact.phone}`);
    return contact.tags.map((tagName) => ({
      contact_id: contactId,
      tag_id: tagByName.get(tagName)!,
    }));
  });
  for (const batch of chunks(desiredLinks)) {
    const { error } = await db.from('contact_tags').upsert(batch, {
      onConflict: 'contact_id,tag_id',
      ignoreDuplicates: true,
    });
    if (error) throw new Error(`vínculos de etiquetas: ${error.message}`);
  }

  const importedIds = prepared.contacts.map((contact) => contactIdByPhone.get(digits(contact.phone))!);
  const existingDealContactIds = new Set<string>();
  for (const batch of chunks(importedIds)) {
    const { data, error } = await db
      .from('deals')
      .select('contact_id')
      .eq('pipeline_id', pipeline.id)
      .in('contact_id', batch);
    if (error) throw new Error(`leitura de negócios: ${error.message}`);
    for (const row of data ?? []) if (row.contact_id) existingDealContactIds.add(row.contact_id);
  }

  const dealsToInsert = prepared.contacts
    .map((contact) => ({ contact, contactId: contactIdByPhone.get(digits(contact.phone))! }))
    .filter(({ contactId }) => !existingDealContactIds.has(contactId));
  for (const batch of chunks(dealsToInsert)) {
    const { error } = await db.from('deals').insert(
      batch.map(({ contact, contactId }) => ({
        account_id: accountId,
        user_id: userId,
        pipeline_id: pipeline.id,
        stage_id: stage.id,
        contact_id: contactId,
        assigned_to: null,
        title: contact.name ?? contact.phone,
        value: 0,
        currency: 'BRL',
        status: 'open',
      })),
    );
    if (error) throw new Error(`inserção de negócios: ${error.message}`);
  }

  const { count: contactCount, error: contactCountError } = await db
    .from('contacts')
    .select('id', { count: 'exact', head: true })
    .eq('account_id', accountId);
  const { count: dealCount, error: dealCountError } = await db
    .from('deals')
    .select('id', { count: 'exact', head: true })
    .eq('pipeline_id', pipeline.id);
  const { count: baseStageCount, error: stageCountError } = await db
    .from('deals')
    .select('id', { count: 'exact', head: true })
    .eq('pipeline_id', pipeline.id)
    .eq('stage_id', stage.id);
  if (contactCountError || dealCountError || stageCountError) {
    throw new Error('Falha ao conferir contagens finais');
  }

  let tagLinkCount = 0;
  for (const batch of chunks(importedIds)) {
    const { count, error } = await db
      .from('contact_tags')
      .select('id', { count: 'exact', head: true })
      .in('contact_id', batch)
      .in('tag_id', [...tagByName.values()]);
    if (error) throw new Error(`contagem de etiquetas: ${error.message}`);
    tagLinkCount += count ?? 0;
  }

  const final = {
    contacts: contactCount ?? 0,
    deals: dealCount ?? 0,
    base_stage_deals: baseStageCount ?? 0,
    new_deals_in_base: 0,
    imported_tag_links: tagLinkCount,
  };

  for (const batch of chunks(dealsToInsert.map(({ contactId }) => contactId))) {
    if (!batch.length) continue;
    const { count, error } = await db
      .from('deals')
      .select('id', { count: 'exact', head: true })
      .eq('pipeline_id', pipeline.id)
      .eq('stage_id', stage.id)
      .in('contact_id', batch);
    if (error) throw new Error(`conferencia de negocios novos: ${error.message}`);
    final.new_deals_in_base += count ?? 0;
  }
  console.log(JSON.stringify({ mode: 'complete', ...final }, null, 2));

  if (
    final.contacts !== prepared.expected.contacts ||
    final.deals !== prepared.expected.deals ||
    final.new_deals_in_base !== dealsToInsert.length ||
    final.imported_tag_links !== prepared.expected.tag_links
  ) {
    throw new Error(`Contagens finais divergentes: ${JSON.stringify(final)}`);
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
