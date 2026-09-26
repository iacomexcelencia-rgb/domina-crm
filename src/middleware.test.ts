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
                  trial_ends_at: '2099-01-01T00:00:00.000Z',
                  subscription_ends_at: null,
                },
              },
              error: null,
            };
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
  refreshedCookies = [];
});

afterEach(() => vi.clearAllMocks());

const ROTATED = {
  name: 'sb-test-auth-token',
  value: 'rotated-refresh-token',
  options: { path: '/', httpOnly: true },
};

describe('middleware — refreshed auth cookies survive redirects', () => {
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
