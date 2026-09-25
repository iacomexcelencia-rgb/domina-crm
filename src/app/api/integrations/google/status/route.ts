import { NextResponse } from 'next/server';

import { toErrorResponse } from '@/lib/auth/account';
import { googleOAuthConfigured } from '@/lib/integrations/google/oauth';
import {
  connectionPublicView,
  loadGoogleCalendarLink,
  loadGoogleConnection,
} from '@/lib/integrations/google/server';
import { requireAccountFeature } from '@/lib/product-access/server';
import { supabaseAdmin } from '@/lib/supabase/admin';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    const context = await requireAccountFeature('google_integrations', 'admin');
    const admin = supabaseAdmin();
    const [connection, calendar] = await Promise.all([
      loadGoogleConnection(admin, context.accountId, context.userId),
      loadGoogleCalendarLink(admin, context.accountId, context.userId),
    ]);
    return NextResponse.json(
      {
        google: connectionPublicView(
          connection,
          calendar,
          googleOAuthConfigured()
        ),
      },
      { headers: { 'Cache-Control': 'private, no-store' } }
    );
  } catch (error) {
    return toErrorResponse(error);
  }
}
