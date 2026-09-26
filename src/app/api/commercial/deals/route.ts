import { NextResponse } from 'next/server';

import { toErrorResponse } from '@/lib/auth/account';
import { requireAccountFeature } from '@/lib/product-access/server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    const context = await requireAccountFeature(
      'commercial_proposals',
      'agent'
    );
    const { data, error } = await context.supabase
      .from('deals')
      .select(
        'id,title,status,currency,contact_id,contact:contacts(id,name,email,company,phone)'
      )
      .eq('account_id', context.accountId)
      .order('updated_at', { ascending: false })
      .limit(250);
    if (error) throw error;
    return NextResponse.json({ deals: data ?? [] });
  } catch (error) {
    return toErrorResponse(error);
  }
}
