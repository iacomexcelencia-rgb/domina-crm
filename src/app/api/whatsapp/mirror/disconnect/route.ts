import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { mirrorStatusFromRow } from '@/lib/whatsapp/mirror-state'

export async function POST(request: Request) {
  try {
    const ctx = await requireRole('admin')
    const body = await request.json().catch(() => ({}))
    const connectionId =
      typeof body?.connection_id === 'string' ? body.connection_id : null
    let existingQuery = ctx.supabase
      .from('whatsapp_config')
      .select('id, provider_session_generation')
      .eq('account_id', ctx.accountId)
      .eq('provider', 'baileys')
    existingQuery = connectionId
      ? existingQuery.eq('id', connectionId)
      : existingQuery.eq('is_primary', true)
    const { data: existing, error: loadError } =
      await existingQuery.maybeSingle()

    if (loadError) {
      console.error('[whatsapp/mirror/disconnect] load failed:', loadError)
      return NextResponse.json(
        { error: 'Não foi possível desconectar o DOMINA Mirror.' },
        { status: 500 },
      )
    }

    if (!existing) {
      return NextResponse.json({ success: true, provider_status: 'disconnected' })
    }

    const now = new Date().toISOString()
    const { data, error } = await ctx.supabase
      .from('whatsapp_config')
      .update({
        provider_desired_state: 'disconnected',
        provider_session_generation:
          Number(existing.provider_session_generation || 0) + 1,
        provider_session_clear_requested: true,
        provider_status: 'disconnected',
        provider_qr_code: null,
        provider_qr_updated_at: null,
        provider_qr_expires_at: null,
        provider_connection_started_at: null,
        provider_last_error: null,
        provider_phone: null,
        provider_updated_at: now,
        status: 'disconnected',
        connected_at: null,
        updated_at: now,
      })
      .eq('id', existing.id)
      .eq('account_id', ctx.accountId)
      .select('*')
      .single()

    if (error) {
      console.error('[whatsapp/mirror/disconnect] update failed:', error)
      return NextResponse.json(
        { error: 'Não foi possível desconectar o DOMINA Mirror.' },
        { status: 500 },
      )
    }

    return NextResponse.json(mirrorStatusFromRow(data as Record<string, unknown>))
  } catch (error) {
    return toErrorResponse(error)
  }
}
