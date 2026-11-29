import { createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID } from 'node:crypto';
import { mkdir, open, readFile, readdir, rename, unlink } from 'node:fs/promises';
import path from 'node:path';

type Entry = { version: 1; id: string; payload: Record<string, unknown>; attempts: number; nextAt: number; queuedAt?: number };
type Sender = (payload: Record<string, unknown>) => Promise<Response>;

function streamOf(payload: Record<string, unknown>): string | undefined {
  const raw = payload as { config?: { id?: string }; key?: { remoteJid?: string } };
  // An intentionally replaced session must not be blocked by retained old raw events.
  if (raw.config?.id && raw.key?.remoteJid) return `${raw.config.id}:${payload.generation}:${raw.key.remoteJid}`;
  const message = (payload.message ?? payload.groupMessage) as { whatsappConfigId?: string; from?: string; groupJid?: string } | undefined;
  const peer = message?.from ?? message?.groupJid;
  return message?.whatsappConfigId && peer ? `${message.whatsappConfigId}:${peer}` : undefined;
}

/** A 2xx alone is not an acknowledgement (legacy routes had partial failures). */
export function mirrorDeliveryAcknowledged(status: number, body: unknown): boolean {
  if (status < 200 || status >= 300 || !body || typeof body !== 'object') return false;
  const value = body as Record<string, unknown>;
  if (value.success !== true) return false;
  if (value.durableAccepted === true) return Array.isArray(value.receipts) && value.receipts.length > 0;
  const results = ['results','contactResults','groupResults','groupMessageResults']
    .flatMap(key => Array.isArray(value[key]) ? value[key] : []);
  return results.length > 0 && results.every(result => result && result.ok === true);
}

/** Private encrypted files live beside (never inside) each session's auth folder. */
export class MirrorDeliveryOutbox {
  private key: Buffer;
  private draining = false;
  private lastQueuedAt = 0;
  constructor(private root: string, secret: string,
    private now = () => Date.now(), private report: (event: string, id: string) => void = () => {}) {
    if (!secret) throw new Error('Outbox encryption key is required');
    this.key = createHash('sha256').update(`domina-mirror-outbox-v1:${secret}`).digest();
  }
  private filename(id: string) {
    if (!/^[0-9a-f-]{36}$/.test(id)) throw new Error('Invalid outbox id');
    return path.join(this.root, `${id}.event`);
  }
  private async save(entry: Entry) {
    await mkdir(this.root, { recursive:true,mode:0o700 });
    const iv = randomBytes(12), cipher = createCipheriv('aes-256-gcm',this.key,iv);
    const bytes = Buffer.concat([Buffer.from('DMI1'),iv,
      cipher.update(JSON.stringify(entry),'utf8'),cipher.final(),cipher.getAuthTag()]);
    const temporary = `${this.filename(entry.id)}.${randomUUID()}.tmp`;
    const file = await open(temporary,'wx',0o600);
    try { await file.writeFile(bytes); await file.sync(); } finally { await file.close(); }
    await rename(temporary,this.filename(entry.id));
  }
  private async load(id: string): Promise<Entry> {
    const bytes = await readFile(this.filename(id));
    if (bytes.subarray(0,4).toString() !== 'DMI1') throw new Error('Invalid outbox format');
    const decipher = createDecipheriv('aes-256-gcm',this.key,bytes.subarray(4,16));
    decipher.setAuthTag(bytes.subarray(-16));
    const value = JSON.parse(Buffer.concat([decipher.update(bytes.subarray(16,-16)),decipher.final()]).toString());
    if (value.version !== 1 || value.id !== id || !value.payload || !Number.isFinite(value.nextAt) ||
      !Number.isInteger(value.attempts) || value.attempts < 0) throw new Error('Invalid outbox entry');
    return value;
  }
  async enqueue(payload: Record<string, unknown>) {
    const id = randomUUID();
    const now = this.now();
    this.lastQueuedAt = Math.max(now, this.lastQueuedAt + 0.001);
    await this.save({ version:1,id,payload:{ ...payload,deliveryId:id },attempts:0,nextAt:now,queuedAt:this.lastQueuedAt });
    return id;
  }
  async drain(send: Sender, limit = 25) {
    if (this.draining) return { delivered:0,pending:0,quarantined:0 };
    this.draining = true;
    const result = { delivered:0,pending:0,quarantined:0 };
    try {
      await mkdir(this.root,{ recursive:true,mode:0o700 });
      const files = (await readdir(this.root)).filter(name => /^[0-9a-f-]{36}\.event$/.test(name));
      const entries: Entry[] = [];
      for (const filename of files) {
        try { entries.push(await this.load(filename.slice(0,-6))); }
        catch { result.quarantined++; this.report('unreadable_retained',filename.slice(0,-6)); }
      }
      entries.sort((a,b) => (a.queuedAt ?? a.nextAt)-(b.queuedAt ?? b.nextAt));
      const blockedStreams = new Set<string>();
      let attempts = 0;
      for (const entry of entries) {
        const stream = streamOf(entry.payload);
        if ((stream && blockedStreams.has(stream)) || entry.nextAt > this.now() || attempts >= limit) {
          if (stream) blockedStreams.add(stream);
          result.pending++; continue;
        }
        attempts++;
        try {
          const response = await send(entry.payload);
          const body = await response.json().catch(() => null);
          if (!mirrorDeliveryAcknowledged(response.status,body)) throw new Error('Receipt not acknowledged');
          await unlink(this.filename(entry.id)); // Consume only after durable server acknowledgement.
          result.delivered++;
        } catch {
          if (stream) blockedStreams.add(stream);
          entry.attempts++;
          entry.nextAt=this.now()+Math.min(300_000,2000 * 2**Math.min(entry.attempts-1,8));
          await this.save(entry);
          result.pending++;
          this.report('retry_scheduled',entry.id);
        }
      }
      return result;
    } finally { this.draining=false; }
  }
}
