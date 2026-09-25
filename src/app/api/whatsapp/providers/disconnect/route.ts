import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { disconnectQrProvider, getActiveProvider } from '@/lib/whatsapp/providers'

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
        { error: 'Nenhum provedor de WhatsApp configurado.' },
        { status: 400 },
      )
    }

    const provider = getActiveProvider(config as Record<string, unknown>)
    if (provider === 'meta') {
      return NextResponse.json(
        { error: 'Use Redefinir configuracao para remover a API oficial da Meta.' },
        { status: 400 },
      )
    }

    try {
      await disconnectQrProvider(config as Record<string, unknown>)
    } catch (error) {
      console.warn(
        '[whatsapp/providers/disconnect] provider disconnect failed:',
        error instanceof Error ? error.message : error,
      )
    }

    await ctx.supabase
      .from('whatsapp_config')
      .update({
        provider_status: 'disconnected',
        provider_qr_code: null,
        provider_qr_updated_at: null,
        status: 'disconnected',
        connected_at: null,
        provider_last_error: null,
        provider_updated_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      })
      .eq('account_id', ctx.accountId)

    return NextResponse.json({ success: true, provider_status: 'disconnected' })
  } catch (error) {
    return toErrorResponse(error)
  }
}
