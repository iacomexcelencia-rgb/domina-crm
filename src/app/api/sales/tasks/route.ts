import { NextResponse } from 'next/server';

import { toErrorResponse } from '@/lib/auth/account';
import { requireAccountFeature } from '@/lib/product-access/server';
import type {
  SalesTaskOrigin,
  SalesTaskPriority,
  SalesTaskType,
} from '@/types';

const TASK_TYPES = new Set<SalesTaskType>([
  'call',
  'message',
  'meeting',
  'follow_up',
  'other',
]);
const PRIORITIES = new Set<SalesTaskPriority>([
  'low',
  'normal',
  'high',
  'urgent',
]);
const ORIGINS = new Set<SalesTaskOrigin>([
  'manual',
  'automation',
  'ai',
  'system',
]);

export async function GET(request: Request) {
  try {
    const context = await requireAccountFeature('sales_actions');
    const url = new URL(request.url);
    const status = url.searchParams.get('status');
    const assignedTo = url.searchParams.get('assigned_to');
    const dealId = url.searchParams.get('deal_id');

    let query = context.supabase
      .from('sales_tasks')
      .select(
        '*, contact:contacts(id,name,phone,company), deal:deals(id,title,pipeline_id,stage_id), assignee:profiles!sales_tasks_assigned_to_fkey(id,user_id,full_name)'
      )
      .eq('account_id', context.accountId)
      .order('due_at', { ascending: true, nullsFirst: false })
      .order('created_at', { ascending: false });

    if (status) query = query.eq('status', status);
    if (assignedTo) query = query.eq('assigned_to', assignedTo);
    if (dealId) query = query.eq('deal_id', dealId);

    const { data, error } = await query;
    if (error) throw error;
    return NextResponse.json({ tasks: data ?? [] });
  } catch (error) {
    return toErrorResponse(error);
  }
}

export async function POST(request: Request) {
  try {
    const context = await requireAccountFeature('sales_actions', 'agent');
    const body = (await request.json().catch(() => null)) as
      | {
          title?: string;
          details?: string | null;
          task_type?: SalesTaskType;
          priority?: SalesTaskPriority;
          origin?: SalesTaskOrigin;
          due_at?: string | null;
          contact_id?: string | null;
          deal_id?: string | null;
          conversation_id?: string | null;
          assigned_to?: string | null;
          is_primary?: boolean;
        }
      | null;

    if (!body?.title?.trim()) {
      return NextResponse.json({ error: 'title is required' }, { status: 400 });
    }
    if (body.task_type && !TASK_TYPES.has(body.task_type)) {
      return NextResponse.json({ error: 'invalid task_type' }, { status: 400 });
    }
    if (body.priority && !PRIORITIES.has(body.priority)) {
      return NextResponse.json({ error: 'invalid priority' }, { status: 400 });
    }
    if (body.origin && !ORIGINS.has(body.origin)) {
      return NextResponse.json({ error: 'invalid origin' }, { status: 400 });
    }

    const { data, error } = await context.supabase
      .from('sales_tasks')
      .insert({
        account_id: context.accountId,
        created_by: context.userId,
        title: body.title.trim(),
        details: body.details?.trim() || null,
        task_type: body.task_type ?? 'follow_up',
        priority: body.priority ?? 'normal',
        origin: body.origin ?? 'manual',
        due_at: body.due_at ?? null,
        contact_id: body.contact_id ?? null,
        deal_id: body.deal_id ?? null,
        conversation_id: body.conversation_id ?? null,
        assigned_to: body.assigned_to ?? null,
        is_primary: body.is_primary ?? Boolean(body.deal_id),
      })
      .select()
      .single();

    if (error) {
      const conflict = error.code === '23505';
      return NextResponse.json(
        {
          error: conflict
            ? 'Este negócio já possui uma próxima ação principal aberta.'
            : error.message,
        },
        { status: conflict ? 409 : 400 }
      );
    }
    return NextResponse.json({ task: data }, { status: 201 });
  } catch (error) {
    return toErrorResponse(error);
  }
}
