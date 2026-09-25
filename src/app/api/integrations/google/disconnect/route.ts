import { NextResponse } from 'next/server';

import { toErrorResponse } from '@/lib/auth/account';
import { revokeGoogleToken } from '@/lib/integrations/google/client';
import { loadGoogleConnection } from '@/lib/integrations/google/server';
import { requireAccountFeature } from '@/lib/product-access/server';
import {
  checkRateLimit,
  rateLimitResponse,
  RATE_LIMITS,
} from '@/lib/rate-limit';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { decrypt } from '@/lib/whatsapp/encryption';

export const runtime = 'nodejs';

export async function POST() {
  try {
    const context = await requireAccountFeature('google_integrations', 'admin');
    const limit = checkRateLimit(
      `google-disconnect:${context.userId}`,
      RATE_LIMITS.adminAction
    );
    if (!limit.success) return rateLimitResponse(limit);
    const admin = supabaseAdmin();
    const connection = await loadGoogleConnection(
      admin,
      context.accountId,
      context.userId
    );
    if (!connection) return NextResponse.json({ ok: true });
    const encrypted =
      connection.refresh_token_encrypted || connection.access_token_encrypted;
    if (encrypted) {
      try {
        await revokeGoogleToken(decrypt(encrypted));
      } catch (error) {
        console.warn(
          '[google disconnect] provider revocation failed',
          error instanceof Error ? error.message : error
        );
      }
    }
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
      details: {},
    });
    return NextResponse.json({ ok: true });
  } catch (error) {
    return toErrorResponse(error);
  }
}
