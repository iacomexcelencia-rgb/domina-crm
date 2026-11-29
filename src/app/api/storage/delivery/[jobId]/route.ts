import { supabaseAdmin } from '@/lib/flows/admin-client';
import { chatMediaResponse, readMediaDeliveryToken } from '@/lib/storage/chat-media-server';

/** A bearer link limited to one pending job; the existing Mirror can fetch it unchanged. */
export async function GET(request: Request, context: { params: Promise<{ jobId: string }> }) {
  try {
    const { jobId } = await context.params;
    const delivery = readMediaDeliveryToken(new URL(request.url).searchParams.get('token') || '', jobId);
    const { data: job, error } = await supabaseAdmin()
      .from(delivery.group ? 'mirror_group_outbound_jobs' : 'mirror_outbound_jobs')
      .select('id, status').eq('id', jobId).eq('account_id', delivery.accountId).maybeSingle();
    if (error) return new Response('Temporariamente indisponível.', { status: 503 });
    if (!job || !['queued', 'processing'].includes(job.status)) return new Response('Acesso expirado.', { status: 404 });
    return await chatMediaResponse(delivery.path, request);
  } catch { return new Response('Acesso inválido.', { status: 403 }); }
}
