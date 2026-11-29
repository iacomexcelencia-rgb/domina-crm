import { timingSafeEqual } from 'node:crypto';
import { supabaseAdmin } from '@/lib/ai/admin-client';
import { drainEventSalesFollowUps } from '@/lib/event-sales/followups';
import { FABI_ACCOUNT_ID, processEventSalesQueueTick } from '@/lib/event-sales/queue-processor';

export const runtime = 'nodejs';
export const maxDuration = 60;

function authorized(request: Request): boolean {
  const expected = process.env.EVENT_SALES_INBOUND_QUEUE_SECRET;
  const supplied = request.headers.get('x-event-sales-worker-secret');
  if (!expected || !supplied) return false;
  const a = Buffer.from(expected);
  const b = Buffer.from(supplied);
  return a.length === b.length && timingSafeEqual(a, b);
}

export async function POST(request: Request): Promise<Response> {
  if (!process.env.EVENT_SALES_INBOUND_QUEUE_SECRET) {
    return Response.json({ error: 'Queue consumer is not configured' }, { status: 503 });
  }
  if (!authorized(request)) {
    return Response.json({ error: 'Unauthorized' }, { status: 401 });
  }
  try {
    const body = await request.json().catch(() => ({}));
    if (body && typeof body === 'object' && 'kind' in body && body.kind === 'followup') {
      const processed = await drainEventSalesFollowUps(supabaseAdmin(), FABI_ACCOUNT_ID);
      return Response.json({ followupProcessed: processed }, { headers: { 'Cache-Control': 'no-store' } });
    }
    if (body && typeof body === 'object' && 'kind' in body && body.kind !== 'inbound') {
      return Response.json({ error: 'Unknown queue kind' }, { status: 400 });
    }
    const result = await processEventSalesQueueTick();
    return Response.json(result, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    console.error('[fabi-inbound] queue tick failed', error);
    return Response.json({ error: 'Queue tick failed' }, { status: 500 });
  }
}
