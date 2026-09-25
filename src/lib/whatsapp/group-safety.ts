export const WHATSAPP_GROUP_SUFFIX = '@g.us';

export function isWhatsAppGroupJid(value: string | null | undefined) {
  return Boolean(value && value.endsWith(WHATSAPP_GROUP_SUFFIX));
}

export function canGroupMessageEnterCrmAutomation() {
  return false;
}

export function sanitizeGroupFilename(value: string | null | undefined) {
  const filename = value?.trim().replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_');
  return filename?.slice(0, 180) || null;
}
