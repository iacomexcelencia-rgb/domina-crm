import { NextResponse } from 'next/server';

import { toErrorResponse } from '@/lib/auth/account';
import { requireAccountFeature } from '@/lib/product-access/server';
import {
  checkRateLimit,
  rateLimitResponse,
  RATE_LIMITS,
} from '@/lib/rate-limit';

export const runtime = 'nodejs';

export async function DELETE(
  _request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const context = await requireAccountFeature('advanced_analytics', 'admin');
    const limit = checkRateLimit(
      `advanced-analytics-goals:${context.userId}`,
      RATE_LIMITS.adminAction
    );
    if (!limit.success) return rateLimitResponse(limit);

    const { error } = await context.supabase
      .from('analytics_goals')
      .delete()
      .eq('id', id)
      .eq('account_id', context.accountId);
    if (error) throw error;
    return NextResponse.json({ ok: true });
  } catch (error) {
    return toErrorResponse(error);
  }
}
