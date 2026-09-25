import { NextResponse } from 'next/server';

import { toErrorResponse } from '@/lib/auth/account';
import {
  FeatureUnavailableError,
  requireAccountFeature,
} from '@/lib/product-access/server';
import {
  checkRateLimit,
  rateLimitResponse,
  RATE_LIMITS,
} from '@/lib/rate-limit';

export const runtime = 'nodejs';

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const context = await requireAccountFeature('google_integrations', 'agent');
    if (!context.capabilities.features.sales_actions) {
      throw new FeatureUnavailableError('sales_actions');
    }
    const limit = checkRateLimit(
      `microsoft-email-task:${context.userId}`,
      RATE_LIMITS.adminAction
    );
    if (!limit.success) return rateLimitResponse(limit);
    const { id } = await params;
    const body = (await request.json().catch(() => null)) as {
      title?: string;
      dueAt?: string | null;
    } | null;
    const { data: message, error: messageError } = await context.supabase
      .from('microsoft_email_messages')
      .select('id,contact_id,subject')
      .eq('id', id)
      .eq('account_id', context.accountId)
      .maybeSingle();
    if (messageError) throw messageError;
    if (!message) {
      return NextResponse.json(
        { error: 'E-mail não encontrado.' },
        { status: 404 }
      );
    }
    if (!message.contact_id) {
      return NextResponse.json(
        { error: 'Associe o e-mail a um contato antes de criar a tarefa.' },
        { status: 409 }
      );
    }
    const title =
      body?.title?.trim() ||
      `Responder e-mail: ${message.subject || 'Sem assunto'}`;
    if (title.length > 240) {
      return NextResponse.json(
        { error: 'Título muito longo.' },
        { status: 400 }
      );
    }
    const dueAt = body?.dueAt
      ? new Date(body.dueAt)
      : new Date(Date.now() + 24 * 60 * 60 * 1000);
    if (!Number.isFinite(dueAt.getTime())) {
      return NextResponse.json({ error: 'Prazo inválido.' }, { status: 400 });
    }
    const { data: profile, error: profileError } = await context.supabase
      .from('profiles')
      .select('id')
      .eq('user_id', context.userId)
      .eq('account_id', context.accountId)
      .single();
    if (profileError) throw profileError;
    const { data: task, error } = await context.supabase
      .from('sales_tasks')
      .insert({
        account_id: context.accountId,
        contact_id: message.contact_id,
        created_by: context.userId,
        assigned_to: profile.id,
        title,
        details: `Criada a partir do e-mail ${message.subject || 'sem assunto'}.`,
        task_type: 'follow_up',
        priority: 'normal',
        status: 'open',
        origin: 'manual',
        due_at: dueAt.toISOString(),
      })
      .select('id')
      .single();
    if (error) throw error;
    const { error: linkError } = await context.supabase
      .from('microsoft_email_messages')
      .update({ sales_task_id: task.id })
      .eq('id', message.id)
      .eq('account_id', context.accountId);
    if (linkError) throw linkError;
    return NextResponse.json({ taskId: task.id }, { status: 201 });
  } catch (error) {
    return toErrorResponse(error);
  }
}
