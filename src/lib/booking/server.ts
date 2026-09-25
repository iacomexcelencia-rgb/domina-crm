import type { SupabaseClient } from '@supabase/supabase-js';

import {
  getGoogleAccessToken,
  queryGoogleFreeBusy,
} from '@/lib/integrations/google/client';
import type {
  GoogleCalendarLinkRow,
  GoogleConnectionRow,
} from '@/lib/integrations/google/types';
import { getMicrosoftAccessToken } from '@/lib/integrations/microsoft/client';
import { queryMicrosoftBusy } from '@/lib/integrations/microsoft/sync';
import type {
  MicrosoftCalendarLinkRow,
  MicrosoftConnectionRow,
} from '@/lib/integrations/microsoft/types';
import { generateAvailableSlots, isValidAvailability } from './slots';

export interface BookingTypeRow {
  id: string;
  account_id: string;
  owner_user_id: string;
  calendar_link_id: string | null;
  microsoft_calendar_link_id: string | null;
  name: string;
  description: string | null;
  duration_minutes: number;
  slot_interval_minutes: number;
  buffer_before_minutes: number;
  buffer_after_minutes: number;
  minimum_notice_minutes: number;
  booking_window_days: number;
  timezone: string;
  availability: unknown;
  confirmation_message: string | null;
  is_active: boolean;
}

export async function loadPublicBookingType(db: SupabaseClient, id: string) {
  const { data, error } = await db
    .from('booking_types')
    .select('*')
    .eq('id', id)
    .eq('is_active', true)
    .maybeSingle();
  if (error) throw error;
  return (data as BookingTypeRow | null) ?? null;
}

function utcDateRange(date: string) {
  const start = new Date(`${date}T00:00:00.000Z`);
  const end = new Date(start.getTime() + 36 * 60 * 60 * 1000);
  start.setUTCHours(start.getUTCHours() - 18);
  return { start: start.toISOString(), end: end.toISOString() };
}

export async function bookingAvailability(input: {
  db: SupabaseClient;
  bookingType: BookingTypeRow;
  date: string;
  now?: Date;
  excludeAppointmentId?: string;
}) {
  if (!isValidAvailability(input.bookingType.availability)) {
    throw new Error('Booking availability configuration is invalid');
  }
  const range = utcDateRange(input.date);
  let appointmentsQuery = input.db
    .from('contact_appointments')
    .select('scheduled_at, ends_at')
    .eq('account_id', input.bookingType.account_id)
    .eq('user_id', input.bookingType.owner_user_id)
    .eq('status', 'scheduled')
    .lt('scheduled_at', range.end)
    .gt('ends_at', range.start);
  if (input.excludeAppointmentId) {
    appointmentsQuery = appointmentsQuery.neq('id', input.excludeAppointmentId);
  }
  const { data: appointments, error: appointmentError } =
    await appointmentsQuery;
  if (appointmentError) throw appointmentError;
  const busy = (appointments ?? []).map((appointment) => ({
    start: appointment.scheduled_at,
    end: appointment.ends_at,
  }));

  if (input.bookingType.calendar_link_id) {
    const { data: calendar, error: calendarError } = await input.db
      .from('google_calendar_links')
      .select('*')
      .eq('id', input.bookingType.calendar_link_id)
      .eq('account_id', input.bookingType.account_id)
      .eq('sync_enabled', true)
      .maybeSingle();
    if (calendarError) throw calendarError;
    if (calendar) {
      const typedCalendar = calendar as GoogleCalendarLinkRow;
      const { data: connection, error: connectionError } = await input.db
        .from('external_connections')
        .select('*')
        .eq('id', typedCalendar.connection_id)
        .eq('account_id', input.bookingType.account_id)
        .eq('status', 'active')
        .maybeSingle();
      if (connectionError) throw connectionError;
      if (connection) {
        const accessToken = await getGoogleAccessToken(
          input.db,
          connection as GoogleConnectionRow
        );
        const googleBusy = await queryGoogleFreeBusy({
          accessToken,
          calendarId: typedCalendar.external_calendar_id,
          timeMin: range.start,
          timeMax: range.end,
          timeZone: input.bookingType.timezone,
        });
        busy.push(...googleBusy);
      }
    }
  }

  if (input.bookingType.microsoft_calendar_link_id) {
    const { data: calendar, error: calendarError } = await input.db
      .from('microsoft_calendar_links')
      .select('*')
      .eq('id', input.bookingType.microsoft_calendar_link_id)
      .eq('account_id', input.bookingType.account_id)
      .eq('sync_enabled', true)
      .maybeSingle();
    if (calendarError) throw calendarError;
    if (calendar) {
      const typedCalendar = calendar as MicrosoftCalendarLinkRow;
      const { data: connection, error: connectionError } = await input.db
        .from('external_connections')
        .select('*')
        .eq('id', typedCalendar.connection_id)
        .eq('account_id', input.bookingType.account_id)
        .eq('status', 'active')
        .maybeSingle();
      if (connectionError) throw connectionError;
      if (connection) {
        const accessToken = await getMicrosoftAccessToken(
          input.db,
          connection as MicrosoftConnectionRow
        );
        const microsoftBusy = await queryMicrosoftBusy({
          accessToken,
          calendarId: typedCalendar.external_calendar_id,
          start: range.start,
          end: range.end,
        });
        busy.push(...microsoftBusy);
      }
    }
  }

  return generateAvailableSlots({
    date: input.date,
    timeZone: input.bookingType.timezone,
    availability: input.bookingType.availability,
    durationMinutes: input.bookingType.duration_minutes,
    intervalMinutes: input.bookingType.slot_interval_minutes,
    minimumNoticeMinutes: input.bookingType.minimum_notice_minutes,
    bufferBeforeMinutes: input.bookingType.buffer_before_minutes,
    bufferAfterMinutes: input.bookingType.buffer_after_minutes,
    busy,
    now: input.now,
  });
}

export function publicBookingTypeView(bookingType: BookingTypeRow) {
  return {
    id: bookingType.id,
    name: bookingType.name,
    description: bookingType.description,
    durationMinutes: bookingType.duration_minutes,
    timezone: bookingType.timezone,
    bookingWindowDays: bookingType.booking_window_days,
    confirmationMessage: bookingType.confirmation_message,
  };
}
