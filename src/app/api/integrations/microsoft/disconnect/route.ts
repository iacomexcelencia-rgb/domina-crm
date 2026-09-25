import { NextResponse } from 'next/server';

import { toErrorResponse } from '@/lib/auth/account';
import { loadMicrosoftConnection } from '@/lib/integrations/microsoft/server';
import { requireAccountFeature } from '@/lib/product-access/server';
import {
  checkRateLimit,
  rateLimitResponse,
  RATE_LIMITS,
} from '@/lib/rate-limit';
import { supabaseAdmin } from '@/lib/supabase/admin';

export const runtime = 'nodejs';

export async function POST() {
  try {
    const context = await requireAccountFeature('google_integrations', 'admin');
    const limit = checkRateLimit(
      `microsoft-disconnect:${context.userId}`,
      RATE_LIMITS.adminAction
    );
    if (!limit.success) return rateLimitResponse(limit);
    const admin = supabaseAdmin();
    const connection = await loadMicrosoftConnection(
      admin,
      context.accountId,
      context.userId
    );
    if (!connection) return NextResponse.json({ ok: true });
    const revokedAt = new Date().toISOString();
    const { error } = await admin
      .from('external_connections')
      .update({
        status: 'revoked',
        access_token_encrypted: null,
        refresh_token_encrypted: null,
        token_expires_at: null,
        revoked_at: revokedAt,
      })
      .eq('id', connection.id);
    if (error) throw error;
    await admin.from('external_connection_events').insert({
      account_id: context.accountId,
      connection_id: connection.id,
      actor_user_id: context.userId,
      event_type: 'revoked',
      details: { provider: 'microsoft' },
    });
    return NextResponse.json({ ok: true });
  } catch (error) {
    return toErrorResponse(error);
  }
}
