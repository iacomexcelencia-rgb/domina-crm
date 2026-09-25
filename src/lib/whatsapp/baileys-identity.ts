import type { WAMessageKey } from '@whiskeysockets/baileys';

type GetPhoneNumberForLid = (lid: string) => Promise<string | null>;

function isPhoneJid(value: string | null | undefined) {
  return Boolean(
    value && (value.endsWith('@s.whatsapp.net') || value.endsWith('@hosted'))
  );
}

function isLidJid(value: string | null | undefined) {
  return Boolean(
    value && (value.endsWith('@lid') || value.endsWith('@hosted.lid'))
  );
}

/**
 * WhatsApp can still expose Brazilian mobile JIDs in the legacy 8-digit
 * format. Restore the ninth digit only for BR mobile ranges (6-9), leaving
 * landlines and every other country untouched.
 */
export function normalizeBaileysPhone(value: string) {
  const digits = value.replace(/\D/g, '');
  if (/^55\d{2}[6-9]\d{7}$/.test(digits)) {
    return `${digits.slice(0, 4)}9${digits.slice(4)}`;
  }
  return digits;
}

export function phoneFromBaileysJid(value: string | null | undefined) {
  if (!isPhoneJid(value)) return null;
  const user = value!.split('@')[0]?.split(':')[0] || '';
  const phone = normalizeBaileysPhone(user);
  return phone || null;
}

/** Resolve a direct-chat peer without ever treating a private WhatsApp LID as a phone. */
export async function resolveBaileysPeerPhone(
  key: WAMessageKey,
  getPhoneNumberForLid: GetPhoneNumberForLid
) {
  const directPhoneCandidates = [
    key.remoteJidAlt,
    key.participantAlt,
    key.remoteJid,
    key.participant,
  ];

  for (const candidate of directPhoneCandidates) {
    const phone = phoneFromBaileysJid(candidate);
    if (phone) return phone;
  }

  const lid = [
    key.remoteJidAlt,
    key.participantAlt,
    key.remoteJid,
    key.participant,
  ].find(isLidJid);
  if (!lid) return null;

  const mappedJid = await getPhoneNumberForLid(lid);
  return phoneFromBaileysJid(mappedJid);
}
