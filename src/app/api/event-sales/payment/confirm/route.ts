import { NextResponse } from 'next/server';
import { requireRole, toErrorResponse } from '@/lib/auth/account';
import { requireSs27Account } from '@/lib/event-sales/scope';

export async function POST(request: Request) {
  try {
    const { accountId, supabase } = await requireRole('admin');
    await requireSs27Account(supabase, accountId);
    const body = await request.json().catch(() => ({})) as Record<string, unknown>;
    const dealId = typeof body.deal_id === 'string' ? body.deal_id : '';
    const reference = typeof body.payment_reference === 'string'
      ? body.payment_reference.trim() : '';
    const method = body.payment_method;
    const quantity = Number(body.ticket_quantity);
    const amount = Number(body.confirmed_amount);
    if (
      !/^[0-9a-f-]{36}$/i.test(dealId) || reference.length < 4 ||
      !['pix', 'card', 'other'].includes(String(method)) ||
      !Number.isInteger(quantity) || quantity < 1 || quantity > 100 ||
      !Number.isFinite(amount) || amount <= 0
    ) {
      return NextResponse.json({ error: 'Dados de pagamento inválidos.' }, { status: 400 });
    }

    const { data: deal } = await supabase.from('deals')
      .select('id, account_id, pipeline_id, stage_id, status')
      .eq('id', dealId).eq('account_id', accountId).maybeSingle();
    if (!deal || deal.status === 'won') {
      return NextResponse.json({ error: 'Negócio não encontrado ou já confirmado.' }, { status: 404 });
    }
    const { data: operation } = await supabase.from('event_sales_operations')
      .select('id, stage_ids')
      .eq('account_id', accountId).eq('pipeline_id', deal.pipeline_id)
      .order('created_at', { ascending: false }).limit(1)
      .maybeSingle();
    if (!operation) {
      return NextResponse.json({ error: 'Negócio fora da operação do evento.' }, { status: 400 });
    }
    const stages = operation.stage_ids as Record<string, string>;
    if (deal.stage_id !== stages.payment_pending || !stages.purchased) {
      return NextResponse.json({ error: 'O negócio precisa estar em Pagamento pendente.' }, { status: 409 });
    }

    // The operator must first inspect the actual PagBank transaction. The
    // database RPC records verification and closes the deal atomically.
    const { error: confirmError } = await supabase.rpc('confirm_event_sale', {
      p_deal_id: deal.id,
      p_reference: reference,
      p_method: method,
      p_amount: amount,
      p_quantity: quantity,
    });
    if (confirmError) {
      return NextResponse.json({ error: 'Não foi possível confirmar; confira a referência e o estado do negócio.' }, { status: 409 });
    }
    return NextResponse.json({ success: true });
  } catch (error) {
    return toErrorResponse(error);
  }
}
