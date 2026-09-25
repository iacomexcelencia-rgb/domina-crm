import { NextResponse } from 'next/server';

import { requireActiveAccount } from '@/lib/auth/account';
import { generateRadarScript } from '@/lib/radar/server';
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
      `radar:script:${ctx.userId}`,
      RATE_LIMITS.radarMutation
    );
    if (!limit.success) return rateLimitResponse(limit);
    const input = (await request.json().catch(() => ({}))) as Record<
      string,
      unknown
    >;
    const script = await generateRadarScript(ctx, input);
    return NextResponse.json({ script }, { status: 201 });
  } catch (err) {
    return toRadarErrorResponse(err);
  }
}
