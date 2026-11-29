import { drainMirrorInbox, validMirrorSecret } from '@/lib/whatsapp/mirror-inbox';
export const runtime = 'nodejs';
export const maxDuration = 60;
export async function POST(request: Request) {
  if (!validMirrorSecret(request)) return Response.json({ error:'Unauthorized' },{ status:401 });
  try {
    return Response.json(await drainMirrorInbox(),{ headers:{ 'Cache-Control':'no-store' } });
  } catch {
    return Response.json({ error:'Drain unavailable; receipts retained' },{ status:503 });
  }
}
