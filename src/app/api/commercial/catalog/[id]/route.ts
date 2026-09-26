import { NextResponse } from 'next/server';

import { toErrorResponse } from '@/lib/auth/account';
import { parseMoneyToCents } from '@/lib/commercial/money';
import { requireAccountFeature } from '@/lib/product-access/server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const context = await requireAccountFeature(
      'commercial_proposals',
      'admin'
    );
    const { id } = await params;
    const body = (await request.json().catch(() => null)) as Record<
      string,
      unknown
    > | null;
    const updates: Record<string, unknown> = { updated_by: context.userId };
    if (typeof body?.name === 'string') {
      const name = body.name.trim();
      if (!name || name.length > 160) {
        return NextResponse.json({ error: 'Nome inválido.' }, { status: 400 });
      }
      updates.name = name;
    }
    if (typeof body?.description === 'string') {
      updates.description = body.description.trim().slice(0, 3000) || null;
    }
    if (typeof body?.unit === 'string') {
      const unit = body.unit.trim();
      if (!unit || unit.length > 40) {
        return NextResponse.json(
          { error: 'Unidade inválida.' },
          { status: 400 }
        );
      }
      updates.unit = unit;
    }
    if (body?.itemType === 'product' || body?.itemType === 'service') {
      updates.item_type = body.itemType;
    }
    if (body && 'unitPrice' in body) {
      const cents = parseMoneyToCents(body.unitPrice);
      if (cents === null) {
        return NextResponse.json({ error: 'Preço inválido.' }, { status: 400 });
      }
      updates.unit_price_cents = cents;
    }
    if (typeof body?.isActive === 'boolean') updates.is_active = body.isActive;
    const { data, error } = await context.supabase
      .from('commercial_catalog_items')
      .update(updates)
      .eq('id', id)
      .eq('account_id', context.accountId)
      .select('*')
      .maybeSingle();
    if (error) throw error;
    if (!data)
      return NextResponse.json(
        { error: 'Item não encontrado.' },
        { status: 404 }
      );
    return NextResponse.json({ item: data });
  } catch (error) {
    return toErrorResponse(error);
  }
}
