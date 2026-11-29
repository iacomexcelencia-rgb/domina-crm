import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AiError } from '@/lib/ai/types';
import { HumanPauseError } from './human-pause';
const mocks = vi.hoisted(() => ({ admin: vi.fn(), config: vi.fn(), handle: vi.fn() }));
vi.mock('@/lib/ai/admin-client', () => ({ supabaseAdmin: mocks.admin }));
vi.mock('@/lib/ai/config', () => ({ loadAiConfig: mocks.config }));
vi.mock('./inbound', () => ({ handleEventSalesInbound: mocks.handle }));
import { FABI_ACCOUNT_ID, processEventSalesQueueTick } from './queue-processor';

function fixture(cooling = false) {
  const job = { id: 'job', account_id: FABI_ACCOUNT_ID, operation_id: 'op', conversation_id: 'conv',
    message_id: 'message', status: 'processing', attempts: 1, max_attempts: 3,
    locked_by: 'lease', created_at: new Date().toISOString() };
  const updates: Array<{ table: string; values: Record<string, unknown>; eq: ReturnType<typeof vi.fn> }> = [];
  const rpc = vi.fn().mockResolvedValue({ data: [job], error: null });
  const from = vi.fn((table: string) => {
    let values: Record<string, unknown> | null = null;
    const eq = vi.fn().mockReturnThis();
    const query = {
      select: vi.fn().mockReturnThis(), eq, is: vi.fn().mockReturnThis(), gt: vi.fn().mockReturnThis(),
      limit: vi.fn().mockImplementation(() => Promise.resolve({ data: cooling && eq.mock.calls.some(call => call[1] === 'provider_rate_limited') ? [{ id: 'cooldown' }] : [], error: null })),
      update: vi.fn((v: Record<string, unknown>) => { values = v; updates.push({ table, values: v, eq }); return query; }),
      maybeSingle: vi.fn(async () => ({ error: null, data: values ? { id: job.id } : table === 'messages'
        ? { id: 'message', content_text: 'Oi', content_type: 'text', created_at: new Date().toISOString(), sender_type: 'customer' }
        : { account_id: FABI_ACCOUNT_ID, contact_id: 'contact', whatsapp_config_id: 'channel', user_id: 'owner' } })),
      then: (resolve: (result: unknown) => unknown) => Promise.resolve({ error: null }).then(resolve),
    };
    return query;
  });
  return { db: { from, rpc }, updates };
}

beforeEach(() => { vi.clearAllMocks(); mocks.config.mockResolvedValue({ provider: 'groq' }); mocks.handle.mockResolvedValue(true); });
describe('Fabi queue capacity and safety', () => {
  it('claims only one job per Groq tick and preserves lease fencing', async () => {
    const { db, updates } = fixture(); mocks.admin.mockReturnValue(db);
    expect(await processEventSalesQueueTick()).toMatchObject({ claimed: 1, completed: 1 });
    expect(db.rpc).toHaveBeenCalledOnce();
    expect(updates[0].eq).toHaveBeenCalledWith('locked_by', 'lease');
    expect(updates[0].eq).toHaveBeenCalledWith('account_id', FABI_ACCOUNT_ID);
  });
  it('does not claim or generate while another durable job signals cooldown', async () => {
    const { db } = fixture(true); mocks.admin.mockReturnValue(db);
    expect(await processEventSalesQueueTick()).toMatchObject({ claimed: 0 });
    expect(db.rpc).not.toHaveBeenCalled();
    expect(mocks.handle).not.toHaveBeenCalled();
  });
  it('retains the queued lead and honors retry-after instead of losing it', async () => {
    const { db, updates } = fixture(); mocks.admin.mockReturnValue(db);
    mocks.handle.mockRejectedValue(new AiError('slow down', { code: 'rate_limited', retryAfterMs: 120000 }));
    const before = Date.now();
    expect(await processEventSalesQueueTick()).toMatchObject({ retried: 1, escalated: 0 });
    expect(updates[0].values).toMatchObject({ status: 'queued', last_error: 'provider_rate_limited', attempts: 0 });
    expect(Date.parse(updates[0].values.available_at as string)).toBeGreaterThanOrEqual(before + 120000);
  });
  it('still clears a prepared reply and respects human pause', async () => {
    const { db, updates } = fixture(); mocks.admin.mockReturnValue(db);
    const until = new Date(Date.now() + 1800000).toISOString();
    mocks.handle.mockRejectedValue(new HumanPauseError(until));
    await processEventSalesQueueTick();
    expect(updates[0].values).toMatchObject({ status: 'queued', last_error: 'human_pause', available_at: until, prepared_reply: null });
  });
});
