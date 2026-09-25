import { NextResponse } from 'next/server';

import { toErrorResponse } from '@/lib/auth/account';
import { requireAccountFeature } from '@/lib/product-access/server';
import {
  checkRateLimit,
  rateLimitResponse,
  RATE_LIMITS,
} from '@/lib/rate-limit';

export const runtime = 'nodejs';

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const context = await requireAccountFeature('google_integrations', 'admin');
    const limit = checkRateLimit(
      `booking-type-update:${context.userId}`,
      RATE_LIMITS.adminAction
    );
    if (!limit.success) return rateLimitResponse(limit);
    const { id } = await params;
    const body = (await request.json().catch(() => null)) as {
      isActive?: boolean;
    } | null;
    if (typeof body?.isActive !== 'boolean') {
      return NextResponse.json({ error: 'Estado inválido.' }, { status: 400 });
    }
    const { data, error } = await context.supabase
      .from('booking_types')
      .update({ is_active: body.isActive })
      .eq('id', id)
      .eq('account_id', context.accountId)
      .select('id,is_active')
      .maybeSingle();
    if (error) throw error;
    if (!data)
      return NextResponse.json(
        { error: 'Tipo não encontrado.' },
        { status: 404 }
      );
    return NextResponse.json({ bookingType: data });
  } catch (error) {
    return toErrorResponse(error);
  }
}
