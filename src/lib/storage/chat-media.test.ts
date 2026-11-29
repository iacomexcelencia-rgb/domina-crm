import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { chatMediaPath, chatMediaViewUrl, validChatMediaPath } from './chat-media';
import { mirrorMediaDeliveryUrl, ownedChatMediaPath, readMediaDeliveryToken } from './chat-media-server';
const account = '11111111-2222-3333-4444-555555555555';
const other = '22222222-2222-3333-4444-555555555555';
const path = `account-${account}/123-proof.pdf`;
const url = `https://project.supabase.co/storage/v1/object/public/chat-media/${path}`;
beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://project.supabase.co');
  vi.stubEnv('NEXT_PUBLIC_SITE_URL', 'https://crm.example.com');
  vi.stubEnv('PUBLIC_LINK_SIGNING_KEY', 'test-only-private-media-key-32-characters');
});
afterEach(() => { vi.unstubAllEnvs(); vi.useRealTimers(); });
describe('private chat media', () => {
  it('renders historic objects through authenticated access without changing the stored identifier', () => {
    expect(chatMediaPath(url)).toBe(path);
    expect(chatMediaViewUrl(url)).toBe(`/api/storage/chat-media?path=${encodeURIComponent(path)}`);
    expect(chatMediaViewUrl('/api/whatsapp/mirror-media/message')).toBe('/api/whatsapp/mirror-media/message');
  });
  it('accepts only the exact storage origin and a single account namespace', () => {
    expect(chatMediaPath(url.replace('project.supabase.co', 'project.supabase.co.evil.example'))).toBeNull();
    expect(validChatMediaPath(path, other)).toBe(false);
    expect(validChatMediaPath(`account-${account}/../other`)).toBe(false);
    expect(chatMediaPath(url.replace('123-proof.pdf', '%2fsecret'))).toBeNull();
    expect(() => ownedChatMediaPath(url, other)).toThrow();
    expect(() => ownedChatMediaPath(url.replace('/public/', '/sign/'), account)).toThrow();
  });
  it('authorizes exactly one job, path and account, not a reusable public object', () => {
    const delivery = new URL(mirrorMediaDeliveryUrl(url, account, 'job-1'));
    const token = delivery.searchParams.get('token')!;
    expect(delivery.origin).toBe('https://crm.example.com');
    expect(readMediaDeliveryToken(token, 'job-1')).toMatchObject({ accountId: account, path, jobId: 'job-1', group: false });
    expect(() => readMediaDeliveryToken(token, 'job-2')).toThrow();
    expect(() => readMediaDeliveryToken('x'+token, 'job-1')).toThrow();
    vi.useFakeTimers(); vi.setSystemTime(Date.now()+8*86400000);
    expect(() => readMediaDeliveryToken(token, 'job-1')).toThrow();
  });
  it('leaves external public media and incoming private Mirror URLs unaffected', () => {
    expect(mirrorMediaDeliveryUrl('https://cdn.example.com/public.png', account, 'job')).toBe('https://cdn.example.com/public.png');
  });
  it('carries the displayed company only to private attachment views', () => {
    expect(chatMediaViewUrl(url, account)).toBe(`/api/storage/chat-media?path=${encodeURIComponent(path)}&mediaCompany=${account}`);
    expect(chatMediaViewUrl('/api/whatsapp/mirror-media/message', account)).toBe(`/api/whatsapp/mirror-media/message?mediaCompany=${account}`);
    expect(chatMediaViewUrl('/api/whatsapp/groups/media/message?download=1', account)).toBe(`/api/whatsapp/groups/media/message?download=1&mediaCompany=${account}`);
    expect(chatMediaViewUrl('/api/whatsapp/send', account)).toBe('/api/whatsapp/send');
    expect(chatMediaViewUrl('https://cdn.example.com/image.jpg', account)).toBe('https://cdn.example.com/image.jpg');
  });
});
