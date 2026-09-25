import type { SupabaseClient } from '@supabase/supabase-js';

import {
  createMicrosoftCalendarEvent,
  deleteMicrosoftCalendarEvent,
  getMicrosoftAccessToken,
  listMicrosoftCalendarEvents,
  listMicrosoftMessages,
  MicrosoftApiError,
  updateMicrosoftCalendarEvent,
} from './client';
import { parseMicrosoftMessage } from './mail';
import type {
  MicrosoftCalendarLinkRow,
  MicrosoftConnectionRow,
  MicrosoftEvent,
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
    .eq('provider', 'microsoft')
    .maybeSingle();
  if (error) throw error;
  if (!data) throw new Error('Microsoft connection not found');
  return data as MicrosoftConnectionRow;
}

async function loadPrimaryCalendar(
  db: SupabaseClient,
  accountId: string,
  userId: string
) {
  const { data, error } = await db
    .from('microsoft_calendar_links')
    .select('*')
    .eq('account_id', accountId)
    .eq('user_id', userId)
    .eq('is_primary', true)
    .eq('sync_enabled', true)
    .maybeSingle();
  if (error) throw error;
  return (data as MicrosoftCalendarLinkRow | null) ?? null;
}

function graphUtcDateTime(value: string) {
  return new Date(value).toISOString().replace(/Z$/, '');
}

async function calendarEventBody(
  db: SupabaseClient,
  appointment: AppointmentRow
) {
  const { data: contact, error } = await db
    .from('contacts')
    .select('name,email,phone,company')
    .eq('id', appointment.contact_id)
    .eq('account_id', appointment.account_id)
    .maybeSingle();
  if (error) throw error;
  const description = [
    appointment.details,
    contact?.name ? `Contato: ${contact.name}` : null,
    contact?.phone ? `Telefone: ${contact.phone}` : null,
    contact?.company ? `Empresa: ${contact.company}` : null,
    `DOMINA_APPOINTMENT_ID=${appointment.id}`,
    'Sincronizado pelo DOMINA CRM',
  ]
    .filter(Boolean)
    .join('\n');
  return {
    subject: appointment.title,
    body: { contentType: 'Text', content: description },
    start: {
      dateTime: graphUtcDateTime(appointment.scheduled_at),
      timeZone: 'UTC',
    },
    end: {
      dateTime: graphUtcDateTime(appointment.ends_at),
      timeZone: 'UTC',
    },
    attendees: contact?.email
      ? [
          {
            emailAddress: {
              address: contact.email,
              name: contact.name || contact.email,
            },
            type: 'required',
          },
        ]
      : [],
    transactionId: appointment.id,
  };
}

export async function pushAppointmentToMicrosoft(input: {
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
  const accessToken = await getMicrosoftAccessToken(input.db, connection);
  const { data: existingLink, error: linkError } = await input.db
    .from('microsoft_calendar_event_links')
    .select('*')
    .eq('calendar_link_id', calendar.id)
    .eq('appointment_id', input.appointmentId)
    .maybeSingle();
  if (linkError) throw linkError;

  if (input.action === 'delete') {
    if (existingLink?.external_event_id) {
      await deleteMicrosoftCalendarEvent({
        accessToken,
        eventId: existingLink.external_event_id,
      });
      await input.db
        .from('microsoft_calendar_event_links')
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
      await deleteMicrosoftCalendarEvent({
        accessToken,
        eventId: existingLink.external_event_id,
      });
      await input.db
        .from('microsoft_calendar_event_links')
        .update({
          external_status: 'cancelled',
          last_pushed_at: new Date().toISOString(),
        })
        .eq('id', existingLink.id);
    }
    return { cancelled: true };
  }

  const body = await calendarEventBody(input.db, appointment as AppointmentRow);
  const event = existingLink?.external_event_id
    ? await updateMicrosoftCalendarEvent({
        accessToken,
        eventId: existingLink.external_event_id,
        event: body,
      })
    : await createMicrosoftCalendarEvent({
        accessToken,
        calendarId: calendar.external_calendar_id,
        event: body,
      });
  const { error: upsertError } = await input.db
    .from('microsoft_calendar_event_links')
    .upsert(
      {
        account_id: input.accountId,
        calendar_link_id: calendar.id,
        appointment_id: input.appointmentId,
        external_event_id: event.id,
        external_etag: event['@odata.etag'] || null,
        external_status: event.isCancelled ? 'cancelled' : 'confirmed',
        html_link: event.webLink || null,
        provider_updated_at: event.lastModifiedDateTime || null,
        last_pushed_at: new Date().toISOString(),
      },
      { onConflict: 'calendar_link_id,external_event_id' }
    );
  if (upsertError) throw upsertError;
  return { eventId: event.id };
}

function eventTimes(event: MicrosoftEvent) {
  if (!event.start?.dateTime || !event.end?.dateTime) return null;
  const normalized = (value: string) =>
    /(?:Z|[+-]\d{2}:\d{2})$/i.test(value) ? value : `${value}Z`;
  const start = new Date(normalized(event.start.dateTime));
  const end = new Date(normalized(event.end.dateTime));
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
  calendar: MicrosoftCalendarLinkRow;
  event: MicrosoftEvent;
}) {
  const { data: link, error: linkError } = await input.db
    .from('microsoft_calendar_event_links')
    .select('*')
    .eq('calendar_link_id', input.calendar.id)
    .eq('external_event_id', input.event.id)
    .maybeSingle();
  if (linkError) throw linkError;
  if (!link?.appointment_id) return;
  const syncedAt = new Date().toISOString();
  if (input.event.isCancelled) {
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
        title: input.event.subject || 'Compromisso do Outlook',
        details: input.event.bodyPreview || null,
        scheduled_at: times.start,
        ends_at: times.end,
        duration_minutes: times.durationMinutes,
        timezone: input.calendar.timezone,
        status: 'scheduled',
        last_external_sync_at: syncedAt,
      })
      .eq('id', link.appointment_id)
      .eq('account_id', input.accountId);
    if (error) throw error;
  }
  const { error: updateError } = await input.db
    .from('microsoft_calendar_event_links')
    .update({
      external_etag: input.event['@odata.etag'] || null,
      external_status: input.event.isCancelled ? 'cancelled' : 'confirmed',
      html_link: input.event.webLink || null,
      provider_updated_at: input.event.lastModifiedDateTime || null,
      last_pulled_at: syncedAt,
    })
    .eq('id', link.id);
  if (updateError) throw updateError;
}

async function syncMail(input: {
  db: SupabaseClient;
  accountId: string;
  connection: MicrosoftConnectionRow;
  accessToken: string;
}) {
  if (!input.connection.external_email) return;
  const messages = await listMicrosoftMessages({
    accessToken: input.accessToken,
    maxResults: 75,
  });
  for (const message of messages) {
    const { data: exists } = await input.db
      .from('microsoft_email_messages')
      .select('id')
      .eq('connection_id', input.connection.id)
      .eq('external_message_id', message.id)
      .maybeSingle();
    if (exists) continue;
    const parsed = parseMicrosoftMessage(
      message,
      input.connection.external_email
    );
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
    const { error } = await input.db.from('microsoft_email_messages').insert({
      account_id: input.accountId,
      connection_id: input.connection.id,
      ...parsed,
      contact_id: contactId,
    });
    if (error && error.code !== '23505') throw error;
  }
}

export async function queryMicrosoftBusy(input: {
  accessToken: string;
  calendarId: string;
  start: string;
  end: string;
}) {
  const events = await listMicrosoftCalendarEvents(input);
  return events
    .filter((event) => !event.isCancelled)
    .map(eventTimes)
    .filter((value): value is NonNullable<ReturnType<typeof eventTimes>> =>
      Boolean(value)
    )
    .map(({ start, end }) => ({ start, end }));
}

export async function syncMicrosoftConnection(input: {
  db: SupabaseClient;
  accountId: string;
  calendarLinkId: string;
}) {
  const { data: calendar, error: calendarError } = await input.db
    .from('microsoft_calendar_links')
    .select('*')
    .eq('id', input.calendarLinkId)
    .eq('account_id', input.accountId)
    .eq('sync_enabled', true)
    .maybeSingle();
  if (calendarError) throw calendarError;
  if (!calendar) throw new Error('Microsoft calendar link not found');
  const typedCalendar = calendar as MicrosoftCalendarLinkRow;
  const connection = await loadConnection(
    input.db,
    typedCalendar.connection_id,
    input.accountId
  );
  const accessToken = await getMicrosoftAccessToken(input.db, connection);
  await input.db.from('external_connection_events').insert({
    account_id: input.accountId,
    connection_id: connection.id,
    actor_user_id: connection.user_id,
    event_type: 'sync_started',
    details: { provider: 'microsoft', calendarLinkId: typedCalendar.id },
  });
  try {
    const events = await listMicrosoftCalendarEvents({
      accessToken,
      calendarId: typedCalendar.external_calendar_id,
      start: new Date(Date.now() - 30 * 86_400_000).toISOString(),
      end: new Date(Date.now() + 365 * 86_400_000).toISOString(),
    });
    for (const event of events) {
      await pullCalendarEvent({
        db: input.db,
        accountId: input.accountId,
        calendar: typedCalendar,
        event,
      });
    }
    await syncMail({
      db: input.db,
      accountId: input.accountId,
      connection,
      accessToken,
    });
    const syncedAt = new Date().toISOString();
    await Promise.all([
      input.db
        .from('microsoft_calendar_links')
        .update({ last_synced_at: syncedAt })
        .eq('id', typedCalendar.id),
      input.db
        .from('external_connections')
        .update({
          last_synced_at: syncedAt,
          last_error_code: null,
          last_error_at: null,
        })
        .eq('id', connection.id),
    ]);
    await input.db.from('external_connection_events').insert({
      account_id: input.accountId,
      connection_id: connection.id,
      actor_user_id: connection.user_id,
      event_type: 'sync_completed',
      details: { provider: 'microsoft', calendarLinkId: typedCalendar.id },
    });
  } catch (error) {
    await input.db.from('external_connection_events').insert({
      account_id: input.accountId,
      connection_id: connection.id,
      actor_user_id: connection.user_id,
      event_type: 'sync_failed',
      details: {
        provider: 'microsoft',
        calendarLinkId: typedCalendar.id,
        code:
          error instanceof MicrosoftApiError
            ? error.code || 'microsoft_api_error'
            : 'sync_failed',
      },
    });
    throw error;
  }
}
