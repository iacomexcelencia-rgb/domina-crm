import { decrypt } from '@/lib/whatsapp/encryption'
import {
  connectEvolution,
  disconnectEvolution,
  getEvolutionStatus,
  sendEvolutionText,
} from './evolution'
import {
  connectBaileys,
  disconnectBaileys,
  getBaileysStatus,
  sendBaileysText,
} from './baileys'
import {
  connectZapi,
  disconnectZapi,
  getZapiStatus,
  sendZapiText,
} from './zapi'
import {
  isExternalQrProvider,
  normalizeBaseUrl,
  type ProviderConnectionResult,
  type ProviderRuntimeConfig,
  type ProviderSendResult,
  type ProviderTextMessageInput,
  type WhatsAppProvider,
  type WhatsAppProviderMode,
} from './types'

export type {
  ProviderConnectionResult,
  ProviderRuntimeConfig,
  ProviderSendResult,
  ProviderTextMessageInput,
  WhatsAppProvider,
  WhatsAppProviderMode,
  WhatsAppProviderStatus,
} from './types'

export function providerCapabilities(
  provider: WhatsAppProvider,
  mode: WhatsAppProviderMode = provider === 'baileys' ? 'mirror' : 'full',
) {
  if (provider === 'meta') {
    return {
      official_templates: true,
      broadcasts: true,
      qr_connection: false,
      mirror_only: false,
      can_send: mode !== 'mirror',
    }
  }

  if (provider === 'baileys') {
    return {
      official_templates: false,
      broadcasts: false,
      qr_connection: true,
      mirror_only: true,
      can_send: false,
    }
  }

  return {
    official_templates: false,
    broadcasts: false,
    qr_connection: true,
    mirror_only: mode === 'mirror',
    can_send: mode !== 'mirror',
  }
}

export function providerLabel(provider: WhatsAppProvider): string {
  if (provider === 'meta') return 'API oficial Meta'
  if (provider === 'evolution') return 'Evolution API'
  if (provider === 'baileys') return 'DOMINA Mirror'
  return 'Z-API'
}

function decryptNullable(value: unknown): string | null {
  if (typeof value !== 'string' || !value) return null
  return decrypt(value)
}

export function getActiveProvider(row: Record<string, unknown>): WhatsAppProvider {
  const provider = row.provider
  if (provider === 'baileys') return provider
  if (provider === 'evolution' || provider === 'zapi') return provider
  return 'meta'
}

export function getProviderMode(
  row: Record<string, unknown>,
): WhatsAppProviderMode {
  const provider = getActiveProvider(row)
  if (provider === 'baileys') return 'mirror'
  return row.provider_mode === 'mirror' ? 'mirror' : 'full'
}

export function isProviderReadOnly(row: Record<string, unknown>): boolean {
  return getProviderMode(row) === 'mirror'
}

export function toRuntimeProviderConfig(
  row: Record<string, unknown>,
): ProviderRuntimeConfig {
  const provider = getActiveProvider(row)
  if (!isExternalQrProvider(provider)) {
    throw new Error('A API oficial da Meta nao usa conexao por QR Code.')
  }

  return {
    provider,
    baseUrl: normalizeBaseUrl(
      String(
        row.provider_base_url ||
          (provider === 'evolution'
            ? 'https://api.evoai.app'
            : 'https://api.z-api.io'),
      ),
    ),
    instanceId:
      typeof row.provider_instance_id === 'string'
        ? row.provider_instance_id
        : null,
    instanceName:
      typeof row.provider_instance_name === 'string'
        ? row.provider_instance_name
        : null,
    apiKey: decryptNullable(row.provider_api_key),
    instanceToken: decryptNullable(row.provider_instance_token),
    clientToken: decryptNullable(row.provider_client_token),
    webhookUrl:
      typeof row.provider_webhook_url === 'string'
        ? row.provider_webhook_url
        : null,
  }
}

export async function connectQrProvider(
  row: Record<string, unknown>,
): Promise<ProviderConnectionResult> {
  const provider = getActiveProvider(row)
  if (provider === 'baileys') return connectBaileys(row)
  const config = toRuntimeProviderConfig(row)
  if (config.provider === 'evolution') return connectEvolution(config)
  return connectZapi(config)
}

export async function getQrProviderStatus(
  row: Record<string, unknown>,
): Promise<ProviderConnectionResult> {
  const provider = getActiveProvider(row)
  if (provider === 'baileys') return getBaileysStatus(row)
  const config = toRuntimeProviderConfig(row)
  if (config.provider === 'evolution') return getEvolutionStatus(config)
  return getZapiStatus(config)
}

export async function disconnectQrProvider(
  row: Record<string, unknown>,
): Promise<ProviderConnectionResult> {
  const provider = getActiveProvider(row)
  if (provider === 'baileys') return disconnectBaileys()
  const config = toRuntimeProviderConfig(row)
  if (config.provider === 'evolution') return disconnectEvolution(config)
  return disconnectZapi(config)
}

export async function sendQrProviderText(
  row: Record<string, unknown>,
  input: ProviderTextMessageInput,
): Promise<ProviderSendResult> {
  if (isProviderReadOnly(row)) {
    throw new Error('Esta conexao esta em modo espelhamento. O envio pelo CRM esta desativado.')
  }
  const provider = getActiveProvider(row)
  if (provider === 'baileys') return sendBaileysText()
  const config = toRuntimeProviderConfig(row)
  if (config.provider === 'evolution') return sendEvolutionText(config, input)
  return sendZapiText(config, input)
}
