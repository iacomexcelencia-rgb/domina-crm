import { describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { AiError } from '@/lib/ai/types';
import { providerHttpError, providerRetryAfter } from '@/lib/ai/providers/shared';
import { inboundRetryPolicy, providerCoolingDown } from './provider-capacity';

describe('provider capacity without dropping leads', () => {
  it('extracts Retry-After from an actual-shaped HTTP 429', async () => {
    const error = await providerHttpError('Groq', new Response(JSON.stringify({ error: { message: 'Rate limited' } }),
      { status: 429, headers: { 'Retry-After': '90' } }));
    expect(error).toMatchObject({ code: 'rate_limited', retryAfterMs: 90_000 });
  });
  it('supports seconds, dates and safe fallback', () => {
    const now = Date.parse('2026-10-25T12:00:00Z');
    expect(providerRetryAfter('2.5', now)).toBe(2500);
    expect(providerRetryAfter('Sun, 25 Oct 2026 12:02:00 GMT', now)).toBe(120000);
    expect(providerRetryAfter('broken', now)).toBe(60000);
    expect(providerRetryAfter(null, now)).toBe(60000);
    expect(providerRetryAfter('999999999', now)).toBe(86400000);
  });
  it('requeues temporary capacity limits with the provider delay, not an immediate human handoff', () => {
    const now = Date.now();
    const result = inboundRetryPolicy(new AiError('Too many requests', { code: 'rate_limited', retryAfterMs: 180000 }),
      { attempts: 3, max_attempts: 3, created_at: new Date(now - 1000).toISOString() }, now);
    expect(result).toMatchObject({ terminal: false, attempts: 2, delayMs: 180000, reason: 'provider_rate_limited' });
  });
  it('does not retry forever or forgive authentication and ordinary failures', () => {
    const job = { attempts: 3, max_attempts: 3, created_at: '2020-01-01T00:00:00Z' };
    expect(inboundRetryPolicy(new AiError('429', { code: 'rate_limited' }), job).terminal).toBe(true);
    expect(inboundRetryPolicy(new Error('Provider failed'), job).terminal).toBe(true);
  });
  it.each(['event_sales_inbound_jobs', 'event_sales_followups'])('shares cooldown from %s within the same account only', async table => {
    const eq = vi.fn().mockReturnThis();
    const db = { from: vi.fn((name: string) => ({ select: vi.fn().mockReturnThis(), eq,
      gt: vi.fn().mockReturnThis(), limit: vi.fn().mockResolvedValue({ data: name === table ? [{ id: 'cooling' }] : [], error: null }) })) };
    expect(await providerCoolingDown(db as unknown as SupabaseClient, 'owner-account')).toBe(true);
    expect(eq).toHaveBeenCalledWith('account_id', 'owner-account');
  });
  it('fails closed when cooldown state cannot be read', async () => {
    const db = { from: vi.fn(() => ({ select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(),
      gt: vi.fn().mockReturnThis(), limit: vi.fn().mockResolvedValue({ data: null, error: new Error('database unavailable') }) })) };
    await expect(providerCoolingDown(db as unknown as SupabaseClient, 'owner')).rejects.toThrow('database unavailable');
  });
});
