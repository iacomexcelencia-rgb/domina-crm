import { beforeEach, describe, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({ auth: vi.fn(), download: vi.fn() }));
vi.mock('@/lib/auth/account', () => ({
  getCurrentAccount: mocks.auth,
  toErrorResponse: () => new Response('Unauthorized', { status: 401 }),
}));
vi.mock('@/lib/storage/chat-media-server', () => ({ chatMediaResponse: mocks.download }));
import { GET } from './route';
const account = '11111111-2222-3333-4444-555555555555';
beforeEach(() => { vi.clearAllMocks(); mocks.auth.mockResolvedValue({ accountId: account }); mocks.download.mockResolvedValue(new Response('file')); });
describe('authenticated chat attachment viewer', () => {
  it('requires a login', async () => {
    mocks.auth.mockRejectedValue(new Error('unauthorized'));
    expect((await GET(new Request('https://crm.test/api/storage/chat-media'))).status).toBe(401);
    expect(mocks.download).not.toHaveBeenCalled();
  });
  it('cannot read another account or an arbitrary URL', async () => {
    for (const path of ['account-22222222-2222-3333-4444-555555555555/file.pdf', 'https://internal.example/secret', `account-${account}/../file`]) {
      expect((await GET(new Request(`https://crm.test/api/storage/chat-media?path=${encodeURIComponent(path)}`))).status).toBe(404);
    }
    expect(mocks.download).not.toHaveBeenCalled();
  });
  it('reads a file in the authenticated account', async () => {
    const path = `account-${account}/123-image.png`;
    expect((await GET(new Request(`https://crm.test/api/storage/chat-media?path=${encodeURIComponent(path)}`))).status).toBe(200);
    expect(mocks.download).toHaveBeenCalledWith(path, expect.any(Request));
  });
});
