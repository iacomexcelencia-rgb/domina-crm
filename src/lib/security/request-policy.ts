import type { NextRequest } from 'next/server';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

// Keep the limit below the size at which a single serverless request can
// become an inexpensive memory/CPU exhaustion vector. The Mirror worker
// event endpoint is deliberately excluded: it is a server-to-server
// contract owned by the Baileys worker and is not changed by this policy.
export const MAX_API_BODY_BYTES = 1_048_576;
const MIRROR_EVENTS_PATH = '/api/whatsapp/mirror/events';

function configuredOrigins(): Set<string> {
  const origins = new Set<string>();
  const configured = process.env.ALLOWED_CSRF_ORIGINS?.split(',')
    .map((value) => value.trim())
    .filter(Boolean);

  for (const value of configured ?? []) {
    try {
      origins.add(new URL(value).origin);
    } catch {
      // Ignore malformed optional configuration. The current request origin
      // is still allowed below, which keeps preview deployments functional.
    }
  }

  const siteUrl = process.env.NEXT_PUBLIC_SITE_URL?.trim();
  if (siteUrl) {
    try {
      origins.add(new URL(siteUrl).origin);
    } catch {
      // Ignore malformed optional configuration.
    }
  }

  return origins;
}

function isApiMutation(request: NextRequest): boolean {
  return (
    request.nextUrl.pathname.startsWith('/api/') &&
    !SAFE_METHODS.has(request.method.toUpperCase())
  );
}

export type RequestPolicyFailure = 'origin_not_allowed' | 'body_too_large';

/**
 * Checks browser-origin and declared body-size constraints before a route
 * reaches authentication or application code. Requests without an Origin
 * header remain valid for server-to-server webhooks and workers.
 */
export function getRequestPolicyFailure(
  request: NextRequest
): RequestPolicyFailure | null {
  if (!isApiMutation(request)) return null;

  if (
    request.nextUrl.pathname !== MIRROR_EVENTS_PATH &&
    Number(request.headers.get('content-length') ?? 0) > MAX_API_BODY_BYTES
  ) {
    return 'body_too_large';
  }

  const receivedOrigin = request.headers.get('origin');
  if (!receivedOrigin) return null;
  if (receivedOrigin === 'null') return 'origin_not_allowed';

  let origin: string;
  try {
    origin = new URL(receivedOrigin).origin;
  } catch {
    return 'origin_not_allowed';
  }

  const allowed = configuredOrigins();
  if (allowed.size === 0) allowed.add(request.nextUrl.origin);
  return allowed.has(origin) ? null : 'origin_not_allowed';
}
