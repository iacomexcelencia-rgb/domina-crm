import { NextResponse } from 'next/server';

import { toErrorResponse } from '@/lib/auth/account';
import {
  parseDiscountBps,
  parseMoneyToCents,
  parseQuantityToMilli,
} from '@/lib/commercial/money';
import { requireAccountFeature } from '@/lib/product-access/server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const context = await requireAccountFeature(
      'commercial_proposals',
      'agent'
    );
    const { id } = await params;
    const { data, error } = await context.supabase
      .from('deal_line_items')
      .select('*')
      .eq('account_id', context.accountId)
      .eq('deal_id', id)
      .order('position')
      .order('created_at');
    if (error) throw error;
    return NextResponse.json({ items: data ?? [] });
  } catch (error) {
    return toErrorResponse(error);
  }
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const context = await requireAccountFeature(
      'commercial_proposals',
      'agent'
    );
    const { id } = await params;
    const body = (await request.json().catch(() => null)) as Record<
      string,
      unknown
    > | null;
    const catalogItemId =
      typeof body?.catalogItemId === 'string' ? body.catalogItemId : null;
    let description =
      typeof body?.description === 'string' ? body.description.trim() : '';
    let unit = typeof body?.unit === 'string' ? body.unit.trim() : '';
    let unitPriceCents = parseMoneyToCents(body?.unitPrice);
    if (catalogItemId) {
      const { data: catalogItem } = await context.supabase
        .from('commercial_catalog_items')
        .select('name,unit,unit_price_cents,is_active')
        .eq('id', catalogItemId)
        .eq('account_id', context.accountId)
        .maybeSingle();
      if (!catalogItem?.is_active) {
        return NextResponse.json(
          { error: 'Item do catálogo indisponível.' },
          { status: 400 }
        );
      }
      description ||= catalogItem.name;
      unit ||= catalogItem.unit;
      if (unitPriceCents === null)
        unitPriceCents = catalogItem.unit_price_cents;
    }
    const quantityMilli = parseQuantityToMilli(body?.quantity ?? '1');
    const discountBps = parseDiscountBps(body?.discountPercent ?? '0');
    if (
      !description ||
      description.length > 500 ||
      !unit ||
      unit.length > 40 ||
      unitPriceCents === null ||
      quantityMilli === null ||
      discountBps === null
    ) {
      return NextResponse.json(
        { error: 'Dados do item do negócio inválidos.' },
        { status: 400 }
      );
    }
    const { count } = await context.supabase
      .from('deal_line_items')
      .select('id', { count: 'exact', head: true })
      .eq('account_id', context.accountId)
      .eq('deal_id', id);
    const { data, error } = await context.supabase
      .from('deal_line_items')
      .insert({
        account_id: context.accountId,
        deal_id: id,
        catalog_item_id: catalogItemId,
        created_by: context.userId,
        updated_by: context.userId,
        description,
        unit,
        quantity_milli: quantityMilli,
        unit_price_cents: unitPriceCents,
        discount_bps: discountBps,
        position: count ?? 0,
      })
      .select('*')
      .single();
    if (error) throw error;
    return NextResponse.json({ item: data }, { status: 201 });
  } catch (error) {
    return toErrorResponse(error);
  }
}
