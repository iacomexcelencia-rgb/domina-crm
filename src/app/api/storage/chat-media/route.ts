import { getCurrentAccount, toErrorResponse } from '@/lib/auth/account';
import { validChatMediaPath } from '@/lib/storage/chat-media';
import { chatMediaResponse } from '@/lib/storage/chat-media-server';

export async function GET(request: Request) {
  try {
    const context = await getCurrentAccount();
    const path = new URL(request.url).searchParams.get('path') || '';
    if (!validChatMediaPath(path, context.accountId)) return new Response('Arquivo não encontrado.', { status: 404 });
    return await chatMediaResponse(path, request);
  } catch (error) { return toErrorResponse(error); }
}
