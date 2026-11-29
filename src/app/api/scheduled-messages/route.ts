import { NextResponse } from 'next/server';
import { requireRole, toErrorResponse } from '@/lib/auth/account';
import { FeatureUnavailableError, loadCallerAccountCapabilities } from '@/lib/product-access/server';
import { requireSs27Account } from '@/lib/event-sales/scope';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { normalizeScheduledTemplate, scheduledAudience } from '@/lib/scheduled-messages/selection';
import { tagScheduledBatchContacts } from '@/lib/contacts/origin-tags';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function caller() {
  const context = await requireRole('admin');
  const capabilities = await loadCallerAccountCapabilities(context);
  if (capabilities.limits.managed_scheduling === true) return context;
  if (!capabilities.features.broadcasts) throw new FeatureUnavailableError('broadcasts');
  await requireSs27Account(context.supabase, context.accountId);
  return context;
}

export async function GET(request: Request) {
  try {
    const { accountId, supabase } = await caller();
    const params = new URL(request.url).searchParams;
    const page = Math.min(100, Math.max(0, Number(params.get('page') || 0) || 0));
    const search = (params.get('q') || '').replace(/[^\p{L}\p{N} ]/gu, '').trim().slice(0, 60);
    let contactsQuery = supabase.from('contacts')
      .select('id, name, phone', { count: 'exact' })
      .eq('account_id', accountId).order('name').range(page * 50, page * 50 + 49);
    if (search) contactsQuery = contactsQuery.or(`name.ilike.%${search}%,phone.ilike.%${search}%`);

    const [contacts, tags, pipelines, channels, overview, batchCadences] = await Promise.all([
      contactsQuery,
      supabase.from('tags').select('id, name').eq('account_id', accountId).order('name'),
      supabase.from('pipelines').select('id, name').eq('account_id', accountId).order('name'),
      supabase.from('whatsapp_config').select('id, provider_phone, provider_status')
        .eq('account_id', accountId).eq('provider', 'baileys').order('id'),
      supabaseAdmin().rpc('scheduled_mirror_overview', { p_account_id: accountId }),
      supabaseAdmin().from('scheduled_mirror_batches').select('id, send_interval_minutes')
        .eq('account_id', accountId).order('created_at', { ascending: false }).limit(30),
    ]);
    for (const result of [contacts, tags, pipelines, channels, overview, batchCadences]) {
      if (result.error) throw result.error;
    }
    const pipelineIds = (pipelines.data || []).map((pipeline) => pipeline.id);
    const stages = pipelineIds.length
      ? await supabase.from('pipeline_stages').select('id, name, pipeline_id, position')
        .in('pipeline_id', pipelineIds).order('position')
      : { data: [], error: null };
    if (stages.error) throw stages.error;
    const batchId = params.get('batch_id');
    const recipientPage = Math.min(100, Math.max(0, Number(params.get('recipient_page') || 0) || 0));
    const recipientStatus = params.get('recipient_status');
    let recipients: unknown[] = [];
    let recipientTotal = 0;
    if (batchId && UUID.test(batchId)) {
      const batch = (overview.data || []).find((row: { id: string }) => row.id === batchId);
      if (batch) {
        let detailQuery = supabase.from('scheduled_mirror_recipients')
          .select('id, name_snapshot, phone_snapshot, status, reason, queued_at, completed_at, body_override', { count: 'exact' })
          .eq('account_id', accountId).eq('batch_id', batchId)
          .order('created_at').range(recipientPage * 100, recipientPage * 100 + 99);
        if (recipientStatus && ['pending', 'queued', 'sent', 'failed', 'skipped', 'cancelled'].includes(recipientStatus)) {
          detailQuery = detailQuery.eq('status', recipientStatus);
        }
        const detail = await detailQuery;
        if (detail.error) throw detail.error;
        recipients = detail.data || [];
        recipientTotal = detail.count || 0;
      }
    }
    return NextResponse.json({
      contacts: contacts.data || [], contactTotal: contacts.count || 0,
      tags: tags.data || [], pipelines: pipelines.data || [], stages: stages.data || [],
      channels: channels.data || [],
      batches: (overview.data || []).map((batch: { id: string }) => ({
        ...batch,
        send_interval_minutes: (batchCadences.data || []).find((item) => item.id === batch.id)?.send_interval_minutes ?? 2,
      })), recipients, recipientTotal,
    });
  } catch (error) { return toErrorResponse(error); }
}

export async function POST(request: Request) {
  try {
    const { accountId, userId } = await caller();
    const body = await request.json().catch(() => ({})) as Record<string, unknown>;
    const audience = scheduledAudience(body);
    if (!audience) return NextResponse.json({ error: 'SeleÃ§Ã£o invÃ¡lida.' }, { status: 400 });
    const db = supabaseAdmin();
    if (body.action === 'preview') {
      const { data, error } = await db.rpc('preview_scheduled_mirror_data', {
        p_account_id: accountId, ...audience,
      });
      if (error) throw error;
      return NextResponse.json(data);
    }
    if (body.action !== 'create') return NextResponse.json({ error: 'AÃ§Ã£o invÃ¡lida.' }, { status: 400 });
    const message = typeof body.message === 'string' ? body.message.trim() : '';
    const snapshot = body.snapshot;
    const when = typeof body.startAt === 'string' ? new Date(body.startAt) : new Date(NaN);
    if (!message || message.length > 1000 || !Number.isFinite(when.getTime()) ||
      when.getTime() < Date.now() - 60_000 || !snapshot ||
      typeof snapshot !== 'object' || Array.isArray(snapshot) ||
      Object.keys(snapshot).length > 5000) {
      return NextResponse.json({ error: 'Informe a mensagem e um horÃ¡rio vÃ¡lido.' }, { status: 400 });
    }
    if (typeof body.channelId !== 'string' || !UUID.test(body.channelId)) {
      return NextResponse.json({ error: 'Selecione o canal Mirror do agendamento.' }, { status: 400 });
    }
    const { data: channel, error: channelError } = await db.from('whatsapp_config')
      .select('id').eq('account_id', accountId).eq('id', body.channelId)
      .eq('provider', 'baileys').maybeSingle();
    if (channelError) throw channelError;
    if (!channel) {
      return NextResponse.json({ error: 'Canal Mirror indisponÃ­vel nesta conta.' }, { status: 409 });
    }
    const { data, error } = await db.rpc('create_scheduled_mirror_batch_reviewed', {
      p_account_id: accountId, p_created_by: userId,
      p_config_id: channel.id,
      p_body: normalizeScheduledTemplate(message), p_start_at: when.toISOString(),
      p_snapshot: snapshot, ...audience,
    });
    if (error) {
      if (error.message.includes('no eligible recipients')) {
        return NextResponse.json({ error: 'Esta seleÃ§Ã£o nÃ£o tem contatos com telefone disponÃ­veis para envio.' }, { status: 409 });
      }
      if (error.message.includes('recipient preview changed')) {
        return NextResponse.json({ error: 'A seleÃ§Ã£o mudou desde a prÃ©via. Confira os destinatÃ¡rios novamente.' }, { status: 409 });
      }
      throw error;
    }
    let originTagApplied = true;
    try {
      await tagScheduledBatchContacts(db, { accountId, batchId: data as string });
    } catch (tagError) {
      // The reviewed schedule already exists. Do not duplicate or interrupt it
      // because an auxiliary origin label needs repair.
      originTagApplied = false;
      console.error('[scheduled-messages] base origin tag failed:', tagError);
    }
    return NextResponse.json({ id: data, originTagApplied }, { status: 201 });
  } catch (error) { return toErrorResponse(error); }
}

export async function PATCH(request: Request) {
  try {
    const { accountId } = await caller();
    const body = await request.json().catch(() => ({})) as Record<string, unknown>;
    if (typeof body.batchId !== 'string' || !UUID.test(body.batchId) ||
      !['pause', 'resume', 'cancel', 'configure'].includes(String(body.action))) {
      return NextResponse.json({ error: 'AÃ§Ã£o invÃ¡lida.' }, { status: 400 });
    }
    if (body.action === 'configure') {
      const minutes = Number(body.intervalMinutes);
      const when = typeof body.startAt === 'string' ? new Date(body.startAt) : new Date(NaN);
      if (!Number.isInteger(minutes) || minutes < 2 || minutes > 1440 ||
        !Number.isFinite(when.getTime()) || when.getTime() < Date.now() - 60_000) {
        return NextResponse.json({ error: 'Informe um intervalo de 2 a 1440 minutos e um inÃ­cio futuro.' }, { status: 400 });
      }
      const db = supabaseAdmin();
      const { count, error: queuedError } = await db.from('scheduled_mirror_recipients')
        .select('id', { count: 'exact', head: true }).eq('account_id', accountId)
        .eq('batch_id', body.batchId).eq('status', 'queued');
      if (queuedError) throw queuedError;
      if (count) return NextResponse.json({ error: 'Aguarde o envio em andamento terminar antes de editar.' }, { status: 409 });
      const { data, error } = await db.from('scheduled_mirror_batches')
        .update({ send_interval_minutes: minutes, scheduled_at: when.toISOString() })
        .eq('account_id', accountId).eq('id', body.batchId).eq('status', 'paused')
        .select('id, status, scheduled_at, send_interval_minutes').maybeSingle();
      if (error) throw error;
      if (!data) return NextResponse.json({ error: 'Pause este agendamento antes de editar o intervalo.' }, { status: 409 });
      return NextResponse.json(data);
    }
    const { data, error } = await supabaseAdmin().rpc('set_scheduled_mirror_batch_status', {
      p_account_id: accountId, p_batch_id: body.batchId, p_action: body.action,
    });
    if (error) throw error;
    return NextResponse.json({ status: data });
  } catch (error) { return toErrorResponse(error); }
}
