export const DOMINA_BASE_MONTHLY_CENTS = 7_990;
export const WHATSAPP_INCLUDED_CONNECTIONS = 1;
export const WHATSAPP_EXTRA_MONTHLY_CENTS = 1_990;

export function extraWhatsappConnections(totalConnections: number) {
  if (!Number.isFinite(totalConnections)) return 0;
  return Math.max(
    0,
    Math.trunc(totalConnections) - WHATSAPP_INCLUDED_CONNECTIONS
  );
}

export function whatsappAddonMonthlyCents(totalConnections: number) {
  return (
    extraWhatsappConnections(totalConnections) * WHATSAPP_EXTRA_MONTHLY_CENTS
  );
}

export function dominaMonthlyCents(totalConnections: number) {
  return (
    DOMINA_BASE_MONTHLY_CENTS + whatsappAddonMonthlyCents(totalConnections)
  );
}

export function formatBrlFromCents(cents: number) {
  return new Intl.NumberFormat('pt-BR', {
    style: 'currency',
    currency: 'BRL',
  }).format(cents / 100);
}
