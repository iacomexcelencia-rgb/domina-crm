import path from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import nextEnv from '@next/env'
import { createClient } from '@supabase/supabase-js'
import makeWASocket, {
  DisconnectReason,
  fetchLatestBaileysVersion,
  useMultiFileAuthState,
  type WAMessage,
} from '@whiskeysockets/baileys'
import P from 'pino'
import QRCode from 'qrcode'
import { resolveBaileysPeerPhone } from '../../src/lib/whatsapp/baileys-identity'

type MirrorConfig = {
  id: string
  account_id: string
  user_id: string
  provider_status: string
}

type MirrorSession = {
  accountId: string
  configId: string
  socket: ReturnType<typeof makeWASocket>
  reconnecting: boolean
}

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const repoRoot = path.resolve(__dirname, '..', '..')

nextEnv.loadEnvConfig(repoRoot, process.env.NODE_ENV !== 'production')

const sessionRoot =
  process.env.MIRROR_SESSION_STORAGE_PATH ||
  path.join(repoRoot, '.mirror-sessions')
const pollMs = Number(process.env.MIRROR_POLL_INTERVAL_MS || 5000)
const appUrl =
  process.env.MIRROR_APP_URL ||
  process.env.NEXT_PUBLIC_APP_URL ||
  'http://localhost:3002'
const workerSecret = process.env.MIRROR_WORKER_SECRET
const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL
const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY

if (!supabaseUrl || !serviceRoleKey) {
  throw new Error(
    'Configure NEXT_PUBLIC_SUPABASE_URL e SUPABASE_SERVICE_ROLE_KEY para o DOMINA Mirror.',
  )
}

if (!workerSecret) {
  throw new Error('Configure MIRROR_WORKER_SECRET para proteger o worker.')
}

const supabase = createClient(supabaseUrl, serviceRoleKey)
const sessions = new Map<string, MirrorSession>()
const logger = P({ level: process.env.MIRROR_LOG_LEVEL || 'info' })

function statusAllowsSession(status: string) {
  return status === 'connecting' || status === 'qr_pending' || status === 'connected'
}

async function updateConfig(
  configId: string,
  values: Record<string, unknown>,
) {
  const { error } = await supabase
    .from('whatsapp_config')
    .update({
      ...values,
      provider_updated_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    })
    .eq('id', configId)

  if (error) {
    logger.error({ error: error.message, configId }, 'failed to update config')
  }
}

async function fetchMirrorConfigs(): Promise<MirrorConfig[]> {
  const { data, error } = await supabase
    .from('whatsapp_config')
    .select('id, account_id, user_id, provider_status')
    .eq('provider', 'baileys')

  if (error) {
    logger.error({ error: error.message }, 'failed to load mirror configs')
    return []
  }

  return (data || []) as MirrorConfig[]
}

async function startSession(config: MirrorConfig) {
  if (sessions.has(config.account_id)) return

  const accountSessionPath = path.join(sessionRoot, config.account_id)
  // eslint-disable-next-line react-hooks/rules-of-hooks -- Baileys uses this name for its auth-state helper; this is not a React hook.
  const { state, saveCreds } = await useMultiFileAuthState(accountSessionPath)
  const { version } = await fetchLatestBaileysVersion()

  const socket = makeWASocket({
    version,
    auth: state,
    logger: logger.child({ accountId: config.account_id }),
    printQRInTerminal: false,
    syncFullHistory: false,
    browser: ['DOMINA Mirror', 'Chrome', '1.0.0'],
  })

  const session: MirrorSession = {
    accountId: config.account_id,
    configId: config.id,
    socket,
    reconnecting: false,
  }
  sessions.set(config.account_id, session)

  socket.ev.on('creds.update', saveCreds)

  socket.ev.on('connection.update', async (update) => {
    logger.info(
      {
        accountId: config.account_id,
        connection: update.connection,
        hasQr: Boolean(update.qr),
        receivedPendingNotifications: update.receivedPendingNotifications,
      },
      'connection update',
    )

    if (update.qr) {
      const qrCode = await QRCode.toDataURL(update.qr, {
        errorCorrectionLevel: 'M',
        margin: 2,
        width: 320,
      })
      await updateConfig(config.id, {
        provider_status: 'qr_pending',
        provider_qr_code: qrCode,
        provider_qr_updated_at: new Date().toISOString(),
        provider_last_error: null,
        status: 'disconnected',
        connected_at: null,
        provider_mode: 'mirror',
      })
    }

    if (update.connection === 'open') {
      await updateConfig(config.id, {
        provider_status: 'connected',
        provider_qr_code: null,
        provider_qr_updated_at: null,
        provider_last_error: null,
        status: 'connected',
        connected_at: new Date().toISOString(),
        provider_mode: 'mirror',
      })
    }

    if (update.connection === 'close') {
      const statusCode = (
        update.lastDisconnect?.error as { output?: { statusCode?: number } } | undefined
      )?.output?.statusCode
      const loggedOut = statusCode === DisconnectReason.loggedOut
      const message =
        update.lastDisconnect?.error instanceof Error
          ? update.lastDisconnect.error.message
          : 'Conexao encerrada.'

      sessions.delete(config.account_id)
      await updateConfig(config.id, {
        provider_status: loggedOut ? 'disconnected' : 'connecting',
        provider_last_error: loggedOut ? null : message,
        status: 'disconnected',
        connected_at: null,
      })

      if (!loggedOut && !session.reconnecting) {
        session.reconnecting = true
        setTimeout(() => {
          void startSession(config).catch((error) => {
            logger.error({ error }, 'failed to restart mirror session')
          })
        }, 3000)
      }
    }
  })

  socket.ev.on('messages.upsert', async ({ messages }) => {
    for (const message of messages) {
      const normalized = await normalizeBaileysMessage(config, socket, message)
      if (!normalized) continue
      await deliverMessage(normalized)
    }
  })
}

async function stopSession(accountId: string) {
  const session = sessions.get(accountId)
  if (!session) return
  sessions.delete(accountId)
  try {
    await session.socket.logout()
  } catch {
    session.socket.end(undefined)
  }
}

async function normalizeBaileysMessage(
  config: MirrorConfig,
  socket: ReturnType<typeof makeWASocket>,
  message: WAMessage,
) {
  const remoteJid = message.key.remoteJid || ''
  if (!remoteJid || remoteJid === 'status@broadcast' || remoteJid.endsWith('@g.us')) {
    return null
  }

  const peerPhone = await resolveBaileysPeerPhone(
    message.key,
    (lid) => socket.signalRepository.lidMapping.getPNForLID(lid),
  )
  if (!peerPhone) {
    logger.warn(
      {
        remoteJid,
        remoteJidAlt: message.key.remoteJidAlt,
        messageId: message.key.id,
      },
      'skipping message because its WhatsApp LID has no phone mapping',
    )
    return null
  }

  const messageObject = unwrapMessage(message.message)
  if (!messageObject) return null

  const type = inferContentType(messageObject)
  const text = extractText(messageObject)
  const timestamp = Number(message.messageTimestamp || Date.now())
  const fromMe = Boolean(message.key.fromMe)

  return {
    provider: 'baileys',
    providerMode: 'mirror',
    direction: fromMe ? 'phone_outbound' : 'customer_inbound',
    accountId: config.account_id,
    configOwnerUserId: config.user_id,
    providerMessageId: message.key.id || `baileys-${Date.now()}`,
    from: peerPhone,
    contactName: message.pushName || peerPhone,
    timestamp,
    type,
    text,
    mediaUrl: null,
    raw: {
      key: message.key,
      pushName: message.pushName,
      messageTimestamp: message.messageTimestamp,
      message,
    },
  }
}

function unwrapMessage(message: WAMessage['message']) {
  if (!message) return null
  const record = message as Record<string, unknown>
  const ephemeral = record.ephemeralMessage as
    | { message?: WAMessage['message'] }
    | undefined
  if (ephemeral?.message) return unwrapMessage(ephemeral.message)
  const viewOnce = record.viewOnceMessage as
    | { message?: WAMessage['message'] }
    | undefined
  if (viewOnce?.message) return unwrapMessage(viewOnce.message)
  return record
}

function extractText(message: Record<string, unknown>) {
  const extended = message.extendedTextMessage as { text?: string } | undefined
  const image = message.imageMessage as { caption?: string } | undefined
  const video = message.videoMessage as { caption?: string } | undefined
  const document = message.documentMessage as { caption?: string } | undefined
  return (
    (typeof message.conversation === 'string' ? message.conversation : null) ||
    extended?.text ||
    image?.caption ||
    video?.caption ||
    document?.caption ||
    null
  )
}

function inferContentType(message: Record<string, unknown>) {
  if (message.imageMessage) return 'image'
  if (message.videoMessage) return 'video'
  if (message.audioMessage) return 'audio'
  if (message.documentMessage) return 'document'
  if (message.locationMessage) return 'location'
  return 'text'
}

async function deliverMessage(message: unknown) {
  const response = await fetch(`${appUrl.replace(/\/+$/, '')}/api/whatsapp/mirror/events`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-mirror-worker-secret': workerSecret!,
    },
    body: JSON.stringify({ message }),
  })

  if (!response.ok) {
    const text = await response.text().catch(() => '')
    logger.error({ status: response.status, text }, 'failed to deliver message')
  }
}

async function reconcileSessions() {
  const configs = await fetchMirrorConfigs()
  const activeAccountIds = new Set(configs.map((config) => config.account_id))

  for (const [accountId] of sessions) {
    if (!activeAccountIds.has(accountId)) {
      await stopSession(accountId)
    }
  }

  for (const config of configs) {
    if (statusAllowsSession(config.provider_status)) {
      await startSession(config).catch(async (error) => {
        logger.error({ error, accountId: config.account_id }, 'failed to start session')
        await updateConfig(config.id, {
          provider_status: 'error',
          provider_last_error:
            error instanceof Error ? error.message : 'Falha ao iniciar sessao.',
          status: 'disconnected',
          connected_at: null,
        })
      })
    } else {
      await stopSession(config.account_id)
    }
  }
}

async function main() {
  logger.info({ sessionRoot, appUrl, pollMs }, 'DOMINA Mirror worker started')
  await reconcileSessions()
  setInterval(() => {
    void reconcileSessions().catch((error) => {
      logger.error({ error }, 'session reconciliation failed')
    })
  }, pollMs)
}

process.on('SIGINT', () => {
  logger.info('stopping DOMINA Mirror worker')
  for (const accountId of sessions.keys()) {
    void stopSession(accountId)
  }
  process.exit(0)
})

void main()
