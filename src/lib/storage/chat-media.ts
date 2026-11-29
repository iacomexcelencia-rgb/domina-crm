import { documentCompany, isCompanyMediaRoute, MEDIA_COMPANY_PARAM } from '@/lib/auth/company-context';

/** Client-safe helpers. Stored legacy URLs remain identifiers, not public access. */
export function validChatMediaPath(path: string, accountId?: string): boolean {
  if (!/^account-[0-9a-f-]{36}\/[A-Za-z0-9_.-]+$/i.test(path)) return false;
  if (path.split('/').some((part) => part === '.' || part === '..')) return false;
  return !accountId || path.startsWith(`account-${accountId}/`);
}

export function chatMediaPath(url: string | null | undefined): string | null {
  if (!url || !process.env.NEXT_PUBLIC_SUPABASE_URL) return null;
  try {
    const parsed = new URL(url);
    if (parsed.origin !== new URL(process.env.NEXT_PUBLIC_SUPABASE_URL).origin) return null;
    const prefix = '/storage/v1/object/public/chat-media/';
    if (!parsed.pathname.startsWith(prefix)) return null;
    const path = decodeURIComponent(parsed.pathname.slice(prefix.length));
    return validChatMediaPath(path) ? path : null;
  } catch { return null; }
}

export function chatMediaViewUrl(
  url: string | null | undefined,
  company = documentCompany,
): string {
  const path = chatMediaPath(url);
  const viewUrl = path ? `/api/storage/chat-media?path=${encodeURIComponent(path)}` : url || '';
  if (company === 'home' || !viewUrl.startsWith('/api/')) return viewUrl;

  const origin = 'https://local.invalid';
  const parsed = new URL(viewUrl, origin);
  if (parsed.origin !== origin || !isCompanyMediaRoute(parsed.pathname)) return viewUrl;

  parsed.searchParams.set(MEDIA_COMPANY_PARAM, company);
  return parsed.pathname + parsed.search + parsed.hash;
}
