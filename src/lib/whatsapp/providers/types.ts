export const WHATSAPP_PROVIDERS = ['meta', 'evolution', 'zapi', 'baileys'] as const

export type WhatsAppProvider = (typeof WHATSAPP_PROVIDERS)[number]
export type WhatsAppProviderMode = 'full' | 'mirror'
export type QrWhatsAppProvider = Exclude<WhatsAppProvider, 'meta'>
export type ExternalQrWhatsAppProvider = Exclude<QrWhatsAppProvider, 'baileys'>

export type WhatsAppProviderStatus =
  | 'not_configured'
  | 'disconnected'
  | 'connecting'
  | 'qr_pending'
  | 'connected'
  | 'error'

export interface ProviderRuntimeConfig {
  provider: ExternalQrWhatsAppProvider
  baseUrl: string
  instanceId?: string | null
  instanceName?: string | null
  apiKey?: string | null
  instanceToken?: string | null
  clientToken?: string | null
  webhookUrl?: string | null
}

export interface ProviderConnectionResult {
  status: WhatsAppProviderStatus
  qrCode?: string | null
  message?: string | null
  raw?: unknown
}

export interface ProviderSendResult {
  messageId: string
  raw?: unknown
}

export interface ProviderTextMessageInput {
  to: string
  text: string
}

export function isWhatsAppProvider(value: unknown): value is WhatsAppProvider {
  return (
    typeof value === 'string' &&
    (WHATSAPP_PROVIDERS as readonly string[]).includes(value)
  )
}

export function isQrProvider(
  provider: WhatsAppProvider,
): provider is QrWhatsAppProvider {
  return provider === 'evolution' || provider === 'zapi' || provider === 'baileys'
}

export function isExternalQrProvider(
  provider: WhatsAppProvider,
): provider is ExternalQrWhatsAppProvider {
  return provider === 'evolution' || provider === 'zapi'
}

export function normalizeBaseUrl(baseUrl: string): string {
  return baseUrl.trim().replace(/\/+$/, '')
}

export function normalizeQrCode(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  if (!trimmed) return null
  if (trimmed.startsWith('data:image/')) return trimmed
  if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) {
    return trimmed
  }
  return `data:image/png;base64,${trimmed}`
}

export function findFirstString(
  input: unknown,
  keys: string[],
): string | null {
  if (!input || typeof input !== 'object') return null
  const record = input as Record<string, unknown>
  for (const key of keys) {
    const value = record[key]
    if (typeof value === 'string' && value.trim()) return value
  }
  for (const value of Object.values(record)) {
    if (value && typeof value === 'object') {
      const nested = findFirstString(value, keys)
      if (nested) return nested
    }
  }
  return null
}

export async function readJsonOrText(response: Response): Promise<unknown> {
  const text = await response.text()
  if (!text) return null
  try {
    return JSON.parse(text)
  } catch {
    return text
  }
}

export function errorMessageFromPayload(payload: unknown): string | null {
  if (!payload) return null
  if (typeof payload === 'string') return payload
  if (typeof payload !== 'object') return null
  const record = payload as Record<string, unknown>
  const direct = findFirstString(record, [
    'message',
    'error',
    'detail',
    'description',
  ])
  return direct
}
