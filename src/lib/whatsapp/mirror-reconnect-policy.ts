const MIRROR_RECONNECT_BASE_DELAY_MS = 5_000;
const MIRROR_RECONNECT_MAX_DELAY_MS = 60_000;
const MIRROR_RECONNECT_JITTER_RATIO = 0.2;

const MIRROR_AUTH_INVALID_STATUS_CODES = new Set([
  401, // loggedOut
  403, // forbidden
  411, // multideviceMismatch
  500, // badSession
]);

export function shouldClearMirrorSessionOnConnect(replace: boolean): boolean {
  return replace;
}

export function mirrorDisconnectRequiresPairing(
  statusCode: number | undefined
): boolean {
  return (
    statusCode !== undefined && MIRROR_AUTH_INVALID_STATUS_CODES.has(statusCode)
  );
}

export function mirrorReconnectDelayMs(
  attempt: number,
  random = Math.random
): number {
  const normalizedAttempt = Math.max(1, Math.floor(attempt));
  const exponentialDelay = Math.min(
    MIRROR_RECONNECT_MAX_DELAY_MS,
    MIRROR_RECONNECT_BASE_DELAY_MS * 2 ** (normalizedAttempt - 1)
  );
  const jitterMultiplier =
    1 +
    (Math.min(1, Math.max(0, random())) * 2 - 1) *
      MIRROR_RECONNECT_JITTER_RATIO;

  return Math.round(exponentialDelay * jitterMultiplier);
}
