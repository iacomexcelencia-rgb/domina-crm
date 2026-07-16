import {
  errorMessageFromPayload,
  findFirstString,
  normalizeBaseUrl,
  normalizeQrCode,
  readJsonOrText,
  type ProviderConnectionResult,
  type ProviderRuntimeConfig,
  type ProviderSendResult,
  type ProviderTextMessageInput,
  type WhatsAppProviderStatus,
} from './types'

const DEFAULT_EVOLUTION_BASE_URL = 'https://api.evoai.app'

const EVOLUTION_WEBHOOK_EVENTS = [
  'CONNECTION_UPDATE',
  'MESSAGES_UPSERT',
  'MESSAGES_UPDATE',
  'SEND_MESSAGE',
]

function requireEvolutionConfig(config: ProviderRuntimeConfig) {
  if (!config.apiKey) {
    throw new Error('Informe a chave global da Evolution API.')
  }
  if (!config.instanceName) {
    throw new Error('Informe o nome da instancia Evolution.')
  }
}

function evolutionUrl(config: ProviderRuntimeConfig, path: string): string {
  const baseUrl = normalizeBaseUrl(config.baseUrl || DEFAULT_EVOLUTION_BASE_URL)
  return `${baseUrl}${path.startsWith('/') ? path : `/${path}`}`
}

async function evolutionRequest<T>(
  config: ProviderRuntimeConfig,
  path: string,
  init: RequestInit = {},
): Promise<T> {
  requireEvolutionConfig(config)
  const response = await fetch(evolutionUrl(config, path), {
    ...init,
    headers: {
      apikey: config.apiKey!,
      ...(init.body ? { 'Content-Type': 'application/json' } : {}),
      ...(init.headers || {}),
    },
  })
  const payload = await readJsonOrText(response)
  if (!response.ok) {
    const message = errorMessageFromPayload(payload) || response.statusText
    throw new Error(`Evolution API: ${message}`)
  }
  return payload as T
}

function extractEvolutionQr(payload: unknown): string | null {
  return normalizeQrCode(
    findFirstString(payload, ['base64', 'qrcode', 'qrCode', 'qr', 'code']),
  )
}

function mapEvolutionState(state: unknown): WhatsAppProviderStatus {
  const normalized = String(state || '').toLowerCase()
  if (['open', 'connected', 'online'].includes(normalized)) return 'connected'
  if (['connecting', 'pairing', 'loading'].includes(normalized)) {
    return 'connecting'
  }
  if (['close', 'closed', 'logout', 'disconnected', 'offline'].includes(normalized)) {
    return 'disconnected'
  }
  return normalized ? 'error' : 'not_configured'
}

export async function setEvolutionWebhook(
  config: ProviderRuntimeConfig,
): Promise<void> {
  if (!config.webhookUrl) return
  await evolutionRequest(config, `/webhook/set/${config.instanceName}`, {
    method: 'POST',
    body: JSON.stringify({
      webhook: {
        enabled: true,
        url: config.webhookUrl,
        events: EVOLUTION_WEBHOOK_EVENTS,
        base64: true,
        headers: {
          'x-domina-provider': 'evolution',
        },
      },
    }),
  })
}

export async function connectEvolution(
  config: ProviderRuntimeConfig,
): Promise<ProviderConnectionResult> {
  requireEvolutionConfig(config)

  try {
    await evolutionRequest(config, '/instance/create', {
      method: 'POST',
      body: JSON.stringify({
        instanceName: config.instanceName,
        qrcode: true,
        integration: 'WHATSAPP-BAILEYS',
        token: config.instanceToken || undefined,
        webhook: config.webhookUrl
          ? {
              enabled: true,
              url: config.webhookUrl,
              events: EVOLUTION_WEBHOOK_EVENTS,
              base64: true,
            }
          : undefined,
      }),
    })
  } catch (error) {
    // Existing instances normally fail here. Continue to /connect so the
    // admin can refresh the QR without deleting the instance.
    console.warn(
      '[evolution] create instance skipped:',
      error instanceof Error ? error.message : error,
    )
  }

  if (config.webhookUrl) {
    try {
      await setEvolutionWebhook(config)
    } catch (error) {
      console.warn(
        '[evolution] webhook setup failed:',
        error instanceof Error ? error.message : error,
      )
    }
  }

  const payload = await evolutionRequest(
    config,
    `/instance/connect/${config.instanceName}`,
  )
  const qrCode = extractEvolutionQr(payload)
  return {
    status: qrCode ? 'qr_pending' : 'connecting',
    qrCode,
    raw: payload,
  }
}

export async function getEvolutionStatus(
  config: ProviderRuntimeConfig,
): Promise<ProviderConnectionResult> {
  const payload = await evolutionRequest<Record<string, unknown>>(
    config,
    `/instance/connectionState/${config.instanceName}`,
  )
  const state =
    (payload.instance as Record<string, unknown> | undefined)?.state ??
    payload.state
  return {
    status: mapEvolutionState(state),
    raw: payload,
  }
}

export async function disconnectEvolution(
  config: ProviderRuntimeConfig,
): Promise<ProviderConnectionResult> {
  const payload = await evolutionRequest(
    config,
    `/instance/logout/${config.instanceName}`,
    { method: 'DELETE' },
  )
  return {
    status: 'disconnected',
    raw: payload,
  }
}

export async function sendEvolutionText(
  config: ProviderRuntimeConfig,
  input: ProviderTextMessageInput,
): Promise<ProviderSendResult> {
  const payload = await evolutionRequest<Record<string, unknown>>(
    config,
    `/message/sendText/${config.instanceName}`,
    {
      method: 'POST',
      body: JSON.stringify({
        number: input.to,
        textMessage: {
          text: input.text,
        },
      }),
    },
  )
  const messageId =
    findFirstString(payload, ['key.id', 'messageId', 'id']) ||
    findFirstString(payload, ['id', 'messageId']) ||
    `evolution-${Date.now()}`
  return {
    messageId,
    raw: payload,
  }
}
