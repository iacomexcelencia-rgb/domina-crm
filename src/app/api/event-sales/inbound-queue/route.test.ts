import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { processEventSalesQueueTick, drainEventSalesFollowUps, supabaseAdmin } = vi.hoisted(() => ({
  processEventSalesQueueTick: vi.fn(),
  drainEventSalesFollowUps: vi.fn(),
  supabaseAdmin: vi.fn(() => ({ scoped: true })),
}));
vi.mock('@/lib/event-sales/queue-processor', () => ({
  FABI_ACCOUNT_ID: '871ea986-9d9b-4d7b-a0f8-da44687a1de3', processEventSalesQueueTick,
}));
vi.mock('@/lib/event-sales/followups', () => ({ drainEventSalesFollowUps }));
vi.mock('@/lib/ai/admin-client', () => ({ supabaseAdmin }));

import { POST } from './route';

describe('Fabi inbound queue endpoint', () => {
  const previousSecret = process.env.EVENT_SALES_INBOUND_QUEUE_SECRET;

  beforeEach(() => {
    process.env.EVENT_SALES_INBOUND_QUEUE_SECRET = 'dedicated-queue-secret';
    processEventSalesQueueTick.mockReset().mockResolvedValue({
      claimed: 0, completed: 0, cancelled: 0, retried: 0, escalated: 0,
    });
    drainEventSalesFollowUps.mockReset().mockResolvedValue(false);
    supabaseAdmin.mockClear();
  });

  afterEach(() => {
    if (previousSecret === undefined) delete process.env.EVENT_SALES_INBOUND_QUEUE_SECRET;
    else process.env.EVENT_SALES_INBOUND_QUEUE_SECRET = previousSecret;
  });

  it('fails closed when the service secret is not configured', async () => {
    delete process.env.EVENT_SALES_INBOUND_QUEUE_SECRET;
    const response = await POST(new Request('https://dominacrm.vercel.app/api/event-sales/inbound-queue', {
      method: 'POST',
    }));
    expect(response.status).toBe(503);
    expect(processEventSalesQueueTick).not.toHaveBeenCalled();
  });

  it('rejects requests without the exact secret', async () => {
    for (const supplied of [undefined, 'incorrect', 'dedicated-queue-secret-extra']) {
      const response = await POST(new Request('https://dominacrm.vercel.app/api/event-sales/inbound-queue', {
        method: 'POST',
        headers: supplied ? { 'x-event-sales-worker-secret': supplied } : {},
      }));
      expect(response.status).toBe(401);
    }
    expect(processEventSalesQueueTick).not.toHaveBeenCalled();
  });

  it('processes only authenticated requests', async () => {
    const response = await POST(new Request('https://dominacrm.vercel.app/api/event-sales/inbound-queue', {
      method: 'POST',
      headers: { 'x-event-sales-worker-secret': 'dedicated-queue-secret' },
    }));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      claimed: 0, completed: 0, cancelled: 0, retried: 0, escalated: 0,
    });
    expect(processEventSalesQueueTick).toHaveBeenCalledOnce();
  });

  it('processes follow-ups only for the Fabi account with the existing service secret', async () => {
    drainEventSalesFollowUps.mockResolvedValue(true);
    const response = await POST(new Request('https://dominacrm.vercel.app/api/event-sales/inbound-queue', {
      method: 'POST',
      headers: { 'x-event-sales-worker-secret': 'dedicated-queue-secret' },
      body: JSON.stringify({ kind: 'followup' }),
    }));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ followupProcessed: true });
    expect(drainEventSalesFollowUps).toHaveBeenCalledWith({ scoped: true }, '871ea986-9d9b-4d7b-a0f8-da44687a1de3');
    expect(processEventSalesQueueTick).not.toHaveBeenCalled();
  });

  it('rejects unknown queue tasks', async () => {
    const response = await POST(new Request('https://dominacrm.vercel.app/api/event-sales/inbound-queue', {
      method: 'POST',
      headers: { 'x-event-sales-worker-secret': 'dedicated-queue-secret' },
      body: JSON.stringify({ kind: 'other-account' }),
    }));
    expect(response.status).toBe(400);
    expect(drainEventSalesFollowUps).not.toHaveBeenCalled();
  });
});
