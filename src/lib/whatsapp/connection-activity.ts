type MirrorConnectionActivity = {
  provider_desired_state: string | null
  provider_status: string | null
  provider_updated_at: string | null
  provider_worker_heartbeat_at: string | null
}

const WORKER_HEARTBEAT_GRACE_MS = 120_000

function timestamp(value: string | null): number | null {
  if (!value) return null
  const parsed = Date.parse(value)
  return Number.isFinite(parsed) ? parsed : null
}

/**
 * A status row can be left at `error` after a QR timeout even while its
 * existing Mirror socket continues to exchange messages. New traffic on that
 * same channel is stronger evidence than the older status transition, but an
 * explicit disconnect or a stale worker heartbeat must still win.
 */
export function mirrorTrafficOverridesStaleStatus(
  connection: MirrorConnectionActivity,
  latestMessageAt: string | null,
  now = Date.now(),
): boolean {
  if (connection.provider_desired_state !== 'connected') return false
  if (connection.provider_status === 'connected') return false

  const statusAt = timestamp(connection.provider_updated_at)
  const messageAt = timestamp(latestMessageAt)
  const heartbeatAt = timestamp(connection.provider_worker_heartbeat_at)
  return (
    statusAt !== null &&
    messageAt !== null &&
    heartbeatAt !== null &&
    messageAt > statusAt &&
    heartbeatAt <= now &&
    now - heartbeatAt < WORKER_HEARTBEAT_GRACE_MS
  )
}
