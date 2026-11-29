import { describe, expect, it, vi } from 'vitest';
import { fetchAccountCapabilities } from './client';
import {
  createBaseCapabilities,
  createLegacyPlatformAdminCapabilities,
} from './capabilities';

describe('capabilities browser boundary', () => {
  it('uses only the authenticated endpoint and disables caching', async () => {
    const caps = createLegacyPlatformAdminCapabilities('owner');
    const request = vi
      .fn()
      .mockResolvedValue(Response.json({ capabilities: caps }));
    expect(await fetchAccountCapabilities('owner', request)).toEqual(caps);
    expect(request).toHaveBeenCalledWith(
      '/api/account/capabilities',
      expect.objectContaining({
        credentials: 'same-origin',
        cache: 'no-store',
        signal: expect.any(AbortSignal),
      })
    );
  });
  it('keeps Base features disabled', async () => {
    const request = vi
      .fn()
      .mockResolvedValue(
        Response.json({ capabilities: createBaseCapabilities('customer') })
      );
    const result = await fetchAccountCapabilities('customer', request);
    expect(Object.values(result.features).every((enabled) => !enabled)).toBe(
      true
    );
  });
  it.each([401, 403, 500])(
    'does not infer permissions after HTTP %s',
    async (status) => {
      const request = vi.fn().mockResolvedValue(new Response(null, { status }));
      await expect(
        fetchAccountCapabilities('owner', request)
      ).rejects.toThrow();
    }
  );
  it('rejects permissions for a different account', async () => {
    const request = vi
      .fn()
      .mockResolvedValue(
        Response.json({
          capabilities: createLegacyPlatformAdminCapabilities('other'),
        })
      );
    await expect(fetchAccountCapabilities('customer', request)).rejects.toThrow(
      'Invalid'
    );
  });
  it('rejects malformed responses', async () => {
    const request = vi
      .fn()
      .mockResolvedValue(
        Response.json({
          capabilities: { accountId: 'owner', features: { agents: 'true' } },
        })
      );
    await expect(fetchAccountCapabilities('owner', request)).rejects.toThrow(
      'Invalid'
    );
  });
});
