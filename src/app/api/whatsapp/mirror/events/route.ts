import { after } from 'next/server';
import { acceptMirrorEvents, drainMirrorInbox, parseMirrorEvents, validMirrorSecret } from '@/lib/whatsapp/mirror-inbox';

export const runtime = 'nodejs';
export const maxDuration = 60;
export async function POST(request: Request) {
  if (!process.env.MIRROR_WORKER_SECRET) return Response.json({ error:'Receiver unavailable' },{ status:503 });
  if (!validMirrorSecret(request)) return Response.json({ error:'Unauthorized' },{ status:401 });
  let events;
  try {
    const text = await request.text();
    if (Buffer.byteLength(text) > 2_000_000) return Response.json({ error:'Payload too large' },{ status:413 });
    events = parseMirrorEvents(JSON.parse(text));
  } catch { return Response.json({ error:'Invalid event batch' },{ status:400 }); }
  try {
    const receipts = await acceptMirrorEvents(events);
    // Accelerator only: durable receipts survive a killed invocation.
    after(async () => {
      try { await drainMirrorInbox(); }
      catch { console.error('[mirror-inbox] deferred drain unavailable; receipts retained'); }
    });
    return Response.json({ success:true,durableAccepted:true,receipts },
      { status:202,headers:{ 'Cache-Control':'no-store' } });
  } catch { return Response.json({ error:'Receipt not committed; retry delivery' },{ status:503 }); }
}
