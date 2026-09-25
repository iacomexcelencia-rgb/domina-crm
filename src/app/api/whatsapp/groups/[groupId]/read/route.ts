import { requireActiveAccount, toErrorResponse } from '@/lib/auth/account';
import { supabaseAdmin } from '@/lib/flows/admin-client';

export async function POST(
  _request: Request,
  { params }: { params: Promise<{ groupId: string }> }
) {
  try {
    const context = await requireActiveAccount('viewer');
    const { groupId } = await params;
    const { error } = await supabaseAdmin()
      .from('whatsapp_groups')
      .update({ unread_count: 0 })
      .eq('id', groupId)
      .eq('account_id', context.accountId);
    if (error) throw error;
    return Response.json({ success: true });
  } catch (error) {
    return toErrorResponse(error);
  }
}
