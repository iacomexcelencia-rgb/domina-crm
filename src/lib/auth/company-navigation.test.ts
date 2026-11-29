import { afterEach, describe, expect, it, vi } from 'vitest';
import { COMPANY_CHANGE } from './company-context';
import { navigateToCompany } from './company-navigation';

afterEach(() => vi.unstubAllGlobals());

describe('company navigation', () => {
  it('opens the exact record only after the server confirms the company switch', async () => {
    const response = Promise.withResolvers<Response>();
    const fetch = vi.fn<typeof globalThis.fetch>().mockReturnValue(response.promise);
    const assign = vi.fn();
    const setItem = vi.fn();
    vi.stubGlobal('fetch', fetch);
    vi.stubGlobal('location', { assign });
    vi.stubGlobal('localStorage', { setItem });

    const pending = navigateToCompany(
      'home-account',
      'managed-account',
      '/inbox?c=thread'
    );

    expect(fetch).toHaveBeenCalledWith(
      '/api/account/companies',
      expect.objectContaining({
        method: 'POST',
      })
    );
    expect(JSON.parse(String(fetch.mock.calls[0][1]?.body))).toEqual({
      current: 'home-account',
      target: 'managed-account',
    });
    expect(assign).not.toHaveBeenCalled();

    response.resolve(new Response(null, { status: 200 }));
    await pending;
    expect(setItem).toHaveBeenCalledWith(COMPANY_CHANGE, expect.any(String));
    expect(assign).toHaveBeenCalledWith('/inbox?c=thread');
  });

  it('keeps the current page when a stale tab loses the company switch', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(new Response(null, { status: 409 }))
    );
    const assign = vi.fn();
    vi.stubGlobal('location', { assign });

    await expect(
      navigateToCompany('home-account', 'managed-account', '/pipelines')
    ).rejects.toThrow('mudou em outra aba');
    expect(assign).not.toHaveBeenCalled();
  });
});
