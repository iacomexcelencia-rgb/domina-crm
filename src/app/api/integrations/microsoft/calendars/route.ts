import { NextResponse } from 'next/server';

import { toErrorResponse } from '@/lib/auth/account';
import {
  getMicrosoftAccessToken,
  listMicrosoftCalendars,
} from '@/lib/integrations/microsoft/client';
import { loadMicrosoftConnection } from '@/lib/integrations/microsoft/server';
import { requireAccountFeature } from '@/lib/product-access/server';
import {
  checkRateLimit,
  rateLimitResponse,
  RATE_LIMITS,
} from '@/lib/rate-limit';
import { supabaseAdmin } from '@/lib/supabase/admin';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    const context = await requireAccountFeature('google_integrations', 'admin');
    const limit = checkRateLimit(
      `microsoft-calendars:${context.userId}`,
      RATE_LIMITS.adminAction
    );
    if (!limit.success) return rateLimitResponse(limit);
    const admin = supabaseAdmin();
    const connection = await loadMicrosoftConnection(
      admin,
      context.accountId,
      context.userId
    );
    if (!connection || connection.status !== 'active') {
      return NextResponse.json(
        { error: 'Conecte sua conta Microsoft primeiro.' },
        { status: 409 }
      );
    }
    const accessToken = await getMicrosoftAccessToken(admin, connection);
    const [calendars, { data: selected }] = await Promise.all([
      listMicrosoftCalendars(accessToken),
      admin
        .from('microsoft_calendar_links')
        .select('external_calendar_id')
        .eq('account_id', context.accountId)
        .eq('user_id', context.userId)
        .eq('is_primary', true)
        .maybeSingle(),
    ]);
    return NextResponse.json({
      calendars: calendars
        .filter((calendar) => calendar.canEdit !== false)
        .map((calendar) => ({
          id: calendar.id,
          name: calendar.name,
          timezone: 'America/Fortaleza',
          primary: calendar.isDefaultCalendar === true,
        })),
      selectedCalendarId: selected?.external_calendar_id || null,
    });
  } catch (error) {
    return toErrorResponse(error);
  }
}

export async function POST(request: Request) {
  try {
    const context = await requireAccountFeature('google_integrations', 'admin');
    const limit = checkRateLimit(
      `microsoft-calendar-select:${context.userId}`,
      RATE_LIMITS.adminAction
    );
    if (!limit.success) return rateLimitResponse(limit);
    const body = (await request.json().catch(() => null)) as {
      calendarId?: string;
    } | null;
    if (!body?.calendarId || body.calendarId.length > 512) {
      return NextResponse.json(
        { error: 'Calendário inválido.' },
        { status: 400 }
      );
    }
    const admin = supabaseAdmin();
    const connection = await loadMicrosoftConnection(
      admin,
      context.accountId,
      context.userId
    );
    if (!connection || connection.status !== 'active') {
      return NextResponse.json(
        { error: 'Conecte sua conta Microsoft primeiro.' },
        { status: 409 }
      );
    }
    const accessToken = await getMicrosoftAccessToken(admin, connection);
    const calendars = await listMicrosoftCalendars(accessToken);
    const selected = calendars.find(
      (calendar) =>
        calendar.id === body.calendarId && calendar.canEdit !== false
    );
    if (!selected) {
      return NextResponse.json(
        { error: 'Calendário não encontrado.' },
        { status: 404 }
      );
    }
    await admin
      .from('microsoft_calendar_links')
      .update({ is_primary: false })
      .eq('account_id', context.accountId)
      .eq('user_id', context.userId);
    const { data: link, error } = await admin
      .from('microsoft_calendar_links')
      .upsert(
        {
          account_id: context.accountId,
          connection_id: connection.id,
          user_id: context.userId,
          external_calendar_id: selected.id,
          calendar_name: selected.name,
          timezone: 'America/Fortaleza',
          is_primary: true,
          sync_enabled: true,
          delta_link_encrypted: null,
        },
        { onConflict: 'connection_id,external_calendar_id' }
      )
      .select('id')
      .single();
    if (error) throw error;
    await admin.from('external_connection_events').insert({
      account_id: context.accountId,
      connection_id: connection.id,
      actor_user_id: context.userId,
      event_type: 'calendar_selected',
      details: {
        provider: 'microsoft',
        calendarId: selected.id,
        calendarLinkId: link.id,
      },
    });
    return NextResponse.json({ ok: true, calendarLinkId: link.id });
  } catch (error) {
    return toErrorResponse(error);
  }
}
