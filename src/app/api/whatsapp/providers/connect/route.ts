import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { connectQrProvider } from '@/lib/whatsapp/providers'

export async function POST() {
  try {
    const ctx = await requireRole('admin')
    const { data: config, error } = await ctx.supabase
      .from('whatsapp_config')
      .select('*')
      .eq('account_id', ctx.accountId)
      .eq('is_primary', true)
      .maybeSingle()

    if (error || !config) {
      return NextResponse.json(
        { error: 'Configure um provedor por QR antes de conectar.' },
        { status: 400 },
      )
    }

    try {
      const result = await connectQrProvider(config as Record<string, unknown>)
      const connected = result.status === 'connected'
      await ctx.supabase
        .from('whatsapp_config')
        .update({
          provider_status: result.status,
          provider_qr_code: result.qrCode || null,
          provider_qr_updated_at: result.qrCode ? new Date().toISOString() : null,
          provider_last_error: null,
          status: connected ? 'connected' : 'disconnected',
          connected_at: connected ? new Date().toISOString() : null,
          provider_updated_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        })
        .eq('account_id', ctx.accountId)

      return NextResponse.json({
        success: true,
        provider_status: result.status,
        qr_code: result.qrCode || null,
        message: result.message || null,
      })
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Falha ao conectar provedor.'
      await ctx.supabase
        .from('whatsapp_config')
        .update({
          provider_status: 'error',
          provider_last_error: message,
          status: 'disconnected',
          provider_updated_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        })
        .eq('account_id', ctx.accountId)
      return NextResponse.json({ error: message }, { status: 502 })
    }
  } catch (error) {
    return toErrorResponse(error)
  }
}
