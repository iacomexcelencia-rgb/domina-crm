import { NextResponse } from 'next/server';
import { requireAccountFeature } from '@/lib/product-access/server';
import { toErrorResponse } from '@/lib/auth/account';
import { SS27, SS27_AGENT_BRIEF, SS27_STAGE_NAMES } from '@/lib/event-sales/ss27';
import { requireSs27Account } from '@/lib/event-sales/scope';
import { SS27_PAYMENT_PAGE } from '@/lib/event-sales/pricing';

function validHttpsUrl(value: unknown, allowedHosts?: string[]): value is string {
  if (typeof value !== 'string') return false;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password &&
      (!allowedHosts || allowedHosts.includes(url.hostname));
  } catch {
    return false;
  }
}

function validPaymentUrl(value: unknown): value is string {
  return value === SS27_PAYMENT_PAGE || validHttpsUrl(value, ['pagamento.pagbank.com.br', 'pag.ae']);
}

export async function GET() {
  try {
    const { supabase, accountId } = await requireAccountFeature('agents', 'admin');
    await requireSs27Account(supabase, accountId);
    const { data, error } = await supabase.from('event_sales_operations')
      .select('id, name, status, ai_enabled, outreach_enabled, whatsapp_config_id, pipeline_id, stage_ids, agent_brief, event_url, pix_url, card_url, pix_key, pix_recipient_name, card_quantity_selectable, pix_price, card_price, knowledge_text, commercial_verified_at, created_at')
      .eq('account_id', accountId)
      .eq('name', SS27.name)
      .order('created_at', { ascending: false });
    if (error) throw error;
    const [{ data: heartbeat }, { data: scheduler }] = await Promise.all([
      supabase.from('event_sales_worker_heartbeats')
        .select('last_seen_at, followup_ready').eq('account_id', accountId).maybeSingle(),
      supabase.from('event_sales_followup_scheduler_status')
        .select('last_seen_at').eq('account_id', accountId).maybeSingle(),
    ]);
    const fresh = (lastSeenAt?: string | null) => Boolean(lastSeenAt &&
      Date.now() - Date.parse(lastSeenAt) < 120_000);
    return NextResponse.json({
      operations: data ?? [],
      followups_ready: Boolean((heartbeat?.followup_ready && fresh(heartbeat.last_seen_at)) ||
        fresh(scheduler?.last_seen_at)),
    });
  } catch (error) {
    return toErrorResponse(error);
  }
}

export async function POST(request: Request) {
  try {
    const { supabase, accountId, userId } =
      await requireAccountFeature('agents', 'admin');
    await requireSs27Account(supabase, accountId);
    const body = await request.json().catch(() => ({})) as Record<string, unknown>;
    const channelId = typeof body.whatsapp_config_id === 'string'
      ? body.whatsapp_config_id : '';
    if (channelId) {
      if (!/^[0-9a-f-]{36}$/i.test(channelId)) {
        return NextResponse.json({ error: 'Canal inválido.' }, { status: 400 });
      }
      const { data: channel } = await supabase.from('whatsapp_config')
        .select('id, provider, account_id')
        .eq('id', channelId).eq('account_id', accountId).maybeSingle();
      if (!channel || channel.provider !== 'baileys') {
        return NextResponse.json({ error: 'Esta operação requer um canal DOMINA Mirror da mesma conta.' }, { status: 400 });
      }
    }
    const { data: pipeline } = await supabase.from('pipelines')
      .select('id, name')
      .eq('account_id', accountId)
      .eq('name', 'Fábrica de Mentores')
      .maybeSingle();
    if (!pipeline) {
      return NextResponse.json({ error: 'Funil Fábrica de Mentores não encontrado nesta conta.' }, { status: 404 });
    }
    const { data: stages } = await supabase.from('pipeline_stages')
      .select('id, name').eq('pipeline_id', pipeline.id);
    const stageIds: Record<string, string> = {};
    for (const [key, name] of Object.entries(SS27_STAGE_NAMES)) {
      const found = stages?.find((stage) =>
        stage.name.trim().toLocaleLowerCase('pt-BR') === name.toLocaleLowerCase('pt-BR'));
      if (found) stageIds[key] = found.id;
    }
    const { data: existing } = await supabase.from('event_sales_operations')
      .select('id, status')
      .eq('account_id', accountId).eq('pipeline_id', pipeline.id).eq('name', SS27.name)
      .neq('status', 'completed').maybeSingle();
    if (existing) {
      return NextResponse.json({ id: existing.id, status: existing.status, already_exists: true });
    }
    const { data: created, error: insertError } = await supabase.from('event_sales_operations')
      .insert({
        account_id: accountId,
        pipeline_id: pipeline.id,
        whatsapp_config_id: channelId || null,
        name: SS27.name,
        event_url: SS27.eventUrl,
        pix_url: SS27.pixUrl,
        card_url: SS27.cardUrl,
        pix_key: SS27.pixKey,
        pix_recipient_name: SS27.pixRecipientName,
        card_quantity_selectable: SS27.cardQuantitySelectable,
        pix_price: SS27.pixPrice,
        card_price: SS27.cardPrice,
        stage_ids: stageIds,
        knowledge_text: SS27.knowledgeText,
        agent_brief: SS27_AGENT_BRIEF,
        status: 'draft',
        ai_enabled: false,
        outreach_enabled: false,
        created_by: userId,
      }).select('id, status').single();
    if (insertError) throw insertError;
    return NextResponse.json(created, { status: 201 });
  } catch (error) {
    return toErrorResponse(error);
  }
}

export async function PATCH(request: Request) {
  try {
    const { supabase, accountId } = await requireAccountFeature('agents', 'admin');
    await requireSs27Account(supabase, accountId);
    const body = await request.json().catch(() => ({})) as Record<string, unknown>;
    const operationId = typeof body.operation_id === 'string' ? body.operation_id : '';
    const action = body.action;
    if (!/^[0-9a-f-]{36}$/i.test(operationId) ||
      !['start_ai', 'pause', 'save_prompt', 'save_event', 'save_payment', 'attach_channel'].includes(String(action))) {
      return NextResponse.json({ error: 'Solicitação inválida.' }, { status: 400 });
    }
    const { data: operation } = await supabase.from('event_sales_operations')
      .select('id, whatsapp_config_id, pipeline_id, status, outreach_enabled, commercial_verified_at')
      .eq('id', operationId).eq('account_id', accountId)
      .eq('name', SS27.name).maybeSingle();
    if (!operation) {
      return NextResponse.json({ error: 'Operação não encontrada.' }, { status: 404 });
    }
    if (action === 'save_prompt') {
      const brief = typeof body.agent_brief === 'string' ? body.agent_brief.trim() : '';
      if (brief.length < 100 || brief.length > 6000) {
        return NextResponse.json({ error: 'Informe um roteiro entre 100 e 6.000 caracteres.' }, { status: 400 });
      }
      const { data, error } = await supabase.from('event_sales_operations')
        .update({ agent_brief: brief }).eq('id', operation.id).eq('account_id', accountId)
        .select('id, agent_brief').single();
      if (error) throw error;
      return NextResponse.json(data);
    }
    if (action === 'save_payment') {
      const pixKey = typeof body.pix_key === 'string' ? body.pix_key.replace(/\D/g, '') : '';
      const pixRecipientName = typeof body.pix_recipient_name === 'string'
        ? body.pix_recipient_name.trim() : '';
      const cardUrl = body.card_url;
      const pixPrice = Number(body.pix_price);
      const cardPrice = Number(body.card_price);
      if (!/^\d{14}$/.test(pixKey) || pixRecipientName.length < 3 ||
        pixRecipientName.length > 120 ||
        !validPaymentUrl(cardUrl) ||
        !Number.isFinite(pixPrice) || pixPrice <= 0 ||
        !Number.isFinite(cardPrice) || cardPrice <= 0 ||
        typeof body.card_quantity_selectable !== 'boolean') {
        return NextResponse.json({ error: 'Informe a chave Pix CNPJ, favorecido, link PagBank e valores válidos.' }, { status: 400 });
      }
      const { data, error } = await supabase.from('event_sales_operations')
        .update({ pix_key: pixKey, pix_recipient_name: pixRecipientName,
          card_url: cardUrl, card_quantity_selectable: body.card_quantity_selectable,
          pix_price: pixPrice, card_price: cardPrice,
          commercial_verified_at: new Date().toISOString() })
        .eq('id', operation.id).eq('account_id', accountId)
        .select('id, pix_key, pix_recipient_name, card_url, card_quantity_selectable, pix_price, card_price').single();
      if (error) throw error;
      return NextResponse.json(data);
    }
    if (action === 'save_event') {
      const eventUrl = body.event_url;
      const pixUrl = body.pix_url;
      const cardUrl = body.card_url;
      const pixPrice = Number(body.pix_price);
      const cardPrice = Number(body.card_price);
      const knowledge = typeof body.knowledge_text === 'string'
        ? body.knowledge_text.trim() : '';
      if (operation.status === 'running' ||
        !validHttpsUrl(eventUrl) ||
        !validPaymentUrl(pixUrl) ||
        !validPaymentUrl(cardUrl) ||
        !Number.isFinite(pixPrice) || pixPrice <= 0 ||
        !Number.isFinite(cardPrice) || cardPrice <= 0 ||
        knowledge.length < 100 || knowledge.length > 10000) {
        return NextResponse.json({ error: 'Pause a operação e informe página, links PagBank, valores e informações do evento válidos.' }, { status: 409 });
      }
      const { data, error } = await supabase.from('event_sales_operations')
        .update({ event_url: eventUrl, pix_url: pixUrl, card_url: cardUrl,
          pix_price: pixPrice, card_price: cardPrice, knowledge_text: knowledge,
          commercial_verified_at: new Date().toISOString() })
        .eq('id', operation.id).eq('account_id', accountId)
        .select('id, commercial_verified_at').single();
      if (error) throw error;
      return NextResponse.json(data);
    }
    if (action === 'attach_channel') {
      const channelId = typeof body.whatsapp_config_id === 'string' ? body.whatsapp_config_id : '';
      if (operation.outreach_enabled) {
        return NextResponse.json({ error: 'Pause os envios agendados antes de trocar de canal; o atendimento recebido pode continuar ativo.' }, { status: 409 });
      }
      if (!/^[0-9a-f-]{36}$/i.test(channelId)) {
        return NextResponse.json({ error: 'Selecione um canal válido.' }, { status: 409 });
      }
      const { data: channel } = await supabase.from('whatsapp_config')
        .select('id, provider, status').eq('id', channelId).eq('account_id', accountId).maybeSingle();
      if (channel?.provider !== 'baileys' || channel.status !== 'connected') {
        return NextResponse.json({ error: 'Selecione um DOMINA Mirror conectado nesta conta.' }, { status: 409 });
      }
      const { data, error } = await supabase.from('event_sales_operations')
        .update({ whatsapp_config_id: channelId })
        .eq('id', operation.id).eq('account_id', accountId)
        .select('id, whatsapp_config_id').single();
      if (error) throw error;
      return NextResponse.json(data);
    }
    let refreshedStages: Record<string, string> | null = null;
    if (action === 'start_ai') {
      if (!operation.commercial_verified_at) {
        return NextResponse.json({ error: 'Salve os links, valores e informações atuais do evento antes de ligar a IA.' }, { status: 409 });
      }
      const [{ data: channel }, { data: ai }] = await Promise.all([
        supabase.from('whatsapp_config').select('status, provider')
          .eq('id', operation.whatsapp_config_id).eq('account_id', accountId).maybeSingle(),
        supabase.from('ai_configs').select('is_active')
          .eq('account_id', accountId).maybeSingle(),
      ]);
      if (channel?.status !== 'connected' || channel.provider !== 'baileys') {
        return NextResponse.json({ error: 'Conecte um DOMINA Mirror nesta conta antes de ligar a IA.' }, { status: 409 });
      }
      if (!ai?.is_active) {
        return NextResponse.json({ error: 'Configure e ative a chave de IA em Agentes IA → Configuração. A resposta automática geral pode continuar desligada.' }, { status: 409 });
      }
      const { data: stages, error: stagesError } = await supabase.from('pipeline_stages')
        .select('id, name').eq('pipeline_id', operation.pipeline_id);
      if (stagesError) throw stagesError;
      refreshedStages = {};
      for (const [key, name] of Object.entries(SS27_STAGE_NAMES)) {
        const found = stages?.find((stage) =>
          stage.name.trim().toLocaleLowerCase('pt-BR') === name.toLocaleLowerCase('pt-BR'));
        if (!found) {
          return NextResponse.json({ error: `A etapa “${name}” precisa existir no funil antes de ligar a IA.` }, { status: 409 });
        }
        refreshedStages[key] = found.id;
      }
    }
    const changes = action === 'pause'
      ? { status: 'paused', ai_enabled: false, outreach_enabled: false }
      : { status: 'running', ai_enabled: true, outreach_enabled: false,
          campaign_mode: 'none', test_contact_id: null,
          stage_ids: refreshedStages };
    const { data: updated, error } = await supabase.from('event_sales_operations')
      .update(changes)
      .eq('id', operation.id).eq('account_id', accountId)
      .select('id, status, ai_enabled, outreach_enabled').single();
    if (error) {
      return NextResponse.json({ error: error.message }, { status: 409 });
    }
    return NextResponse.json(updated);
  } catch (error) {
    return toErrorResponse(error);
  }
}
