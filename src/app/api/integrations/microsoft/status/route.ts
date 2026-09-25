import { NextResponse } from 'next/server';

import { toErrorResponse } from '@/lib/auth/account';
import { microsoftOAuthConfigured } from '@/lib/integrations/microsoft/oauth';
import {
  loadMicrosoftCalendarLink,
  loadMicrosoftConnection,
  microsoftConnectionPublicView,
} from '@/lib/integrations/microsoft/server';
import { requireAccountFeature } from '@/lib/product-access/server';
import { supabaseAdmin } from '@/lib/supabase/admin';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    const context = await requireAccountFeature('google_integrations', 'admin');
    const admin = supabaseAdmin();
    const [connection, calendar] = await Promise.all([
      loadMicrosoftConnection(admin, context.accountId, context.userId),
      loadMicrosoftCalendarLink(admin, context.accountId, context.userId),
    ]);
    return NextResponse.json(
      {
        microsoft: microsoftConnectionPublicView(
          connection,
          calendar,
          microsoftOAuthConfigured()
        ),
      },
      { headers: { 'Cache-Control': 'private, no-store' } }
    );
  } catch (error) {
    return toErrorResponse(error);
  }
}
