import { NextResponse } from 'next/server';

import { toErrorResponse } from '@/lib/auth/account';
import { requireAccountFeature } from '@/lib/product-access/server';

export async function GET() {
  try {
    const context = await requireAccountFeature('sales_actions');
    const { data, error } = await context.supabase
      .from('sales_work_queue')
      .select('*')
      .eq('account_id', context.accountId)
      .order('due_at', { ascending: true, nullsFirst: false })
      .order('last_activity_at', { ascending: true });
    if (error) throw error;
    return NextResponse.json({ queue: data ?? [] });
  } catch (error) {
    return toErrorResponse(error);
  }
}
