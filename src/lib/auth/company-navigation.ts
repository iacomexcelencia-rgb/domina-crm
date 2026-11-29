import { COMPANY_CHANGE } from './company-context';

export async function navigateToCompany(
  current: string,
  target: string,
  path: string,
  replace = false
) {
  const response = await fetch('/api/account/companies', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ target, current }),
  });
  if (!response.ok) {
    throw new Error(
      response.status === 409
        ? 'A empresa ativa mudou em outra aba. Atualize a página e tente novamente.'
        : 'Não foi possível abrir a empresa selecionada. Tente novamente.'
    );
  }

  try {
    localStorage.setItem(COMPANY_CHANGE, crypto.randomUUID());
  } finally {
    // The Supabase client pins the company when the document is initialized.
    if (replace) location.replace(path);
    else location.assign(path);
  }
}
