import { describe, expect, it } from 'vitest'
import {
  MIRROR_WORKER_GRACE_MS,
  mirrorStatusFromRow,
} from './mirror-state'

describe('mirrorStatusFromRow', () => {
  const now = Date.parse('2026-07-22T20:00:00.000Z')

  it('returns a fresh QR when the worker is online', () => {
    const result = mirrorStatusFromRow(
      {
        provider_status: 'qr_pending',
        provider_qr_code: 'data:image/png;base64,qr',
        provider_qr_expires_at: '2026-07-22T20:00:30.000Z',
        provider_worker_heartbeat_at: '2026-07-22T19:59:55.000Z',
      },
      now,
    )

    expect(result.provider_status).toBe('qr_pending')
    expect(result.qr_code).toBe('data:image/png;base64,qr')
    expect(result.worker_online).toBe(true)
  })

  it('hides an expired QR', () => {
    const result = mirrorStatusFromRow(
      {
        provider_status: 'qr_pending',
        provider_qr_code: 'data:image/png;base64,old',
        provider_qr_expires_at: '2026-07-22T19:59:59.000Z',
        provider_worker_heartbeat_at: '2026-07-22T19:59:55.000Z',
      },
      now,
    )

    expect(result.qr_code).toBeNull()
  })

  it('reports an unavailable worker after the initial grace period', () => {
    const result = mirrorStatusFromRow(
      {
        provider_status: 'connecting',
        provider_connection_started_at: new Date(
          now - MIRROR_WORKER_GRACE_MS - 1,
        ).toISOString(),
      },
      now,
    )

    expect(result.provider_status).toBe('error')
    expect(result.last_error).toContain('temporariamente indisponível')
  })
})
