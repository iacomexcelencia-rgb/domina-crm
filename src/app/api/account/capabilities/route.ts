import { NextResponse } from 'next/server';

import { getCurrentAccount, toErrorResponse } from '@/lib/auth/account';
import { loadCallerAccountCapabilities } from '@/lib/product-access/server';

export async function GET() {
  try {
    const context = await getCurrentAccount();
    const capabilities = await loadCallerAccountCapabilities(context);

    return NextResponse.json(
      { capabilities },
      { headers: { 'Cache-Control': 'private, no-store' } }
    );
  } catch (error) {
    return toErrorResponse(error);
  }
}
