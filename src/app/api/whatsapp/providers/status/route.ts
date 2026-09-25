import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { getActiveProvider, getQrProviderStatus } from '@/lib/whatsapp/providers'

export async function GET() {
  try {
    const ctx = await requireRole('admin')
    const { data: config, error } = await ctx.supabase
      .from('whatsapp_config')
      .select('*')
      .eq('account_id', ctx.accountId)
      .eq('is_primary', true)
      .maybeSingle()

    if (error || !config) {
      return NextResponse.json({
        provider: 'meta',
        provider_status: 'not_configured',
      })
    }

    const provider = getActiveProvider(config as Record<string, unknown>)
    if (provider === 'meta') {
      return NextResponse.json({
        provider,
        provider_status: config.status || 'disconnected',
      })
    }

    try {
      const result = await getQrProviderStatus(config as Record<string, unknown>)
      const connected = result.status === 'connected'
      await ctx.supabase
        .from('whatsapp_config')
        .update({
          provider_status: result.status,
          status: connected ? 'connected' : 'disconnected',
          connected_at: connected ? new Date().toISOString() : config.connected_at,
          provider_last_error: null,
          provider_updated_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        })
        .eq('account_id', ctx.accountId)
      return NextResponse.json({
        provider,
        provider_status: result.status,
      })
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Falha ao consultar status.'
      await ctx.supabase
        .from('whatsapp_config')
        .update({
          provider_status: 'error',
          provider_last_error: message,
          provider_updated_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        })
        .eq('account_id', ctx.accountId)
      return NextResponse.json(
        { provider, provider_status: 'error', error: message },
        { status: 502 },
      )
    }
  } catch (error) {
    return toErrorResponse(error)
  }
}
