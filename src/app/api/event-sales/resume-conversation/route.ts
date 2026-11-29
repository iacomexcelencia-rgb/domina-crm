import { NextResponse } from 'next/server';
import { toErrorResponse } from '@/lib/auth/account';
import { requireAccountFeature } from '@/lib/product-access/server';
import { requireSs27Account } from '@/lib/event-sales/scope';

export async function POST(request: Request) {
  try {
    const { supabase, accountId } = await requireAccountFeature('agents', 'admin');
    await requireSs27Account(supabase, accountId);
    const body = await request.json().catch(() => ({})) as Record<string, unknown>;
    const conversationId = body.conversation_id;
    if (typeof conversationId !== 'string' || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(conversationId)) {
      return NextResponse.json({ error: 'Conversa inválida.' }, { status: 400 });
    }

    const { data: conversation, error: conversationError } = await supabase.from('conversations')
      .select('id,contact_id,whatsapp_config_id,ai_paused_until,ai_last_human_at,assigned_agent_id,ai_autoreply_disabled')
      .eq('id', conversationId).eq('account_id', accountId).maybeSingle();
    if (conversationError) throw conversationError;
    if (!conversation) return NextResponse.json({ error: 'Conversa não encontrada.' }, { status: 404 });
    if (conversation.assigned_agent_id) {
      return NextResponse.json({ error: 'Remova a atribuição humana antes de reativar a Fabi.' }, { status: 409 });
    }

    const { data: operation, error: operationError } = await supabase.from('event_sales_operations')
      .select('id').eq('account_id', accountId)
      .eq('whatsapp_config_id', conversation.whatsapp_config_id)
      .eq('status', 'running').eq('ai_enabled', true).limit(1).maybeSingle();
    if (operationError) throw operationError;
    if (!operation) return NextResponse.json({ error: 'A Fabi não está ativa neste canal.' }, { status: 409 });

    const pausedUntil = conversation.ai_paused_until;
    const handoffDisabled = conversation.ai_autoreply_disabled === true;
    if (!handoffDisabled && (!pausedUntil || Date.parse(pausedUntil) <= Date.now())) {
      return NextResponse.json({ active: true, already_active: true });
    }
    if (pausedUntil && !conversation.ai_last_human_at) {
      return NextResponse.json({ error: 'Estado da pausa inconsistente; atualize a conversa.' }, { status: 409 });
    }
    if (handoffDisabled) {
      const { data: optOut, error: optOutError } = await supabase.from('event_sales_opt_outs')
        .select('contact_id').eq('account_id', accountId)
        .eq('contact_id', conversation.contact_id).limit(1).maybeSingle();
      if (optOutError) throw optOutError;
      if (optOut) return NextResponse.json({ error: 'Este contato pediu para não receber atendimento comercial. A Fabi não pode ser reativada.' }, { status: 409 });
    }

    // Compare the exact handoff and last human turn: a new assignment or human
    // message must win the race and retain its own pause. Never replay old turns.
    let update = supabase.from('conversations')
      .update({ ai_paused_until: null, ai_autoreply_disabled: false })
      .eq('id', conversationId).eq('account_id', accountId)
      .is('assigned_agent_id', null).eq('ai_autoreply_disabled', handoffDisabled);
    update = pausedUntil ? update.eq('ai_paused_until', pausedUntil) : update.is('ai_paused_until', null);
    update = conversation.ai_last_human_at
      ? update.eq('ai_last_human_at', conversation.ai_last_human_at)
      : update.is('ai_last_human_at', null);
    const { data: resumed, error: updateError } = await update.select('id,ai_paused_until').maybeSingle();
    if (updateError) throw updateError;
    if (!resumed) {
      return NextResponse.json({ error: 'A conversa mudou enquanto você reativava a Fabi. Atualize e tente novamente.' }, { status: 409 });
    }
    // Leave ai_last_human_at intact: old queued replies remain superseded.
    // The next customer message is processed with the full recent context.
    return NextResponse.json({ active: true, conversation_id: resumed.id });
  } catch (error) {
    return toErrorResponse(error);
  }
}
