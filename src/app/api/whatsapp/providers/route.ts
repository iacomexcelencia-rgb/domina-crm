import crypto from 'crypto'
import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { encrypt } from '@/lib/whatsapp/encryption'
import {
  providerCapabilities,
  type WhatsAppProvider,
} from '@/lib/whatsapp/providers'
import {
  isExternalQrProvider,
  isQrProvider,
  isWhatsAppProvider,
  normalizeBaseUrl,
} from '@/lib/whatsapp/providers/types'

function secretFromBody(
  value: unknown,
  existing: Record<string, unknown> | null,
  field: string,
): string | null {
  if (typeof value !== 'string' || value.trim() === '') {
    return typeof existing?.[field] === 'string'
      ? (existing[field] as string)
      : null
  }
  return encrypt(value.trim())
}

function publicConfig(row: Record<string, unknown> | null) {
  if (!row) {
    return {
      configured: false,
      provider: 'meta',
      provider_status: 'not_configured',
    }
  }

  return {
    configured: true,
    provider: row.provider || 'meta',
    provider_mode: row.provider_mode || 'full',
    provider_status: row.provider_status || row.status || 'disconnected',
    status: row.status || 'disconnected',
    phone_number_id: row.phone_number_id || null,
    waba_id: row.waba_id || null,
    registered_at: row.registered_at || null,
    last_registration_error: row.last_registration_error || null,
    provider_base_url: row.provider_base_url || null,
    provider_instance_id: row.provider_instance_id || null,
    provider_instance_name: row.provider_instance_name || null,
    provider_phone: row.provider_phone || null,
    provider_webhook_url: row.provider_webhook_url || null,
    provider_qr_code: row.provider_qr_code || null,
    provider_qr_updated_at: row.provider_qr_updated_at || null,
    provider_qr_expires_at: row.provider_qr_expires_at || null,
    provider_last_error: row.provider_last_error || null,
    provider_desired_state: row.provider_desired_state || 'disconnected',
    provider_session_generation: row.provider_session_generation || 0,
    provider_connection_started_at: row.provider_connection_started_at || null,
    provider_worker_heartbeat_at: row.provider_worker_heartbeat_at || null,
    provider_capabilities: row.provider_capabilities || null,
    has_provider_api_key: Boolean(row.provider_api_key),
    has_provider_instance_token: Boolean(row.provider_instance_token),
    has_provider_client_token: Boolean(row.provider_client_token),
  }
}

function buildWebhookUrl(request: Request, provider: WhatsAppProvider, token: string) {
  const origin = new URL(request.url).origin
  return `${origin}/api/whatsapp/webhook/${provider}?token=${token}`
}

function isMissingProviderSchema(error: unknown) {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as { code?: unknown }).code === '42703'
  )
}

function missingProviderSchemaResponse() {
  return NextResponse.json(
    {
      error:
        'O banco Supabase ainda precisa das migrations do WhatsApp multi-provedor e DOMINA Mirror.',
    },
    { status: 500 },
  )
}

export async function GET() {
  try {
    const ctx = await requireRole('admin')
    const { data, error } = await ctx.supabase
      .from('whatsapp_config')
      .select('*')
      .eq('account_id', ctx.accountId)
      .eq('is_primary', true)
      .maybeSingle()

    if (error) {
      console.error('[whatsapp/providers] load config failed:', error)
      if (isMissingProviderSchema(error)) {
        return missingProviderSchemaResponse()
      }
      return NextResponse.json(
        { error: 'Nao foi possivel carregar a conexao do WhatsApp.' },
        { status: 500 },
      )
    }

    return NextResponse.json(publicConfig(data as Record<string, unknown> | null))
  } catch (error) {
    return toErrorResponse(error)
  }
}

export async function POST(request: Request) {
  try {
    const ctx = await requireRole('admin')
    const body = await request.json()
    const provider = body.provider

    if (!isWhatsAppProvider(provider) || !isQrProvider(provider)) {
      return NextResponse.json(
        { error: 'Selecione Evolution API, Z-API ou DOMINA Mirror para conexao por QR Code.' },
        { status: 400 },
      )
    }

    const { data: existing, error: existingError } = await ctx.supabase
      .from('whatsapp_config')
      .select('*')
      .eq('account_id', ctx.accountId)
      .eq('is_primary', true)
      .maybeSingle()

    if (existingError) {
      console.error('[whatsapp/providers] existing config failed:', existingError)
      if (isMissingProviderSchema(existingError)) {
        return missingProviderSchemaResponse()
      }
      return NextResponse.json(
        { error: 'Nao foi possivel validar a conexao atual.' },
        { status: 500 },
      )
    }

    const existingRow = existing as Record<string, unknown> | null
    const webhookToken =
      (typeof existingRow?.provider_webhook_token === 'string' &&
        existingRow.provider_webhook_token) ||
      crypto.randomBytes(24).toString('hex')
    const providerMode = provider === 'baileys' ? 'mirror' : 'full'
    const webhookUrl =
      provider === 'baileys' ? null : buildWebhookUrl(request, provider, webhookToken)
    const baseUrl = isExternalQrProvider(provider)
      ? normalizeBaseUrl(
          String(
            body.provider_base_url ||
              (provider === 'evolution'
                ? 'https://api.evoai.app'
                : 'https://api.z-api.io'),
          ),
        )
      : null

    if (provider === 'evolution' && !String(body.provider_instance_name || existingRow?.provider_instance_name || '').trim()) {
      return NextResponse.json(
        { error: 'Informe o nome da instancia Evolution.' },
        { status: 400 },
      )
    }

    if (provider === 'zapi') {
      const hasInstanceId = String(
        body.provider_instance_id || existingRow?.provider_instance_id || '',
      ).trim()
      const hasInstanceToken =
        typeof body.provider_instance_token === 'string' && body.provider_instance_token.trim()
          ? true
          : Boolean(existingRow?.provider_instance_token)
      const hasClientToken =
        typeof body.provider_client_token === 'string' && body.provider_client_token.trim()
          ? true
          : Boolean(existingRow?.provider_client_token)
      if (!hasInstanceId || !hasInstanceToken || !hasClientToken) {
        return NextResponse.json(
          {
            error:
              'Informe ID da instancia, token da instancia e Client-Token da Z-API.',
          },
          { status: 400 },
        )
      }
    }

    const row = {
      provider,
      provider_mode: providerMode,
      provider_status: 'disconnected',
      provider_base_url: baseUrl,
      provider_instance_id:
        provider === 'zapi'
          ? String(body.provider_instance_id || existingRow?.provider_instance_id || '').trim()
          : null,
      provider_instance_name:
        provider === 'evolution'
          ? String(body.provider_instance_name || existingRow?.provider_instance_name || '').trim()
          : null,
      provider_api_key:
        provider === 'baileys'
          ? null
          : secretFromBody(body.provider_api_key, existingRow, 'provider_api_key'),
      provider_instance_token:
        provider === 'baileys'
          ? null
          : secretFromBody(
              body.provider_instance_token,
              existingRow,
              'provider_instance_token',
            ),
      provider_client_token:
        provider === 'baileys'
          ? null
          : secretFromBody(
              body.provider_client_token,
              existingRow,
              'provider_client_token',
            ),
      provider_phone:
        provider === 'baileys'
          ? null
          : String(body.provider_phone || existingRow?.provider_phone || '').trim() || null,
      provider_webhook_token: webhookToken,
      provider_webhook_url: webhookUrl,
      provider_qr_code: null,
      provider_qr_updated_at: null,
      provider_last_error: null,
      provider_capabilities: providerCapabilities(provider, providerMode),
      provider_updated_at: new Date().toISOString(),
      status: 'disconnected',
      connected_at: null,
      updated_at: new Date().toISOString(),
    }

    if (existingRow) {
      const { data, error } = await ctx.supabase
        .from('whatsapp_config')
        .update(row)
        .eq('id', existingRow.id as string)
        .eq('account_id', ctx.accountId)
        .select('*')
        .single()
      if (error) {
        console.error('[whatsapp/providers] update failed:', error)
        if (isMissingProviderSchema(error)) {
          return missingProviderSchemaResponse()
        }
        return NextResponse.json(
          { error: 'Nao foi possivel salvar o provedor.' },
          { status: 500 },
        )
      }
      return NextResponse.json(publicConfig(data as Record<string, unknown>))
    }

    const { data, error } = await ctx.supabase
      .from('whatsapp_config')
      .insert({
        account_id: ctx.accountId,
        user_id: ctx.userId,
        display_name: 'WhatsApp principal',
        is_primary: true,
        ...row,
      })
      .select('*')
      .single()

    if (error) {
      console.error('[whatsapp/providers] insert failed:', error)
      if (isMissingProviderSchema(error)) {
        return missingProviderSchemaResponse()
      }
      return NextResponse.json(
        { error: 'Nao foi possivel salvar o provedor.' },
        { status: 500 },
      )
    }

    return NextResponse.json(publicConfig(data as Record<string, unknown>))
  } catch (error) {
    return toErrorResponse(error)
  }
}
