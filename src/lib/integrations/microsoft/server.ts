import type { SupabaseClient } from '@supabase/supabase-js';

import type { MicrosoftCalendarLinkRow, MicrosoftConnectionRow } from './types';

export async function loadMicrosoftConnection(
  db: SupabaseClient,
  accountId: string,
  userId?: string
) {
  let query = db
    .from('external_connections')
    .select('*')
    .eq('account_id', accountId)
    .eq('provider', 'microsoft');
  if (userId) query = query.eq('user_id', userId);
  const { data, error } = await query
    .order('updated_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw error;
  return (data as MicrosoftConnectionRow | null) ?? null;
}

export async function loadMicrosoftCalendarLink(
  db: SupabaseClient,
  accountId: string,
  userId?: string
) {
  let query = db
    .from('microsoft_calendar_links')
    .select('*')
    .eq('account_id', accountId)
    .eq('is_primary', true);
  if (userId) query = query.eq('user_id', userId);
  const { data, error } = await query.limit(1).maybeSingle();
  if (error) throw error;
  return (data as MicrosoftCalendarLinkRow | null) ?? null;
}

export function microsoftConnectionPublicView(
  connection: MicrosoftConnectionRow | null,
  calendar: MicrosoftCalendarLinkRow | null,
  configured: boolean
) {
  return {
    configured,
    connected: connection?.status === 'active',
    status: connection?.status ?? 'not_connected',
    email: connection?.external_email ?? null,
    displayName: connection?.display_name ?? null,
    scopes: connection?.scopes ?? [],
    expiresAt: connection?.token_expires_at ?? null,
    lastSyncedAt: connection?.last_synced_at ?? null,
    lastErrorCode: connection?.last_error_code ?? null,
    calendar: calendar
      ? {
          id: calendar.id,
          externalId: calendar.external_calendar_id,
          name: calendar.calendar_name,
          timezone: calendar.timezone,
          syncEnabled: calendar.sync_enabled,
          lastSyncedAt: calendar.last_synced_at,
        }
      : null,
  };
}
