import type { EmailOtpType } from '@supabase/supabase-js';
import { NextResponse, type NextRequest } from 'next/server';
import { getSafeAuthDestination } from '@/lib/auth/redirects';
import { createClient } from '@/lib/supabase/server';

const EMAIL_OTP_TYPES = new Set<EmailOtpType>([
  'email',
  'email_change',
  'invite',
  'magiclink',
  'recovery',
  'signup',
]);

function confirmationErrorUrl(request: NextRequest) {
  const url = new URL('/auth/confirmed', request.url);
  url.searchParams.set('status', 'invalid');
  return url;
}

export async function GET(request: NextRequest) {
  const code = request.nextUrl.searchParams.get('code');
  const tokenHash = request.nextUrl.searchParams.get('token_hash');
  const rawType = request.nextUrl.searchParams.get('type');
  const destination = getSafeAuthDestination(
    request.nextUrl.searchParams.get('next')
  );
  const supabase = await createClient();

  let authError: Error | null = null;

  if (code) {
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    authError = error;
  } else if (
    tokenHash &&
    rawType &&
    EMAIL_OTP_TYPES.has(rawType as EmailOtpType)
  ) {
    const { error } = await supabase.auth.verifyOtp({
      token_hash: tokenHash,
      type: rawType as EmailOtpType,
    });
    authError = error;
  } else {
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      return NextResponse.redirect(confirmationErrorUrl(request));
    }
  }

  if (authError) {
    console.warn('[auth/callback] Authentication link rejected', {
      message: authError.message,
    });
    return NextResponse.redirect(confirmationErrorUrl(request));
  }

  return NextResponse.redirect(new URL(destination, request.url));
}
