import { describe, expect, it } from 'vitest'
import { mirrorTrafficOverridesStaleStatus } from './connection-activity'

const now = Date.parse('2026-10-20T15:55:00.000Z')
const staleStatus = {
  provider_desired_state: 'connected',
  provider_status: 'error',
  provider_updated_at: '2026-10-20T15:50:54.309Z',
  provider_worker_heartbeat_at: '2026-10-20T15:54:55.000Z',
}

describe('mirrorTrafficOverridesStaleStatus', () => {
  it('recognizes traffic after a stale QR timeout on a live worker', () => {
    expect(
      mirrorTrafficOverridesStaleStatus(
        staleStatus,
        '2026-10-20T15:54:02.460Z',
        now,
      ),
    ).toBe(true)
  })

  it('does not hide a newer disconnect or an explicit disconnect', () => {
    expect(
      mirrorTrafficOverridesStaleStatus(
        { ...staleStatus, provider_updated_at: '2026-10-20T15:54:30.000Z' },
        '2026-10-20T15:54:02.460Z',
        now,
      ),
    ).toBe(false)
    expect(
      mirrorTrafficOverridesStaleStatus(
        { ...staleStatus, provider_desired_state: 'disconnected' },
        '2026-10-20T15:54:02.460Z',
        now,
      ),
    ).toBe(false)
  })

  it('does not treat old traffic or a stale worker as connected', () => {
    expect(
      mirrorTrafficOverridesStaleStatus(
        staleStatus,
        '2026-10-20T15:50:00.000Z',
        now,
      ),
    ).toBe(false)
    expect(
      mirrorTrafficOverridesStaleStatus(
        {
          ...staleStatus,
          provider_worker_heartbeat_at: '2026-10-20T15:52:00.000Z',
        },
        '2026-10-20T15:54:02.460Z',
        now,
      ),
    ).toBe(false)
  })
})
