import { beforeEach, describe, expect, it, vi } from 'vitest';

const mock = vi.hoisted(() => ({ auth: vi.fn(), scope: vi.fn(), updates: [] as Record<string, unknown>[],
  filters: [] as [string, string, unknown][], optedOut: false,
  conversation: null as Record<string, unknown> | null }));
vi.mock('@/lib/product-access/server', () => ({ requireAccountFeature: mock.auth }));
vi.mock('@/lib/event-sales/scope', () => ({ requireSs27Account: mock.scope }));
vi.mock('@/lib/auth/account', () => ({ toErrorResponse: () => new Response(null, { status: 500 }) }));

import { POST } from './route';

class Query {
  private updating = false;
  constructor(private table: string) {}
  select() { return this; }
  eq(field: string, value: unknown) { mock.filters.push([this.table, field, value]); return this; }
  is(field: string, value: unknown) { mock.filters.push([this.table, field, value]); return this; }
  limit() { return this; }
  update(values: Record<string, unknown>) { this.updating = true; mock.updates.push(values); return this; }
  async maybeSingle() {
    const data = this.table === 'conversations'
      ? this.updating ? { id: mock.conversation?.id, ai_paused_until: null } : mock.conversation
      : this.table === 'event_sales_operations' ? { id: 'operation' }
        : this.table === 'event_sales_opt_outs' && mock.optedOut ? { contact_id: 'contact' } : null;
    return { data, error: null };
  }
}

const request = () => new Request('https://example.test/api/event-sales/resume-conversation', {
  method: 'POST', body: JSON.stringify({ conversation_id: '11111111-1111-1111-1111-111111111111' }),
});

beforeEach(() => {
  vi.clearAllMocks(); mock.updates.length = 0; mock.filters.length = 0; mock.optedOut = false;
  mock.conversation = { id: '11111111-1111-1111-1111-111111111111', contact_id: 'contact',
    whatsapp_config_id: 'channel', assigned_agent_id: null, ai_autoreply_disabled: true,
    ai_paused_until: '2099-10-26T15:30:00Z', ai_last_human_at: '2026-10-26T15:00:00Z' };
  mock.auth.mockResolvedValue({ accountId: 'account', supabase: { from: (table: string) => new Query(table) } });
  mock.scope.mockResolvedValue(undefined);
});

describe('manual Fabi reactivation', () => {
  it('clears a human handoff only after unassignment and preserves the human-turn race guard', async () => {
    const response = await POST(request());
    expect(response.status).toBe(200);
    expect(mock.updates).toEqual([{ ai_paused_until: null, ai_autoreply_disabled: false }]);
    expect(mock.filters).toContainEqual(['conversations', 'assigned_agent_id', null]);
    expect(mock.filters).toContainEqual(['conversations', 'ai_autoreply_disabled', true]);
    expect(mock.filters).toContainEqual(['conversations', 'ai_last_human_at', '2026-10-26T15:00:00Z']);
    expect(mock.auth).toHaveBeenCalledWith('agents', 'admin');
  });
  it('does not override an assigned human', async () => {
    mock.conversation!.assigned_agent_id = 'human';
    expect((await POST(request())).status).toBe(409);
    expect(mock.updates).toHaveLength(0);
  });
  it('does not reactivate a contact who opted out', async () => {
    mock.optedOut = true;
    expect((await POST(request())).status).toBe(409);
    expect(mock.updates).toHaveLength(0);
  });
  it('continues to clear an ordinary human pause', async () => {
    mock.conversation!.ai_autoreply_disabled = false;
    expect((await POST(request())).status).toBe(200);
    expect(mock.updates).toEqual([{ ai_paused_until: null, ai_autoreply_disabled: false }]);
    expect(mock.filters).toContainEqual(['conversations', 'ai_autoreply_disabled', false]);
  });
});
