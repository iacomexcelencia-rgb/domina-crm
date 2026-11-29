import type { Deal } from '@/types';

export const DEALS_PER_COLUMN = 30;
export const MOVING_ACCOUNT_ID = '3fe647b0-6209-473b-b805-b588b6508241';

const BASE_CONTACT_TAG_NAMES = new Set(['base de contatos', 'base de contato']);
const PAID_TRAFFIC_TAG_NAMES = new Set(['trafego pago']);

function normalize(value: string) {
  return value
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLocaleLowerCase('pt-BR')
    .trim();
}

export function buildDealSearchIndex(deals: Deal[]) {
  return deals.map((deal) => ({
    deal,
    text: normalize(
      [
        deal.title,
        deal.contact?.name,
        deal.contact?.phone,
        deal.contact?.email,
        deal.contact?.company,
        ...(deal.contact?.tags?.map((tag) => tag.name) ?? []),
      ]
        .filter(Boolean)
        .join(' ')
    ),
    phone: (deal.contact?.phone ?? '').replace(/\D/g, ''),
  }));
}

export function searchBoardDeals(
  index: ReturnType<typeof buildDealSearchIndex>,
  query: string
): Deal[] {
  const term = normalize(query);
  const digits = term.replace(/\D/g, '');
  const phoneQuery = digits.length >= 4 && /^[\d\s()+.-]+$/.test(term);
  return index
    .filter(
      (row) =>
        !term ||
        row.text.includes(term) ||
        (phoneQuery && row.phone.includes(digits))
    )
    .map((row) => row.deal);
}

export function filterBoardDealsByTags(
  deals: Deal[],
  selectedTagIds: string[]
) {
  if (selectedTagIds.length === 0) return deals;
  const selected = new Set(selectedTagIds);
  return deals.filter((deal) =>
    deal.contact?.tags?.some((tag) => selected.has(tag.id))
  );
}

function uniqueLeadCount(deals: Deal[]) {
  const leads = new Set<string>();
  for (const deal of deals) {
    leads.add(deal.contact_id ?? deal.contact?.id ?? `deal:${deal.id}`);
  }
  return leads.size;
}

function normalizedName(value: string) {
  return normalize(value).replace(/\s+/g, ' ');
}

export interface OperationalPipelineSummary {
  baseContacts: number;
  paidTraffic: number;
  interested: number;
  paymentPending: number;
  purchased: number;
}

export function buildOperationalPipelineSummary(
  stages: Array<{ id: string; name: string }>,
  deals: Deal[],
  accountId?: string | null
): OperationalPipelineSummary {
  const isMoving = accountId === MOVING_ACCOUNT_ID;
  const stageNames = new Map(
    stages.map((stage) => [stage.id, normalizedName(stage.name)])
  );
  const dealsInNamedStage = (matches: (name: string) => boolean) =>
    deals.filter((deal) => matches(stageNames.get(deal.stage_id) ?? ''));
  const hasTag = (deal: Deal, names: Set<string>) =>
    deal.contact?.tags?.some((tag) => names.has(normalizedName(tag.name))) ??
    false;

  return {
    baseContacts: uniqueLeadCount(
      deals.filter((deal) => hasTag(deal, BASE_CONTACT_TAG_NAMES))
    ),
    paidTraffic: uniqueLeadCount(
      deals.filter((deal) => hasTag(deal, PAID_TRAFFIC_TAG_NAMES))
    ),
    interested: isMoving
      ? dealsInNamedStage((name) => /^interessado\s*\/\s*reuniao$/.test(name)).length
      : uniqueLeadCount(
          dealsInNamedStage((name) => /^interessad[oa]s?$/.test(name))
        ),
    paymentPending: uniqueLeadCount(
      dealsInNamedStage(
        (name) => name.includes('pagamento') && name.includes('pendente')
      )
    ),
    purchased: isMoving
      ? deals.filter((deal) => deal.status === 'won').length
      : uniqueLeadCount(
          dealsInNamedStage((name) =>
            /^(comprou|comprado|comprados|comprada|compradas)$/.test(name)
          )
        ),
  };
}

export function stagePage(deals: Deal[], visibleCount: number) {
  const count = Math.max(
    DEALS_PER_COLUMN,
    Math.floor(visibleCount) || DEALS_PER_COLUMN
  );
  return {
    visible: deals.slice(0, count),
    remaining: Math.max(0, deals.length - count),
  };
}
