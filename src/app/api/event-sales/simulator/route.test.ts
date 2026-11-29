import { beforeEach, describe, expect, it, vi } from 'vitest';
const m = vi.hoisted(() => ({ auth: vi.fn(), scope: vi.fn(), config: vi.fn(), from: vi.fn(), eq: vi.fn(),
  limit: vi.fn(), simulate: vi.fn(), operation: null as unknown }));
vi.mock('@/lib/product-access/server', () => ({ requireAccountFeature: m.auth }));
vi.mock('@/lib/event-sales/scope', () => ({ requireSs27Account: m.scope }));
vi.mock('@/lib/auth/account', () => ({ toErrorResponse: () => new Response(null, { status: 403 }) }));
vi.mock('@/lib/ai/config', () => ({ loadAiConfig: m.config }));
vi.mock('@/lib/rate-limit', () => ({ checkRateLimit: m.limit, RATE_LIMITS: { aiDraft: {} }, rateLimitResponse: () => new Response(null, { status: 429 }) }));
vi.mock('@/lib/event-sales/simulator', async importOriginal => ({ ...await importOriginal<object>(), simulateEventSalesTurn: m.simulate }));
import { POST } from './route';
beforeEach(() => {
  vi.clearAllMocks();
  m.operation = { name: 'Sergipe Summit 2027', pix_price: 357, card_price: 397, ai_enabled: false, status: 'draft' };
  m.auth.mockResolvedValue({ accountId: 'owner', userId: 'owner-user', supabase: { from: m.from } });
  m.scope.mockResolvedValue(undefined); m.limit.mockReturnValue({ success: true });
  m.config.mockResolvedValue({ provider: 'groq', model: 'saved-model', apiKey: 'never-exposed', isActive: false });
  m.simulate.mockResolvedValue({ bubbles: ['test'], state: { memory: {}, stage: 'conversation', stopped: false } });
  m.from.mockImplementation((table: string) => {
    if (table !== 'event_sales_operations') throw new Error('Unexpected table access');
    // No insert/update/upsert/delete/rpc methods: accidental effects fail the test.
    const chain = { select: () => chain, eq: (key: string, value: string) => { m.eq(key, value); return chain; },
      maybeSingle: async () => ({ data: m.operation, error: null }) }; return chain;
  });
});
const request = () => new Request('https://example.test', { method: 'POST', body: JSON.stringify({ messages: [{ role: 'user', content: 'Oi' }] }) });
describe('Fabi simulator read-only route', () => {
  it('reads saved scoped config even when AI is off, with no writes or key exposure', async () => {
    const response = await POST(request()); const body = await response.json();
    expect(response.status).toBe(200); expect(body.configuration).toEqual({ provider: 'groq', model: 'saved-model', liveEnabled: false });
    expect(JSON.stringify(body)).not.toContain('never-exposed');
    expect(m.eq).toHaveBeenCalledWith('account_id', 'owner');
    expect(m.config).toHaveBeenCalledWith(expect.anything(), 'owner', { requireActive: false });
    expect(m.auth).toHaveBeenCalledWith('agents', 'agent');
  });
  it('denies other accounts before loading any config', async () => {
    m.scope.mockRejectedValue(new Error('Forbidden'));
    expect((await POST(request())).status).toBe(403); expect(m.config).not.toHaveBeenCalled();
  });
  it('rejects missing operations without inventing default event data', async () => {
    m.operation = null; expect((await POST(request())).status).toBe(409); expect(m.simulate).not.toHaveBeenCalled();
  });
  it('applies the rate limit before model use', async () => {
    m.limit.mockReturnValue({ success: false }); expect((await POST(request())).status).toBe(429); expect(m.config).not.toHaveBeenCalled();
  });
});
