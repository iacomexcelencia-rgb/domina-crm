import { NextResponse } from 'next/server';

import { toErrorResponse } from '@/lib/auth/account';
import {
  InvalidAnalyticsGoalError,
  parseAnalyticsGoalInput,
} from '@/lib/analytics/goals';
import { requireAccountFeature } from '@/lib/product-access/server';
import {
  checkRateLimit,
  rateLimitResponse,
  RATE_LIMITS,
} from '@/lib/rate-limit';

export const runtime = 'nodejs';

export async function POST(request: Request) {
  try {
    const context = await requireAccountFeature('advanced_analytics', 'admin');
    const limit = checkRateLimit(
      `advanced-analytics-goals:${context.userId}`,
      RATE_LIMITS.adminAction
    );
    if (!limit.success) return rateLimitResponse(limit);

    const input = parseAnalyticsGoalInput(
      await request.json().catch(() => null)
    );
    const { data, error } = await context.supabase
      .from('analytics_goals')
      .upsert(
        {
          account_id: context.accountId,
          month: input.month,
          pipeline_id: input.pipelineId,
          assignee_id: input.assigneeId,
          revenue_target: input.revenueTarget,
          won_deals_target: input.wonDealsTarget,
          created_by: context.userId,
          updated_by: context.userId,
        },
        {
          onConflict: 'account_id,month,pipeline_id,assignee_id',
        }
      )
      .select('id')
      .single();
    if (error) throw error;
    return NextResponse.json({ goalId: data.id }, { status: 201 });
  } catch (error) {
    if (error instanceof InvalidAnalyticsGoalError) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }
    return toErrorResponse(error);
  }
}
