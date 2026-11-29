import { NextResponse } from 'next/server';
import { ForbiddenError, toErrorResponse } from '@/lib/auth/account';
import { MAIN_OWNER_ID, UUID } from '@/lib/auth/company-context';
import { requirePlatformAdmin } from '@/lib/auth/platform-admin';
import {
  loadOperation360,
  loadOperationMetricDetails,
} from '@/lib/platform/operation-360-server';
import {
  operationMetrics,
  type OperationMetric,
} from '@/lib/platform/operation-360';
import {
  checkRateLimit,
  rateLimitResponse,
  RATE_LIMITS,
} from '@/lib/rate-limit';
import { createClient } from '@/lib/supabase/server';

export const runtime = 'nodejs';

export async function GET(request: Request) {
  try {
    const { user, admin } = await requirePlatformAdmin();
    if (user.id !== MAIN_OWNER_ID) throw new ForbiddenError();

    const limit = checkRateLimit(
      `platform:operation-360:${user.id}`,
      RATE_LIMITS.platformRead
    );
    if (!limit.success) return rateLimitResponse(limit);

    const sessionDb = await createClient();
    const { data: inGlobalAdmin, error } =
      await sessionDb.rpc('is_platform_admin');
    if (error || inGlobalAdmin !== true) throw new ForbiddenError();

    const params = new URL(request.url).searchParams;
    const metric = params.get('metric');
    const headers = { 'Cache-Control': 'private, no-store' };
    if (metric !== null) {
      const rawAsOf = params.get('asOf') ?? '';
      const at = new Date(rawAsOf);
      const age = Date.now() - at.getTime();
      const rawPage = params.get('page') ?? '1';
      const page = Number(rawPage);
      const includedIds = [...new Set(params.getAll('company'))];
      if (
        !Object.hasOwn(operationMetrics, metric) ||
        !Number.isFinite(age) ||
        age < 0 ||
        age > 48 * 60 * 60 * 1000 ||
        at.toISOString() !== rawAsOf ||
        !/^[1-9]\d{0,4}$/.test(rawPage) ||
        includedIds.some((id) => !UUID.test(id))
      ) {
        return NextResponse.json(
          { error: 'O recorte solicitado é inválido. Atualize o resumo.' },
          { status: 400, headers }
        );
      }
      const details = await loadOperationMetricDetails(
        admin,
        metric as OperationMetric,
        at,
        includedIds,
        page
      );
      if (!details) {
        return NextResponse.json(
          { error: 'As empresas do resumo mudaram. Atualize a Central.' },
          { status: 404, headers }
        );
      }
      return NextResponse.json(details, { headers });
    }
    return NextResponse.json(await loadOperation360(admin), {
      headers,
    });
  } catch (error) {
    return toErrorResponse(error);
  }
}
