import { beforeEach, describe, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({ auth: vi.fn(), select: vi.fn(), eq: vi.fn() }));
vi.mock('@/lib/auth/account', () => ({ requireRole: mocks.auth, toErrorResponse: () => new Response(null, { status: 401 }) }));
import { GET } from './route';
beforeEach(() => {
  vi.clearAllMocks();
  mocks.auth.mockResolvedValue({ accountId: 'owner-account', supabase: {
    from: (table: string) => {
      const data = table === 'accounts' ? { max_whatsapp_connections: 10 } : [];
      const chain = {
        select: (fields: string) => { mocks.select(table, fields); return chain; },
        eq: (field: string, value: string) => { mocks.eq(table, field, value); return chain; },
        order: () => chain,
        single: async () => ({ data, error: null }),
        then: (resolve: (value: unknown) => unknown) => resolve({ data, error: null }),
      };
      return chain;
    },
  } });
});
describe('WhatsApp connections', () => {
  it('selects pipeline stages through their parent FK, not the intake-stage FK', async () => {
    const response = await GET();
    expect(response.status).toBe(200);
    expect(mocks.select).toHaveBeenCalledWith('pipelines', expect.stringContaining('pipeline_stages!pipeline_stages_pipeline_id_fkey'));
    for (const table of ['whatsapp_config', 'pipelines']) expect(mocks.eq).toHaveBeenCalledWith(table, 'account_id', 'owner-account');
    expect(await response.json()).toMatchObject({ max_connections: 10, used_connections: 0 });
  });
  it('does not bypass account administrator checks', async () => {
    mocks.auth.mockRejectedValue(new Error('unauthorized'));
    expect((await GET()).status).toBe(401);
    expect(mocks.select).not.toHaveBeenCalled();
  });
});
