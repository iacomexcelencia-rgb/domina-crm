import { type NextRequest, NextResponse } from 'next/server';

import {
  exchangeMicrosoftCode,
  getMicrosoftProfile,
  listMicrosoftCalendars,
} from '@/lib/integrations/microsoft/client';
import {
  getMicrosoftRedirectUri,
  MICROSOFT_OAUTH_COOKIE,
  verifyMicrosoftOAuthCookie,
} from '@/lib/integrations/microsoft/oauth';
import { requireAccountFeature } from '@/lib/product-access/server';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { encrypt } from '@/lib/whatsapp/encryption';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function finish(request: NextRequest, status: string) {
  const response = NextResponse.redirect(
    new URL(
      `/integrations?microsoft=${encodeURIComponent(status)}`,
      request.url
    )
  );
  response.cookies.delete(MICROSOFT_OAUTH_COOKIE);
  return response;
}

export async function GET(request: NextRequest) {
  const errorCode = request.nextUrl.searchParams.get('error');
  if (errorCode) {
    return finish(
      request,
      errorCode === 'access_denied' ? 'cancelled' : 'error'
    );
  }
  const code = request.nextUrl.searchParams.get('code');
  const returnedState = request.nextUrl.searchParams.get('state');
  const cookie = request.cookies.get(MICROSOFT_OAUTH_COOKIE)?.value;
  if (!code || !returnedState || !cookie) {
    return finish(request, 'invalid_state');
  }
  try {
    const oauth = verifyMicrosoftOAuthCookie(cookie);
    if (oauth.state !== returnedState) return finish(request, 'invalid_state');
    const context = await requireAccountFeature('google_integrations', 'admin');
    if (
      context.accountId !== oauth.accountId ||
      context.userId !== oauth.userId
    ) {
      return finish(request, 'invalid_state');
    }
    const tokens = await exchangeMicrosoftCode({
      code,
      verifier: oauth.verifier,
      redirectUri: getMicrosoftRedirectUri(new URL(request.url).origin),
    });
    const [profile, calendars] = await Promise.all([
      getMicrosoftProfile(tokens.access_token),
      listMicrosoftCalendars(tokens.access_token),
    ]);
    const email = (
      profile.mail ||
      profile.userPrincipalName ||
      ''
    ).toLowerCase();
    if (!email) throw new Error('Microsoft account has no available email');
    const admin = supabaseAdmin();
    const { data: existing } = await admin
      .from('external_connections')
      .select('id,refresh_token_encrypted')
      .eq('account_id', context.accountId)
      .eq('user_id', context.userId)
      .eq('provider', 'microsoft')
      .maybeSingle();
    const { data: connection, error: connectionError } = await admin
      .from('external_connections')
      .upsert(
        {
          account_id: context.accountId,
          user_id: context.userId,
          provider: 'microsoft',
          status: 'active',
          external_account_id: profile.id,
          external_email: email,
          display_name: profile.displayName || null,
          scopes: tokens.scope?.split(' ').filter(Boolean) ?? [],
          access_token_encrypted: encrypt(tokens.access_token),
          refresh_token_encrypted: tokens.refresh_token
            ? encrypt(tokens.refresh_token)
            : existing?.refresh_token_encrypted || null,
          token_expires_at: new Date(
            Date.now() + Math.max(60, tokens.expires_in) * 1000
          ).toISOString(),
          last_error_code: null,
          last_error_at: null,
          revoked_at: null,
          metadata: {},
        },
        { onConflict: 'account_id,user_id,provider' }
      )
      .select('id')
      .single();
    if (connectionError) throw connectionError;
    const { data: selectedLink } = await admin
      .from('microsoft_calendar_links')
      .select('external_calendar_id')
      .eq('account_id', context.accountId)
      .eq('user_id', context.userId)
      .eq('is_primary', true)
      .maybeSingle();
    const selected =
      calendars.find(
        (calendar) => calendar.id === selectedLink?.external_calendar_id
      ) ||
      calendars.find((calendar) => calendar.isDefaultCalendar) ||
      calendars.find((calendar) => calendar.canEdit !== false) ||
      calendars[0];
    if (selected) {
      await admin
        .from('microsoft_calendar_links')
        .update({ is_primary: false })
        .eq('account_id', context.accountId)
        .eq('user_id', context.userId);
      const { error: calendarError } = await admin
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
          },
          { onConflict: 'connection_id,external_calendar_id' }
        );
      if (calendarError) throw calendarError;
    }
    await admin.from('external_connection_events').insert({
      account_id: context.accountId,
      connection_id: connection.id,
      actor_user_id: context.userId,
      event_type: 'connected',
      details: {
        provider: 'microsoft',
        email,
        calendarId: selected?.id || null,
      },
    });
    return finish(request, 'connected');
  } catch (error) {
    console.error(
      '[microsoft oauth callback] failed',
      error instanceof Error ? error.message : error
    );
    return finish(request, 'error');
  }
}
