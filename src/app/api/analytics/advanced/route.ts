import { NextResponse } from 'next/server';

import { toErrorResponse } from '@/lib/auth/account';
import {
  analyticsRpcParams,
  InvalidAnalyticsFiltersError,
  parseAnalyticsFilters,
} from '@/lib/analytics/filters';
import { requireAccountFeature } from '@/lib/product-access/server';
import {
  checkRateLimit,
  rateLimitResponse,
  RATE_LIMITS,
} from '@/lib/rate-limit';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  try {
    const context = await requireAccountFeature('advanced_analytics', 'admin');
    const limit = checkRateLimit(
      `advanced-analytics:${context.userId}`,
      RATE_LIMITS.radarRead
    );
    if (!limit.success) return rateLimitResponse(limit);

    const filters = parseAnalyticsFilters(new URL(request.url).searchParams);
    const { data, error } = await context.supabase.rpc(
      'get_advanced_analytics',
      analyticsRpcParams(context.accountId, filters)
    );
    if (error) throw error;

    return NextResponse.json(
      { analytics: data, filters },
      { headers: { 'Cache-Control': 'private, no-store' } }
    );
  } catch (error) {
    if (error instanceof InvalidAnalyticsFiltersError) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }
    return toErrorResponse(error);
  }
}
