import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

// --- Scenario knobs the mock reads -----------------------------------------
// `mockUser`         — what getUser() resolves to (a refreshed session ⇒ user,
//                      or null for the logged-out path).
// `refreshedCookies` — cookies Supabase writes via setAll() during getUser(),
//                      i.e. the freshly *rotated* auth token. The whole point
//                      of the test is that these must survive onto whatever
//                      response the middleware returns — including redirects.
let mockUser: { id: string } | null = null;
let mockFeatureEnabled = false;
let mockManagedContract = false;
let mockBillingActive = true;
let refreshedCookies: Array<{
  name: string;
  value: string;
  options: Record<string, unknown>;
}> = [];

vi.mock('@supabase/ssr', () => ({
  createServerClient: (
    _url: string,
    _key: string,
    opts: {
      cookies: { setAll: (c: typeof refreshedCookies) => void };
    }
  ) => ({
    auth: {
      // Mirrors real auth-js: an expired access token is transparently
      // refreshed inside getUser(), which rotates the refresh token and
      // pushes the new cookies through setAll() before resolving.
      getClaims: async () => {
        if (refreshedCookies.length) opts.cookies.setAll(refreshedCookies);
        return {
          data: {
            claims: mockUser ? { sub: mockUser.id } : null,
          },
        };
      },
    },
    rpc: async (name: string) => ({
      data: name === 'account_has_feature' ? mockFeatureEnabled : null,
      error: null,
    }),
    from: (table: string) => {
      const builder = {
        select: () => builder,
        eq: () => builder,
        maybeSingle: async () => {
          if (table === 'profiles') {
            return {
              data: {
                account_id: 'account-1',
                account: {
                  billing_status: 'trialing',
                  trial_ends_at: mockBillingActive ? '2099-01-01T00:00:00.000Z' : '2020-01-01T00:00:00.000Z',
                  subscription_ends_at: null,
                },
              },
              error: null,
            };
          }
          if (table === 'managed_service_contracts' && mockManagedContract) {
            return { data: { account_id: 'account-1' }, error: null };
          }
          return { data: null, error: null };
        },
      };
      return builder;
    },
  }),
}));

// Imported after the mock is registered.
const { middleware } = await import('./middleware');

beforeEach(() => {
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://test.supabase.co';
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'anon-key';
  mockUser = null;
  mockFeatureEnabled = false;
  mockManagedContract = false;
  mockBillingActive = true;
  refreshedCookies = [];
});

afterEach(() => vi.clearAllMocks());

const ROTATED = {
  name: 'sb-test-auth-token',
  value: 'rotated-refresh-token',
  options: { path: '/', httpOnly: true },
};

describe('native conversation attachments', () => {
  const company = 'a1111111-1111-4111-8111-111111111111';
  const otherCompany = 'b2222222-2222-4222-8222-222222222222';
  const mediaPath = '/api/whatsapp/mirror-media/voice-note';
  const cookie = { cookie: `domina-company=${company}` };

  it.each([mediaPath, '/api/whatsapp/groups/media/voice-note', '/api/storage/chat-media'])(
    'accepts a matching context for a signed-in browser loading %s',
    async (path) => {
      mockUser = { id: 'user-1' };
      const requests = [
        new NextRequest(`https://app.test${path}?mediaCompany=${company}`, { headers: cookie }),
        new NextRequest(`https://app.test${path}`),
      ];
      for (const request of requests) {
        expect((await middleware(request)).headers.get('x-middleware-next')).toBe('1');
      }
    },
  );

  it('requires a session even with a matching company', async () => {
    const request = new NextRequest(`https://app.test${mediaPath}?mediaCompany=${company}`, { headers: cookie });
    expect((await middleware(request)).status).toBe(401);
  });

  it('rejects stale media, unrelated APIs, writes and a conflicting header', async () => {
    mockUser = { id: 'user-1' };
    const requests = [
      new NextRequest(`https://app.test${mediaPath}?mediaCompany=${otherCompany}`, { headers: cookie }),
      new NextRequest(`https://app.test/api/whatsapp/send?mediaCompany=${company}`, { headers: cookie }),
      new NextRequest(`https://app.test${mediaPath}?mediaCompany=${company}`, { headers: cookie, method: 'POST' }),
      new NextRequest(`https://app.test${mediaPath}?mediaCompany=${company}`, { headers: { ...cookie, 'x-domina-company': otherCompany } }),
    ];
    for (const request of requests) {
      expect((await middleware(request)).status).toBe(409);
    }
  });
});

describe('Operation 360 billing', () => {
  beforeEach(() => {
    mockUser = { id: 'user-1' };
    mockManagedContract = true;
  });

  it.each(['/billing', '/checkout', '/checkout/obrigado'])('redirects %s to the workspace', async (path) => {
    const response = await middleware(new NextRequest(`https://app.test${path}`));
    expect(response.headers.get('location')).toBe('https://app.test/dashboard');
  });

  it('redirects the settings billing tab to settings', async () => {
    const response = await middleware(new NextRequest('https://app.test/settings?tab=billing'));
    expect(response.headers.get('location')).toBe('https://app.test/settings');
  });

  it('rejects checkout before making a payment request', async () => {
    const response = await middleware(new NextRequest('https://app.test/api/billing/asaas/checkout', { method: 'POST' }));
    expect(response.status).toBe(403);
    expect((await response.json()).error).toBe('managed_contract');
  });

  it('keeps checkout available for standard accounts', async () => {
    mockManagedContract = false;
    const response = await middleware(new NextRequest('https://app.test/checkout'));
    expect(response.headers.get('x-middleware-next')).toBe('1');
  });

  it('directs a paused managed account to the access page', async () => {
    mockBillingActive = false;
    const response = await middleware(new NextRequest('https://app.test/dashboard'));
    expect(response.headers.get('location')).toBe('https://app.test/acesso-pausado');
    const paused = await middleware(new NextRequest('https://app.test/acesso-pausado'));
    expect(paused.headers.get('x-middleware-next')).toBe('1');
  });
});

describe('middleware — refreshed auth cookies survive redirects', () => {
  it.each(['/api/whatsapp/mirror/events','/api/whatsapp/mirror/inbox'])('lets %s reach its own service authentication', async path => {
    const res=await middleware(new NextRequest(`https://app.test${path}`,{method:'POST'}));
    expect(res.headers.get('x-middleware-next')).toBe('1');
  });
  it.each(['/api/whatsapp/mirror/status','/api/whatsapp/mirror/connect','/api/whatsapp/mirror/inbox/other'])('keeps %s protected by user authentication', async path => {
    const res=await middleware(new NextRequest(`https://app.test${path}`,{method:'POST'}));
    expect(res.status).toBe(401);
  });
  it('carries the rotated token when redirecting a signed-in user off /login', async () => {
    mockUser = { id: 'user-1' };
    refreshedCookies = [ROTATED];

    const res = await middleware(new NextRequest('https://app.test/login'));

    // Redirect to /dashboard…
    expect(res.status).toBe(307);
    expect(res.headers.get('location')).toContain('/dashboard');
    // …and the rotated cookie MUST ride along, otherwise the browser keeps
    // replaying the now-consumed refresh token and the session wedges until
    // the user manually clears cookies.
    expect(res.cookies.get(ROTATED.name)?.value).toBe(ROTATED.value);
  });

  it('carries the rotated token when redirecting an unauth user to /login', async () => {
    mockUser = null;
    // Even on the logged-out path getUser() may emit cookie writes (e.g.
    // clearing a dead session); those must not be dropped on the redirect.
    refreshedCookies = [{ ...ROTATED, value: 'cleared' }];

    const res = await middleware(new NextRequest('https://app.test/dashboard'));

    expect(res.status).toBe(307);
    expect(res.headers.get('location')).toContain('/login');
    expect(res.cookies.get(ROTATED.name)?.value).toBe('cleared');
  });

  it('protects the lead-intake page for signed-out users', async () => {
    const res = await middleware(
      new NextRequest('https://app.test/lead-intake')
    );

    expect(res.status).toBe(307);
    expect(res.headers.get('location')).toContain('/login');
  });

  it('rejects the lead-intake API for signed-out users', async () => {
    const res = await middleware(
      new NextRequest('https://app.test/api/lead-intake')
    );

    expect(res.status).toBe(401);
    await expect(res.json()).resolves.toEqual({ error: 'Unauthorized' });
  });

  it('keeps advanced module APIs locked when the company rollout is off', async () => {
    mockUser = { id: 'user-1' };

    const res = await middleware(new NextRequest('https://app.test/api/flows'));

    expect(res.status).toBe(403);
    await expect(res.json()).resolves.toMatchObject({
      code: 'account_feature_disabled',
    });
  });

  it('allows a company through when its feature rollout is on', async () => {
    mockUser = { id: 'user-1' };
    mockFeatureEnabled = true;

    const res = await middleware(new NextRequest('https://app.test/api/flows'));

    expect(res.status).toBe(200);
    expect(res.headers.get('x-middleware-next')).toBe('1');
  });

  it('keeps sales APIs locked for Base accounts', async () => {
    mockUser = { id: 'user-1' };

    const res = await middleware(
      new NextRequest('https://app.test/api/sales/work-queue')
    );

    expect(res.status).toBe(403);
    await expect(res.json()).resolves.toMatchObject({
      code: 'account_feature_disabled',
      feature: 'sales_actions',
    });
  });

  it('allows sales APIs only when sales_actions is enabled', async () => {
    mockUser = { id: 'user-1' };
    mockFeatureEnabled = true;

    const res = await middleware(
      new NextRequest('https://app.test/api/sales/work-queue')
    );

    expect(res.status).toBe(200);
    expect(res.headers.get('x-middleware-next')).toBe('1');
  });

  it('keeps advanced analytics APIs locked for Base accounts', async () => {
    mockUser = { id: 'user-1' };

    const res = await middleware(
      new NextRequest('https://app.test/api/analytics/advanced')
    );

    expect(res.status).toBe(403);
    await expect(res.json()).resolves.toMatchObject({
      code: 'account_feature_disabled',
      feature: 'advanced_analytics',
    });
  });

  it('keeps Google integration APIs locked for Base accounts', async () => {
    mockUser = { id: 'user-1' };

    const res = await middleware(
      new NextRequest('https://app.test/api/integrations/google/status')
    );

    expect(res.status).toBe(403);
    await expect(res.json()).resolves.toMatchObject({
      code: 'account_feature_disabled',
      feature: 'google_integrations',
    });
  });

  it('keeps commercial proposal APIs locked for Base accounts', async () => {
    mockUser = { id: 'user-1' };

    const res = await middleware(
      new NextRequest('https://app.test/api/commercial/catalog')
    );

    expect(res.status).toBe(403);
    await expect(res.json()).resolves.toMatchObject({
      code: 'account_feature_disabled',
      feature: 'commercial_proposals',
    });
  });

  it('allows commercial proposal APIs only when the rollout is enabled', async () => {
    mockUser = { id: 'user-1' };
    mockFeatureEnabled = true;

    const res = await middleware(
      new NextRequest('https://app.test/api/commercial/catalog')
    );

    expect(res.status).toBe(200);
    expect(res.headers.get('x-middleware-next')).toBe('1');
  });

  it('redirects a signed-in user with an invite token to /join/<token>', async () => {
    mockUser = { id: 'user-1' };
    refreshedCookies = [ROTATED];

    const res = await middleware(
      new NextRequest('https://app.test/login?invite=abc123')
    );

    expect(res.headers.get('location')).toContain('/join/abc123');
    expect(res.cookies.get(ROTATED.name)?.value).toBe(ROTATED.value);
  });

  it('passes through (no redirect) for a signed-in user on a protected page', async () => {
    mockUser = { id: 'user-1' };
    refreshedCookies = [ROTATED];

    const res = await middleware(new NextRequest('https://app.test/dashboard'));

    // No redirect — the normal NextResponse.next() already carries cookies.
    expect(res.headers.get('location')).toBeNull();
    expect(res.cookies.get(ROTATED.name)?.value).toBe(ROTATED.value);
  });
});
