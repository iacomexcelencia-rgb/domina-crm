import { beforeEach, describe, expect, it, vi } from 'vitest';
const m = vi.hoisted(() => ({ auth: vi.fn(), scope: vi.fn(), from: vi.fn(), rpc: vi.fn(), eq: vi.fn(), tagBatch: vi.fn(), channel: true }));
const capability = vi.hoisted(() => vi.fn());
vi.mock('@/lib/product-access/server', () => ({ loadCallerAccountCapabilities: capability, FeatureUnavailableError: class extends Error {} }));
vi.mock('@/lib/event-sales/scope', () => ({ requireSs27Account: m.scope }));
vi.mock('@/lib/auth/account', () => ({ requireRole: m.auth, toErrorResponse: (error: unknown) => Response.json({
  error: error instanceof Error ? error.message : String(error),
}, { status: 403 }) }));
vi.mock('@/lib/supabase/admin', () => ({ supabaseAdmin: () => ({ from: m.from, rpc: m.rpc }) }));
vi.mock('@/lib/contacts/origin-tags', () => ({ tagScheduledBatchContacts: m.tagBatch }));
import { GET, POST } from './route';
const account = '871ea986-9d9b-4d7b-a0f8-da44687a1de3';
const channel = '00000000-0000-4000-8000-000000000001';
const contact = '00000000-0000-4000-8000-000000000002';
const payload = () => ({ action: 'create', mode: 'manual', contactIds: [contact], message: 'Olá {nome}',
  startAt: new Date(Date.now() + 60_000).toISOString(), channelId: channel, snapshot: { [contact]: { name: 'Samuel', body: null } } });
beforeEach(() => {
  vi.clearAllMocks(); m.channel = true;
  capability.mockResolvedValue({ limits: {}, features: { broadcasts: true } });
  m.auth.mockResolvedValue({ accountId: account, userId: 'owner', supabase: { from: m.from } });
  m.scope.mockResolvedValue(undefined);
  m.rpc.mockImplementation(async (name: string) => ({
    data: name === 'create_scheduled_mirror_batch_reviewed'
      ? '00000000-0000-4000-8000-000000000003'
      : [],
    error: null,
  }));
  m.tagBatch.mockResolvedValue(1);
  m.from.mockImplementation((table: string) => {
    if (table === 'event_sales_operations') throw new Error('AI dependency is forbidden');
    const row = m.channel ? { id: channel, provider_status: 'disconnected' } : null;
    const data = table === 'whatsapp_config' ? (row ? [row] : []) : [];
    const chain = { select: () => chain, eq: (key: string, value: unknown) => { m.eq(table, key, value); return chain; },
      order: () => chain, range: () => chain, or: () => chain, limit: () => chain,
      maybeSingle: async () => ({ data: row, error: null }),
      then: (resolve: (value: unknown) => unknown) => resolve({ data, error: null, count: 0 }) };
    return chain;
  });
});
describe('scheduled messages independent channel', () => {
  it('lists account Mirror channels even without any Fabi operation', async () => {
    const response = await GET(new Request('https://example.test/api/scheduled-messages'));
    const failure = response.status === 200 ? null : await response.clone().json();
    expect(response.status, JSON.stringify(failure)).toBe(200);
    expect(await response.json()).toMatchObject({ channels: [{ id: channel }] });
    expect(m.eq).toHaveBeenCalledWith('whatsapp_config', 'account_id', account);
    expect(m.eq).toHaveBeenCalledWith('whatsapp_config', 'provider', 'baileys');
  });
  it('creates an explicitly approved schedule without AI and can wait for connection', async () => {
    const response = await POST(new Request('https://example.test', { method: 'POST', body: JSON.stringify(payload()) }));
    expect(response.status).toBe(201);
    expect(m.rpc).toHaveBeenCalledWith('create_scheduled_mirror_batch_reviewed', expect.objectContaining({ p_config_id: channel, p_account_id: account, p_body: 'Olá {primeiro_nome}' }));
    expect(m.tagBatch).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ accountId: account }));
    expect(m.from).not.toHaveBeenCalledWith('event_sales_operations');
  });
  it('requires an explicit channel instead of silently binding a different one', async () => {
    const response = await POST(new Request('https://example.test', { method: 'POST', body: JSON.stringify({ ...payload(), channelId: undefined }) }));
    expect(response.status).toBe(400); expect(m.rpc).not.toHaveBeenCalled();
  });
  it('rejects foreign or missing channels without writing a batch', async () => {
    m.channel = false;
    const response = await POST(new Request('https://example.test', { method: 'POST', body: JSON.stringify(payload()) }));
    expect(response.status).toBe(409); expect(m.rpc).not.toHaveBeenCalled();
    expect(m.eq).toHaveBeenCalledWith('whatsapp_config', 'account_id', account);
  });
  it('keeps the pilot owner gate and advanced administrator permission', async () => {
    m.scope.mockRejectedValue(new Error('foreign'));
    expect((await POST(new Request('https://example.test', { method: 'POST', body: JSON.stringify(payload()) }))).status).toBe(403);
    expect(m.auth).toHaveBeenCalledWith('admin'); expect(m.rpc).not.toHaveBeenCalled();
  });
  it('allows contracted Mirror scheduling without template campaigns', async () => {
    m.auth.mockResolvedValue({ accountId: 'moving', userId: 'owner', supabase: { from: m.from } });
    capability.mockResolvedValue({ limits: { managed_scheduling: true }, features: { broadcasts: false } });
    expect((await GET(new Request('https://example.test/api/scheduled-messages'))).status).toBe(200);
    expect(m.scope).not.toHaveBeenCalled();
    expect(m.eq).toHaveBeenCalledWith('whatsapp_config', 'account_id', 'moving');
  });
});
