import { NextResponse } from 'next/server';

import { requireActiveAccount } from '@/lib/auth/account';
import { createManualProspect } from '@/lib/radar/server';
import { toRadarErrorResponse } from '@/lib/radar/http';
import {
  checkRateLimit,
  rateLimitResponse,
  RATE_LIMITS,
} from '@/lib/rate-limit';

export async function POST(request: Request) {
  try {
    const ctx = await requireActiveAccount('agent');
    const limit = checkRateLimit(
      `radar:prospects:create:${ctx.userId}`,
      RATE_LIMITS.radarMutation
    );
    if (!limit.success) return rateLimitResponse(limit);
    const input = (await request.json().catch(() => ({}))) as Record<
      string,
      unknown
    >;
    const prospect = await createManualProspect(ctx, input);
    return NextResponse.json({ prospect }, { status: 201 });
  } catch (err) {
    return toRadarErrorResponse(err);
  }
}
