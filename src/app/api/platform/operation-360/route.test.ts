import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MAIN_OWNER_ID } from '@/lib/auth/company-context';

const { verifyAdmin, loadSnapshot, loadDetails, sessionRpc } = vi.hoisted(
  () => ({
    verifyAdmin: vi.fn(),
    loadSnapshot: vi.fn(),
    loadDetails: vi.fn(),
    sessionRpc: vi.fn(),
  })
);

vi.mock('@/lib/auth/platform-admin', () => ({
  requirePlatformAdmin: verifyAdmin,
}));
vi.mock('@/lib/platform/operation-360-server', () => ({
  loadOperation360: loadSnapshot,
  loadOperationMetricDetails: loadDetails,
}));
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({ rpc: sessionRpc }),
}));

import { UnauthorizedError } from '@/lib/auth/account';
import { GET } from './route';

const admin = {};
const accountId = '40fc3fdd-11af-4c95-8145-5b46fa382bab';
function request(params?: URLSearchParams) {
  return new Request(
    `http://localhost/api/platform/operation-360?${params ?? ''}`
  );
}

beforeEach(() => {
  vi.resetAllMocks();
  verifyAdmin.mockResolvedValue({ user: { id: MAIN_OWNER_ID }, admin });
  sessionRpc.mockResolvedValue({ data: true, error: null });
  loadSnapshot.mockResolvedValue({
    asOf: '2026-11-20T03:00:00Z',
    companies: [],
  });
});

describe('Operação 360 API', () => {
  it('does not query the portfolio for unauthenticated sessions', async () => {
    verifyAdmin.mockRejectedValue(new UnauthorizedError());
    expect((await GET(request())).status).toBe(401);
    expect(loadSnapshot).not.toHaveBeenCalled();
  });

  it('does not query the portfolio for another user or from a customer workspace', async () => {
    verifyAdmin.mockResolvedValueOnce({ user: { id: 'other' }, admin });
    expect((await GET(request())).status).toBe(403);
    expect(sessionRpc).not.toHaveBeenCalled();

    sessionRpc.mockResolvedValueOnce({ data: false, error: null });
    expect((await GET(request())).status).toBe(403);
    expect(loadSnapshot).not.toHaveBeenCalled();
  });

  it('only returns a private, uncached snapshot from the home admin workspace', async () => {
    const response = await GET(request());
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect(sessionRpc).toHaveBeenCalledWith('is_platform_admin');
    expect(loadSnapshot).toHaveBeenCalledWith(admin);
  });

  it('rejects invalid metric filters before querying details', async () => {
    const response = await GET(
      request(
        new URLSearchParams({
          metric: 'newContacts',
          asOf: new Date().toISOString(),
          company: 'not-a-uuid',
        })
      )
    );
    expect(response.status).toBe(400);
    expect(loadDetails).not.toHaveBeenCalled();
  });

  it('requires the home admin context for metric records', async () => {
    sessionRpc.mockResolvedValueOnce({ data: false, error: null });
    const response = await GET(
      request(
        new URLSearchParams({
          metric: 'newContacts',
          asOf: new Date().toISOString(),
          company: accountId,
        })
      )
    );
    expect(response.status).toBe(403);
    expect(loadDetails).not.toHaveBeenCalled();
  });

  it('uses the exact snapshot cutoff, metric, companies, and page for the drill-down', async () => {
    const asOf = new Date(Date.now() - 1_000);
    const params = new URLSearchParams({
      metric: 'newDeals',
      asOf: asOf.toISOString(),
      company: accountId,
      page: '2',
    });
    loadDetails.mockResolvedValueOnce({ total: 30, pageSize: 25, records: [] });
    const response = await GET(request(params));
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect(loadDetails).toHaveBeenCalledWith(
      admin,
      'newDeals',
      asOf,
      [accountId],
      2
    );
    loadDetails.mockResolvedValueOnce(null);
    expect((await GET(request(params))).status).toBe(404);
  });
});
