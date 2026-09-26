export const MAX_COMMERCIAL_CENTS = 9_000_000_000_00;

export function parseMoneyToCents(value: unknown): number | null {
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return null;
    value = value.toFixed(2);
  }
  if (typeof value !== 'string') return null;
  const normalized = value.trim().replace(/\s/g, '').replace(',', '.');
  if (!/^\d+(?:\.\d{1,2})?$/.test(normalized)) return null;
  const [whole, fraction = ''] = normalized.split('.');
  const cents = Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
  if (!Number.isSafeInteger(cents) || cents > MAX_COMMERCIAL_CENTS) {
    return null;
  }
  return cents;
}

export function parseQuantityToMilli(value: unknown): number | null {
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return null;
    value = String(value);
  }
  if (typeof value !== 'string') return null;
  const normalized = value.trim().replace(',', '.');
  if (!/^\d+(?:\.\d{1,3})?$/.test(normalized)) return null;
  const [whole, fraction = ''] = normalized.split('.');
  const quantity = Number(whole) * 1000 + Number(fraction.padEnd(3, '0'));
  return Number.isSafeInteger(quantity) && quantity > 0 ? quantity : null;
}

export function parseDiscountBps(value: unknown): number | null {
  if (typeof value === 'number') value = String(value);
  if (typeof value !== 'string') return null;
  const normalized = value.trim().replace(',', '.');
  if (!/^\d+(?:\.\d{1,2})?$/.test(normalized)) return null;
  const bps = Math.round(Number(normalized) * 100);
  return Number.isInteger(bps) && bps >= 0 && bps <= 10_000 ? bps : null;
}

export function calculateLineSubtotalCents(input: {
  unitPriceCents: number;
  quantityMilli: number;
  discountBps: number;
}) {
  if (
    !Number.isSafeInteger(input.unitPriceCents) ||
    !Number.isSafeInteger(input.quantityMilli) ||
    !Number.isInteger(input.discountBps) ||
    input.unitPriceCents < 0 ||
    input.quantityMilli <= 0 ||
    input.discountBps < 0 ||
    input.discountBps > 10_000
  ) {
    throw new Error('Invalid commercial line values');
  }
  return Math.round(
    ((input.unitPriceCents * input.quantityMilli) / 1000) *
      ((10_000 - input.discountBps) / 10_000)
  );
}

export function formatMoney(cents: number, currency = 'BRL') {
  return new Intl.NumberFormat('pt-BR', {
    style: 'currency',
    currency,
  }).format(cents / 100);
}

export function formatQuantity(quantityMilli: number) {
  return new Intl.NumberFormat('pt-BR', {
    minimumFractionDigits: quantityMilli % 1000 === 0 ? 0 : 1,
    maximumFractionDigits: 3,
  }).format(quantityMilli / 1000);
}
