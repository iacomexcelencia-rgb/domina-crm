import { NextResponse } from 'next/server';

import { toErrorResponse } from '@/lib/auth/account';
import { requireAccountFeature } from '@/lib/product-access/server';

export async function POST(
  _request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const context = await requireAccountFeature('sales_actions', 'agent');
    const { id } = await params;
    const { data, error } = await context.supabase.rpc(
      'assign_deal_round_robin',
      { target_deal_id: id }
    );
    if (error) {
      return NextResponse.json({ error: error.message }, { status: 409 });
    }
    return NextResponse.json({ assigned_to: data });
  } catch (error) {
    return toErrorResponse(error);
  }
}
