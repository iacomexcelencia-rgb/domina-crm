import { dominaMonthlyCents, formatBrlFromCents } from './whatsapp-addons';

export interface DominaCheckoutPlan {
  whatsappConnections: number;
  monthlyPriceCents: number;
  monthlyPriceLabel: string;
  checkoutUrl: string;
}

const PAGBANK_CHECKOUT_URLS = {
  1: 'https://pag.ae/829YCr74m',
  2: 'https://pag.ae/829ZJzR2H',
  3: 'https://pag.ae/829ZK9-2H',
  4: 'https://pag.ae/829ZKTasH',
} as const;

export const DOMINA_CHECKOUT_PLANS: readonly DominaCheckoutPlan[] =
  Object.entries(PAGBANK_CHECKOUT_URLS).map(([connections, checkoutUrl]) => {
    const whatsappConnections = Number(connections);
    const monthlyPriceCents = dominaMonthlyCents(whatsappConnections);

    return {
      whatsappConnections,
      monthlyPriceCents,
      monthlyPriceLabel: formatBrlFromCents(monthlyPriceCents).replace(
        /\u00a0/g,
        ' '
      ),
      checkoutUrl,
    };
  });

export function getDominaCheckoutPlan(totalConnections: number) {
  const normalized = Number.isFinite(totalConnections)
    ? Math.min(4, Math.max(1, Math.trunc(totalConnections)))
    : 1;

  return DOMINA_CHECKOUT_PLANS.find(
    (plan) => plan.whatsappConnections === normalized
  )!;
}

const BASE_CHECKOUT_PLAN = getDominaCheckoutPlan(1);

export const DOMINA_MONTHLY_PRICE_CENTS = BASE_CHECKOUT_PLAN.monthlyPriceCents;
export const DOMINA_MONTHLY_PRICE_LABEL = BASE_CHECKOUT_PLAN.monthlyPriceLabel;

// Backward-compatible alias for call sites that still mean the base package.
export const PAGBANK_CHECKOUT_URL = BASE_CHECKOUT_PLAN.checkoutUrl;

export const PAGBANK_RETURN_URL =
  'https://dominacrm.vercel.app/checkout/obrigado';

export type RenewalWindow = '24h' | '48h' | null;

export function getRenewalWindow(
  subscriptionEndsAt: string | null,
  now = new Date()
): RenewalWindow {
  if (!subscriptionEndsAt) return null;

  const end = new Date(subscriptionEndsAt).getTime();
  if (!Number.isFinite(end)) return null;

  const remainingMs = end - now.getTime();
  if (remainingMs <= 0) return null;

  const hours = remainingMs / (60 * 60 * 1000);
  if (hours <= 24) return '24h';
  if (hours <= 48) return '48h';
  return null;
}
