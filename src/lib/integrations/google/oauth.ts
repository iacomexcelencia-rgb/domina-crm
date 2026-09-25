import crypto from 'node:crypto';

import { createSignedToken, verifySignedToken } from '@/lib/signed-token';
import { GOOGLE_SCOPES } from './types';

export const GOOGLE_OAUTH_COOKIE = 'domina_google_oauth';

interface GoogleOAuthState {
  state: string;
  verifier: string;
  accountId: string;
  userId: string;
  returnTo: string;
}

export function googleOAuthConfigured() {
  return Boolean(
    process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET
  );
}

export function getGoogleRedirectUri(origin: string) {
  return (
    process.env.GOOGLE_OAUTH_REDIRECT_URI ||
    `${origin}/api/integrations/google/callback`
  );
}

export function createGoogleOAuthRequest(input: {
  origin: string;
  accountId: string;
  userId: string;
  loginHint?: string | null;
  returnTo?: string;
}) {
  if (!googleOAuthConfigured())
    throw new Error('Google OAuth is not configured');
  const state = crypto.randomBytes(24).toString('base64url');
  const verifier = crypto.randomBytes(48).toString('base64url');
  const challenge = crypto
    .createHash('sha256')
    .update(verifier)
    .digest('base64url');
  const cookie = createSignedToken(
    'google_oauth',
    {
      state,
      verifier,
      accountId: input.accountId,
      userId: input.userId,
      returnTo: input.returnTo || '/integrations',
    },
    10 * 60
  );
  const params = new URLSearchParams({
    client_id: process.env.GOOGLE_CLIENT_ID!,
    redirect_uri: getGoogleRedirectUri(input.origin),
    response_type: 'code',
    scope: GOOGLE_SCOPES.join(' '),
    access_type: 'offline',
    include_granted_scopes: 'true',
    prompt: 'consent select_account',
    state,
    code_challenge: challenge,
    code_challenge_method: 'S256',
  });
  if (input.loginHint) params.set('login_hint', input.loginHint);
  return {
    authorizationUrl: `https://accounts.google.com/o/oauth2/v2/auth?${params}`,
    cookie,
  };
}

export function verifyGoogleOAuthCookie(value: string) {
  return verifySignedToken<GoogleOAuthState>(value, 'google_oauth');
}
