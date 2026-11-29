export const COMPANY_COOKIE = 'domina-company';
export const COMPANY_HEADER = 'x-domina-company';
export const MEDIA_COMPANY_PARAM = 'mediaCompany';
export const COMPANY_CHANGE = 'domina-company-changed';
export const MAIN_OWNER_ID = 'b5550390-24f2-469b-8744-06115fba6f0f';
export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isCompanyMediaRoute(path: string) {
  return path === '/api/storage/chat-media' ||
    /^\/api\/whatsapp\/(?:mirror-media|groups\/media)\/[^/]+$/.test(path);
}

export function readCompanyHint() {
  if (typeof document === 'undefined') return 'home';
  const value = document.cookie.split('; ').find(cookie => cookie.startsWith(COMPANY_COOKIE + '='))?.split('=')[1];
  return value && UUID.test(value) ? value : 'home';
}

// Captured once per document. An old tab always identifies the view it rendered.
export const documentCompany = readCompanyHint();
