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
} from './types'

const DEFAULT_ZAPI_BASE_URL = 'https://api.z-api.io'

function requireZapiConfig(config: ProviderRuntimeConfig) {
  if (!config.instanceId) {
    throw new Error('Informe o ID da instancia Z-API.')
  }
  if (!config.instanceToken) {
    throw new Error('Informe o token da instancia Z-API.')
  }
  if (!config.clientToken) {
    throw new Error('Informe o Client-Token da Z-API.')
  }
}

function zapiUrl(config: ProviderRuntimeConfig, path: string): string {
  requireZapiConfig(config)
  const baseUrl = normalizeBaseUrl(config.baseUrl || DEFAULT_ZAPI_BASE_URL)
  return `${baseUrl}/instances/${config.instanceId}/token/${config.instanceToken}${path}`
}

async function zapiRequest<T>(
  config: ProviderRuntimeConfig,
  path: string,
  init: RequestInit = {},
): Promise<T> {
  const response = await fetch(zapiUrl(config, path), {
    ...init,
    headers: {
      'Client-Token': config.clientToken!,
      ...(init.body ? { 'Content-Type': 'application/json' } : {}),
      ...(init.headers || {}),
    },
  })

  const contentType = response.headers.get('content-type') || ''
  if (contentType.startsWith('image/')) {
    const buffer = Buffer.from(await response.arrayBuffer())
    const image = `data:${contentType};base64,${buffer.toString('base64')}`
    if (!response.ok) throw new Error(`Z-API: ${response.statusText}`)
    return { image } as T
  }

  const payload = await readJsonOrText(response)
  if (!response.ok) {
    const message = errorMessageFromPayload(payload) || response.statusText
    throw new Error(`Z-API: ${message}`)
  }
  return payload as T
}

function extractZapiQr(payload: unknown): string | null {
  return normalizeQrCode(
    findFirstString(payload, [
      'image',
      'value',
      'base64',
      'qrCode',
      'qrcode',
      'qr',
    ]),
  )
}

export async function setZapiWebhook(
  config: ProviderRuntimeConfig,
): Promise<void> {
  if (!config.webhookUrl) return
  await zapiRequest(config, '/update-webhook-received', {
    method: 'PUT',
    body: JSON.stringify({ value: config.webhookUrl }),
  })
}

export async function connectZapi(
  config: ProviderRuntimeConfig,
): Promise<ProviderConnectionResult> {
  if (config.webhookUrl) {
    try {
      await setZapiWebhook(config)
    } catch (error) {
      console.warn(
        '[zapi] webhook setup failed:',
        error instanceof Error ? error.message : error,
      )
    }
  }

  const payload = await zapiRequest(config, '/qr-code/image')
  const qrCode = extractZapiQr(payload)
  return {
    status: qrCode ? 'qr_pending' : 'connecting',
    qrCode,
    raw: payload,
  }
}

export async function getZapiStatus(
  config: ProviderRuntimeConfig,
): Promise<ProviderConnectionResult> {
  const payload = await zapiRequest<Record<string, unknown>>(config, '/status')
  const connected = payload.connected === true
  const error = payload.error === true
  return {
    status: connected ? 'connected' : error ? 'error' : 'disconnected',
    raw: payload,
  }
}

export async function disconnectZapi(
  config: ProviderRuntimeConfig,
): Promise<ProviderConnectionResult> {
  const payload = await zapiRequest(config, '/disconnect', { method: 'GET' })
  return {
    status: 'disconnected',
    raw: payload,
  }
}

export async function sendZapiText(
  config: ProviderRuntimeConfig,
  input: ProviderTextMessageInput,
): Promise<ProviderSendResult> {
  const payload = await zapiRequest<Record<string, unknown>>(
    config,
    '/send-text',
    {
      method: 'POST',
      body: JSON.stringify({
        phone: input.to,
        message: input.text,
      }),
    },
  )
  return {
    messageId:
      findFirstString(payload, ['messageId', 'zaapId', 'id']) ||
      `zapi-${Date.now()}`,
    raw: payload,
  }
}
