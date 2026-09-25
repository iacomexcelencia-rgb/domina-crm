import { requireActiveAccount, toErrorResponse } from '@/lib/auth/account';
import { supabaseAdmin } from '@/lib/flows/admin-client';

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ groupId: string }> }
) {
  try {
    const context = await requireActiveAccount('agent');
    const { groupId } = await params;
    const body = (await request.json()) as { enabled?: unknown };
    if (typeof body.enabled !== 'boolean') {
      return Response.json(
        { error: 'enabled deve ser booleano.' },
        { status: 400 }
      );
    }

    const { data, error } = await supabaseAdmin()
      .from('whatsapp_groups')
      .update({
        is_enabled: body.enabled,
        updated_at: new Date().toISOString(),
      })
      .eq('id', groupId)
      .eq('account_id', context.accountId)
      .select('*')
      .maybeSingle();
    if (error) throw error;
    if (!data)
      return Response.json({ error: 'Grupo não encontrado.' }, { status: 404 });
    return Response.json({ group: data });
  } catch (error) {
    return toErrorResponse(error);
  }
}
