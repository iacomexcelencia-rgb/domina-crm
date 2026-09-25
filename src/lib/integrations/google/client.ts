import type { SupabaseClient } from '@supabase/supabase-js';

import { decrypt, encrypt } from '@/lib/whatsapp/encryption';
import type {
  GoogleCalendarEntry,
  GoogleCalendarEvent,
  GoogleConnectionRow,
  GoogleMessage,
} from './types';

const TOKEN_ENDPOINT = 'https://oauth2.googleapis.com/token';
const CALENDAR_API = 'https://www.googleapis.com/calendar/v3';
const GMAIL_API = 'https://gmail.googleapis.com/gmail/v1';

interface GoogleTokenResponse {
  access_token: string;
  expires_in: number;
  refresh_token?: string;
  scope?: string;
  token_type?: string;
  id_token?: string;
}

interface GoogleApiErrorBody {
  error?: { code?: number; message?: string; status?: string } | string;
  error_description?: string;
}

export class GoogleApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: string
  ) {
    super(message);
    this.name = 'GoogleApiError';
  }
}

async function googleFetch<T>(
  url: string,
  init: RequestInit & { accessToken: string }
): Promise<T> {
  const { accessToken, ...requestInit } = init;
  const response = await fetch(url, {
    ...requestInit,
    headers: {
      authorization: `Bearer ${accessToken}`,
      accept: 'application/json',
      ...(requestInit.body ? { 'content-type': 'application/json' } : {}),
      ...requestInit.headers,
    },
    cache: 'no-store',
  });
  const body = (await response.json().catch(() => ({}))) as T &
    GoogleApiErrorBody;
  if (!response.ok) {
    const nested = typeof body.error === 'object' ? body.error : null;
    throw new GoogleApiError(
      nested?.message || body.error_description || 'Google API request failed',
      response.status,
      nested?.status ||
        (typeof body.error === 'string' ? body.error : undefined)
    );
  }
  return body;
}

export async function exchangeGoogleCode(input: {
  code: string;
  verifier: string;
  redirectUri: string;
}) {
  const response = await fetch(TOKEN_ENDPOINT, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code: input.code,
      code_verifier: input.verifier,
      client_id: process.env.GOOGLE_CLIENT_ID || '',
      client_secret: process.env.GOOGLE_CLIENT_SECRET || '',
      redirect_uri: input.redirectUri,
      grant_type: 'authorization_code',
    }),
    cache: 'no-store',
  });
  const body = (await response
    .json()
    .catch(() => ({}))) as GoogleTokenResponse & GoogleApiErrorBody;
  if (!response.ok || !body.access_token) {
    throw new GoogleApiError(
      body.error_description || 'Google token exchange failed',
      response.status,
      typeof body.error === 'string' ? body.error : undefined
    );
  }
  return body;
}

export async function refreshGoogleToken(refreshToken: string) {
  const response = await fetch(TOKEN_ENDPOINT, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      refresh_token: refreshToken,
      client_id: process.env.GOOGLE_CLIENT_ID || '',
      client_secret: process.env.GOOGLE_CLIENT_SECRET || '',
      grant_type: 'refresh_token',
    }),
    cache: 'no-store',
  });
  const body = (await response
    .json()
    .catch(() => ({}))) as GoogleTokenResponse & GoogleApiErrorBody;
  if (!response.ok || !body.access_token) {
    throw new GoogleApiError(
      body.error_description || 'Google token refresh failed',
      response.status,
      typeof body.error === 'string' ? body.error : undefined
    );
  }
  return body;
}

export async function getGoogleAccessToken(
  db: SupabaseClient,
  connection: GoogleConnectionRow
) {
  if (connection.status !== 'active')
    throw new Error('Google connection is inactive');
  const expiresAt = connection.token_expires_at
    ? new Date(connection.token_expires_at).getTime()
    : 0;
  if (connection.access_token_encrypted && expiresAt > Date.now() + 60_000) {
    return decrypt(connection.access_token_encrypted);
  }
  if (!connection.refresh_token_encrypted) {
    await db
      .from('external_connections')
      .update({
        status: 'expired',
        last_error_code: 'missing_refresh_token',
        last_error_at: new Date().toISOString(),
      })
      .eq('id', connection.id);
    throw new Error('Google connection must be reauthorized');
  }
  try {
    const refreshed = await refreshGoogleToken(
      decrypt(connection.refresh_token_encrypted)
    );
    const tokenExpiresAt = new Date(
      Date.now() + Math.max(60, refreshed.expires_in) * 1000
    ).toISOString();
    await db
      .from('external_connections')
      .update({
        access_token_encrypted: encrypt(refreshed.access_token),
        token_expires_at: tokenExpiresAt,
        scopes: refreshed.scope
          ? refreshed.scope.split(' ').filter(Boolean)
          : connection.scopes,
        status: 'active',
        last_error_code: null,
        last_error_at: null,
      })
      .eq('id', connection.id);
    await db.from('external_connection_events').insert({
      account_id: connection.account_id,
      connection_id: connection.id,
      actor_user_id: connection.user_id,
      event_type: 'refreshed',
      details: {},
    });
    return refreshed.access_token;
  } catch (error) {
    await db
      .from('external_connections')
      .update({
        status: 'error',
        last_error_code:
          error instanceof GoogleApiError
            ? error.code || 'refresh_failed'
            : 'refresh_failed',
        last_error_at: new Date().toISOString(),
      })
      .eq('id', connection.id);
    throw error;
  }
}

export async function getGoogleProfile(accessToken: string) {
  return googleFetch<{
    sub: string;
    email: string;
    name?: string;
    picture?: string;
  }>('https://openidconnect.googleapis.com/v1/userinfo', {
    method: 'GET',
    accessToken,
  });
}

export async function revokeGoogleToken(token: string) {
  const response = await fetch(
    `https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(token)}`,
    {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      cache: 'no-store',
    }
  );
  if (!response.ok && response.status !== 400) {
    throw new GoogleApiError('Google token revocation failed', response.status);
  }
}

export async function listGoogleCalendars(accessToken: string) {
  const body = await googleFetch<{ items?: GoogleCalendarEntry[] }>(
    `${CALENDAR_API}/users/me/calendarList?minAccessRole=writer&showHidden=false`,
    { method: 'GET', accessToken }
  );
  return body.items ?? [];
}

export async function queryGoogleFreeBusy(input: {
  accessToken: string;
  calendarId: string;
  timeMin: string;
  timeMax: string;
  timeZone: string;
}) {
  const body = await googleFetch<{
    calendars?: Record<
      string,
      { busy?: Array<{ start: string; end: string }> }
    >;
  }>(`${CALENDAR_API}/freeBusy`, {
    method: 'POST',
    accessToken: input.accessToken,
    body: JSON.stringify({
      timeMin: input.timeMin,
      timeMax: input.timeMax,
      timeZone: input.timeZone,
      items: [{ id: input.calendarId }],
    }),
  });
  return body.calendars?.[input.calendarId]?.busy ?? [];
}

export async function listGoogleCalendarEvents(input: {
  accessToken: string;
  calendarId: string;
  syncToken?: string | null;
  timeMin?: string;
  pageToken?: string | null;
}) {
  const params = new URLSearchParams({
    singleEvents: 'true',
    showDeleted: 'true',
    maxResults: '2500',
  });
  if (input.syncToken) params.set('syncToken', input.syncToken);
  else
    params.set(
      'timeMin',
      input.timeMin || new Date(Date.now() - 30 * 86_400_000).toISOString()
    );
  if (input.pageToken) params.set('pageToken', input.pageToken);
  return googleFetch<{
    items?: GoogleCalendarEvent[];
    nextPageToken?: string;
    nextSyncToken?: string;
  }>(
    `${CALENDAR_API}/calendars/${encodeURIComponent(input.calendarId)}/events?${params}`,
    { method: 'GET', accessToken: input.accessToken }
  );
}

export async function createGoogleCalendarEvent(input: {
  accessToken: string;
  calendarId: string;
  event: Record<string, unknown>;
}) {
  return googleFetch<GoogleCalendarEvent>(
    `${CALENDAR_API}/calendars/${encodeURIComponent(input.calendarId)}/events?sendUpdates=all`,
    {
      method: 'POST',
      accessToken: input.accessToken,
      body: JSON.stringify(input.event),
    }
  );
}

export function getGoogleCalendarEvent(input: {
  accessToken: string;
  calendarId: string;
  eventId: string;
}) {
  return googleFetch<GoogleCalendarEvent>(
    `${CALENDAR_API}/calendars/${encodeURIComponent(input.calendarId)}/events/${encodeURIComponent(input.eventId)}`,
    { method: 'GET', accessToken: input.accessToken }
  );
}

export async function updateGoogleCalendarEvent(input: {
  accessToken: string;
  calendarId: string;
  eventId: string;
  event: Record<string, unknown>;
}) {
  return googleFetch<GoogleCalendarEvent>(
    `${CALENDAR_API}/calendars/${encodeURIComponent(input.calendarId)}/events/${encodeURIComponent(input.eventId)}?sendUpdates=all`,
    {
      method: 'PATCH',
      accessToken: input.accessToken,
      body: JSON.stringify(input.event),
    }
  );
}

export async function deleteGoogleCalendarEvent(input: {
  accessToken: string;
  calendarId: string;
  eventId: string;
}) {
  const response = await fetch(
    `${CALENDAR_API}/calendars/${encodeURIComponent(input.calendarId)}/events/${encodeURIComponent(input.eventId)}?sendUpdates=all`,
    {
      method: 'DELETE',
      headers: { authorization: `Bearer ${input.accessToken}` },
      cache: 'no-store',
    }
  );
  if (!response.ok && response.status !== 404 && response.status !== 410) {
    throw new GoogleApiError(
      'Could not remove Google Calendar event',
      response.status
    );
  }
}

export async function listGmailMessages(input: {
  accessToken: string;
  maxResults?: number;
  query?: string;
}) {
  const params = new URLSearchParams({
    maxResults: String(Math.min(100, Math.max(1, input.maxResults || 50))),
  });
  if (input.query) params.set('q', input.query);
  const body = await googleFetch<{
    messages?: Array<{ id: string; threadId?: string }>;
  }>(`${GMAIL_API}/users/me/messages?${params}`, {
    method: 'GET',
    accessToken: input.accessToken,
  });
  return body.messages ?? [];
}

export function getGmailMessage(accessToken: string, messageId: string) {
  return googleFetch<GoogleMessage>(
    `${GMAIL_API}/users/me/messages/${encodeURIComponent(messageId)}?format=full`,
    { method: 'GET', accessToken }
  );
}

function encodeHeader(value: string) {
  const clean = value.replace(/[\r\n]+/g, ' ').trim();
  return /[^\x20-\x7E]/.test(clean)
    ? `=?UTF-8?B?${Buffer.from(clean).toString('base64')}?=`
    : clean;
}

export function buildRawEmail(input: {
  from: string;
  to: string[];
  cc?: string[];
  subject: string;
  text: string;
  inReplyTo?: string;
}) {
  const safeAddresses = (values: string[]) =>
    values.map((value) => value.replace(/[\r\n]/g, '').trim()).filter(Boolean);
  const headers = [
    `From: ${input.from.replace(/[\r\n]/g, '').trim()}`,
    `To: ${safeAddresses(input.to).join(', ')}`,
    ...(input.cc?.length ? [`Cc: ${safeAddresses(input.cc).join(', ')}`] : []),
    `Subject: ${encodeHeader(input.subject)}`,
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset=UTF-8',
    'Content-Transfer-Encoding: base64',
    ...(input.inReplyTo
      ? [
          `In-Reply-To: ${input.inReplyTo.replace(/[\r\n]/g, '')}`,
          `References: ${input.inReplyTo.replace(/[\r\n]/g, '')}`,
        ]
      : []),
  ];
  const mime = `${headers.join('\r\n')}\r\n\r\n${Buffer.from(input.text).toString('base64')}`;
  return Buffer.from(mime).toString('base64url');
}

export function sendGmailMessage(input: {
  accessToken: string;
  raw: string;
  threadId?: string;
}) {
  return googleFetch<GoogleMessage>(`${GMAIL_API}/users/me/messages/send`, {
    method: 'POST',
    accessToken: input.accessToken,
    body: JSON.stringify({
      raw: input.raw,
      ...(input.threadId ? { threadId: input.threadId } : {}),
    }),
  });
}
