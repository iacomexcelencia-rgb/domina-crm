import { createServerClient } from '@supabase/ssr'
import { cookies, headers } from 'next/headers'
import { COMPANY_COOKIE, COMPANY_HEADER } from '@/lib/auth/company-context'

export async function createClient() {
  const [cookieStore, requestHeaders] = await Promise.all([cookies(), headers()])

  return createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      global: { headers: { [COMPANY_HEADER]: requestHeaders.get(COMPANY_HEADER) ?? cookieStore.get(COMPANY_COOKIE)?.value ?? 'home' } },
      cookies: {
        getAll() {
          return cookieStore.getAll()
        },
        setAll(cookiesToSet) {
          try {
            cookiesToSet.forEach(({ name, value, options }) =>
              cookieStore.set(name, value, options)
            )
          } catch {
            // The `setAll` method was called from a Server Component.
            // This can be ignored if you have middleware refreshing sessions.
          }
        },
      },
    }
  )
}
