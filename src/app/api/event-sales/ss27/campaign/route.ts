import { NextResponse } from 'next/server';
import { toErrorResponse } from '@/lib/auth/account';
import { requireSs27Account } from '@/lib/event-sales/scope';
import { SS27 } from '@/lib/event-sales/ss27';
import { requireAccountFeature } from '@/lib/product-access/server';
import { supabaseAdmin } from '@/lib/supabase/admin';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function context() {
  const caller = await requireAccountFeature('broadcasts', 'admin');
  await requireSs27Account(caller.supabase, caller.accountId);
  return caller;
}

export async function GET(request: Request) {
  try {
    const { supabase, accountId } = await context();
    const { data: operation, error } = await supabase.from('event_sales_operations')
      .select('id, name, status, ai_enabled, outreach_enabled, campaign_mode, scheduled_start_at, audience_stage_id, audience_tag_id, test_contact_id, pipeline_id, whatsapp_config_id')
      .eq('account_id', accountId).eq('name', SS27.name)
      .neq('status', 'completed').maybeSingle();
    if (error) throw error;
    if (!operation) return NextResponse.json({ operation: null, stages: [], tags: [], testContact: null, counts: {}, contacts: [], contactTotal: 0 });

    const params = new URL(request.url).searchParams;
    const page = Math.min(100, Math.max(0, Number(params.get('page') || 0) || 0));
    const search = (params.get('q') || '').replace(/[^\p{L}\p{N} ]/gu, '').trim().slice(0, 60);
    let contactQuery = supabase.from('contacts')
      .select('id, name, phone', { count: 'exact' })
      .eq('account_id', accountId).order('name')
      .range(page * 50, page * 50 + 49);
    if (search) contactQuery = contactQuery.or(`name.ilike.%${search}%,phone.ilike.%${search}%`);

    const [stages, tags, testContact, pending, sent, failed, contacts, worker] = await Promise.all([
      supabase.from('pipeline_stages').select('id, name')
        .eq('pipeline_id', operation.pipeline_id).order('position'),
      supabase.from('tags').select('id, name').eq('account_id', accountId).order('name'),
      supabase.from('contacts').select('id, name, phone').eq('account_id', accountId)
        .in('phone', ['5579991189938', '79991189938']).limit(1).maybeSingle(),
      supabase.from('event_sales_recipients').select('id', { count: 'exact', head: true })
        .eq('operation_id', operation.id).eq('status', 'pending').not('consent_at', 'is', null),
      supabase.from('event_sales_recipients').select('id', { count: 'exact', head: true })
        .eq('operation_id', operation.id).eq('status', 'sent'),
      supabase.from('event_sales_recipients').select('id', { count: 'exact', head: true })
        .eq('operation_id', operation.id).eq('status', 'failed'),
      contactQuery,
      supabase.from('event_sales_worker_heartbeats')
        .select('last_seen_at, outreach_ready').eq('account_id', accountId).maybeSingle(),
    ]);
    for (const result of [stages, tags, testContact, pending, sent, failed, contacts, worker]) {
      if (result.error) throw result.error;
    }
    return NextResponse.json({
      operation, stages: stages.data ?? [], tags: tags.data ?? [],
      testContact: testContact.data ?? null,
      contacts: contacts.data ?? [], contactTotal: contacts.count ?? 0,
      workerReady: Boolean(worker.data?.outreach_ready &&
        Date.now() - Date.parse(worker.data.last_seen_at) < 120_000),
      counts: { authorizedPending: pending.count ?? 0, sent: sent.count ?? 0, failed: failed.count ?? 0 },
    });
  } catch (error) {
    return toErrorResponse(error);
  }
}

export async function POST(request: Request) {
  try {
    const { supabase, accountId } = await context();
    const body = await request.json().catch(() => ({})) as Record<string, unknown>;
    const operationId = typeof body.operation_id === 'string' ? body.operation_id : '';
    const action = body.action;
    if (!UUID.test(operationId) || !['schedule_test', 'schedule_base', 'schedule_manual', 'schedule_all', 'schedule_tags', 'pause_outreach'].includes(String(action))) {
      return NextResponse.json({ error: 'Solicitação inválida.' }, { status: 400 });
    }
    const { data: operation, error: lookupError } = await supabase.from('event_sales_operations')
      .select('id, pipeline_id, status, ai_enabled, outreach_enabled')
      .eq('id', operationId).eq('account_id', accountId)
      .eq('name', SS27.name).maybeSingle();
    if (lookupError) throw lookupError;
    if (!operation) return NextResponse.json({ error: 'Operação não encontrada.' }, { status: 404 });

    if (action === 'pause_outreach') {
      const { error } = await supabase.from('event_sales_operations')
        .update({ outreach_enabled: false })
        .eq('id', operation.id).eq('account_id', accountId);
      if (error) throw error;
      return NextResponse.json({ paused: true });
    }
    if (operation.status !== 'running' || !operation.ai_enabled || operation.outreach_enabled) {
      return NextResponse.json({ error: 'Ative e teste a IA antes de agendar, ou pause o envio atual.' }, { status: 409 });
    }
    const { data: worker, error: workerError } = await supabase.from('event_sales_worker_heartbeats')
      .select('last_seen_at, outreach_ready').eq('account_id', accountId).maybeSingle();
    if (workerError) throw workerError;
    if (!worker?.outreach_ready || Date.now() - Date.parse(worker.last_seen_at) >= 120_000) {
      return NextResponse.json({ error: 'O worker de campanhas não está ativo. O agendamento foi bloqueado para evitar uma fila parada.' }, { status: 409 });
    }
    const when = typeof body.scheduled_start_at === 'string' ? new Date(body.scheduled_start_at) : new Date(NaN);
    if (!Number.isFinite(when.getTime()) || when.getTime() < Date.now() + 120_000) {
      return NextResponse.json({ error: 'Agende para pelo menos 2 minutos a partir de agora.' }, { status: 400 });
    }
    let testContactId: string | null = null;
    let stageId: string | null = null;
    let tagId: string | null = null;
    if (['schedule_manual', 'schedule_all', 'schedule_tags'].includes(String(action))) {
      const message = typeof body.message === 'string' ? body.message.trim() : '';
      const contactIds = Array.isArray(body.contact_ids) ? body.contact_ids : [];
      const tagIds = Array.isArray(body.tag_ids) ? body.tag_ids : [];
      const mode = action === 'schedule_manual' ? 'manual'
        : action === 'schedule_tags' ? 'tags' : 'all';
      if (message.length < 20 || message.length > 1000 ||
          contactIds.some((id) => typeof id !== 'string' || !UUID.test(id)) ||
          tagIds.some((id) => typeof id !== 'string' || !UUID.test(id)) ||
          (mode === 'manual' && (contactIds.length < 1 || contactIds.length > 3000 || tagIds.length > 0)) ||
          (mode === 'all' && (contactIds.length > 0 || tagIds.length > 0)) ||
          (mode === 'tags' && (tagIds.length < 1 || tagIds.length > 10 || contactIds.length > 0))) {
        return NextResponse.json({ error: 'Mensagem ou público inválido.' }, { status: 400 });
      }
      if (mode === 'manual' && contactIds.length <= 3 && body.family_test_confirmed !== true) {
        return NextResponse.json({ error: 'Confirme que os números escolhidos são seus ou da família para este teste.' }, { status: 400 });
      }
      const { data: count, error } = await supabaseAdmin().rpc('schedule_event_sales_campaign', {
        p_operation_id: operation.id, p_mode: mode, p_start_at: when.toISOString(),
        p_message: message, p_contact_ids: contactIds, p_tag_ids: tagIds,
      });
      if (error) {
        const message = error.message.includes('permission')
          ? 'Esta seleção não tem contatos com autorização de WhatsApp registrada.'
          : error.message.includes('not connected')
            ? 'O DOMINA Mirror precisa confirmar conexão antes de agendar.'
            : error.message.includes('already received')
              ? 'Um dos contatos já recebeu esta operação.'
              : 'Não foi possível agendar. Confira a seleção, o canal e a IA.';
        return NextResponse.json({ error: message }, { status: 409 });
      }
      return NextResponse.json({ scheduled: true, count, scheduled_start_at: when.toISOString() });
    }
    if (action === 'schedule_test') {
      const { data: contact, error } = await supabase.from('contacts')
        .select('id').eq('account_id', accountId)
        .in('phone', ['5579991189938', '79991189938']).limit(1).maybeSingle();
      if (error) throw error;
      if (!contact) return NextResponse.json({ error: 'Seu contato de teste não foi encontrado nesta conta.' }, { status: 409 });
      testContactId = contact.id;
    } else {
      stageId = typeof body.stage_id === 'string' ? body.stage_id : null;
      tagId = typeof body.tag_id === 'string' && body.tag_id ? body.tag_id : null;
      if (!stageId || !UUID.test(stageId) || (tagId && !UUID.test(tagId))) {
        return NextResponse.json({ error: 'Selecione uma etapa válida da sua base.' }, { status: 400 });
      }
    }
    const { data: count, error } = await supabaseAdmin().rpc('schedule_event_sales_outreach', {
      p_operation_id: operation.id,
      p_mode: action === 'schedule_test' ? 'test' : 'base',
      p_start_at: when.toISOString(),
      p_stage_id: stageId,
      p_tag_id: tagId,
      p_test_contact_id: testContactId,
    });
    if (error) {
      const message = error.message.includes('permission')
        ? 'Nenhum contato desta seleção possui autorização de WhatsApp registrada para esta operação.'
        : error.message.includes('already tested')
          ? 'Este número já recebeu o teste desta operação.'
          : error.message.includes('not connected')
            ? 'O DOMINA Mirror precisa confirmar conexão antes de agendar.'
            : 'Não foi possível agendar; confira canal, horário e elegibilidade.';
      return NextResponse.json({ error: message }, { status: 409 });
    }
    return NextResponse.json({ scheduled: true, count, scheduled_start_at: when.toISOString() });
  } catch (error) {
    return toErrorResponse(error);
  }
}
