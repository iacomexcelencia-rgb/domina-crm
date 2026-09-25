import { after, NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import {
  handleNormalizedInboundMessage,
  handleProviderStatusUpdate,
  type NormalizedInboundMessage,
} from '@/lib/whatsapp/inbound'
import {
  getActiveProvider,
  type WhatsAppProvider,
} from '@/lib/whatsapp/providers'
import {
  isExternalQrProvider,
  isWhatsAppProvider,
} from '@/lib/whatsapp/providers/types'

export const maxDuration = 60

type Params = { params: Promise<{ provider: string }> }

export async function POST(request: Request, { params }: Params) {
  const { provider: providerParam } = await params
  if (!isWhatsAppProvider(providerParam) || !isExternalQrProvider(providerParam)) {
    return NextResponse.json({ error: 'Unsupported provider' }, { status: 404 })
  }

  const url = new URL(request.url)
  const token = url.searchParams.get('token')
  if (!token) {
    return NextResponse.json({ error: 'Missing webhook token' }, { status: 401 })
  }

  const { data: config, error } = await supabaseAdmin()
    .from('whatsapp_config')
    .select('*')
    .eq('provider', providerParam)
    .eq('provider_webhook_token', token)
    .maybeSingle()

  if (error || !config) {
    console.warn('[whatsapp/webhook/provider] invalid token/provider')
    return NextResponse.json({ error: 'Invalid webhook token' }, { status: 401 })
  }

  const rawBody = await request.text()
  let payload: unknown
  try {
    payload = rawBody ? JSON.parse(rawBody) : {}
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 })
  }

  after(async () => {
    try {
      await processProviderWebhook(
        providerParam,
        config as Record<string, unknown>,
        payload,
      )
    } catch (error) {
      console.error('[whatsapp/webhook/provider] processing failed:', error)
    }
  })

  return NextResponse.json({ status: 'received' })
}

async function processProviderWebhook(
  provider: Exclude<WhatsAppProvider, 'meta'>,
  config: Record<string, unknown>,
  payload: unknown,
) {
  const activeProvider = getActiveProvider(config)
  if (activeProvider !== provider) return

  const statusUpdate = extractStatusUpdate(payload)
  if (statusUpdate) {
    await handleProviderStatusUpdate(statusUpdate)
  }

  const connectionStatus = extractConnectionStatus(payload)
  if (connectionStatus) {
    await supabaseAdmin()
      .from('whatsapp_config')
      .update({
        provider_status: connectionStatus,
        status: connectionStatus === 'connected' ? 'connected' : 'disconnected',
        connected_at:
          connectionStatus === 'connected' ? new Date().toISOString() : null,
        provider_updated_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      })
      .eq('id', config.id)
  }

  const messages =
    provider === 'evolution'
      ? normalizeEvolutionMessages(config, payload)
      : normalizeZapiMessages(config, payload)

  for (const message of messages) {
    await handleNormalizedInboundMessage(message)
  }
}

function normalizeEvolutionMessages(
  config: Record<string, unknown>,
  payload: unknown,
): NormalizedInboundMessage[] {
  const records = collectMessageRecords(payload)
  return records
    .map((record) => {
      const key = objectValue(record, 'key')
      const fromMe =
        booleanValue(key, 'fromMe') ||
        booleanValue(record, 'fromMe') ||
        booleanValue(record, 'from_me')
      const providerMode = config.provider_mode === 'mirror' ? 'mirror' : 'full'
      if (fromMe && providerMode !== 'mirror') return null

      const remoteJid =
        stringValue(key, 'remoteJid') ||
        stringValue(record, 'remoteJid') ||
        stringValue(record, 'sender') ||
        stringValue(record, 'from')
      const from = jidToPhone(remoteJid)
      if (!from) return null

      const messageObject = objectValue(record, 'message') || record
      const text =
        stringValue(messageObject, 'conversation') ||
        nestedString(messageObject, ['extendedTextMessage', 'text']) ||
        nestedString(messageObject, ['imageMessage', 'caption']) ||
        nestedString(messageObject, ['videoMessage', 'caption']) ||
        nestedString(messageObject, ['documentMessage', 'caption']) ||
        stringValue(record, 'text') ||
        stringValue(record, 'body')
      const type =
        String(
          stringValue(record, 'messageType') ||
            inferEvolutionType(messageObject) ||
            'text',
        ).replace(/Message$/i, '')
      const mediaUrl =
        nestedString(record, ['media', 'url']) ||
        nestedString(record, ['message', 'mediaUrl']) ||
        stringValue(record, 'mediaUrl')

      const normalized: NormalizedInboundMessage = {
        provider: 'evolution',
        providerMode,
        direction: fromMe ? 'phone_outbound' : 'customer_inbound',
        accountId: String(config.account_id),
        whatsappConfigId: String(config.id),
        configOwnerUserId: String(config.user_id),
        providerMessageId:
          stringValue(key, 'id') ||
          stringValue(record, 'messageId') ||
          stringValue(record, 'id') ||
          `evolution-${Date.now()}`,
        from,
        contactName:
          stringValue(record, 'pushName') ||
          stringValue(record, 'senderName') ||
          null,
        timestamp:
          stringValue(record, 'messageTimestamp') ||
          stringValue(record, 'timestamp') ||
          null,
        type: normalizeContentType(type),
        text,
        mediaUrl,
        raw: record,
      }
      return normalized
    })
    .filter((message): message is NormalizedInboundMessage => Boolean(message))
}

function normalizeZapiMessages(
  config: Record<string, unknown>,
  payload: unknown,
): NormalizedInboundMessage[] {
  const records = collectMessageRecords(payload)
  return records
    .map((record) => {
      const fromMe = booleanValue(record, 'fromMe') || booleanValue(record, 'from_me')
      const providerMode = config.provider_mode === 'mirror' ? 'mirror' : 'full'
      if (fromMe && providerMode !== 'mirror') return null

      const from =
        stringValue(record, 'phone') ||
        stringValue(record, 'from') ||
        stringValue(record, 'senderPhone') ||
        stringValue(record, 'participantPhone')
      if (!from) return null

      const text =
        nestedString(record, ['text', 'message']) ||
        nestedString(record, ['message', 'text']) ||
        stringValue(record, 'message') ||
        stringValue(record, 'body')
      const type = normalizeContentType(stringValue(record, 'type') || 'text')
      const mediaUrl =
        nestedString(record, ['image', 'imageUrl']) ||
        nestedString(record, ['video', 'videoUrl']) ||
        nestedString(record, ['audio', 'audioUrl']) ||
        nestedString(record, ['document', 'documentUrl']) ||
        stringValue(record, 'mediaUrl')

      const normalized: NormalizedInboundMessage = {
        provider: 'zapi',
        providerMode,
        direction: fromMe ? 'phone_outbound' : 'customer_inbound',
        accountId: String(config.account_id),
        whatsappConfigId: String(config.id),
        configOwnerUserId: String(config.user_id),
        providerMessageId:
          stringValue(record, 'messageId') ||
          stringValue(record, 'zaapId') ||
          stringValue(record, 'id') ||
          `zapi-${Date.now()}`,
        from,
        contactName:
          stringValue(record, 'senderName') ||
          stringValue(record, 'pushName') ||
          null,
        timestamp:
          stringValue(record, 'momment') ||
          stringValue(record, 'moment') ||
          stringValue(record, 'timestamp') ||
          null,
        type,
        text,
        mediaUrl,
        raw: record,
      }
      return normalized
    })
    .filter((message): message is NormalizedInboundMessage => Boolean(message))
}

function collectMessageRecords(payload: unknown): Record<string, unknown>[] {
  if (Array.isArray(payload)) {
    return payload.filter(isRecord)
  }
  if (!isRecord(payload)) return []
  const data = payload.data
  if (Array.isArray(data)) return data.filter(isRecord)
  if (isRecord(data)) return [data]
  const messages = payload.messages
  if (Array.isArray(messages)) return messages.filter(isRecord)
  if (isRecord(messages)) return [messages]
  return [payload]
}

function extractStatusUpdate(
  payload: unknown,
): { providerMessageId: string; status: string } | null {
  if (!isRecord(payload)) return null
  const status =
    stringValue(payload, 'status') ||
    nestedString(payload, ['data', 'status']) ||
    nestedString(payload, ['message', 'status'])
  const providerMessageId =
    stringValue(payload, 'messageId') ||
    stringValue(payload, 'id') ||
    nestedString(payload, ['data', 'messageId']) ||
    nestedString(payload, ['data', 'id'])
  if (!status || !providerMessageId) return null
  return { providerMessageId, status }
}

function extractConnectionStatus(payload: unknown) {
  if (!isRecord(payload)) return null
  const event = String(stringValue(payload, 'event') || '').toLowerCase()
  const state =
    nestedString(payload, ['data', 'state']) ||
    nestedString(payload, ['instance', 'state']) ||
    stringValue(payload, 'state')
  if (!event.includes('connection') && !state) return null
  const normalized = String(state || '').toLowerCase()
  if (['open', 'connected', 'online'].includes(normalized)) return 'connected'
  if (['connecting', 'pairing'].includes(normalized)) return 'connecting'
  if (['close', 'closed', 'disconnected', 'logout', 'offline'].includes(normalized)) {
    return 'disconnected'
  }
  return null
}

function normalizeContentType(type: string) {
  const normalized = type.toLowerCase()
  if (normalized.includes('image')) return 'image'
  if (normalized.includes('video')) return 'video'
  if (normalized.includes('audio')) return 'audio'
  if (normalized.includes('document') || normalized.includes('file')) return 'document'
  if (normalized.includes('location')) return 'location'
  if (normalized.includes('button') || normalized.includes('list')) return 'interactive'
  return 'text'
}

function inferEvolutionType(record: Record<string, unknown>) {
  if (objectValue(record, 'imageMessage')) return 'image'
  if (objectValue(record, 'videoMessage')) return 'video'
  if (objectValue(record, 'audioMessage')) return 'audio'
  if (objectValue(record, 'documentMessage')) return 'document'
  if (objectValue(record, 'locationMessage')) return 'location'
  if (objectValue(record, 'buttonsResponseMessage')) return 'interactive'
  if (objectValue(record, 'listResponseMessage')) return 'interactive'
  return 'text'
}

function jidToPhone(value: string | null) {
  if (!value) return null
  return value.split('@')[0].replace(/\D/g, '')
}

function nestedString(
  value: Record<string, unknown>,
  path: string[],
): string | null {
  let current: unknown = value
  for (const part of path) {
    if (!isRecord(current)) return null
    current = current[part]
  }
  return typeof current === 'string' && current.trim() ? current : null
}

function stringValue(value: unknown, key: string): string | null {
  if (!isRecord(value)) return null
  const direct = value[key]
  if (typeof direct === 'string' && direct.trim()) return direct
  if (typeof direct === 'number') return String(direct)
  return null
}

function booleanValue(value: unknown, key: string): boolean {
  if (!isRecord(value)) return false
  return value[key] === true
}

function objectValue(
  value: unknown,
  key: string,
): Record<string, unknown> | null {
  if (!isRecord(value)) return null
  const next = value[key]
  return isRecord(next) ? next : null
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}
