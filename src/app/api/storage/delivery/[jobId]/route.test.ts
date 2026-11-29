import { beforeEach, describe, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({ token: vi.fn(), download: vi.fn(), from: vi.fn(), eq: vi.fn(), single: vi.fn() }));
vi.mock('@/lib/storage/chat-media-server', () => ({ readMediaDeliveryToken: mocks.token, chatMediaResponse: mocks.download }));
vi.mock('@/lib/flows/admin-client', () => ({ supabaseAdmin: () => ({ from: mocks.from }) }));
import { GET } from './route';
const request = new Request('https://crm.test/api/storage/delivery/job-1?token=test');
const context = { params: Promise.resolve({ jobId: 'job-1' }) };
beforeEach(() => {
  vi.clearAllMocks();
  const builder = { select: vi.fn().mockReturnThis(), eq: mocks.eq, maybeSingle: mocks.single };
  mocks.eq.mockReturnValue(builder); mocks.from.mockReturnValue(builder);
  mocks.token.mockReturnValue({ jobId: 'job-1', accountId: 'account-1', path: 'object', group: false });
  mocks.single.mockResolvedValue({ data: { id: 'job-1', status: 'processing' }, error: null });
  mocks.download.mockResolvedValue(new Response('file'));
});
describe('Mirror media capability', () => {
  it('rejects invalid tokens before touching storage', async () => {
    mocks.token.mockImplementation(() => { throw new Error('invalid'); });
    expect((await GET(request, context)).status).toBe(403);
    expect(mocks.from).not.toHaveBeenCalled();
  });
  it.each(['sent', 'failed', 'cancelled'])('revokes access after job status %s', async (status) => {
    mocks.single.mockResolvedValue({ data: { status }, error: null });
    expect((await GET(request, context)).status).toBe(404);
    expect(mocks.download).not.toHaveBeenCalled();
  });
  it('checks both account and job before delivery', async () => {
    expect((await GET(request, context)).status).toBe(200);
    expect(mocks.eq).toHaveBeenCalledWith('id', 'job-1');
    expect(mocks.eq).toHaveBeenCalledWith('account_id', 'account-1');
  });
  it('uses the separate group queue for manual group attachments', async () => {
    mocks.token.mockReturnValue({ accountId: 'account-1', path: 'object', group: true });
    expect((await GET(request, context)).status).toBe(200);
    expect(mocks.from).toHaveBeenCalledWith('mirror_group_outbound_jobs');
  });
});
