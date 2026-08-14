import { rm } from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import nextEnv from '@next/env';
import { createClient } from '@supabase/supabase-js';
import makeWASocket, {
  Browsers,
  DisconnectReason,
  fetchLatestBaileysVersion,
  useMultiFileAuthState,
  type ConnectionState,
  type WAMessage,
} from '@whiskeysockets/baileys';
import P from 'pino';
import QRCode from 'qrcode';
import {
  indexBaileysContactNames,
  resolveBaileysContactName,
} from '../../src/lib/whatsapp/baileys-contact-names.ts';
import { resolveBaileysPeerPhone } from '../../src/lib/whatsapp/baileys-identity.ts';
import {
  mirrorDisconnectRequiresPairing,
  mirrorReconnectDelayMs,
} from '../../src/lib/whatsapp/mirror-reconnect-policy.ts';

type MirrorConfig = {
  id: string;
  account_id: string;
  user_id: string;
  provider_status: string;
  provider_desired_state: 'connected' | 'disconnected';
  provider_session_generation: number | string;
  provider_session_clear_requested: boolean;
  provider_connection_started_at: string | null;
};

type MirrorSession = {
  accountId: string;
  configId: string;
  generation: number;
  socket: ReturnType<typeof makeWASocket>;
  connected: boolean;
  hadRegisteredCredentials: boolean;
  stopped: boolean;
  qrRevision: number;
  connectionStartedAtMs: number;
  connectionUpdateQueue: Promise<void>;
  credentialsSaveQueue: Promise<void>;
  connectionTimeout: ReturnType<typeof setTimeout> | null;
  qrExpiryTimeout: ReturnType<typeof setTimeout> | null;
  contactNames: Map<string, string>;
  providerAccountName: string | null;
};

type StopMode = 'restart' | 'logout';

type ReconnectState = {
  generation: number;
  attempt: number;
  nextAttemptAt: number;
};

const QR_TTL_MS = 60_000;
const CONNECTION_TIMEOUT_MS = 90_000;
const SOCKET_STOP_TIMEOUT_MS = 10_000;

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..', '..');

nextEnv.loadEnvConfig(repoRoot, process.env.NODE_ENV !== 'production');

const sessionRoot =
  process.env.MIRROR_SESSION_STORAGE_PATH ||
  path.join(repoRoot, '.mirror-sessions');
const pollMs = Number(process.env.MIRROR_POLL_INTERVAL_MS || 5000);
const appUrl =
  process.env.MIRROR_APP_URL ||
  process.env.NEXT_PUBLIC_APP_URL ||
  'http://localhost:3002';
const workerSecret = process.env.MIRROR_WORKER_SECRET;
const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

if (!supabaseUrl || !serviceRoleKey) {
  throw new Error(
    'Configure NEXT_PUBLIC_SUPABASE_URL e SUPABASE_SERVICE_ROLE_KEY para o DOMINA Mirror.'
  );
}

if (!workerSecret) {
  throw new Error('Configure MIRROR_WORKER_SECRET para proteger o worker.');
}

const supabase = createClient(supabaseUrl, serviceRoleKey);
const sessions = new Map<string, MirrorSession>();
const reconnectStates = new Map<string, ReconnectState>();
const logger = P({ level: process.env.MIRROR_LOG_LEVEL || 'info' });
let shuttingDown = false;
let latestVersionPromise: ReturnType<typeof fetchLatestBaileysVersion> | null =
  null;

function generationOf(config: MirrorConfig) {
  return Number(config.provider_session_generation || 0);
}

async function updateConfig(
  configId: string,
  generation: number,
  values: Record<string, unknown>,
  options: { touchUpdatedAt?: boolean } = {}
) {
  const payload = { ...values } as Record<string, unknown>;
  if (options.touchUpdatedAt !== false) {
    payload.provider_updated_at = new Date().toISOString();
    payload.updated_at = new Date().toISOString();
  }

  const { data, error } = await supabase
    .from('whatsapp_config')
    .update(payload)
    .eq('id', configId)
    .eq('provider_session_generation', generation)
    .select('id')
    .maybeSingle();

  if (error) {
    throw new Error(
      `Falha ao atualizar a configuracao ${configId}: ${error.message}`
    );
  }

  return Boolean(data);
}

async function fetchMirrorConfigs(): Promise<MirrorConfig[]> {
  const { data, error } = await supabase
    .from('whatsapp_config')
    .select(
      'id, account_id, user_id, provider_status, provider_desired_state, provider_session_generation, provider_session_clear_requested, provider_connection_started_at'
    )
    .eq('provider', 'baileys');

  if (error) {
    throw new Error(`Falha ao carregar configuracoes Mirror: ${error.message}`);
  }

  return (data || []) as MirrorConfig[];
}

function accountSessionPath(accountId: string) {
  const root = path.resolve(sessionRoot);
  const target = path.resolve(root, accountId);
  if (!target.startsWith(`${root}${path.sep}`)) {
    throw new Error(
      'Identificador de conta invalido para o armazenamento Mirror.'
    );
  }
  return target;
}

async function clearAuthState(accountId: string) {
  await rm(accountSessionPath(accountId), { recursive: true, force: true });
}

async function hasRegisteredAuthState(accountId: string) {
  try {
    // eslint-disable-next-line react-hooks/rules-of-hooks -- Baileys uses this name for its auth-state helper; this is not a React hook.
    const { state } = await useMultiFileAuthState(
      accountSessionPath(accountId)
    );
    return Boolean(state.creds.registered);
  } catch (error) {
    logger.warn(
      { error, accountId },
      'failed to inspect persisted Baileys credentials'
    );
    return false;
  }
}

async function getLatestBaileysVersion() {
  if (!latestVersionPromise) {
    latestVersionPromise = fetchLatestBaileysVersion().catch((error) => {
      latestVersionPromise = null;
      throw error;
    });
  }
  const { version } = await latestVersionPromise;
  return version;
}

function isCurrentSession(session: MirrorSession) {
  return !session.stopped && sessions.get(session.accountId) === session;
}

function clearReconnectState(accountId: string) {
  reconnectStates.delete(accountId);
}

function scheduleReconnect(accountId: string, generation: number) {
  const previous = reconnectStates.get(accountId);
  const previousAttempt =
    previous?.generation === generation ? previous.attempt : 0;
  const attempt = previousAttempt + 1;
  const delayMs = mirrorReconnectDelayMs(attempt);
  const nextAttemptAt = Date.now() + delayMs;
  reconnectStates.set(accountId, { generation, attempt, nextAttemptAt });
  return { attempt, delayMs, nextAttemptAt };
}

function reconnectIsDue(accountId: string, generation: number) {
  const state = reconnectStates.get(accountId);
  if (!state || state.generation !== generation) {
    clearReconnectState(accountId);
    return true;
  }
  return state.nextAttemptAt <= Date.now();
}

function cancelSessionTimers(session: MirrorSession) {
  if (session.connectionTimeout) clearTimeout(session.connectionTimeout);
  if (session.qrExpiryTimeout) clearTimeout(session.qrExpiryTimeout);
  session.connectionTimeout = null;
  session.qrExpiryTimeout = null;
}

async function withTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
  timeoutMessage: string
) {
  let timer: ReturnType<typeof setTimeout> | null = null;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(timeoutMessage)), timeoutMs);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function stopRuntimeSession(
  session: MirrorSession,
  mode: StopMode,
  clearAuth: boolean
) {
  if (session.stopped) {
    const current = sessions.get(session.accountId);
    if (clearAuth && (!current || current === session)) {
      await clearAuthState(session.accountId);
    }
    return;
  }

  session.stopped = true;
  cancelSessionTimers(session);
  if (sessions.get(session.accountId) === session) {
    sessions.delete(session.accountId);
  }

  try {
    if (mode === 'logout') {
      await withTimeout(
        session.socket.logout('DOMINA Mirror desconectado pelo usuario.'),
        SOCKET_STOP_TIMEOUT_MS,
        'Tempo limite ao encerrar socket WhatsApp.'
      );
    } else {
      await withTimeout(
        session.socket.end(new Error('DOMINA Mirror reiniciando sessao.')),
        SOCKET_STOP_TIMEOUT_MS,
        'Tempo limite ao encerrar socket WhatsApp.'
      );
    }
  } catch (error) {
    logger.warn(
      { error, accountId: session.accountId, mode },
      'socket stop did not finish cleanly'
    );
    if (mode === 'logout') {
      await session.socket.end(undefined).catch(() => undefined);
    }
  }

  if (clearAuth) await clearAuthState(session.accountId);
}

function connectionStartedAt(config: MirrorConfig) {
  const parsed = config.provider_connection_started_at
    ? Date.parse(config.provider_connection_started_at)
    : Number.NaN;
  return Number.isFinite(parsed) ? parsed : Date.now();
}

async function expireQr(session: MirrorSession, qrRevision: number) {
  if (!isCurrentSession(session) || session.qrRevision !== qrRevision) return;
  session.qrExpiryTimeout = null;
  const accepted = await updateConfig(session.configId, session.generation, {
    provider_status: 'connecting',
    provider_qr_code: null,
    provider_qr_updated_at: null,
    provider_qr_expires_at: null,
    provider_worker_heartbeat_at: new Date().toISOString(),
  });
  if (!accepted) await stopRuntimeSession(session, 'restart', false);
}

async function handleConnectionTimeout(session: MirrorSession) {
  if (!isCurrentSession(session) || session.connected) return;

  const clearPartialAuth = !session.hadRegisteredCredentials;
  await stopRuntimeSession(session, 'restart', clearPartialAuth);
  if (session.hadRegisteredCredentials) {
    const retry = scheduleReconnect(session.accountId, session.generation);
    await updateConfig(session.configId, session.generation, {
      provider_status: 'connecting',
      provider_qr_code: null,
      provider_qr_updated_at: null,
      provider_qr_expires_at: null,
      provider_connection_started_at: new Date().toISOString(),
      provider_last_error: `Conexao temporariamente indisponivel. Nova tentativa automatica em ${Math.ceil(retry.delayMs / 1000)} segundos.`,
      provider_worker_heartbeat_at: new Date().toISOString(),
      status: 'disconnected',
      connected_at: null,
    });
    return;
  }

  await updateConfig(session.configId, session.generation, {
    provider_status: 'error',
    provider_qr_code: null,
    provider_qr_updated_at: null,
    provider_qr_expires_at: null,
    provider_last_error:
      'O QR Code nao foi conectado em 90 segundos. Clique em conectar para tentar novamente.',
    provider_worker_heartbeat_at: new Date().toISOString(),
    status: 'disconnected',
    connected_at: null,
  });
}

async function startSession(config: MirrorConfig) {
  const generation = generationOf(config);
  const existing = sessions.get(config.account_id);
  if (existing?.generation === generation && isCurrentSession(existing)) return;

  const authPath = accountSessionPath(config.account_id);
  // eslint-disable-next-line react-hooks/rules-of-hooks -- Baileys uses this name for its auth-state helper; this is not a React hook.
  const authState = await useMultiFileAuthState(authPath);
  const { state, saveCreds } = authState;
  const startedAt =
    config.provider_status === 'connected' || state.creds.registered
      ? Date.now()
      : connectionStartedAt(config);
  const startedAtIso = new Date(startedAt).toISOString();

  const accepted = await updateConfig(config.id, generation, {
    provider_status: 'connecting',
    provider_connection_started_at: startedAtIso,
    provider_worker_heartbeat_at: new Date().toISOString(),
    provider_qr_code: null,
    provider_qr_updated_at: null,
    provider_qr_expires_at: null,
    provider_last_error: null,
    status: 'disconnected',
    connected_at: null,
    provider_mode: 'mirror',
  });
  if (!accepted || shuttingDown) return;

  // A leitura do QR pode gravar credenciais parciais antes do reinicio exigido
  // pelo WhatsApp. Elas so devem ser apagadas por uma desconexao explicita ou
  // por timeout, nunca durante a reconexao normal do handshake.
  let version: Awaited<ReturnType<typeof getLatestBaileysVersion>>;
  try {
    const remainingStartupMs = Math.max(
      1,
      startedAt + CONNECTION_TIMEOUT_MS - Date.now()
    );
    version = await withTimeout(
      getLatestBaileysVersion(),
      remainingStartupMs,
      'O DOMINA Mirror nao conseguiu iniciar a conexao em 90 segundos.'
    );
  } catch (error) {
    latestVersionPromise = null;
    if (!state.creds.registered) await clearAuthState(config.account_id);
    throw error;
  }

  const socket = makeWASocket({
    version,
    auth: state,
    logger: logger.child({ accountId: config.account_id }),
    printQRInTerminal: false,
    syncFullHistory: false,
    browser: Browsers.ubuntu('DOMINA Mirror'),
  });

  const session: MirrorSession = {
    accountId: config.account_id,
    configId: config.id,
    generation,
    socket,
    connected: false,
    hadRegisteredCredentials: Boolean(state.creds.registered),
    stopped: false,
    qrRevision: 0,
    connectionStartedAtMs: startedAt,
    connectionUpdateQueue: Promise.resolve(),
    credentialsSaveQueue: Promise.resolve(),
    connectionTimeout: null,
    qrExpiryTimeout: null,
    contactNames: new Map(),
    providerAccountName:
      state.creds.me?.name?.trim() ||
      state.creds.me?.verifiedName?.trim() ||
      state.creds.me?.notify?.trim() ||
      null,
  };
  sessions.set(config.account_id, session);

  const remainingConnectionMs = Math.max(
    0,
    startedAt + CONNECTION_TIMEOUT_MS - Date.now()
  );
  session.connectionTimeout = setTimeout(() => {
    void handleConnectionTimeout(session).catch((error) => {
      logger.error(
        { error, accountId: session.accountId, generation },
        'failed to handle connection timeout'
      );
    });
  }, remainingConnectionMs);

  socket.ev.on('creds.update', (credentials) => {
    if (!isCurrentSession(session)) return;
    if (credentials.registered) session.hadRegisteredCredentials = true;
    if (credentials.me) {
      session.providerAccountName =
        credentials.me.name?.trim() ||
        credentials.me.verifiedName?.trim() ||
        credentials.me.notify?.trim() ||
        session.providerAccountName;
    }
    session.credentialsSaveQueue = session.credentialsSaveQueue
      .catch((error) => {
        logger.error(
          { error, accountId: session.accountId, generation },
          'previous Baileys credential save failed'
        );
      })
      .then(() => saveCreds());
    void session.credentialsSaveQueue.catch((error) => {
      logger.error(
        { error, accountId: session.accountId, generation },
        'failed to persist Baileys credentials'
      );
    });
  });

  socket.ev.on('connection.update', (update) => {
    session.connectionUpdateQueue = session.connectionUpdateQueue
      .then(() => handleConnectionUpdate(config, session, update))
      .catch((error) => {
        logger.error(
          { error, accountId: session.accountId, generation },
          'failed to process connection update'
        );
      });
  });

  socket.ev.on('messages.upsert', ({ messages }) => {
    if (!isCurrentSession(session)) return;
    void handleMessages(config, session, messages).catch((error) => {
      logger.error(
        { error, accountId: session.accountId, generation },
        'failed to process mirrored messages'
      );
    });
  });

  socket.ev.on('messaging-history.set', ({ contacts }) => {
    if (!isCurrentSession(session)) return;
    indexBaileysContactNames(session.contactNames, contacts);
  });

  socket.ev.on('contacts.upsert', (contacts) => {
    if (!isCurrentSession(session)) return;
    indexBaileysContactNames(session.contactNames, contacts);
  });

  socket.ev.on('contacts.update', (contacts) => {
    if (!isCurrentSession(session)) return;
    indexBaileysContactNames(session.contactNames, contacts);
  });
}

async function handleConnectionUpdate(
  config: MirrorConfig,
  session: MirrorSession,
  update: Partial<ConnectionState>
) {
  if (!isCurrentSession(session)) return;

  logger.info(
    {
      accountId: config.account_id,
      generation: session.generation,
      connection: update.connection,
      hasQr: Boolean(update.qr),
      receivedPendingNotifications: update.receivedPendingNotifications,
      isNewLogin: Boolean(
        (update as Partial<ConnectionState> & { isNewLogin?: boolean })
          .isNewLogin
      ),
    },
    'connection update'
  );

  const isNewLogin = Boolean(
    (update as Partial<ConnectionState> & { isNewLogin?: boolean }).isNewLogin
  );
  if (isNewLogin) {
    session.hadRegisteredCredentials = true;
    if (session.qrExpiryTimeout) clearTimeout(session.qrExpiryTimeout);
    session.qrExpiryTimeout = null;
  }

  if (update.qr && !session.hadRegisteredCredentials) {
    session.qrRevision += 1;
    const qrRevision = session.qrRevision;
    if (session.qrExpiryTimeout) clearTimeout(session.qrExpiryTimeout);
    const qrCode = await QRCode.toDataURL(update.qr, {
      errorCorrectionLevel: 'M',
      margin: 2,
      width: 320,
    });
    if (
      !isCurrentSession(session) ||
      session.connected ||
      session.qrRevision !== qrRevision
    ) {
      return;
    }

    const now = Date.now();
    const expiresAt = new Date(now + QR_TTL_MS).toISOString();
    const accepted = await updateConfig(config.id, session.generation, {
      provider_status: 'qr_pending',
      provider_qr_code: qrCode,
      provider_qr_updated_at: new Date(now).toISOString(),
      provider_qr_expires_at: expiresAt,
      provider_worker_heartbeat_at: new Date().toISOString(),
      provider_last_error: null,
      status: 'disconnected',
      connected_at: null,
      provider_mode: 'mirror',
    });
    if (!accepted) {
      await stopRuntimeSession(session, 'restart', false);
      return;
    }

    session.qrExpiryTimeout = setTimeout(() => {
      void expireQr(session, qrRevision).catch((error) => {
        logger.error(
          {
            error,
            accountId: session.accountId,
            generation: session.generation,
          },
          'failed to expire QR code'
        );
      });
    }, QR_TTL_MS);
  }

  if (update.connection === 'open') {
    session.connected = true;
    session.hadRegisteredCredentials = true;
    clearReconnectState(session.accountId);
    session.providerAccountName =
      session.socket.user?.name?.trim() ||
      session.socket.user?.verifiedName?.trim() ||
      session.socket.user?.notify?.trim() ||
      session.providerAccountName;
    cancelSessionTimers(session);
    const connectedPhone = session.socket.user?.id
      ?.split(':')[0]
      ?.split('@')[0];
    const accepted = await updateConfig(config.id, session.generation, {
      provider_status: 'connected',
      provider_qr_code: null,
      provider_qr_updated_at: null,
      provider_qr_expires_at: null,
      provider_last_error: null,
      provider_session_clear_requested: false,
      provider_connection_started_at: null,
      provider_worker_heartbeat_at: new Date().toISOString(),
      provider_phone: connectedPhone || null,
      status: 'connected',
      connected_at: new Date().toISOString(),
      provider_mode: 'mirror',
    });
    if (!accepted) await stopRuntimeSession(session, 'restart', false);
  }

  if (update.connection === 'close') {
    const statusCode = (
      update.lastDisconnect?.error as
        { output?: { statusCode?: number } } | undefined
    )?.output?.statusCode;
    const requiresPairing = mirrorDisconnectRequiresPairing(statusCode);
    const loggedOut = statusCode === DisconnectReason.loggedOut;
    const restartRequired = statusCode === DisconnectReason.restartRequired;
    const message =
      update.lastDisconnect?.error instanceof Error
        ? update.lastDisconnect.error.message
        : 'Conexao encerrada.';

    try {
      await withTimeout(
        session.credentialsSaveQueue,
        SOCKET_STOP_TIMEOUT_MS,
        'Tempo limite ao salvar credenciais do WhatsApp.'
      );
    } catch (error) {
      logger.error(
        { error, accountId: session.accountId, generation: session.generation },
        'failed to flush Baileys credentials before reconnecting'
      );
    }

    session.stopped = true;
    cancelSessionTimers(session);
    if (sessions.get(config.account_id) === session) {
      sessions.delete(config.account_id);
    }

    if (requiresPairing) {
      clearReconnectState(config.account_id);
      await clearAuthState(config.account_id);
    }

    const reconnectStartedAt = restartRequired
      ? new Date()
      : session.connected
        ? new Date()
        : new Date(session.connectionStartedAtMs);
    logger.warn(
      {
        accountId: config.account_id,
        generation: session.generation,
        statusCode,
        loggedOut,
        requiresPairing,
        restartRequired,
        message,
      },
      'WhatsApp connection closed'
    );

    const accepted = await updateConfig(config.id, session.generation, {
      provider_status: 'connecting',
      provider_qr_code: null,
      provider_qr_updated_at: null,
      provider_qr_expires_at: null,
      provider_session_clear_requested: requiresPairing,
      provider_connection_started_at: reconnectStartedAt.toISOString(),
      provider_worker_heartbeat_at: new Date().toISOString(),
      provider_last_error: requiresPairing
        ? 'A sessao do WhatsApp perdeu a autenticacao. Preparando um novo QR Code.'
        : restartRequired
          ? null
          : `Conexao interrompida${statusCode ? ` (codigo ${statusCode})` : ''}: ${message}`,
      status: 'disconnected',
      connected_at: null,
    });

    // O WhatsApp encerra o primeiro socket com codigo 515 depois de aceitar o
    // QR. Isso faz parte do pareamento: as credenciais salvas devem ser usadas
    // imediatamente em um novo socket, sem exibir outro QR ao usuario.
    if (accepted && restartRequired && !requiresPairing && !shuttingDown) {
      await startSession({
        ...config,
        provider_status: 'connecting',
        provider_connection_started_at: reconnectStartedAt.toISOString(),
      });
    } else if (accepted && !requiresPairing && !shuttingDown) {
      const retry = scheduleReconnect(config.account_id, session.generation);
      logger.info(
        {
          accountId: config.account_id,
          generation: session.generation,
          attempt: retry.attempt,
          delayMs: retry.delayMs,
        },
        'WhatsApp reconnect scheduled'
      );
    }
  }
}

async function handleMessages(
  config: MirrorConfig,
  session: MirrorSession,
  messages: WAMessage[]
) {
  const generationIsCurrent = await updateConfig(
    config.id,
    session.generation,
    { provider_worker_heartbeat_at: new Date().toISOString() },
    { touchUpdatedAt: false }
  );
  if (!generationIsCurrent) {
    await stopRuntimeSession(session, 'restart', false);
    return;
  }

  for (const message of messages) {
    if (!isCurrentSession(session)) return;
    const normalized = await normalizeBaileysMessage(config, session, message);
    if (!normalized || !isCurrentSession(session)) continue;
    await deliverMessage(normalized);
  }
}

async function normalizeBaileysMessage(
  config: MirrorConfig,
  session: MirrorSession,
  message: WAMessage
) {
  const remoteJid = message.key.remoteJid || '';
  if (
    !remoteJid ||
    remoteJid === 'status@broadcast' ||
    remoteJid.endsWith('@g.us')
  ) {
    return null;
  }

  const peerPhone = await resolveBaileysPeerPhone(message.key, (lid) =>
    session.socket.signalRepository.lidMapping.getPNForLID(lid)
  );
  if (!peerPhone) {
    logger.warn(
      {
        remoteJid,
        remoteJidAlt: message.key.remoteJidAlt,
        messageId: message.key.id,
      },
      'skipping message because its WhatsApp LID has no phone mapping'
    );
    return null;
  }

  const messageObject = unwrapMessage(message.message);
  if (!messageObject) return null;

  const type = inferContentType(messageObject);
  const text = extractText(messageObject);
  const timestamp = Number(message.messageTimestamp || Date.now());
  const fromMe = Boolean(message.key.fromMe);
  const addressBookName = resolveBaileysContactName(
    session.contactNames,
    message.key,
    peerPhone
  );
  const contactName = fromMe
    ? addressBookName
    : message.pushName?.trim() || addressBookName;

  return {
    provider: 'baileys',
    providerMode: 'mirror',
    direction: fromMe ? 'phone_outbound' : 'customer_inbound',
    accountId: config.account_id,
    configOwnerUserId: config.user_id,
    providerMessageId: message.key.id || `baileys-${Date.now()}`,
    from: peerPhone,
    contactName,
    contactNameSource: fromMe
      ? addressBookName
        ? 'address_book'
        : null
      : message.pushName
        ? 'peer_profile'
        : addressBookName
          ? 'address_book'
          : null,
    providerAccountName:
      session.providerAccountName ||
      (fromMe ? message.pushName?.trim() || null : null),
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
  };
}

function unwrapMessage(message: WAMessage['message']) {
  if (!message) return null;
  const record = message as Record<string, unknown>;
  const ephemeral = record.ephemeralMessage as
    { message?: WAMessage['message'] } | undefined;
  if (ephemeral?.message) return unwrapMessage(ephemeral.message);
  const viewOnce = record.viewOnceMessage as
    { message?: WAMessage['message'] } | undefined;
  if (viewOnce?.message) return unwrapMessage(viewOnce.message);
  return record;
}

function extractText(message: Record<string, unknown>) {
  const extended = message.extendedTextMessage as { text?: string } | undefined;
  const image = message.imageMessage as { caption?: string } | undefined;
  const video = message.videoMessage as { caption?: string } | undefined;
  const document = message.documentMessage as { caption?: string } | undefined;
  return (
    (typeof message.conversation === 'string' ? message.conversation : null) ||
    extended?.text ||
    image?.caption ||
    video?.caption ||
    document?.caption ||
    null
  );
}

function inferContentType(message: Record<string, unknown>) {
  if (message.imageMessage) return 'image';
  if (message.videoMessage) return 'video';
  if (message.audioMessage) return 'audio';
  if (message.documentMessage) return 'document';
  if (message.locationMessage) return 'location';
  return 'text';
}

async function deliverMessage(message: unknown) {
  const response = await fetch(
    `${appUrl.replace(/\/+$/, '')}/api/whatsapp/mirror/events`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-mirror-worker-secret': workerSecret!,
      },
      body: JSON.stringify({ message }),
    }
  );

  if (!response.ok) {
    const text = await response.text().catch(() => '');
    logger.error(
      { status: response.status, text },
      'failed to deliver message'
    );
  }
}

async function reconcileSessions() {
  const configs = await fetchMirrorConfigs();
  const configuredAccountIds = new Set(
    configs.map((config) => config.account_id)
  );

  for (const [accountId, session] of sessions) {
    if (!configuredAccountIds.has(accountId)) {
      await stopRuntimeSession(session, 'restart', false);
    }
  }

  await Promise.all(configs.map((config) => reconcileConfig(config)));
}

async function reconcileConfig(config: MirrorConfig) {
  const generation = generationOf(config);
  let session = sessions.get(config.account_id);

  const heartbeatAccepted = await updateConfig(
    config.id,
    generation,
    { provider_worker_heartbeat_at: new Date().toISOString() },
    { touchUpdatedAt: false }
  );
  if (!heartbeatAccepted) {
    if (session) await stopRuntimeSession(session, 'restart', false);
    return;
  }

  const generationChanged = session && session.generation !== generation;
  const requiresClear = Boolean(config.provider_session_clear_requested);

  if (session && (generationChanged || requiresClear)) {
    await stopRuntimeSession(
      session,
      requiresClear ? 'logout' : 'restart',
      requiresClear
    );
    session = undefined;
  }

  if (config.provider_desired_state === 'disconnected') {
    clearReconnectState(config.account_id);
    if (session) {
      await stopRuntimeSession(
        session,
        requiresClear ? 'logout' : 'restart',
        requiresClear
      );
    } else if (requiresClear) {
      await clearAuthState(config.account_id);
    }

    await updateConfig(config.id, generation, {
      provider_status: 'disconnected',
      provider_session_clear_requested: false,
      provider_connection_started_at: null,
      provider_qr_code: null,
      provider_qr_updated_at: null,
      provider_qr_expires_at: null,
      provider_last_error: null,
      provider_worker_heartbeat_at: new Date().toISOString(),
      status: 'disconnected',
      connected_at: null,
    });
    return;
  }

  if (session && session.generation === generation) return;

  if (!reconnectIsDue(config.account_id, generation)) return;

  if (
    config.provider_status === 'error' &&
    !requiresClear &&
    !(await hasRegisteredAuthState(config.account_id))
  ) {
    return;
  }

  if (requiresClear) {
    await clearAuthState(config.account_id);
    const accepted = await updateConfig(config.id, generation, {
      provider_session_clear_requested: false,
      provider_worker_heartbeat_at: new Date().toISOString(),
    });
    if (!accepted) return;
    config.provider_session_clear_requested = false;
  }

  try {
    await startSession(config);
  } catch (error) {
    logger.error(
      { error, accountId: config.account_id, generation },
      'failed to start session'
    );
    const retry = scheduleReconnect(config.account_id, generation);
    await updateConfig(config.id, generation, {
      provider_status: 'connecting',
      provider_qr_code: null,
      provider_qr_updated_at: null,
      provider_qr_expires_at: null,
      provider_last_error: `${error instanceof Error ? error.message : 'Falha ao iniciar sessao.'} Nova tentativa automatica em ${Math.ceil(retry.delayMs / 1000)} segundos.`,
      provider_worker_heartbeat_at: new Date().toISOString(),
      status: 'disconnected',
      connected_at: null,
    });
  }
}

async function main() {
  logger.info({ sessionRoot, appUrl, pollMs }, 'DOMINA Mirror worker started');
  while (!shuttingDown) {
    try {
      await reconcileSessions();
    } catch (error) {
      logger.error({ error }, 'session reconciliation failed');
    }
    if (!shuttingDown) {
      await new Promise((resolve) => setTimeout(resolve, pollMs));
    }
  }
}

async function shutdown(signal: string) {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info({ signal }, 'stopping DOMINA Mirror worker');
  await Promise.all(
    [...sessions.values()].map((session) =>
      stopRuntimeSession(session, 'restart', false)
    )
  );
  logger.info('DOMINA Mirror worker stopped with credentials preserved');
  process.exit(0);
}

process.on('SIGINT', () => {
  void shutdown('SIGINT').catch((error) => {
    logger.error({ error }, 'failed to stop worker cleanly');
    process.exit(1);
  });
});

process.on('SIGTERM', () => {
  void shutdown('SIGTERM').catch((error) => {
    logger.error({ error }, 'failed to stop worker cleanly');
    process.exit(1);
  });
});

void main().catch((error) => {
  logger.fatal({ error }, 'DOMINA Mirror worker failed');
  for (const session of sessions.values()) {
    session.stopped = true;
    cancelSessionTimers(session);
  }
  process.exit(1);
});
