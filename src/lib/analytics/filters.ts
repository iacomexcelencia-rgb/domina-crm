import type { AnalyticsFilters, AnalyticsOrigin } from './types';

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const ORIGINS = new Set<AnalyticsOrigin>([
  'unknown',
  'radar',
  'campaign',
  'whatsapp',
  'manual',
  'import',
  'webchat',
  'instagram',
  'messenger',
  'email',
]);

export class InvalidAnalyticsFiltersError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InvalidAnalyticsFiltersError';
  }
}

function dateKey(date: Date) {
  return date.toISOString().slice(0, 10);
}

function optionalUuid(value: string | null, label: string): string | null {
  if (!value) return null;
  if (!UUID_PATTERN.test(value)) {
    throw new InvalidAnalyticsFiltersError(`${label} inválido.`);
  }
  return value;
}

export function defaultAnalyticsRange(now = new Date()) {
  const to = new Date(now);
  const from = new Date(now);
  from.setUTCDate(from.getUTCDate() - 29);
  return { from: dateKey(from), to: dateKey(to) };
}

export function parseAnalyticsFilters(
  searchParams: URLSearchParams,
  now = new Date()
): AnalyticsFilters {
  const fallback = defaultAnalyticsRange(now);
  const from = searchParams.get('from') || fallback.from;
  const to = searchParams.get('to') || fallback.to;

  if (!DATE_PATTERN.test(from) || !DATE_PATTERN.test(to)) {
    throw new InvalidAnalyticsFiltersError('Período inválido.');
  }
  const fromDate = new Date(`${from}T00:00:00.000Z`);
  const toDate = new Date(`${to}T00:00:00.000Z`);
  const days = Math.floor((toDate.getTime() - fromDate.getTime()) / 86_400_000);
  if (!Number.isFinite(days) || days < 0 || days > 730) {
    throw new InvalidAnalyticsFiltersError(
      'O período deve ter entre 1 e 731 dias.'
    );
  }

  const originValue = searchParams.get('origin');
  const origin = originValue ? (originValue as AnalyticsOrigin) : null;
  if (origin && !ORIGINS.has(origin)) {
    throw new InvalidAnalyticsFiltersError('Origem inválida.');
  }

  const channelValue = searchParams.get('channel');
  if (channelValue && channelValue.length > 100) {
    throw new InvalidAnalyticsFiltersError('Canal inválido.');
  }

  return {
    from,
    to,
    pipelineId: optionalUuid(searchParams.get('pipelineId'), 'Funil'),
    assigneeId: optionalUuid(searchParams.get('assigneeId'), 'Responsável'),
    origin,
    channel: channelValue || null,
  };
}

export function analyticsRpcParams(
  accountId: string,
  filters: AnalyticsFilters
) {
  return {
    target_account_id: accountId,
    target_date_from: filters.from,
    target_date_to: filters.to,
    target_pipeline_id: filters.pipelineId,
    target_assignee_id: filters.assigneeId,
    target_origin: filters.origin,
    target_channel: filters.channel,
  };
}
