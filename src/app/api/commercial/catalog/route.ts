import { NextResponse } from 'next/server';

import { toErrorResponse } from '@/lib/auth/account';
import { parseMoneyToCents } from '@/lib/commercial/money';
import { requireAccountFeature } from '@/lib/product-access/server';
import {
  checkRateLimit,
  rateLimitResponse,
  RATE_LIMITS,
} from '@/lib/rate-limit';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    const context = await requireAccountFeature(
      'commercial_proposals',
      'agent'
    );
    const { data, error } = await context.supabase
      .from('commercial_catalog_items')
      .select('*')
      .eq('account_id', context.accountId)
      .order('is_active', { ascending: false })
      .order('name');
    if (error) throw error;
    return NextResponse.json({ items: data ?? [] });
  } catch (error) {
    return toErrorResponse(error);
  }
}

export async function POST(request: Request) {
  try {
    const context = await requireAccountFeature(
      'commercial_proposals',
      'admin'
    );
    const limit = checkRateLimit(
      `commercial-catalog-create:${context.userId}`,
      RATE_LIMITS.adminAction
    );
    if (!limit.success) return rateLimitResponse(limit);
    const body = (await request.json().catch(() => null)) as Record<
      string,
      unknown
    > | null;
    const name = typeof body?.name === 'string' ? body.name.trim() : '';
    const description =
      typeof body?.description === 'string' ? body.description.trim() : '';
    const unit = typeof body?.unit === 'string' ? body.unit.trim() : 'unidade';
    const itemType = body?.itemType === 'product' ? 'product' : 'service';
    const unitPriceCents = parseMoneyToCents(body?.unitPrice);
    if (
      !name ||
      name.length > 160 ||
      description.length > 3000 ||
      !unit ||
      unit.length > 40 ||
      unitPriceCents === null
    ) {
      return NextResponse.json(
        { error: 'Dados do item de catálogo inválidos.' },
        { status: 400 }
      );
    }
    const { data, error } = await context.supabase
      .from('commercial_catalog_items')
      .insert({
        account_id: context.accountId,
        created_by: context.userId,
        updated_by: context.userId,
        item_type: itemType,
        name,
        description: description || null,
        unit,
        unit_price_cents: unitPriceCents,
        currency: 'BRL',
      })
      .select('*')
      .single();
    if (error) throw error;
    return NextResponse.json({ item: data }, { status: 201 });
  } catch (error) {
    return toErrorResponse(error);
  }
}
