import { type NextRequest, NextResponse } from 'next/server';

import { toErrorResponse } from '@/lib/auth/account';
import {
  createGoogleOAuthRequest,
  GOOGLE_OAUTH_COOKIE,
} from '@/lib/integrations/google/oauth';
import { requireAccountFeature } from '@/lib/product-access/server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  try {
    const context = await requireAccountFeature('google_integrations', 'admin');
    const { data: profile } = await context.supabase
      .from('profiles')
      .select('email')
      .eq('user_id', context.userId)
      .maybeSingle();
    const origin = new URL(request.url).origin;
    const oauth = createGoogleOAuthRequest({
      origin,
      accountId: context.accountId,
      userId: context.userId,
      loginHint: profile?.email,
      returnTo: '/integrations',
    });
    const response = NextResponse.redirect(oauth.authorizationUrl);
    response.cookies.set(GOOGLE_OAUTH_COOKIE, oauth.cookie, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      path: '/api/integrations/google/callback',
      maxAge: 10 * 60,
    });
    return response;
  } catch (error) {
    if (
      error instanceof Error &&
      error.message === 'Google OAuth is not configured'
    ) {
      return NextResponse.redirect(
        new URL('/integrations?google=not_configured', request.url)
      );
    }
    return toErrorResponse(error);
  }
}
