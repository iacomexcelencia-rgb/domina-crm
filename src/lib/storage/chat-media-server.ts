import { createSignedToken, verifySignedToken } from '@/lib/signed-token';
import { supabaseAdmin } from '@/lib/flows/admin-client';
import { chatMediaPath, validChatMediaPath } from './chat-media';
import { mediaBlobResponse } from './media-blob-response';

const PURPOSE = 'mirror-private-media';
export type MediaDelivery = { accountId: string; path: string; jobId: string; group: boolean };

export function ownedChatMediaPath(url: string, accountId: string): string | null {
  const path = chatMediaPath(url);
  // Reject all foreign/invalid references into our private bucket, including signed URLs.
  const ownStorage = process.env.NEXT_PUBLIC_SUPABASE_URL;
  if (ownStorage) {
    const parsed = new URL(url);
    if (parsed.origin === new URL(ownStorage).origin && parsed.pathname.includes('/chat-media/')) {
      if (!path || !validChatMediaPath(path, accountId)) throw new Error('Attachment does not belong to this account');
    }
  }
  return path;
}

export function mirrorMediaDeliveryUrl(url: string, accountId: string, jobId: string, group = false): string {
  const path = ownedChatMediaPath(url, accountId);
  if (!path) return url;
  const site = new URL(process.env.NEXT_PUBLIC_SITE_URL || 'https://dominacrm.vercel.app');
  if (site.protocol !== 'https:') throw new Error('Secure site URL required for attachment delivery');
  const token = createSignedToken(PURPOSE, { accountId, path, jobId, group }, 7 * 86400);
  return `${site.origin}/api/storage/delivery/${jobId}?token=${encodeURIComponent(token)}`;
}

export function readMediaDeliveryToken(token: string, jobId: string): MediaDelivery {
  const data = verifySignedToken<MediaDelivery>(token, PURPOSE);
  if (data.jobId !== jobId || typeof data.group !== 'boolean' ||
      typeof data.accountId !== 'string' || !validChatMediaPath(data.path, data.accountId)) {
    throw new Error('Invalid attachment delivery');
  }
  return data;
}

export async function providerMediaUrl(url: string, accountId: string): Promise<string> {
  const path = ownedChatMediaPath(url, accountId);
  if (!path) return url;
  const { data, error } = await supabaseAdmin().storage.from('chat-media').createSignedUrl(path, 600);
  if (error || !data?.signedUrl) throw new Error('Could not authorize attachment delivery');
  return data.signedUrl;
}

/** Download by storage key only: never fetch an arbitrary caller-supplied URL. */
export async function chatMediaResponse(path: string, request: Request): Promise<Response> {
  const { data, error } = await supabaseAdmin().storage.from('chat-media').download(path);
  if (error || !data) return new Response('Arquivo não encontrado.', { status: 404 });
  const mime = data.type || 'application/octet-stream';
  const inline = /^(image\/(png|jpeg|webp|gif)|audio\/[\w.+-]+|video\/mp4|application\/pdf)$/i.test(mime);
  const headers = new Headers({
    'Content-Type': mime,
    'Content-Disposition': `${inline ? 'inline' : 'attachment'}; filename="${path.split('/').pop()}"`,
    'Cache-Control': 'private, no-store',
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': "sandbox; default-src 'none'",
  });
  return mediaBlobResponse(data, request.headers.get('range'), headers);
}
