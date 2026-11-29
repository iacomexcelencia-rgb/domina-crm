import { createServerClient } from '@supabase/ssr';
import { NextResponse, type NextRequest } from 'next/server';
import { COMPANY_COOKIE, COMPANY_HEADER, isCompanyMediaRoute, MEDIA_COMPANY_PARAM } from '@/lib/auth/company-context';
import { hasManagedContract } from '@/lib/billing/managed-contract';
import { getRequestPolicyFailure } from '@/lib/security/request-policy';
import {
  isLegacyPlatformAdminFeature,
  isMissingCapabilitiesRpcError,
} from '@/lib/product-access/capabilities';

function hasBillingAccess(account: {
  billing_status: string | null;
  trial_ends_at: string | null;
  subscription_ends_at: string | null;
}) {
  const now = Date.now();
  if (account.billing_status === 'lifetime') return true;
  if (account.billing_status === 'trialing') {
    return account.trial_ends_at
      ? new Date(account.trial_ends_at).getTime() > now
      : false;
  }
  if (account.billing_status === 'active') {
    return account.subscription_ends_at
      ? new Date(account.subscription_ends_at).getTime() > now
      : true;
  }
  return false;
}

export async function middleware(request: NextRequest) {
  const policyFailure = getRequestPolicyFailure(request);
  if (policyFailure) {
    const message =
      policyFailure === 'body_too_large'
        ? 'Request body is too large'
        : 'Request origin is not allowed';
    return NextResponse.json(
      { error: message },
      { status: policyFailure === 'body_too_large' ? 413 : 403 }
    );
  }

  let supabaseResponse = NextResponse.next({ request });
  const companyHint = request.cookies.get(COMPANY_COOKIE)?.value ?? 'home';
  // Native image/audio requests cannot use the header added to window.fetch.
  // These read-only routes still authenticate and check ownership of each file.
  const mediaCompany = (request.method === 'GET' || request.method === 'HEAD') &&
    isCompanyMediaRoute(request.nextUrl.pathname)
    ? request.nextUrl.searchParams.get(MEDIA_COMPANY_PARAM)
    : null;
  const expectedCompany = request.headers.get(COMPANY_HEADER) ?? mediaCompany ?? 'home';
  if (request.nextUrl.pathname.startsWith('/api/') &&
      request.nextUrl.pathname !== '/api/account/companies' &&
      expectedCompany !== companyHint) {
    return NextResponse.json({ error: 'A empresa ativa mudou. Atualize a página.' }, { status: 409 });
  }

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      global: { headers: { [COMPANY_HEADER]: request.headers.get(COMPANY_HEADER) ?? companyHint } },
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value }) =>
            request.cookies.set(name, value)
          );
          supabaseResponse = NextResponse.next({ request });
          cookiesToSet.forEach(({ name, value, options }) =>
            supabaseResponse.cookies.set(name, value, options)
          );
        },
      },
    }
  );

  // Verify the access token with JWT claims. With asymmetric signing keys
  // this is validated locally through JWKS instead of contacting Auth on
  // every navigation; Supabase safely falls back to the Auth server when
  // the project still uses a symmetric signing secret.
  const { data: claimsData } = await supabase.auth.getClaims();
  const userId =
    typeof claimsData?.claims?.sub === 'string' ? claimsData.claims.sub : null;
  const user = userId ? { id: userId } : null;

  // getClaims() transparently refreshes an expired access token, which
  // ROTATES the refresh token and writes the new cookies onto
  // `supabaseResponse` via setAll() above. Any response we return in
  // place of `supabaseResponse` (every redirect / JSON branch below)
  // is a fresh object that does NOT carry those Set-Cookie headers, so
  // the rotated token never reaches the browser. The next request then
  // replays the old, now-consumed refresh token, the refresh fails, and
  // the session wedges — the user gets a broken reload after idling and
  // can only recover by manually clearing cookies (issue #288). Copy the
  // refreshed cookies onto whatever response we hand back to fix that.
  const withRefreshedCookies = <T extends NextResponse>(response: T): T => {
    supabaseResponse.cookies.getAll().forEach((cookie) => {
      response.cookies.set(cookie);
    });
    return response;
  };

  // Auth pages - redirect to dashboard if already logged in.
  // Exception: when an invite token is in the query string we
  // send the already-signed-in user to /join/<token> instead so
  // they can accept the invitation in one click. Without this,
  // a forwarded invite link to someone who's already signed in
  // would silently drop them on /dashboard.
  if (
    user &&
    (request.nextUrl.pathname === '/login' ||
      request.nextUrl.pathname === '/signup' ||
      request.nextUrl.pathname === '/forgot-password')
  ) {
    const url = request.nextUrl.clone();
    const inviteToken = request.nextUrl.searchParams.get('invite');
    if (
      inviteToken &&
      (request.nextUrl.pathname === '/login' ||
        request.nextUrl.pathname === '/signup')
    ) {
      url.pathname = `/join/${encodeURIComponent(inviteToken)}`;
      url.search = '';
    } else {
      url.pathname = '/dashboard';
      url.search = '';
    }
    return withRefreshedCookies(NextResponse.redirect(url));
  }

  // Protected pages - redirect to login if not authenticated
  const protectedPaths = [
    '/dashboard',
    '/inbox',
    '/contacts',
    '/radar',
    '/pipelines',
    '/broadcasts',
    '/automations',
    '/settings',
    '/flows',
    '/agents',
    '/integrations',
    '/commercial',
    '/notifications',
    '/billing',
    '/checkout',
    '/acesso-pausado',
    '/lead-intake',
    '/admin',
  ];
  if (
    !user &&
    protectedPaths.some((path) => request.nextUrl.pathname.startsWith(path))
  ) {
    const url = request.nextUrl.clone();
    url.pathname = '/login';
    return withRefreshedCookies(NextResponse.redirect(url));
  }

  const authedApiPrefixes = [
    '/api/account',
    '/api/analytics',
    '/api/ai',
    '/api/automations',
    '/api/flows',
    '/api/integrations',
    '/api/commercial',
    '/api/lead-intake',
    '/api/platform',
    '/api/radar',
    '/api/sales',
    '/api/whatsapp',
  ];
  const isPublicApi =
    request.nextUrl.pathname.includes('/webhook') ||
    request.nextUrl.pathname.includes('/cron') ||
    request.nextUrl.pathname === '/api/whatsapp/mirror/events' ||
    // Server-to-server consumer; its route requires the Mirror worker secret.
    request.nextUrl.pathname === '/api/whatsapp/mirror/inbox' ||
    request.nextUrl.pathname.startsWith('/api/invitations/');
  const isAuthedApi =
    authedApiPrefixes.some((path) =>
      request.nextUrl.pathname.startsWith(path)
    ) && !isPublicApi;

  if (!user && isAuthedApi) {
    return withRefreshedCookies(
      NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    );
  }

  const { pathname, searchParams } = request.nextUrl;
  const checkoutApi = pathname === '/api/billing/asaas/checkout';
  const settingsBilling = pathname === '/settings' && searchParams.get('tab') === 'billing';
  const billingPage = pathname === '/billing' || pathname.startsWith('/billing/') ||
    pathname === '/checkout' || pathname.startsWith('/checkout/');

  if (user && (billingPage || settingsBilling || checkoutApi)) {
    try {
      const { data: profile, error } = await supabase.from('profiles')
        .select('account_id').eq('user_id', user.id).maybeSingle();
      if (error || !profile?.account_id) throw error ?? new Error('Empresa indisponível');
      if (await hasManagedContract(supabase, profile.account_id)) {
        if (checkoutApi) {
          return withRefreshedCookies(NextResponse.json({
            error: 'managed_contract',
            message: 'Os pagamentos da Operação 360 são tratados diretamente com a equipe responsável.',
          }, { status: 403 }));
        }
        return withRefreshedCookies(NextResponse.redirect(
          new URL(settingsBilling ? '/settings' : '/dashboard', request.url)
        ));
      }
    } catch (error) {
      console.error('[billing access] Falha ao verificar a empresa', error);
      return withRefreshedCookies(NextResponse.json(
        { error: 'Não foi possível verificar o acesso à assinatura.' }, { status: 503 }
      ));
    }
  }

  const featureForApiPath = (
    [
      ['/api/ai', 'agents'],
      ['/api/analytics', 'advanced_analytics'],
      ['/api/automations', 'automations'],
      ['/api/flows', 'flows'],
      ['/api/integrations', 'google_integrations'],
      ['/api/commercial', 'commercial_proposals'],
      ['/api/sales', 'sales_actions'],
      ['/api/whatsapp/broadcast', 'broadcasts'],
    ] as const
  ).find(([prefix]) => request.nextUrl.pathname.startsWith(prefix))?.[1];

  if (user && featureForApiPath && !isPublicApi) {
    const { data: profile } = await supabase
      .from('profiles')
      .select('account_id')
      .eq('user_id', user.id)
      .maybeSingle();
    const accountId = profile?.account_id as string | undefined;
    const { data: hasFeature, error: featureError } = accountId
      ? await supabase.rpc('account_has_feature', {
          target_account_id: accountId,
          target_feature_key: featureForApiPath,
        })
      : { data: false, error: null };

    let legacyAdminAllowed = false;
    if (
      isMissingCapabilitiesRpcError(featureError) &&
      isLegacyPlatformAdminFeature(featureForApiPath)
    ) {
      const { data: platformAdmin, error: adminError } = await supabase
        .from('platform_admins')
        .select('user_id')
        .eq('user_id', user.id)
        .eq('is_active', true)
        .maybeSingle();
      legacyAdminAllowed = !adminError && !!platformAdmin;
      if (!legacyAdminAllowed && accountId && !adminError && featureForApiPath === 'agents') {
        const { data: managed, error } = await supabase.from('managed_service_contracts')
          .select('account_id').eq('account_id', accountId).maybeSingle();
        legacyAdminAllowed = !error && !!managed;
      }
    }

    if (!legacyAdminAllowed && (featureError || hasFeature !== true)) {
      return withRefreshedCookies(
        NextResponse.json(
          {
            error: 'Este recurso não está ativo para esta empresa.',
            code: 'account_feature_disabled',
            feature: featureForApiPath,
          },
          { status: 403 }
        )
      );
    }
  }

  const needsBillingGate =
    !!user &&
    (protectedPaths.some((path) => request.nextUrl.pathname.startsWith(path)) ||
      isAuthedApi) &&
    !request.nextUrl.pathname.startsWith('/billing') &&
    !request.nextUrl.pathname.startsWith('/checkout') &&
    pathname !== '/acesso-pausado' &&
    !request.nextUrl.pathname.startsWith('/admin') &&
    !request.nextUrl.pathname.startsWith('/api/platform') &&
    !request.nextUrl.pathname.startsWith('/api/account');

  if (needsBillingGate) {
    const { data: profile } = await supabase
      .from('profiles')
      .select(
        `
        account_id,
        account:accounts!profiles_account_id_fkey (
          billing_status,
          trial_ends_at,
          subscription_ends_at
        )
      `
      )
      .eq('user_id', user.id)
      .maybeSingle();

    const account = Array.isArray(profile?.account)
      ? profile.account[0]
      : profile?.account;

    if (account && !hasBillingAccess(account)) {
      let managed: boolean;
      try {
        managed = await hasManagedContract(supabase, profile!.account_id);
      } catch (error) {
        console.error('[billing access] Falha ao verificar a empresa', error);
        return withRefreshedCookies(NextResponse.json(
          { error: 'Não foi possível verificar o acesso à empresa.' }, { status: 503 }
        ));
      }
      if (request.nextUrl.pathname.startsWith('/api/')) {
        return withRefreshedCookies(
          NextResponse.json(
            {
              error: managed
                ? 'O acesso à empresa está pausado. Fale com a equipe responsável pela Operação 360.'
                : 'Sua assinatura não está ativa. Conclua o pagamento para continuar.',
            },
            { status: 402 }
          )
        );
      }
      const url = request.nextUrl.clone();
      url.pathname = managed ? '/acesso-pausado' : '/billing';
      url.search = '';
      return withRefreshedCookies(NextResponse.redirect(url));
    }
  }

  return supabaseResponse;
}

export const config = {
  matcher: [
    '/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)',
  ],
};
