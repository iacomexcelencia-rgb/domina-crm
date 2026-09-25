export const SUPPORT_PREVIEW_SECTIONS = [
  'overview',
  'contacts',
  'pipeline',
] as const;

export type SupportPreviewSection = (typeof SUPPORT_PREVIEW_SECTIONS)[number];

export function parseSupportPreviewSection(
  value: string | string[] | undefined
): SupportPreviewSection {
  const candidate = Array.isArray(value) ? value[0] : value;
  return SUPPORT_PREVIEW_SECTIONS.includes(candidate as SupportPreviewSection)
    ? (candidate as SupportPreviewSection)
    : 'overview';
}

export function parseSupportPreviewPage(
  value: string | string[] | undefined
): number {
  const candidate = Array.isArray(value) ? value[0] : value;
  const parsed = Number.parseInt(candidate ?? '1', 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 1;
}

export function sanitizeSupportPreviewSearch(
  value: string | string[] | undefined
): string {
  const candidate = (Array.isArray(value) ? value[0] : value) ?? '';
  return candidate
    .replace(/[,%()]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80);
}
