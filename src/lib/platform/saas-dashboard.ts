import { dominaMonthlyCents } from '@/lib/billing/whatsapp-addons';

export type SaasDashboardPeriod = '7d' | '30d' | '90d' | 'year';

export interface SaasAccountRow {
  id: string;
  name: string;
  created_at: string;
  updated_at?: string | null;
  billing_status: string;
  subscription_started_at?: string | null;
  subscription_ends_at?: string | null;
  max_whatsapp_connections?: number | null;
  managed_monthly_fee_cents?: number;
}

export interface SaasBillingOrderRow {
  account_id: string;
  kind: string;
  product_code: string;
  amount_cents: number;
  status: string;
  paid_at: string | null;
  created_at: string;
}

export interface SaasBillingEventRow {
  account_id: string;
  new_status: string;
  created_at: string;
}

export interface SaasActivityRow {
  account_id: string;
  created_at?: string | null;
  last_message_at?: string | null;
  last_seen_at?: string | null;
}

export interface SaasWhatsappRow {
  account_id: string;
  status: string;
  connected_at?: string | null;
  updated_at?: string | null;
}

export interface SaasDashboardInput {
  accounts: SaasAccountRow[];
  billingOrders: SaasBillingOrderRow[];
  billingEvents: SaasBillingEventRow[];
  contacts: SaasActivityRow[];
  deals: SaasActivityRow[];
  conversations: SaasActivityRow[];
  presence: SaasActivityRow[];
  whatsapp: SaasWhatsappRow[];
  period: SaasDashboardPeriod;
  now?: Date;
}

const DAY_MS = 86_400_000;
const ACTIVE_BILLING = new Set(['active', 'lifetime']);
const OUTSTANDING_ORDER = new Set(['pending', 'awaiting_payment', 'past_due']);

function startOfUtcMonth(date: Date) {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1));
}

function addUtcMonths(date: Date, months: number) {
  return new Date(
    Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + months, 1)
  );
}

function validTime(value?: string | null) {
  if (!value) return null;
  const time = new Date(value).getTime();
  return Number.isFinite(time) ? time : null;
}

function inRange(value: string | null | undefined, start: Date, end: Date) {
  const time = validTime(value);
  return time !== null && time >= start.getTime() && time < end.getTime();
}

function percentChange(current: number, previous: number) {
  if (previous === 0) return current === 0 ? 0 : null;
  return Math.round(((current - previous) / previous) * 1_000) / 10;
}

export function getSaasPeriodRange(period: SaasDashboardPeriod, now: Date) {
  const end = new Date(now);
  let start: Date;
  let previousStart: Date;

  if (period === 'year') {
    start = new Date(Date.UTC(now.getUTCFullYear(), 0, 1));
    previousStart = new Date(Date.UTC(now.getUTCFullYear() - 1, 0, 1));
  } else {
    const days = period === '7d' ? 7 : period === '90d' ? 90 : 30;
    start = new Date(end.getTime() - days * DAY_MS);
    previousStart = new Date(start.getTime() - days * DAY_MS);
  }

  return { start, end, previousStart, previousEnd: start };
}

function latestActivityByAccount(input: SaasDashboardInput) {
  const latest = new Map<string, number>();
  const rows = [...input.presence, ...input.conversations];

  for (const row of rows) {
    const time = Math.max(
      validTime(row.last_seen_at) ?? 0,
      validTime(row.last_message_at) ?? 0,
      validTime(row.created_at) ?? 0
    );
    if (time > (latest.get(row.account_id) ?? 0))
      latest.set(row.account_id, time);
  }

  return latest;
}

export function buildSaasDashboard(input: SaasDashboardInput) {
  const now = input.now ?? new Date();
  const { start, end, previousStart, previousEnd } = getSaasPeriodRange(
    input.period,
    now
  );
  const accounts = input.accounts;
  const activeAccounts = accounts.filter(
    (account) => account.billing_status === 'active' &&
      (account.managed_monthly_fee_cents === undefined ||
        !account.subscription_ends_at ||
        (validTime(account.subscription_ends_at) ?? 0) > now.getTime())
  );
  const activeOrLifetime = accounts.filter((account) =>
    ACTIVE_BILLING.has(account.billing_status)
  );
  const managedAccounts = activeAccounts.filter(
    (account) => account.managed_monthly_fee_cents !== undefined
  );
  const managedMrrCents = managedAccounts.reduce(
    (sum, account) => sum + (account.managed_monthly_fee_cents ?? 0),
    0
  );

  const mrrCents = managedMrrCents + activeAccounts
    .filter((account) => account.managed_monthly_fee_cents === undefined)
    .reduce(
      (sum, account) =>
        sum + dominaMonthlyCents(account.max_whatsapp_connections ?? 1),
      0
    );
  const paidOrders = input.billingOrders.filter(
    (order) => order.status === 'paid' && order.paid_at
  );
  const revenueCents = paidOrders
    .filter((order) => inRange(order.paid_at, start, end))
    .reduce((sum, order) => sum + order.amount_cents, 0);
  const previousRevenueCents = paidOrders
    .filter((order) => inRange(order.paid_at, previousStart, previousEnd))
    .reduce((sum, order) => sum + order.amount_cents, 0);
  const pendingRevenueCents = input.billingOrders
    .filter((order) => OUTSTANDING_ORDER.has(order.status))
    .reduce((sum, order) => sum + order.amount_cents, 0);

  const newAccounts = accounts.filter((account) =>
    inRange(account.created_at, start, end)
  ).length;
  const previousNewAccounts = accounts.filter((account) =>
    inRange(account.created_at, previousStart, previousEnd)
  ).length;
  const cancellations = input.billingEvents.filter(
    (event) =>
      event.new_status === 'canceled' && inRange(event.created_at, start, end)
  ).length;
  const churnBase = activeAccounts.length + cancellations;
  const churnRate = churnBase > 0 ? (cancellations / churnBase) * 100 : 0;

  const connectedWhatsapp = input.whatsapp.filter(
    (row) => row.status === 'connected'
  );
  const connectedAccounts = new Set(
    connectedWhatsapp.map((row) => row.account_id)
  );
  const latestActivity = latestActivityByAccount(input);
  const activeWorkspaceIds = new Set(
    input.presence
      .filter((row) => {
        const time = validTime(row.last_seen_at);
        return time !== null && time >= now.getTime() - 7 * DAY_MS;
      })
      .map((row) => row.account_id)
  );

  const health = { healthy: 0, attention: 0, critical: 0 };
  const risks: Array<{
    accountId: string;
    accountName: string;
    level: 'attention' | 'critical';
    reason: string;
    lastActivityAt: string | null;
  }> = [];

  for (const account of activeOrLifetime) {
    const activity = latestActivity.get(account.id) ?? null;
    const inactiveDays = activity
      ? Math.floor((now.getTime() - activity) / DAY_MS)
      : null;
    let level: 'healthy' | 'attention' | 'critical' = 'healthy';
    let reason = '';

    if (account.billing_status === 'past_due') {
      level = 'critical';
      reason = 'Pagamento em atraso';
    } else if (inactiveDays === null || inactiveDays >= 30) {
      level = 'critical';
      reason = 'Sem atividade há 30 dias ou mais';
    } else if (!connectedAccounts.has(account.id)) {
      level = 'attention';
      reason = 'WhatsApp não conectado';
    } else if (inactiveDays >= 7) {
      level = 'attention';
      reason = `Sem atividade há ${inactiveDays} dias`;
    }

    health[level] += 1;
    if (level !== 'healthy') {
      risks.push({
        accountId: account.id,
        accountName: account.name,
        level,
        reason,
        lastActivityAt: activity ? new Date(activity).toISOString() : null,
      });
    }
  }

  for (const account of accounts.filter(
    (item) => item.billing_status === 'past_due'
  )) {
    if (risks.some((risk) => risk.accountId === account.id)) continue;
    health.critical += 1;
    risks.push({
      accountId: account.id,
      accountName: account.name,
      level: 'critical',
      reason: 'Pagamento em atraso',
      lastActivityAt: latestActivity.get(account.id)
        ? new Date(latestActivity.get(account.id)!).toISOString()
        : null,
    });
  }

  risks.sort((a, b) => {
    if (a.level !== b.level) return a.level === 'critical' ? -1 : 1;
    return (a.lastActivityAt ?? '').localeCompare(b.lastActivityAt ?? '');
  });

  const monthly = Array.from({ length: 6 }, (_, index) => {
    const monthStart = addUtcMonths(startOfUtcMonth(now), index - 5);
    const monthEnd = addUtcMonths(monthStart, 1);
    const label = new Intl.DateTimeFormat('pt-BR', {
      month: 'short',
      timeZone: 'UTC',
    })
      .format(monthStart)
      .replace('.', '');

    return {
      month: label.charAt(0).toUpperCase() + label.slice(1),
      revenueCents: paidOrders
        .filter((order) => inRange(order.paid_at, monthStart, monthEnd))
        .reduce((sum, order) => sum + order.amount_cents, 0),
      newAccounts: accounts.filter((account) =>
        inRange(account.created_at, monthStart, monthEnd)
      ).length,
    };
  });

  const statusOrder = [
    'active',
    'lifetime',
    'past_due',
    'expired',
    'canceled',
    'trialing',
  ];
  const statusDistribution = statusOrder.map((status) => ({
    status,
    count: accounts.filter((account) => account.billing_status === status)
      .length,
  }));

  return {
    generatedAt: now.toISOString(),
    period: input.period,
    periodStart: start.toISOString(),
    metrics: {
      totalAccounts: accounts.length,
      activeSubscribers: activeAccounts.length,
      lifetimeAccounts: accounts.filter(
        (account) => account.billing_status === 'lifetime'
      ).length,
      pastDueAccounts: accounts.filter(
        (account) => account.billing_status === 'past_due'
      ).length,
      canceledAccounts: accounts.filter(
        (account) => account.billing_status === 'canceled'
      ).length,
      mrrCents,
      managedMrrCents,
      managedActiveAccounts: managedAccounts.length,
      revenueCents,
      revenueChangePercent: percentChange(revenueCents, previousRevenueCents),
      pendingRevenueCents,
      arpaCents:
        activeAccounts.length > 0
          ? Math.round(mrrCents / activeAccounts.length)
          : 0,
      newAccounts,
      newAccountsChangePercent: percentChange(newAccounts, previousNewAccounts),
      cancellations,
      churnRate: Math.round(churnRate * 10) / 10,
      activeWorkspaces7d: activeWorkspaceIds.size,
      connectedWhatsapp: connectedWhatsapp.length,
      connectedAccounts: connectedAccounts.size,
      contactsCreated: input.contacts.filter((row) =>
        inRange(row.created_at, start, end)
      ).length,
      dealsCreated: input.deals.filter((row) =>
        inRange(row.created_at, start, end)
      ).length,
      conversationsCreated: input.conversations.filter((row) =>
        inRange(row.created_at, start, end)
      ).length,
    },
    health,
    risks: risks.slice(0, 8),
    monthly,
    statusDistribution,
    acquisition: {
      cacCents: null,
      roas: null,
      status: 'integration_required' as const,
    },
  };
}

export type SaasDashboard = ReturnType<typeof buildSaasDashboard>;
