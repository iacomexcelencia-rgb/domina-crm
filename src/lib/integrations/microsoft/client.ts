import type { SupabaseClient } from '@supabase/supabase-js';

import { decrypt, encrypt } from '@/lib/whatsapp/encryption';
import type {
  MicrosoftCalendar,
  MicrosoftConnectionRow,
  MicrosoftEvent,
  MicrosoftMessage,
} from './types';
import { MICROSOFT_SCOPES } from './types';

const TOKEN_ENDPOINT =
  'https://login.microsoftonline.com/common/oauth2/v2.0/token';
const GRAPH_API = 'https://graph.microsoft.com/v1.0';

interface MicrosoftTokenResponse {
  access_token: string;
  expires_in: number;
  refresh_token?: string;
  scope?: string;
  token_type?: string;
  id_token?: string;
}

interface MicrosoftErrorBody {
  error?: { code?: string; message?: string } | string;
  error_description?: string;
}

export class MicrosoftApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: string
  ) {
    super(message);
    this.name = 'MicrosoftApiError';
  }
}

async function microsoftFetch<T>(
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
    MicrosoftErrorBody;
  if (!response.ok) {
    const nested = typeof body.error === 'object' ? body.error : null;
    throw new MicrosoftApiError(
      nested?.message ||
        body.error_description ||
        'Microsoft Graph request failed',
      response.status,
      nested?.code || (typeof body.error === 'string' ? body.error : undefined)
    );
  }
  return body;
}

async function exchangeToken(params: URLSearchParams) {
  const response = await fetch(TOKEN_ENDPOINT, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: params,
    cache: 'no-store',
  });
  const body = (await response.json().catch(() => ({}))) as
    (MicrosoftTokenResponse & MicrosoftErrorBody) | MicrosoftErrorBody;
  if (!response.ok || !('access_token' in body) || !body.access_token) {
    throw new MicrosoftApiError(
      body.error_description || 'Microsoft token exchange failed',
      response.status,
      typeof body.error === 'string' ? body.error : undefined
    );
  }
  return body;
}

export function exchangeMicrosoftCode(input: {
  code: string;
  verifier: string;
  redirectUri: string;
}) {
  return exchangeToken(
    new URLSearchParams({
      code: input.code,
      code_verifier: input.verifier,
      client_id: process.env.MICROSOFT_CLIENT_ID || '',
      client_secret: process.env.MICROSOFT_CLIENT_SECRET || '',
      redirect_uri: input.redirectUri,
      grant_type: 'authorization_code',
      scope: MICROSOFT_SCOPES.join(' '),
    })
  );
}

export function refreshMicrosoftToken(refreshToken: string) {
  return exchangeToken(
    new URLSearchParams({
      refresh_token: refreshToken,
      client_id: process.env.MICROSOFT_CLIENT_ID || '',
      client_secret: process.env.MICROSOFT_CLIENT_SECRET || '',
      grant_type: 'refresh_token',
      scope: MICROSOFT_SCOPES.join(' '),
    })
  );
}

export async function getMicrosoftAccessToken(
  db: SupabaseClient,
  connection: MicrosoftConnectionRow
) {
  if (connection.status !== 'active') {
    throw new Error('Microsoft connection is inactive');
  }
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
    throw new Error('Microsoft connection must be reauthorized');
  }
  try {
    const refreshed = await refreshMicrosoftToken(
      decrypt(connection.refresh_token_encrypted)
    );
    await db
      .from('external_connections')
      .update({
        access_token_encrypted: encrypt(refreshed.access_token),
        refresh_token_encrypted: refreshed.refresh_token
          ? encrypt(refreshed.refresh_token)
          : connection.refresh_token_encrypted,
        token_expires_at: new Date(
          Date.now() + Math.max(60, refreshed.expires_in) * 1000
        ).toISOString(),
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
      details: { provider: 'microsoft' },
    });
    return refreshed.access_token;
  } catch (error) {
    await db
      .from('external_connections')
      .update({
        status: 'error',
        last_error_code:
          error instanceof MicrosoftApiError
            ? error.code || 'refresh_failed'
            : 'refresh_failed',
        last_error_at: new Date().toISOString(),
      })
      .eq('id', connection.id);
    throw error;
  }
}

export function getMicrosoftProfile(accessToken: string) {
  return microsoftFetch<{
    id: string;
    displayName?: string;
    mail?: string;
    userPrincipalName?: string;
  }>(`${GRAPH_API}/me?$select=id,displayName,mail,userPrincipalName`, {
    method: 'GET',
    accessToken,
  });
}

export async function listMicrosoftCalendars(accessToken: string) {
  const body = await microsoftFetch<{ value?: MicrosoftCalendar[] }>(
    `${GRAPH_API}/me/calendars?$select=id,name,canEdit,isDefaultCalendar`,
    { method: 'GET', accessToken }
  );
  return body.value ?? [];
}

export async function listMicrosoftCalendarEvents(input: {
  accessToken: string;
  calendarId: string;
  start: string;
  end: string;
}) {
  const params = new URLSearchParams({
    startDateTime: input.start,
    endDateTime: input.end,
    $top: '1000',
    $select:
      'id,subject,bodyPreview,body,start,end,isCancelled,webLink,lastModifiedDateTime,transactionId',
  });
  const body = await microsoftFetch<{ value?: MicrosoftEvent[] }>(
    `${GRAPH_API}/me/calendars/${encodeURIComponent(input.calendarId)}/calendarView?${params}`,
    {
      method: 'GET',
      accessToken: input.accessToken,
      headers: { Prefer: 'outlook.timezone="UTC"' },
    }
  );
  return body.value ?? [];
}

export function createMicrosoftCalendarEvent(input: {
  accessToken: string;
  calendarId: string;
  event: Record<string, unknown>;
}) {
  return microsoftFetch<MicrosoftEvent>(
    `${GRAPH_API}/me/calendars/${encodeURIComponent(input.calendarId)}/events`,
    {
      method: 'POST',
      accessToken: input.accessToken,
      body: JSON.stringify(input.event),
    }
  );
}

export function updateMicrosoftCalendarEvent(input: {
  accessToken: string;
  eventId: string;
  event: Record<string, unknown>;
}) {
  return microsoftFetch<MicrosoftEvent>(
    `${GRAPH_API}/me/events/${encodeURIComponent(input.eventId)}`,
    {
      method: 'PATCH',
      accessToken: input.accessToken,
      body: JSON.stringify(input.event),
    }
  );
}

export async function deleteMicrosoftCalendarEvent(input: {
  accessToken: string;
  eventId: string;
}) {
  const response = await fetch(
    `${GRAPH_API}/me/events/${encodeURIComponent(input.eventId)}`,
    {
      method: 'DELETE',
      headers: { authorization: `Bearer ${input.accessToken}` },
      cache: 'no-store',
    }
  );
  if (!response.ok && response.status !== 404 && response.status !== 410) {
    throw new MicrosoftApiError(
      'Could not remove Microsoft Calendar event',
      response.status
    );
  }
}

export async function listMicrosoftMessages(input: {
  accessToken: string;
  maxResults?: number;
}) {
  const params = new URLSearchParams({
    $top: String(Math.min(100, Math.max(1, input.maxResults || 50))),
    $orderby: 'receivedDateTime desc',
    $select:
      'id,conversationId,internetMessageId,subject,bodyPreview,body,from,toRecipients,ccRecipients,receivedDateTime,sentDateTime,categories,isDraft',
  });
  const body = await microsoftFetch<{ value?: MicrosoftMessage[] }>(
    `${GRAPH_API}/me/messages?${params}`,
    {
      method: 'GET',
      accessToken: input.accessToken,
      headers: { Prefer: 'IdType="ImmutableId"' },
    }
  );
  return body.value ?? [];
}

export async function sendMicrosoftMessage(input: {
  accessToken: string;
  to: string[];
  cc?: string[];
  subject: string;
  text: string;
}) {
  const draft = await microsoftFetch<MicrosoftMessage>(
    `${GRAPH_API}/me/messages`,
    {
      method: 'POST',
      accessToken: input.accessToken,
      headers: { Prefer: 'IdType="ImmutableId"' },
      body: JSON.stringify({
        subject: input.subject,
        body: { contentType: 'Text', content: input.text },
        toRecipients: input.to.map((address) => ({
          emailAddress: { address },
        })),
        ccRecipients: (input.cc ?? []).map((address) => ({
          emailAddress: { address },
        })),
      }),
    }
  );
  await microsoftFetch<Record<string, never>>(
    `${GRAPH_API}/me/messages/${encodeURIComponent(draft.id)}/send`,
    {
      method: 'POST',
      accessToken: input.accessToken,
      headers: { Prefer: 'IdType="ImmutableId"' },
    }
  );
  return { ...draft, isDraft: false, sentDateTime: new Date().toISOString() };
}
