import { NextResponse } from 'next/server';

import { toErrorResponse } from '@/lib/auth/account';
import { requireAccountFeature } from '@/lib/product-access/server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function DELETE(
  _request: Request,
  { params }: { params: Promise<{ id: string; itemId: string }> }
) {
  try {
    const context = await requireAccountFeature(
      'commercial_proposals',
      'agent'
    );
    const { id, itemId } = await params;
    const { error } = await context.supabase
      .from('deal_line_items')
      .delete()
      .eq('id', itemId)
      .eq('deal_id', id)
      .eq('account_id', context.accountId);
    if (error) throw error;
    return NextResponse.json({ ok: true });
  } catch (error) {
    return toErrorResponse(error);
  }
}
