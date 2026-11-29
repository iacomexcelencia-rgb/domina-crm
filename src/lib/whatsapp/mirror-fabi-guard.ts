import type { SupabaseClient } from '@supabase/supabase-js';

export const FABI_DELIVERY_ACCOUNT = '871ea986-9d9b-4d7b-a0f8-da44687a1de3';
export type FabiHumanActivity = { at: number };

/** The local cache bridges phone events not yet persisted by the inbound pump.
 * Once the database has captured that event, its pause/resume state wins. */
export async function reconcileFabiHumanActivity(
  db: SupabaseClient,
  job: { account_id: string; conversation_id: string; event_sales_operation_id: string | null },
  activity: Map<string, FabiHumanActivity>,
  peers: string[],
  now = Date.now(),
): Promise<boolean> {
  if (job.account_id !== FABI_DELIVERY_ACCOUNT || !job.event_sales_operation_id) return false;
  const pending = [...new Set(peers)].flatMap(peer => {
    const event = activity.get(peer);
    return event != null && event.at > now - 30 * 60_000 ? [{ peer, event }] : [];
  });
  if (!pending.length) return false;
  try {
    const { data, error } = await db.from('conversations')
      .select('ai_last_human_at,ai_paused_until')
      .eq('id', job.conversation_id).eq('account_id', job.account_id).maybeSingle();
    if (error || !data) return true;
    const capturedAt = Date.parse(data.ai_last_human_at ?? '');
    if (!Number.isFinite(capturedAt) || (data.ai_paused_until &&
      (!Number.isFinite(Date.parse(data.ai_paused_until)) || Date.parse(data.ai_paused_until) > now))) return true;
    for (const { peer, event } of pending) {
      // Never erase a newer phone event that arrived during this database read.
      // Object identity also distinguishes messages with the same provider second.
      if (capturedAt >= event.at && activity.get(peer) === event) activity.delete(peer);
    }
    return peers.some(peer => (activity.get(peer)?.at ?? 0) > now - 30 * 60_000);
  } catch {
    return true;
  }
}

/** Failure to check is a wait, never permission to send. Other accounts are untouched. */
export async function guardFabiDelivery(db: SupabaseClient, job: {
  id: string; account_id: string; event_sales_operation_id: string | null;
}): Promise<'allowed' | 'wait' | 'cancel'> {
  if (job.account_id !== FABI_DELIVERY_ACCOUNT || !job.event_sales_operation_id) return 'allowed';
  const { data, error } = await db.rpc('authorize_fabi_delivery', { p_job_id: job.id });
  if (error) return 'wait';
  return data === 'allowed' || data === 'cancel' ? data : 'wait';
}

export async function beginFabiDelivery(db: SupabaseClient, job: {
  id: string; account_id: string; event_sales_operation_id: string | null;
}): Promise<'allowed' | 'wait' | 'cancel'> {
  if (job.account_id !== FABI_DELIVERY_ACCOUNT || !job.event_sales_operation_id) return 'allowed';
  const {data,error}=await db.rpc('begin_fabi_delivery',{p_job_id:job.id});
  return error ? 'wait' : data === 'allowed' || data === 'cancel' ? data : 'wait';
}

/** Never repeat a potentially delivered message. Only failures BEFORE socket send retry. */
export function fabiDeliveryFailure(attempt: number, socketStarted: boolean, invalidRecipient: boolean) {
  return {
    terminal: socketStarted || invalidRecipient || attempt >= 3,
    reason: socketStarted ? 'delivery_uncertain_manual_review' : invalidRecipient ? 'invalid_recipient' : 'pre_send_failure',
    retryDelayMs: Math.min(240_000,60_000 * 2 ** Math.max(0,attempt-1)),
  };
}
