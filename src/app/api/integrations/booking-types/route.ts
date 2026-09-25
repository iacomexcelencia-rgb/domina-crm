import { NextResponse } from 'next/server';

import { toErrorResponse } from '@/lib/auth/account';
import { isValidAvailability } from '@/lib/booking/slots';
import { requireAccountFeature } from '@/lib/product-access/server';
import {
  checkRateLimit,
  rateLimitResponse,
  RATE_LIMITS,
} from '@/lib/rate-limit';
import { createSignedToken } from '@/lib/signed-token';
import { supabaseAdmin } from '@/lib/supabase/admin';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const DEFAULT_AVAILABILITY = {
  '1': [
    ['09:00', '12:00'],
    ['14:00', '18:00'],
  ],
  '2': [
    ['09:00', '12:00'],
    ['14:00', '18:00'],
  ],
  '3': [
    ['09:00', '12:00'],
    ['14:00', '18:00'],
  ],
  '4': [
    ['09:00', '12:00'],
    ['14:00', '18:00'],
  ],
  '5': [
    ['09:00', '12:00'],
    ['14:00', '18:00'],
  ],
};

function integer(value: unknown, fallback: number, min: number, max: number) {
  const parsed = Number(value ?? fallback);
  if (!Number.isInteger(parsed) || parsed < min || parsed > max) {
    throw new Error('invalid_number');
  }
  return parsed;
}

export async function GET(request: Request) {
  try {
    const context = await requireAccountFeature('google_integrations', 'admin');
    const { data, error } = await context.supabase
      .from('booking_types')
      .select('*')
      .eq('account_id', context.accountId)
      .order('created_at', { ascending: false });
    if (error) throw error;
    const origin = new URL(request.url).origin;
    return NextResponse.json({
      bookingTypes: (data ?? []).map((item) => ({
        ...item,
        publicUrl: `${origin}/book/${createSignedToken('booking_type', {
          bookingTypeId: item.id,
        })}`,
      })),
    });
  } catch (error) {
    return toErrorResponse(error);
  }
}

export async function POST(request: Request) {
  try {
    const context = await requireAccountFeature('google_integrations', 'admin');
    const limit = checkRateLimit(
      `booking-type-create:${context.userId}`,
      RATE_LIMITS.adminAction
    );
    if (!limit.success) return rateLimitResponse(limit);
    const body = (await request.json().catch(() => null)) as Record<
      string,
      unknown
    > | null;
    const name = typeof body?.name === 'string' ? body.name.trim() : '';
    const description =
      typeof body?.description === 'string' ? body.description.trim() : '';
    const timezone =
      typeof body?.timezone === 'string'
        ? body.timezone.trim()
        : 'America/Fortaleza';
    const availability = body?.availability ?? DEFAULT_AVAILABILITY;
    if (
      !name ||
      name.length > 160 ||
      description.length > 2000 ||
      !isValidAvailability(availability)
    ) {
      return NextResponse.json(
        { error: 'Dados do tipo de reunião inválidos.' },
        { status: 400 }
      );
    }
    try {
      new Intl.DateTimeFormat('pt-BR', { timeZone: timezone }).format(
        new Date()
      );
    } catch {
      return NextResponse.json(
        { error: 'Fuso horário inválido.' },
        { status: 400 }
      );
    }
    let calendarLinkId =
      typeof body?.calendarLinkId === 'string' ? body.calendarLinkId : null;
    let microsoftCalendarLinkId =
      typeof body?.microsoftCalendarLinkId === 'string'
        ? body.microsoftCalendarLinkId
        : null;
    const calendarProvider =
      body?.calendarProvider === 'microsoft'
        ? 'microsoft'
        : body?.calendarProvider === 'none'
          ? 'none'
          : 'google';
    const admin = supabaseAdmin();
    if (calendarProvider === 'google' && calendarLinkId) {
      const { data: calendar } = await admin
        .from('google_calendar_links')
        .select('id')
        .eq('id', calendarLinkId)
        .eq('account_id', context.accountId)
        .eq('user_id', context.userId)
        .maybeSingle();
      if (!calendar) calendarLinkId = null;
    }
    if (calendarProvider === 'google' && !calendarLinkId) {
      const { data: calendar } = await admin
        .from('google_calendar_links')
        .select('id')
        .eq('account_id', context.accountId)
        .eq('user_id', context.userId)
        .eq('is_primary', true)
        .maybeSingle();
      calendarLinkId = calendar?.id || null;
    }
    if (calendarProvider === 'microsoft' && microsoftCalendarLinkId) {
      const { data: calendar } = await admin
        .from('microsoft_calendar_links')
        .select('id')
        .eq('id', microsoftCalendarLinkId)
        .eq('account_id', context.accountId)
        .eq('user_id', context.userId)
        .maybeSingle();
      if (!calendar) microsoftCalendarLinkId = null;
    }
    if (calendarProvider === 'microsoft' && !microsoftCalendarLinkId) {
      const { data: calendar } = await admin
        .from('microsoft_calendar_links')
        .select('id')
        .eq('account_id', context.accountId)
        .eq('user_id', context.userId)
        .eq('is_primary', true)
        .maybeSingle();
      microsoftCalendarLinkId = calendar?.id || null;
    }
    if (calendarProvider !== 'google') calendarLinkId = null;
    if (calendarProvider !== 'microsoft') microsoftCalendarLinkId = null;
    const { data, error } = await context.supabase
      .from('booking_types')
      .insert({
        account_id: context.accountId,
        owner_user_id: context.userId,
        calendar_link_id: calendarLinkId,
        microsoft_calendar_link_id: microsoftCalendarLinkId,
        name,
        description: description || null,
        duration_minutes: integer(body?.durationMinutes, 30, 5, 480),
        slot_interval_minutes: integer(body?.slotIntervalMinutes, 30, 5, 240),
        buffer_before_minutes: integer(body?.bufferBeforeMinutes, 0, 0, 240),
        buffer_after_minutes: integer(body?.bufferAfterMinutes, 0, 0, 240),
        minimum_notice_minutes: integer(
          body?.minimumNoticeMinutes,
          120,
          0,
          43200
        ),
        booking_window_days: integer(body?.bookingWindowDays, 60, 1, 365),
        timezone,
        availability,
        confirmation_message:
          typeof body?.confirmationMessage === 'string'
            ? body.confirmationMessage.trim().slice(0, 2000) || null
            : null,
      })
      .select('id')
      .single();
    if (error) throw error;
    return NextResponse.json(
      {
        id: data.id,
        publicUrl: `${new URL(request.url).origin}/book/${createSignedToken(
          'booking_type',
          { bookingTypeId: data.id }
        )}`,
      },
      { status: 201 }
    );
  } catch (error) {
    if (error instanceof Error && error.message === 'invalid_number') {
      return NextResponse.json(
        { error: 'Limites de agenda inválidos.' },
        { status: 400 }
      );
    }
    return toErrorResponse(error);
  }
}
