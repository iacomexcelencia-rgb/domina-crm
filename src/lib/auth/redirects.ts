const ALLOWED_AUTH_DESTINATIONS = new Set([
  '/auth/confirmed',
  '/dashboard',
  '/reset-password',
]);

export function getSafeAuthDestination(
  destination: string | null,
  fallback = '/auth/confirmed'
) {
  if (!destination) return fallback;

  if (ALLOWED_AUTH_DESTINATIONS.has(destination)) {
    return destination;
  }

  if (
    destination.startsWith('/join/') &&
    !destination.includes('\\') &&
    !destination.includes('?') &&
    !destination.includes('#')
  ) {
    return destination;
  }

  return fallback;
}

export function buildAuthCallbackUrl(origin: string, destination: string) {
  const callbackUrl = new URL('/auth/callback', origin);
  callbackUrl.searchParams.set('next', getSafeAuthDestination(destination));
  return callbackUrl.toString();
}
