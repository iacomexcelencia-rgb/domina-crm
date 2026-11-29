import { supabaseAdmin } from '@/lib/flows/admin-client';
import { sanitizeGroupFilename } from '@/lib/whatsapp/group-safety';
import { mediaBlobResponse } from '@/lib/storage/media-blob-response';

const MIRROR_MEDIA_BUCKET = 'whatsapp-mirror-media';

export async function mirrorMediaResponse(args: {
  storagePath: string;
  mimeType?: string | null;
  filename?: string | null;
  download: boolean;
  range: string | null;
}) {
  const { data, error } = await supabaseAdmin()
    .storage.from(MIRROR_MEDIA_BUCKET)
    .download(args.storagePath);
  if (error || !data) {
    return Response.json({ error: 'Arquivo não encontrado.' }, { status: 404 });
  }

  const filename = sanitizeGroupFilename(args.filename) || 'arquivo-whatsapp';
  const disposition = args.download ? 'attachment' : 'inline';
  const headers = new Headers({
    'Content-Type': args.mimeType || data.type || 'application/octet-stream',
    'Content-Disposition': `${disposition}; filename*=UTF-8''${encodeURIComponent(filename)}`,
    'Cache-Control': 'private, no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  return mediaBlobResponse(data, args.range, headers);
}
