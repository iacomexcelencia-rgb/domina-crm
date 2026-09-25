import crypto from 'node:crypto';
import { NextResponse } from 'next/server';
import { requireRole, toErrorResponse } from '@/lib/auth/account';
import { shouldClearMirrorSessionOnConnect } from '@/lib/whatsapp/mirror-reconnect-policy';
import { mirrorStatusFromRow } from '@/lib/whatsapp/mirror-state';
import { providerCapabilities } from '@/lib/whatsapp/providers';

export async function POST(request: Request) {
  try {
    const ctx = await requireRole('admin');
    const body = await request.json().catch(() => ({}));
    const replace = body?.replace === true;
    const connectionId =
      typeof body?.connection_id === 'string' ? body.connection_id : null;
    let existingQuery = ctx.supabase
      .from('whatsapp_config')
      .select('*')
      .eq('account_id', ctx.accountId);
    existingQuery = connectionId
      ? existingQuery.eq('id', connectionId)
      : existingQuery.eq('is_primary', true);
    const { data: existing, error: loadError } =
      await existingQuery.maybeSingle();

    if (loadError) {
      console.error('[whatsapp/mirror/connect] load failed:', loadError);
      return NextResponse.json(
        { error: 'Não foi possível preparar o DOMINA Mirror.' },
        { status: 500 }
      );
    }

    const existingRow = existing as Record<string, unknown> | null;
    if (
      !replace &&
      existingRow?.provider === 'baileys' &&
      existingRow.provider_status === 'connected'
    ) {
      return NextResponse.json(mirrorStatusFromRow(existingRow));
    }

    const now = new Date().toISOString();
    const generation =
      Number(existingRow?.provider_session_generation || 0) + 1;
    const clearExistingSession = shouldClearMirrorSessionOnConnect(replace);
    const values = {
      provider: 'baileys',
      provider_mode: 'mirror',
      provider_status: 'connecting',
      provider_desired_state: 'connected',
      provider_session_generation: generation,
      provider_session_clear_requested: clearExistingSession,
      provider_connection_started_at: now,
      provider_qr_code: null,
      provider_qr_updated_at: null,
      provider_qr_expires_at: null,
      provider_last_error: null,
      provider_phone: replace ? null : existingRow?.provider_phone || null,
      provider_capabilities: providerCapabilities('baileys', 'mirror'),
      provider_webhook_token:
        existingRow?.provider_webhook_token ||
        crypto.randomBytes(24).toString('hex'),
      provider_updated_at: now,
      status: 'disconnected',
      connected_at: null,
      updated_at: now,
    };

    const query = existingRow
      ? ctx.supabase
          .from('whatsapp_config')
          .update(values)
          .eq('id', existingRow.id as string)
          .eq('account_id', ctx.accountId)
      : ctx.supabase.from('whatsapp_config').insert({
          account_id: ctx.accountId,
          user_id: ctx.userId,
          display_name: 'WhatsApp principal',
          is_primary: true,
          ...values,
        });

    const { data, error } = await query.select('*').single();
    if (error) {
      console.error('[whatsapp/mirror/connect] save failed:', error);
      return NextResponse.json(
        {
          error:
            error.code === '42703'
              ? 'O banco ainda precisa da migration de sessão do DOMINA Mirror.'
              : 'Não foi possível iniciar o DOMINA Mirror.',
        },
        { status: 500 }
      );
    }

    return NextResponse.json(
      mirrorStatusFromRow(data as Record<string, unknown>)
    );
  } catch (error) {
    return toErrorResponse(error);
  }
}
