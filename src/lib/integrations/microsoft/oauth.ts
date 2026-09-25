import crypto from 'node:crypto';

import { createSignedToken, verifySignedToken } from '@/lib/signed-token';
import { MICROSOFT_SCOPES } from './types';

export const MICROSOFT_OAUTH_COOKIE = 'domina_microsoft_oauth';

interface MicrosoftOAuthState {
  state: string;
  verifier: string;
  accountId: string;
  userId: string;
  returnTo: string;
}

export function microsoftOAuthConfigured() {
  return Boolean(
    process.env.MICROSOFT_CLIENT_ID && process.env.MICROSOFT_CLIENT_SECRET
  );
}

export function getMicrosoftRedirectUri(origin: string) {
  return (
    process.env.MICROSOFT_OAUTH_REDIRECT_URI ||
    `${origin}/api/integrations/microsoft/callback`
  );
}

export function createMicrosoftOAuthRequest(input: {
  origin: string;
  accountId: string;
  userId: string;
  loginHint?: string | null;
  returnTo?: string;
}) {
  if (!microsoftOAuthConfigured()) {
    throw new Error('Microsoft OAuth is not configured');
  }
  const state = crypto.randomBytes(24).toString('base64url');
  const verifier = crypto.randomBytes(48).toString('base64url');
  const challenge = crypto
    .createHash('sha256')
    .update(verifier)
    .digest('base64url');
  const cookie = createSignedToken(
    'microsoft_oauth',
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
    client_id: process.env.MICROSOFT_CLIENT_ID!,
    redirect_uri: getMicrosoftRedirectUri(input.origin),
    response_type: 'code',
    response_mode: 'query',
    scope: MICROSOFT_SCOPES.join(' '),
    state,
    code_challenge: challenge,
    code_challenge_method: 'S256',
    prompt: 'select_account',
  });
  if (input.loginHint) params.set('login_hint', input.loginHint);
  return {
    authorizationUrl: `https://login.microsoftonline.com/common/oauth2/v2.0/authorize?${params}`,
    cookie,
  };
}

export function verifyMicrosoftOAuthCookie(value: string) {
  return verifySignedToken<MicrosoftOAuthState>(value, 'microsoft_oauth');
}
