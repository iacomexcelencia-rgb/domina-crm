import { NextResponse } from 'next/server';

import { requireActiveAccount } from '@/lib/auth/account';
import { recordProspectActivity } from '@/lib/radar/server';
import { toRadarErrorResponse } from '@/lib/radar/http';
import {
  checkRateLimit,
  rateLimitResponse,
  RATE_LIMITS,
} from '@/lib/rate-limit';

interface Params {
  params: Promise<{ id: string }>;
}

export async function POST(request: Request, { params }: Params) {
  try {
    const ctx = await requireActiveAccount('agent');
    const limit = checkRateLimit(
      `radar:activity:${ctx.userId}`,
      RATE_LIMITS.radarMutation
    );
    if (!limit.success) return rateLimitResponse(limit);
    const { id } = await params;
    const input = (await request.json().catch(() => ({}))) as Record<
      string,
      unknown
    >;
    const activity = await recordProspectActivity(ctx, id, input);
    return NextResponse.json({ activity }, { status: 201 });
  } catch (err) {
    return toRadarErrorResponse(err);
  }
}
