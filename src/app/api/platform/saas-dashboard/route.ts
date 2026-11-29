import { NextResponse } from 'next/server';

import { toErrorResponse } from '@/lib/auth/account';
import { requirePlatformAdmin } from '@/lib/auth/platform-admin';
import { isMissingManagedContractsTable } from '@/lib/billing/managed-contract';
import {
  buildSaasDashboard,
  type SaasDashboardPeriod,
} from '@/lib/platform/saas-dashboard';
import {
  checkRateLimit,
  rateLimitResponse,
  RATE_LIMITS,
} from '@/lib/rate-limit';

export const runtime = 'nodejs';

const PERIODS = new Set<SaasDashboardPeriod>(['7d', '30d', '90d', 'year']);

interface OptionalQuery<T> {
  data: T[];
  warning?: string;
}

async function optionalRows<T>(
  label: string,
  query: PromiseLike<{ data: T[] | null; error: { message: string } | null }>
): Promise<OptionalQuery<T>> {
  const { data, error } = await query;
  if (error) {
    console.warn(`[GET /api/platform/saas-dashboard] ${label}:`, error);
    return { data: [], warning: label };
  }
  return { data: data ?? [] };
}

export async function GET(request: Request) {
  try {
    const { user, admin } = await requirePlatformAdmin();
    const limit = checkRateLimit(
      `platform:saas-dashboard:${user.id}`,
      RATE_LIMITS.platformRead
    );
    if (!limit.success) return rateLimitResponse(limit);

    const requestedPeriod = new URL(request.url).searchParams.get('period');
    const period = PERIODS.has(requestedPeriod as SaasDashboardPeriod)
      ? (requestedPeriod as SaasDashboardPeriod)
      : '30d';

    const [
      accountsResult,
      ordersResult,
      eventsResult,
      contactsResult,
      dealsResult,
      conversationsResult,
      presenceResult,
      whatsappResult,
      contractsResult,
    ] = await Promise.all([
      optionalRows(
        'accounts',
        admin
          .from('accounts')
          .select(
            'id, name, created_at, updated_at, billing_status, subscription_started_at, subscription_ends_at, max_whatsapp_connections'
          )
          .limit(10_000)
      ),
      optionalRows(
        'billing_orders',
        admin
          .from('billing_orders')
          .select(
            'account_id, kind, product_code, amount_cents, status, paid_at, created_at'
          )
          .limit(20_000)
      ),
      optionalRows(
        'billing_events',
        admin
          .from('billing_events')
          .select('account_id, new_status, created_at')
          .limit(20_000)
      ),
      optionalRows(
        'contacts',
        admin.from('contacts').select('account_id, created_at').limit(20_000)
      ),
      optionalRows(
        'deals',
        admin.from('deals').select('account_id, created_at').limit(20_000)
      ),
      optionalRows(
        'conversations',
        admin
          .from('conversations')
          .select('account_id, created_at, last_message_at')
          .limit(20_000)
      ),
      optionalRows(
        'member_presence',
        admin
          .from('member_presence')
          .select('account_id, last_seen_at')
          .limit(10_000)
      ),
      optionalRows(
        'whatsapp_config',
        admin
          .from('whatsapp_config')
          .select('account_id, status, connected_at, updated_at')
          .limit(10_000)
      ),
      admin.from('managed_service_contracts').select('account_id, monthly_fee_cents').limit(10_000),
    ]);
    if (contractsResult.error && !isMissingManagedContractsTable(contractsResult.error)) {
      throw contractsResult.error;
    }
    const managedFees = new Map(
      (contractsResult.data ?? []).map((contract) => [contract.account_id, contract.monthly_fee_cents])
    );

    if (accountsResult.warning) {
      return NextResponse.json(
        { error: 'Não foi possível carregar as contas da plataforma.' },
        { status: 500 }
      );
    }

    const warnings = [
      ordersResult.warning,
      eventsResult.warning,
      contactsResult.warning,
      dealsResult.warning,
      conversationsResult.warning,
      presenceResult.warning,
      whatsappResult.warning,
    ].filter(Boolean);

    return NextResponse.json({
      dashboard: buildSaasDashboard({
        accounts: accountsResult.data.map((account) => ({
          ...account,
          managed_monthly_fee_cents: managedFees.get(account.id),
        })),
        billingOrders: ordersResult.data,
        billingEvents: eventsResult.data,
        contacts: contactsResult.data,
        deals: dealsResult.data,
        conversations: conversationsResult.data,
        presence: presenceResult.data,
        whatsapp: whatsappResult.data,
        period,
      }),
      warnings,
    });
  } catch (error) {
    return toErrorResponse(error);
  }
}
