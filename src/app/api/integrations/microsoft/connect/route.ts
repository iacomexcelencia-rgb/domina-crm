import { type NextRequest, NextResponse } from 'next/server';

import { toErrorResponse } from '@/lib/auth/account';
import {
  createMicrosoftOAuthRequest,
  MICROSOFT_OAUTH_COOKIE,
} from '@/lib/integrations/microsoft/oauth';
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
    const oauth = createMicrosoftOAuthRequest({
      origin: new URL(request.url).origin,
      accountId: context.accountId,
      userId: context.userId,
      loginHint: profile?.email,
      returnTo: '/integrations',
    });
    const response = NextResponse.redirect(oauth.authorizationUrl);
    response.cookies.set(MICROSOFT_OAUTH_COOKIE, oauth.cookie, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      path: '/api/integrations/microsoft/callback',
      maxAge: 10 * 60,
    });
    return response;
  } catch (error) {
    if (
      error instanceof Error &&
      error.message === 'Microsoft OAuth is not configured'
    ) {
      return NextResponse.redirect(
        new URL('/integrations?microsoft=not_configured', request.url)
      );
    }
    return toErrorResponse(error);
  }
}
