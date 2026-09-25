import { NextResponse } from 'next/server';

import { toErrorResponse } from '@/lib/auth/account';
import { loadMicrosoftCalendarLink } from '@/lib/integrations/microsoft/server';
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
      `microsoft-sync:${context.userId}`,
      RATE_LIMITS.adminAction
    );
    if (!limit.success) return rateLimitResponse(limit);
    const admin = supabaseAdmin();
    const calendar = await loadMicrosoftCalendarLink(
      admin,
      context.accountId,
      context.userId
    );
    if (!calendar) {
      return NextResponse.json(
        { error: 'Selecione um calendário primeiro.' },
        { status: 409 }
      );
    }
    const bucket = Math.floor(Date.now() / 60_000);
    const { data, error } = await admin
      .from('background_jobs')
      .upsert(
        {
          account_id: context.accountId,
          feature_key: 'google_integrations',
          job_type: 'microsoft_sync',
          idempotency_key: `microsoft-sync-manual:${calendar.id}:${bucket}`,
          payload: { calendar_link_id: calendar.id },
          priority: 50,
        },
        { onConflict: 'account_id,idempotency_key' }
      )
      .select('id,status')
      .single();
    if (error) throw error;
    return NextResponse.json({ job: data }, { status: 202 });
  } catch (error) {
    return toErrorResponse(error);
  }
}
