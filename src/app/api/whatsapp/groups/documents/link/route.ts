import { requireActiveAccount, toErrorResponse } from '@/lib/auth/account';
import { supabaseAdmin } from '@/lib/flows/admin-client';

export async function POST(request: Request) {
  try {
    const context = await requireActiveAccount('agent');
    const body = (await request.json()) as {
      message_id?: unknown;
      target_type?: unknown;
      target_id?: unknown;
    };
    const messageId =
      typeof body.message_id === 'string' ? body.message_id : '';
    const targetId = typeof body.target_id === 'string' ? body.target_id : '';
    const targetType = body.target_type === 'deal' ? 'deal' : 'contact';
    if (!messageId || !targetId) {
      return Response.json(
        { error: 'Mensagem e destino são obrigatórios.' },
        { status: 400 }
      );
    }

    const { data: message } = await supabaseAdmin()
      .from('whatsapp_group_messages')
      .select('id, content_type')
      .eq('id', messageId)
      .eq('account_id', context.accountId)
      .in('content_type', ['document', 'audio'])
      .maybeSingle();
    if (!message) {
      return Response.json(
        { error: 'Documento ou áudio não encontrado.' },
        { status: 404 }
      );
    }

    const table = targetType === 'deal' ? 'deals' : 'contacts';
    const { data: target } = await supabaseAdmin()
      .from(table)
      .select('id')
      .eq('id', targetId)
      .eq('account_id', context.accountId)
      .maybeSingle();
    if (!target) {
      return Response.json(
        { error: 'Cliente ou negócio não encontrado.' },
        { status: 404 }
      );
    }

    const { data: link, error } = await supabaseAdmin()
      .from('whatsapp_group_document_links')
      .insert({
        account_id: context.accountId,
        group_message_id: message.id,
        contact_id: targetType === 'contact' ? targetId : null,
        deal_id: targetType === 'deal' ? targetId : null,
        linked_by_user_id: context.userId,
      })
      .select('*')
      .single();
    if (error?.code === '23505') {
      return Response.json(
        { error: 'Este vínculo já existe.' },
        { status: 409 }
      );
    }
    if (error) throw error;
    return Response.json({ link });
  } catch (error) {
    return toErrorResponse(error);
  }
}

export async function DELETE(request: Request) {
  try {
    const context = await requireActiveAccount('agent');
    const url = new URL(request.url);
    const linkId = url.searchParams.get('id');
    if (!linkId)
      return Response.json({ error: 'Vínculo obrigatório.' }, { status: 400 });
    const { error } = await supabaseAdmin()
      .from('whatsapp_group_document_links')
      .delete()
      .eq('id', linkId)
      .eq('account_id', context.accountId);
    if (error) throw error;
    return Response.json({ success: true });
  } catch (error) {
    return toErrorResponse(error);
  }
}
