import { getCurrentAccount, toErrorResponse } from '@/lib/auth/account';
import { supabaseAdmin } from '@/lib/flows/admin-client';
import { mirrorMediaResponse } from '@/lib/whatsapp/mirror-media-download';

export async function GET(
  request: Request,
  { params }: { params: Promise<{ messageId: string }> }
) {
  try {
    const context = await getCurrentAccount();
    const { messageId } = await params;
    const { data: message } = await supabaseAdmin()
      .from('messages')
      .select(
        'media_storage_path, media_mime_type, media_filename, conversation_id'
      )
      .eq('message_id', messageId)
      .maybeSingle();
    if (!message?.media_storage_path) {
      return Response.json(
        { error: 'Arquivo não encontrado.' },
        { status: 404 }
      );
    }

    const { data: conversation } = await supabaseAdmin()
      .from('conversations')
      .select('account_id')
      .eq('id', message.conversation_id)
      .eq('account_id', context.accountId)
      .maybeSingle();
    if (!conversation) {
      return Response.json(
        { error: 'Arquivo não encontrado.' },
        { status: 404 }
      );
    }

    const url = new URL(request.url);
    return mirrorMediaResponse({
      storagePath: message.media_storage_path,
      mimeType: message.media_mime_type,
      filename: message.media_filename,
      download: url.searchParams.get('download') === '1',
      range: request.headers.get('range'),
    });
  } catch (error) {
    return toErrorResponse(error);
  }
}
