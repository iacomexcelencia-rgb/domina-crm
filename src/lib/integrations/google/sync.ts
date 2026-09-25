import type { SupabaseClient } from '@supabase/supabase-js';

import { decrypt, encrypt } from '@/lib/whatsapp/encryption';
import {
  createGoogleCalendarEvent,
  deleteGoogleCalendarEvent,
  getGmailMessage,
  getGoogleCalendarEvent,
  getGoogleAccessToken,
  GoogleApiError,
  listGmailMessages,
  listGoogleCalendarEvents,
  updateGoogleCalendarEvent,
} from './client';
import { parseGoogleMessage } from './gmail';
import type {
  GoogleCalendarEvent,
  GoogleCalendarLinkRow,
  GoogleConnectionRow,
} from './types';

interface AppointmentRow {
  id: string;
  account_id: string;
  contact_id: string;
  user_id: string;
  title: string;
  scheduled_at: string;
  ends_at: string;
  duration_minutes: number;
  timezone: string;
  details: string | null;
  status: 'scheduled' | 'completed' | 'cancelled';
}

async function loadConnection(
  db: SupabaseClient,
  connectionId: string,
  accountId: string
) {
  const { data, error } = await db
    .from('external_connections')
    .select('*')
    .eq('id', connectionId)
    .eq('account_id', accountId)
    .eq('provider', 'google')
    .maybeSingle();
  if (error) throw error;
  if (!data) throw new Error('Google connection not found');
  return data as GoogleConnectionRow;
}

async function loadPrimaryCalendar(
  db: SupabaseClient,
  accountId: string,
  userId: string
) {
  const { data, error } = await db
    .from('google_calendar_links')
    .select('*')
    .eq('account_id', accountId)
    .eq('user_id', userId)
    .eq('is_primary', true)
    .eq('sync_enabled', true)
    .maybeSingle();
  if (error) throw error;
  return (data as GoogleCalendarLinkRow | null) ?? null;
}

async function calendarEventBody(
  db: SupabaseClient,
  appointment: AppointmentRow
) {
  const { data: contact, error } = await db
    .from('contacts')
    .select('name, email, phone, company')
    .eq('id', appointment.contact_id)
    .eq('account_id', appointment.account_id)
    .maybeSingle();
  if (error) throw error;
  const description = [
    appointment.details,
    contact?.name ? `Contato: ${contact.name}` : null,
    contact?.phone ? `Telefone: ${contact.phone}` : null,
    contact?.company ? `Empresa: ${contact.company}` : null,
    'Sincronizado pelo DOMINA CRM',
  ]
    .filter(Boolean)
    .join('\n');
  return {
    summary: appointment.title,
    description,
    start: {
      dateTime: appointment.scheduled_at,
      timeZone: appointment.timezone,
    },
    end: { dateTime: appointment.ends_at, timeZone: appointment.timezone },
    ...(contact?.email
      ? {
          attendees: [
            { email: contact.email, displayName: contact.name || undefined },
          ],
        }
      : {}),
    extendedProperties: {
      private: {
        dominaAppointmentId: appointment.id,
        dominaAccountId: appointment.account_id,
      },
    },
  };
}

export async function pushAppointmentToGoogle(input: {
  db: SupabaseClient;
  accountId: string;
  appointmentId: string;
  userId: string;
  action: 'upsert' | 'delete';
}) {
  const calendar = await loadPrimaryCalendar(
    input.db,
    input.accountId,
    input.userId
  );
  if (!calendar) return { skipped: 'no_primary_calendar' as const };
  const connection = await loadConnection(
    input.db,
    calendar.connection_id,
    input.accountId
  );
  const accessToken = await getGoogleAccessToken(input.db, connection);
  const { data: existingLink, error: linkError } = await input.db
    .from('calendar_event_links')
    .select('*')
    .eq('calendar_link_id', calendar.id)
    .eq('appointment_id', input.appointmentId)
    .maybeSingle();
  if (linkError) throw linkError;

  if (input.action === 'delete') {
    if (existingLink?.external_event_id) {
      await deleteGoogleCalendarEvent({
        accessToken,
        calendarId: calendar.external_calendar_id,
        eventId: existingLink.external_event_id,
      });
      await input.db
        .from('calendar_event_links')
        .update({
          external_status: 'cancelled',
          last_pushed_at: new Date().toISOString(),
        })
        .eq('id', existingLink.id);
    }
    return { deleted: Boolean(existingLink) };
  }

  const { data: appointment, error: appointmentError } = await input.db
    .from('contact_appointments')
    .select(
      'id,account_id,contact_id,user_id,title,scheduled_at,ends_at,duration_minutes,timezone,details,status'
    )
    .eq('id', input.appointmentId)
    .eq('account_id', input.accountId)
    .maybeSingle();
  if (appointmentError) throw appointmentError;
  if (!appointment) return { skipped: 'appointment_missing' as const };

  if (appointment.status === 'cancelled') {
    if (existingLink?.external_event_id) {
      await deleteGoogleCalendarEvent({
        accessToken,
        calendarId: calendar.external_calendar_id,
        eventId: existingLink.external_event_id,
      });
      await input.db
        .from('calendar_event_links')
        .update({
          external_status: 'cancelled',
          last_pushed_at: new Date().toISOString(),
        })
        .eq('id', existingLink.id);
    }
    return { cancelled: true };
  }

  const body = await calendarEventBody(input.db, appointment as AppointmentRow);
  let event: GoogleCalendarEvent;
  if (existingLink?.external_event_id) {
    event = await updateGoogleCalendarEvent({
      accessToken,
      calendarId: calendar.external_calendar_id,
      eventId: existingLink.external_event_id,
      event: body,
    });
  } else {
    const deterministicEventId = `domina${input.appointmentId.replaceAll('-', '')}`;
    try {
      event = await createGoogleCalendarEvent({
        accessToken,
        calendarId: calendar.external_calendar_id,
        event: {
          ...body,
          // Google accepts client-supplied base32hex event IDs. A stable ID
          // makes a provider retry idempotent even if our database write was
          // interrupted after Google accepted the first request.
          id: deterministicEventId,
        },
      });
    } catch (error) {
      if (!(error instanceof GoogleApiError) || error.status !== 409)
        throw error;
      event = await getGoogleCalendarEvent({
        accessToken,
        calendarId: calendar.external_calendar_id,
        eventId: deterministicEventId,
      });
    }
  }

  const { error: upsertError } = await input.db
    .from('calendar_event_links')
    .upsert(
      {
        account_id: input.accountId,
        calendar_link_id: calendar.id,
        appointment_id: input.appointmentId,
        external_event_id: event.id,
        external_etag: event.etag || null,
        external_status: event.status || 'confirmed',
        html_link: event.htmlLink || null,
        provider_updated_at: event.updated || null,
        last_pushed_at: new Date().toISOString(),
      },
      { onConflict: 'calendar_link_id,external_event_id' }
    );
  if (upsertError) throw upsertError;
  return { eventId: event.id };
}

function eventTimes(event: GoogleCalendarEvent) {
  if (!event.start?.dateTime || !event.end?.dateTime) return null;
  const start = new Date(event.start.dateTime);
  const end = new Date(event.end.dateTime);
  if (!Number.isFinite(start.getTime()) || !Number.isFinite(end.getTime())) {
    return null;
  }
  return {
    start: start.toISOString(),
    end: end.toISOString(),
    durationMinutes: Math.max(
      5,
      Math.round((end.getTime() - start.getTime()) / 60_000)
    ),
  };
}

async function pullCalendarEvent(input: {
  db: SupabaseClient;
  accountId: string;
  calendar: GoogleCalendarLinkRow;
  event: GoogleCalendarEvent;
}) {
  const embeddedAppointmentId =
    input.event.extendedProperties?.private?.dominaAppointmentId;
  const { data: foundLink, error: linkError } = await input.db
    .from('calendar_event_links')
    .select('*')
    .eq('calendar_link_id', input.calendar.id)
    .eq('external_event_id', input.event.id)
    .maybeSingle();
  if (linkError) throw linkError;
  let link = foundLink;

  if (!link && embeddedAppointmentId) {
    const { data: appointment } = await input.db
      .from('contact_appointments')
      .select('id')
      .eq('id', embeddedAppointmentId)
      .eq('account_id', input.accountId)
      .maybeSingle();
    if (appointment) {
      const { data: created, error } = await input.db
        .from('calendar_event_links')
        .upsert(
          {
            account_id: input.accountId,
            calendar_link_id: input.calendar.id,
            appointment_id: embeddedAppointmentId,
            external_event_id: input.event.id,
          },
          { onConflict: 'calendar_link_id,external_event_id' }
        )
        .select('*')
        .single();
      if (error) throw error;
      link = created;
    }
  }

  if (!link?.appointment_id) return;
  const syncedAt = new Date().toISOString();
  if (input.event.status === 'cancelled') {
    const { error } = await input.db
      .from('contact_appointments')
      .update({ status: 'cancelled', last_external_sync_at: syncedAt })
      .eq('id', link.appointment_id)
      .eq('account_id', input.accountId);
    if (error) throw error;
  } else {
    const times = eventTimes(input.event);
    if (!times) return;
    const { error } = await input.db
      .from('contact_appointments')
      .update({
        title: input.event.summary || 'Compromisso do Google Calendar',
        details: input.event.description || null,
        scheduled_at: times.start,
        ends_at: times.end,
        duration_minutes: times.durationMinutes,
        timezone: input.event.start?.timeZone || input.calendar.timezone,
        status: 'scheduled',
        last_external_sync_at: syncedAt,
      })
      .eq('id', link.appointment_id)
      .eq('account_id', input.accountId);
    if (error) throw error;
  }

  const { error: updateError } = await input.db
    .from('calendar_event_links')
    .update({
      external_etag: input.event.etag || null,
      external_status: input.event.status || 'confirmed',
      html_link: input.event.htmlLink || null,
      provider_updated_at: input.event.updated || null,
      last_pulled_at: syncedAt,
    })
    .eq('id', link.id);
  if (updateError) throw updateError;
}

async function syncCalendar(input: {
  db: SupabaseClient;
  accountId: string;
  calendar: GoogleCalendarLinkRow;
  accessToken: string;
}) {
  let syncToken = input.calendar.sync_token_encrypted
    ? decrypt(input.calendar.sync_token_encrypted)
    : null;
  let nextPageToken: string | null = null;
  let nextSyncToken: string | null = null;
  let restarted = false;

  for (;;) {
    try {
      const page = await listGoogleCalendarEvents({
        accessToken: input.accessToken,
        calendarId: input.calendar.external_calendar_id,
        syncToken,
        pageToken: nextPageToken,
      });
      for (const event of page.items ?? []) {
        await pullCalendarEvent({ ...input, event });
      }
      nextPageToken = page.nextPageToken || null;
      nextSyncToken = page.nextSyncToken || nextSyncToken;
      if (!nextPageToken) break;
    } catch (error) {
      if (
        error instanceof GoogleApiError &&
        error.status === 410 &&
        syncToken &&
        !restarted
      ) {
        syncToken = null;
        nextPageToken = null;
        restarted = true;
        continue;
      }
      throw error;
    }
  }

  const { error } = await input.db
    .from('google_calendar_links')
    .update({
      sync_token_encrypted: nextSyncToken ? encrypt(nextSyncToken) : null,
      last_synced_at: new Date().toISOString(),
    })
    .eq('id', input.calendar.id);
  if (error) throw error;
}

async function syncGmail(input: {
  db: SupabaseClient;
  accountId: string;
  connection: GoogleConnectionRow;
  accessToken: string;
}) {
  if (!input.connection.external_email) return;
  const messages = await listGmailMessages({
    accessToken: input.accessToken,
    maxResults: 75,
    query: 'newer_than:90d',
  });
  for (const messageRef of messages) {
    const { data: exists } = await input.db
      .from('google_email_messages')
      .select('id')
      .eq('connection_id', input.connection.id)
      .eq('external_message_id', messageRef.id)
      .maybeSingle();
    if (exists) continue;
    const message = await getGmailMessage(input.accessToken, messageRef.id);
    const parsed = parseGoogleMessage(message, input.connection.external_email);
    const contactEmail =
      parsed.direction === 'inbound'
        ? parsed.from_email
        : parsed.to_emails.find(
            (email) => email !== input.connection.external_email?.toLowerCase()
          ) || null;
    let contactId: string | null = null;
    if (contactEmail) {
      const { data: contact } = await input.db
        .from('contacts')
        .select('id')
        .eq('account_id', input.accountId)
        .ilike('email', contactEmail)
        .limit(1)
        .maybeSingle();
      contactId = contact?.id || null;
    }
    const { error } = await input.db.from('google_email_messages').insert({
      account_id: input.accountId,
      connection_id: input.connection.id,
      ...parsed,
      contact_id: contactId,
    });
    if (error && error.code !== '23505') throw error;
  }
}

export async function syncGoogleConnection(input: {
  db: SupabaseClient;
  accountId: string;
  calendarLinkId: string;
}) {
  const { data: calendar, error: calendarError } = await input.db
    .from('google_calendar_links')
    .select('*')
    .eq('id', input.calendarLinkId)
    .eq('account_id', input.accountId)
    .eq('sync_enabled', true)
    .maybeSingle();
  if (calendarError) throw calendarError;
  if (!calendar) throw new Error('Google calendar link not found');
  const typedCalendar = calendar as GoogleCalendarLinkRow;
  const connection = await loadConnection(
    input.db,
    typedCalendar.connection_id,
    input.accountId
  );
  const accessToken = await getGoogleAccessToken(input.db, connection);
  await input.db.from('external_connection_events').insert({
    account_id: input.accountId,
    connection_id: connection.id,
    actor_user_id: connection.user_id,
    event_type: 'sync_started',
    details: { calendarLinkId: typedCalendar.id },
  });
  try {
    await syncCalendar({
      db: input.db,
      accountId: input.accountId,
      calendar: typedCalendar,
      accessToken,
    });
    await syncGmail({
      db: input.db,
      accountId: input.accountId,
      connection,
      accessToken,
    });
    const syncedAt = new Date().toISOString();
    await input.db
      .from('external_connections')
      .update({
        last_synced_at: syncedAt,
        last_error_code: null,
        last_error_at: null,
      })
      .eq('id', connection.id);
    await input.db.from('external_connection_events').insert({
      account_id: input.accountId,
      connection_id: connection.id,
      actor_user_id: connection.user_id,
      event_type: 'sync_completed',
      details: { calendarLinkId: typedCalendar.id },
    });
  } catch (error) {
    await input.db.from('external_connection_events').insert({
      account_id: input.accountId,
      connection_id: connection.id,
      actor_user_id: connection.user_id,
      event_type: 'sync_failed',
      details: {
        calendarLinkId: typedCalendar.id,
        code:
          error instanceof GoogleApiError
            ? error.code || 'google_api_error'
            : 'sync_failed',
      },
    });
    throw error;
  }
}
