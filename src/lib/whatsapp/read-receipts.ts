export type BaileysReadReceiptKey = {
  id: string;
  remoteJid: string;
  participant: string | null;
};

function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object'
    ? (value as Record<string, unknown>)
    : null;
}

function nonEmptyString(value: unknown) {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

export function extractBaileysReadReceiptKey(
  providerPayload: unknown,
  providerMessageId: string | null
): BaileysReadReceiptKey | null {
  const payload = record(providerPayload);
  const key = record(payload?.key);
  const id = nonEmptyString(providerMessageId) || nonEmptyString(key?.id);
  const remoteJid =
    nonEmptyString(key?.remoteJid) || nonEmptyString(key?.remoteJidAlt);

  if (!id || !remoteJid) return null;
  if (remoteJid === 'status@broadcast' || remoteJid.endsWith('@g.us')) {
    return null;
  }

  return {
    id,
    remoteJid,
    participant:
      nonEmptyString(key?.participant) || nonEmptyString(key?.participantAlt),
  };
}
