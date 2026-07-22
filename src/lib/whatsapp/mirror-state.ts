export const MIRROR_QR_TTL_MS = 60_000
export const MIRROR_CONNECT_TIMEOUT_MS = 90_000
export const MIRROR_WORKER_STALE_MS = 20_000
export const MIRROR_WORKER_GRACE_MS = 15_000

export type MirrorProviderStatus =
  | 'not_configured'
  | 'disconnected'
  | 'connecting'
  | 'qr_pending'
  | 'connected'
  | 'error'

function dateMs(value: unknown): number | null {
  if (typeof value !== 'string' || !value) return null
  const parsed = Date.parse(value)
  return Number.isFinite(parsed) ? parsed : null
}

export function isMirrorWorkerOnline(
  heartbeat: unknown,
  now = Date.now(),
): boolean {
  const heartbeatMs = dateMs(heartbeat)
  return heartbeatMs !== null && now - heartbeatMs <= MIRROR_WORKER_STALE_MS
}

export function isMirrorQrFresh(expiresAt: unknown, now = Date.now()): boolean {
  const expiresMs = dateMs(expiresAt)
  return expiresMs !== null && expiresMs > now
}

export function mirrorStatusFromRow(
  row: Record<string, unknown>,
  now = Date.now(),
) {
  const rawStatus = row.provider_status
  let providerStatus: MirrorProviderStatus =
    rawStatus === 'not_configured' ||
    rawStatus === 'disconnected' ||
    rawStatus === 'connecting' ||
    rawStatus === 'qr_pending' ||
    rawStatus === 'connected' ||
    rawStatus === 'error'
      ? rawStatus
      : 'disconnected'

  const workerOnline = isMirrorWorkerOnline(
    row.provider_worker_heartbeat_at,
    now,
  )
  const startedAtMs = dateMs(row.provider_connection_started_at)
  const insideWorkerGrace =
    startedAtMs !== null && now - startedAtMs <= MIRROR_WORKER_GRACE_MS
  const qrFresh = isMirrorQrFresh(row.provider_qr_expires_at, now)
  const qrCode =
    qrFresh && typeof row.provider_qr_code === 'string'
      ? row.provider_qr_code
      : null

  let lastError =
    typeof row.provider_last_error === 'string'
      ? row.provider_last_error
      : null

  if (
    (providerStatus === 'connecting' || providerStatus === 'qr_pending') &&
    !workerOnline &&
    !insideWorkerGrace
  ) {
    providerStatus = 'error'
    lastError =
      'O serviço DOMINA Mirror está temporariamente indisponível. Tente novamente em instantes.'
  }

  return {
    configured: true,
    provider: 'baileys' as const,
    provider_mode: 'mirror' as const,
    provider_status: providerStatus,
    qr_code: qrCode,
    qr_updated_at:
      typeof row.provider_qr_updated_at === 'string'
        ? row.provider_qr_updated_at
        : null,
    qr_expires_at:
      typeof row.provider_qr_expires_at === 'string'
        ? row.provider_qr_expires_at
        : null,
    phone:
      typeof row.provider_phone === 'string' ? row.provider_phone : null,
    last_error: lastError,
    worker_online: workerOnline,
    worker_heartbeat_at:
      typeof row.provider_worker_heartbeat_at === 'string'
        ? row.provider_worker_heartbeat_at
        : null,
    connection_started_at:
      typeof row.provider_connection_started_at === 'string'
        ? row.provider_connection_started_at
        : null,
    session_generation:
      typeof row.provider_session_generation === 'number'
        ? row.provider_session_generation
        : Number(row.provider_session_generation || 0),
  }
}
