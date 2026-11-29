import crypto from 'node:crypto';
import { NextResponse } from 'next/server';

import { requireRole, toErrorResponse } from '@/lib/auth/account';
import { mirrorStatusFromRow } from '@/lib/whatsapp/mirror-state';
import { providerCapabilities } from '@/lib/whatsapp/providers';

type ConnectionBody = {
  connection_id?: string;
  display_name?: string;
  default_pipeline_id?: string | null;
  auto_create_deals?: boolean;
  send_read_receipts?: boolean;
};

function optionalBoolean(value: unknown, field: string) {
  if (value === undefined) return undefined;
  if (typeof value !== 'boolean') throw new Error(`invalid_${field}`);
  return value;
}

function cleanName(value: unknown) {
  return typeof value === 'string' ? value.trim().slice(0, 80) : '';
}

async function validatePipeline(
  supabase: Awaited<ReturnType<typeof requireRole>>['supabase'],
  accountId: string,
  pipelineId: string | null
) {
  if (!pipelineId) return null;
  const { data, error } = await supabase
    .from('pipelines')
    .select('id')
    .eq('id', pipelineId)
    .eq('account_id', accountId)
    .eq('is_active', true)
    .maybeSingle();
  if (error || !data) throw new Error('invalid_pipeline');
  return data.id as string;
}

export async function GET() {
  try {
    const ctx = await requireRole('admin');
    const [
      { data: account, error: accountError },
      { data: rows, error },
      pipelinesResult,
    ] = await Promise.all([
      ctx.supabase
        .from('accounts')
        .select('max_whatsapp_connections')
        .eq('id', ctx.accountId)
        .single(),
      ctx.supabase
        .from('whatsapp_config')
        .select('*')
        .eq('account_id', ctx.accountId)
        .order('is_primary', { ascending: false })
        .order('created_at', { ascending: true }),
      ctx.supabase
        .from('pipelines')
        .select(
          'id, name, intake_stage_id, pipeline_stages!pipeline_stages_pipeline_id_fkey(id, name, position)'
        )
        .eq('account_id', ctx.accountId)
        .eq('is_active', true)
        .order('created_at', { ascending: true }),
    ]);

    if (accountError || error || pipelinesResult.error) {
      console.error('[whatsapp/connections] load failed:', {
        accountError,
        error,
        pipelinesError: pipelinesResult.error,
      });
      return NextResponse.json(
        { error: 'Não foi possível carregar os canais de WhatsApp.' },
        { status: 500 }
      );
    }

    const allRows = (rows || []) as Record<string, unknown>[];
    const connections = allRows
      .filter((row) => row.provider === 'baileys')
      .map((row) => ({
        id: row.id,
        display_name: row.display_name,
        is_primary: row.is_primary,
        default_pipeline_id: row.default_pipeline_id,
        auto_create_deals: row.auto_create_deals !== false,
        send_read_receipts: row.send_read_receipts === true,
        ...mirrorStatusFromRow(row),
      }));

    return NextResponse.json({
      connections,
      used_connections: allRows.length,
      max_connections: Number(account?.max_whatsapp_connections || 1),
      pipelines: pipelinesResult.data || [],
    });
  } catch (error) {
    return toErrorResponse(error);
  }
}

export async function POST(request: Request) {
  try {
    const ctx = await requireRole('admin');
    const body = (await request.json().catch(() => ({}))) as ConnectionBody;
    const displayName = cleanName(body.display_name) || 'Novo WhatsApp';
    const pipelineId = await validatePipeline(
      ctx.supabase,
      ctx.accountId,
      body.default_pipeline_id || null
    );
    const autoCreateDeals = optionalBoolean(
      body.auto_create_deals,
      'auto_create_deals'
    );
    const sendReadReceipts = optionalBoolean(
      body.send_read_receipts,
      'send_read_receipts'
    );

    const [{ count }, { data: account, error: accountError }] =
      await Promise.all([
        ctx.supabase
          .from('whatsapp_config')
          .select('id', { count: 'exact', head: true })
          .eq('account_id', ctx.accountId),
        ctx.supabase
          .from('accounts')
          .select('max_whatsapp_connections')
          .eq('id', ctx.accountId)
          .single(),
      ]);

    if (accountError || !account) {
      return NextResponse.json(
        { error: 'Não foi possível validar o limite desta conta.' },
        { status: 500 }
      );
    }
    if ((count || 0) >= Number(account.max_whatsapp_connections || 1)) {
      return NextResponse.json(
        {
          error:
            'O limite de WhatsApps desta conta foi atingido. Contrate um canal adicional para continuar.',
          code: 'connection_limit_reached',
        },
        { status: 409 }
      );
    }

    const now = new Date().toISOString();
    const { data, error } = await ctx.supabase
      .from('whatsapp_config')
      .insert({
        account_id: ctx.accountId,
        user_id: ctx.userId,
        display_name: displayName,
        is_primary: (count || 0) === 0,
        default_pipeline_id: pipelineId,
        auto_create_deals: autoCreateDeals ?? true,
        send_read_receipts: sendReadReceipts ?? false,
        provider: 'baileys',
        provider_mode: 'mirror',
        provider_status: 'disconnected',
        provider_desired_state: 'disconnected',
        provider_session_generation: 0,
        provider_session_clear_requested: false,
        provider_capabilities: providerCapabilities('baileys', 'mirror'),
        provider_webhook_token: crypto.randomBytes(24).toString('hex'),
        provider_updated_at: now,
        status: 'disconnected',
        updated_at: now,
      })
      .select('*')
      .single();

    if (error || !data) {
      console.error('[whatsapp/connections] create failed:', error);
      const limitReached = error?.message?.includes('connection limit reached');
      return NextResponse.json(
        {
          error: limitReached
            ? 'O limite de WhatsApps desta conta foi atingido.'
            : 'Não foi possível criar o canal de WhatsApp.',
        },
        { status: limitReached ? 409 : 500 }
      );
    }

    return NextResponse.json(
      {
        connection: {
          id: data.id,
          display_name: data.display_name,
          is_primary: data.is_primary,
          default_pipeline_id: data.default_pipeline_id,
          auto_create_deals: data.auto_create_deals !== false,
          send_read_receipts: data.send_read_receipts === true,
          ...mirrorStatusFromRow(data as Record<string, unknown>),
        },
      },
      { status: 201 }
    );
  } catch (error) {
    if (error instanceof Error && error.message.startsWith('invalid_')) {
      return NextResponse.json(
        { error: 'Configuração do canal inválida.' },
        { status: 400 }
      );
    }
    return toErrorResponse(error);
  }
}

export async function PATCH(request: Request) {
  try {
    const ctx = await requireRole('admin');
    const body = (await request.json().catch(() => ({}))) as ConnectionBody;
    if (!body.connection_id) {
      return NextResponse.json(
        { error: 'connection_id é obrigatório.' },
        { status: 400 }
      );
    }

    const updates: Record<string, unknown> = {
      updated_at: new Date().toISOString(),
    };
    if (body.display_name !== undefined) {
      const name = cleanName(body.display_name);
      if (!name) {
        return NextResponse.json(
          { error: 'Informe um nome para o WhatsApp.' },
          { status: 400 }
        );
      }
      updates.display_name = name;
    }
    if (body.default_pipeline_id !== undefined) {
      updates.default_pipeline_id = await validatePipeline(
        ctx.supabase,
        ctx.accountId,
        body.default_pipeline_id || null
      );
      updates.default_stage_id = null;
    }
    const autoCreateDeals = optionalBoolean(
      body.auto_create_deals,
      'auto_create_deals'
    );
    if (autoCreateDeals !== undefined) {
      updates.auto_create_deals = autoCreateDeals;
    }
    const sendReadReceipts = optionalBoolean(
      body.send_read_receipts,
      'send_read_receipts'
    );
    if (sendReadReceipts !== undefined) {
      updates.send_read_receipts = sendReadReceipts;
    }

    const { data, error } = await ctx.supabase
      .from('whatsapp_config')
      .update(updates)
      .eq('id', body.connection_id)
      .eq('account_id', ctx.accountId)
      .select('*')
      .maybeSingle();

    if (error || !data) {
      console.error('[whatsapp/connections] update failed:', error);
      return NextResponse.json(
        { error: 'Não foi possível atualizar o canal.' },
        { status: error ? 500 : 404 }
      );
    }

    return NextResponse.json({
      connection: {
        id: data.id,
        display_name: data.display_name,
        is_primary: data.is_primary,
        default_pipeline_id: data.default_pipeline_id,
        auto_create_deals: data.auto_create_deals !== false,
        send_read_receipts: data.send_read_receipts === true,
        ...mirrorStatusFromRow(data as Record<string, unknown>),
      },
    });
  } catch (error) {
    if (error instanceof Error && error.message.startsWith('invalid_')) {
      return NextResponse.json(
        { error: 'Configuração do canal inválida.' },
        { status: 400 }
      );
    }
    return toErrorResponse(error);
  }
}
