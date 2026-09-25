import { NextResponse } from 'next/server';

import { getCurrentAccount, toErrorResponse } from '@/lib/auth/account';
import { loadAccountCapabilities } from '@/lib/product-access/server';

export async function GET() {
  try {
    const context = await getCurrentAccount();
    const capabilities = await loadAccountCapabilities(
      context.accountId,
      context.supabase
    );

    return NextResponse.json(
      { capabilities },
      { headers: { 'Cache-Control': 'private, no-store' } }
    );
  } catch (error) {
    return toErrorResponse(error);
  }
}
