import { createHash, randomUUID, timingSafeEqual } from 'node:crypto';
import { supabaseAdmin } from '@/lib/flows/admin-client';
import { handleNormalizedContactNameUpdate, handleNormalizedInboundMessage,
  type NormalizedContactNameUpdate, type NormalizedInboundMessage } from './inbound';
import { handleNormalizedGroupMessage, upsertWhatsAppGroup,
  type NormalizedWhatsAppGroup, type NormalizedWhatsAppGroupMessage } from './groups';

export type MirrorEvent = {
  account_id: string; whatsapp_config_id: string; event_key: string; stream_key: string;
  kind: 'message' | 'contact' | 'group' | 'group_message'; payload: Record<string, unknown>;
};
export type MirrorReceipt = MirrorEvent & { id: string; attempts: number; progress: Record<string, boolean> };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const hash = (value: string) => createHash('sha256').update(value).digest('hex');
const record = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
/** Keep the durable receipt for sync notices and encrypted edits without readable text. */
function isEmptyMirrorNotification(payload: Record<string, unknown>): boolean {
  if (payload.type !== 'text' || (typeof payload.text === 'string' && payload.text.trim()) ||
      payload.mediaUrl || payload.mediaStoragePath) return false;
  const raw = record(payload.raw) ? payload.raw : null;
  const envelope = raw && record(raw.message) ? raw.message : null;
  const body = envelope && record(envelope.message) ? envelope.message : null;
  if (!body) return false;
  const protocol = record(body.protocolMessage) ? body.protocolMessage : null;
  const encrypted = record(body.secretEncryptedMessage) ? body.secretEncryptedMessage : null;
  const keys = Object.keys(body).filter(key => key !== 'messageContextInfo');
  return keys.length === 1 && (
    (keys[0] === 'protocolMessage' && (protocol?.type === 'EPHEMERAL_SYNC_RESPONSE' || (
      protocol?.type === 'EPHEMERAL_SETTING' &&
      payload.accountId === '871ea986-9d9b-4d7b-a0f8-da44687a1de3' &&
      payload.whatsappConfigId === 'f1f4d673-9485-4cae-bab6-852ded669c11'
    ))) ||
    (keys[0] === 'secretEncryptedMessage' &&
      (encrypted?.secretEncType === 2 || encrypted?.secretEncType === 'MESSAGE_EDIT'))
  );
}
function required(v: unknown, max = 256): string {
  if (typeof v !== 'string' || !v.trim() || v.length > max) throw new Error('Invalid event field');
  return v;
}
export function validMirrorSecret(request: Request) {
  const expected = process.env.MIRROR_WORKER_SECRET;
  const received = request.headers.get('x-mirror-worker-secret');
  if (!expected || !received) return false;
  const a = Buffer.from(expected), b = Buffer.from(received);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Stable provider keys for messages; delivery keys for mutable metadata snapshots. */
export function parseMirrorEvents(body: unknown): MirrorEvent[] {
  if (!record(body)) throw new Error('Invalid event body');
  const deliveryId = body.deliveryId == null ? randomUUID() : required(body.deliveryId);
  const fields = [['groups','group','group'], ['groupMessages','groupMessage','group_message'],
    ['contacts','contact','contact'], ['messages','message','message']] as const;
  const result: MirrorEvent[] = [];
  for (const [plural,singular,kind] of fields) {
    const value = body[plural] ?? body[singular];
    const items = value == null ? [] : Array.isArray(value) ? value : [value];
    for (const [index,item] of items.entries()) {
      if (!record(item)) throw new Error('Invalid event');
      const accountId = required(item.accountId), configId = required(item.whatsappConfigId);
      if (!UUID.test(accountId) || !UUID.test(configId)) throw new Error('Invalid event scope');
      const peer = required(kind.startsWith('group') ? item.groupJid : kind === 'contact' ? item.phone : item.from);
      if (kind.startsWith('group') ? !peer.endsWith('@g.us') : !/^\+?[\d ()-]{7,30}$/.test(peer)) throw new Error('Invalid event peer');
      if (kind === 'message' && (item.provider !== 'baileys' ||
          ![undefined,'customer_inbound','phone_outbound'].includes(item.direction as string | undefined))) {
        throw new Error('Invalid message provider or direction');
      }
      if (kind === 'group_message' && !['participant_inbound','phone_outbound'].includes(String(item.direction))) throw new Error('Invalid group direction');
      if (kind === 'contact') required(item.contactName, 1024);
      if (kind === 'message' || kind === 'group_message') {
        required(item.providerMessageId); required(item.type, 32);
        if (item.timestamp != null) {
          const n = Number(item.timestamp);
          const t = Number.isFinite(n) ? n * (n < 1e10 ? 1000 : 1) : Date.parse(String(item.timestamp));
          if (!Number.isFinite(t) || t <= 0 || t > 8.64e15) throw new Error('Invalid message timestamp');
        }
      }
      for (const field of ['text','contactName','subject','description','mediaUrl','mediaStoragePath','mediaMimeType','mediaFilename']) {
        if (item[field] != null && typeof item[field] !== 'string') throw new Error('Invalid event text');
      }
      const streamKey = kind.startsWith('group') ? peer : peer.replace(/\D/g,'');
      const identity = kind === 'message' || kind === 'group_message'
        ? `${kind}:${streamKey}:${item.direction || 'customer_inbound'}:${item.providerMessageId}`
        : `${kind}:${deliveryId}:${index}`;
      result.push({ account_id: accountId, whatsapp_config_id: configId,
        kind, payload: item, stream_key: streamKey, event_key: hash(identity) });
    }
  }
  if (!result.length || result.length > 200) throw new Error('Invalid event batch size');
  return result;
}

export async function acceptMirrorEvents(events: MirrorEvent[]) {
  const { data, error } = await supabaseAdmin().rpc('enqueue_mirror_inbound_events', { p_events: events });
  if (error) throw error;
  if (!Array.isArray(data) || data.length !== events.length) throw new Error('Incomplete durable receipt');
  return data as string[];
}

/** Never persist provider payloads, phone numbers or SQL details in error logs. */
export function mirrorFailureCode(error: unknown) {
  if (record(error) && typeof error.code === 'string' && /^[A-Z0-9_]{2,32}$/i.test(error.code)) return error.code;
  return 'processing_failed';
}

export async function processMirrorReceipt(receipt: MirrorReceipt, workerId: string) {
  const db = supabaseAdmin();
  const step = async (name: string, task: () => Promise<unknown>) => {
    if (receipt.progress[name]) return;
    await task();
    const progress = { ...receipt.progress, [name]: true };
    const { data, error } = await db.from('mirror_inbound_events').update({ progress })
      .eq('id', receipt.id).eq('locked_by', workerId).eq('status','processing').select('id').single();
    if (error || !data) throw error ?? new Error('Receipt lease lost');
    receipt.progress = progress;
  };
  switch (receipt.kind) {
    case 'message':
      if (isEmptyMirrorNotification(receipt.payload)) break;
      await handleNormalizedInboundMessage({ ...receipt.payload, providerMode: 'mirror' } as unknown as NormalizedInboundMessage,
        { eventId: receipt.id, workerId, step }); break;
    case 'contact':
      await handleNormalizedContactNameUpdate(receipt.payload as unknown as NormalizedContactNameUpdate); break;
    case 'group':
      await upsertWhatsAppGroup(receipt.payload as unknown as NormalizedWhatsAppGroup); break;
    case 'group_message':
      await handleNormalizedGroupMessage(receipt.payload as unknown as NormalizedWhatsAppGroupMessage,
        { eventId:receipt.id,workerId }); break;
  }
}

export async function drainMirrorInbox(options: { maxItems?: number; budgetMs?: number } = {}) {
  const db = supabaseAdmin(), workerId = randomUUID(), started = Date.now();
  const result = { completed: 0, retrying: 0, failed: 0 };
  for (let i=0; i<(options.maxItems ?? 20) && Date.now()-started<(options.budgetMs ?? 40_000); i++) {
    const { data, error } = await db.rpc('claim_mirror_inbound_event', { p_worker_id: workerId });
    if (error) throw error;
    const receipt = data?.[0] as MirrorReceipt | undefined;
    if (!receipt) break;
    let changes: Record<string, unknown>;
    try {
      await processMirrorReceipt(receipt, workerId);
      changes = { status:'completed',completed_at:new Date().toISOString(),last_error:null };
      result.completed++;
    } catch (err) {
      const exhausted = receipt.attempts >= 12;
      changes = { status:exhausted ? 'failed' : 'pending',last_error:mirrorFailureCode(err),
        available_at:new Date(Date.now()+Math.min(300, 2**Math.min(receipt.attempts,9))*1000).toISOString() };
      if (exhausted) result.failed++; else result.retrying++;
      console.error('[mirror-inbox]', { receiptId:receipt.id,attempt:receipt.attempts,code:changes.last_error });
    }
    const { data: saved, error: saveError } = await db.from('mirror_inbound_events')
      .update({ ...changes,locked_by:null,locked_at:null }).eq('id',receipt.id)
      .eq('locked_by',workerId).eq('status','processing').select('id').single();
    if (saveError || !saved) throw saveError ?? new Error('Receipt lease lost');
  }
  return result;
}
