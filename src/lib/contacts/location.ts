const BRAZIL_STATE_CODES = new Set([
  'AC', 'AL', 'AP', 'AM', 'BA', 'CE', 'DF', 'ES', 'GO', 'MA', 'MT', 'MS',
  'MG', 'PA', 'PB', 'PR', 'PE', 'PI', 'RJ', 'RN', 'RS', 'RO', 'RR', 'SC',
  'SP', 'SE', 'TO',
]);

export const BRAZIL_STATES = [...BRAZIL_STATE_CODES].sort();

export function normalizeCity(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const normalized = value.trim().replace(/\s+/g, ' ');
  return normalized || null;
}

export function normalizeStateCode(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const normalized = value.trim().toUpperCase();
  if (!normalized) return null;
  return BRAZIL_STATE_CODES.has(normalized) ? normalized : null;
}

export function validateStateCode(value: unknown): string | null {
  if (value === null || value === undefined || value === '') return null;
  const normalized = normalizeStateCode(value);
  if (!normalized) throw new Error('UF deve ser uma sigla brasileira válida');
  return normalized;
}
