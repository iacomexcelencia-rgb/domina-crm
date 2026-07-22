import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { mirrorStatusFromRow } from '@/lib/whatsapp/mirror-state'

export async function GET() {
  try {
    const ctx = await requireRole('admin')
    const { data, error } = await ctx.supabase
      .from('whatsapp_config')
      .select('*')
      .eq('account_id', ctx.accountId)
      .maybeSingle()

    if (error) {
      console.error('[whatsapp/mirror/status] load failed:', error)
      return NextResponse.json(
        { error: 'Não foi possível consultar o DOMINA Mirror.' },
        { status: 500 },
      )
    }

    const row = data as Record<string, unknown> | null
    if (!row || row.provider !== 'baileys') {
      return NextResponse.json({
        configured: false,
        provider: 'baileys',
        provider_mode: 'mirror',
        provider_status: 'not_configured',
        qr_code: null,
        qr_updated_at: null,
        qr_expires_at: null,
        phone: null,
        last_error: null,
        worker_online: false,
        worker_heartbeat_at: null,
        connection_started_at: null,
        session_generation: 0,
      })
    }

    return NextResponse.json(mirrorStatusFromRow(row))
  } catch (error) {
    return toErrorResponse(error)
  }
}
