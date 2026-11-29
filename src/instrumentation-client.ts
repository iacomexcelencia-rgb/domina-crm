import { COMPANY_CHANGE, COMPANY_HEADER, documentCompany, readCompanyHint } from '@/lib/auth/company-context';

const originalFetch = window.fetch.bind(window);
window.fetch = (input, options) => {
  const url = new URL(input instanceof Request ? input.url : input.toString(), location.href);
  if (url.origin !== location.origin || !url.pathname.startsWith('/api/')) return originalFetch(input, options);
  const headers = new Headers(options?.headers ?? (input instanceof Request ? input.headers : undefined));
  headers.set(COMPANY_HEADER, documentCompany);
  return originalFetch(input, { ...options, headers });
};

function synchronize() {
  if (documentCompany !== readCompanyHint()) location.replace('/dashboard');
}
window.addEventListener('storage', event => { if (event.key === COMPANY_CHANGE) synchronize(); });
window.addEventListener('pageshow', synchronize);
window.addEventListener('focus', synchronize);
