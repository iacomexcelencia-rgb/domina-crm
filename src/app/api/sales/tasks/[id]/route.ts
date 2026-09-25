import { NextResponse } from 'next/server';

import { toErrorResponse } from '@/lib/auth/account';
import { requireAccountFeature } from '@/lib/product-access/server';
import type { SalesTaskPriority, SalesTaskStatus } from '@/types';

const STATUSES = new Set<SalesTaskStatus>([
  'open',
  'in_progress',
  'completed',
  'cancelled',
]);
const PRIORITIES = new Set<SalesTaskPriority>([
  'low',
  'normal',
  'high',
  'urgent',
]);

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const context = await requireAccountFeature('sales_actions', 'agent');
    const { id } = await params;
    const body = (await request.json().catch(() => null)) as
      | {
          title?: string;
          details?: string | null;
          status?: SalesTaskStatus;
          priority?: SalesTaskPriority;
          due_at?: string | null;
          assigned_to?: string | null;
          is_primary?: boolean;
        }
      | null;
    if (!body) {
      return NextResponse.json({ error: 'invalid JSON' }, { status: 400 });
    }
    if (body.status && !STATUSES.has(body.status)) {
      return NextResponse.json({ error: 'invalid status' }, { status: 400 });
    }
    if (body.priority && !PRIORITIES.has(body.priority)) {
      return NextResponse.json({ error: 'invalid priority' }, { status: 400 });
    }

    const update: Record<string, unknown> = {};
    for (const key of [
      'title',
      'details',
      'status',
      'priority',
      'due_at',
      'assigned_to',
      'is_primary',
    ] as const) {
      if (body[key] !== undefined) update[key] = body[key];
    }
    if (typeof update.title === 'string') {
      update.title = update.title.trim();
      if (!update.title) {
        return NextResponse.json(
          { error: 'title cannot be empty' },
          { status: 400 }
        );
      }
    }

    const { data, error } = await context.supabase
      .from('sales_tasks')
      .update(update)
      .eq('id', id)
      .eq('account_id', context.accountId)
      .select()
      .maybeSingle();
    if (error) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }
    if (!data) {
      return NextResponse.json({ error: 'task not found' }, { status: 404 });
    }
    return NextResponse.json({ task: data });
  } catch (error) {
    return toErrorResponse(error);
  }
}
