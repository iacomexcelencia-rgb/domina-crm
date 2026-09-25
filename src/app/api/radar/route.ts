import { NextResponse } from 'next/server';

import { requireActiveAccount } from '@/lib/auth/account';
import { getRadarSnapshot } from '@/lib/radar/server';
import { toRadarErrorResponse } from '@/lib/radar/http';
import {
  checkRateLimit,
  rateLimitResponse,
  RATE_LIMITS,
} from '@/lib/rate-limit';

export async function GET() {
  try {
    const ctx = await requireActiveAccount('viewer');
    const limit = checkRateLimit(
      `radar:read:${ctx.userId}`,
      RATE_LIMITS.radarRead
    );
    if (!limit.success) return rateLimitResponse(limit);
    const snapshot = await getRadarSnapshot(ctx);
    return NextResponse.json(snapshot);
  } catch (err) {
    return toRadarErrorResponse(err);
  }
}
