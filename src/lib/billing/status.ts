export const BILLING_STATUSES = [
  "trialing",
  "active",
  "past_due",
  "expired",
  "canceled",
  "lifetime",
] as const;

export type BillingStatus = (typeof BILLING_STATUSES)[number];
export type BillingPeriod = "monthly" | "annual";

export interface BillingAccount {
  billing_status: BillingStatus;
  trial_started_at: string | null;
  trial_ends_at: string | null;
  billing_period: BillingPeriod | null;
  subscription_started_at: string | null;
  subscription_ends_at: string | null;
  manual_billing_note: string | null;
  billing_updated_at: string | null;
}

export function isBillingStatus(value: unknown): value is BillingStatus {
  return (
    typeof value === "string" &&
    (BILLING_STATUSES as readonly string[]).includes(value)
  );
}

export function isBillingPeriod(value: unknown): value is BillingPeriod {
  return value === "monthly" || value === "annual";
}

export function isAccountEntitled(
  account: Pick<
    BillingAccount,
    "billing_status" | "trial_ends_at" | "subscription_ends_at"
  >,
  now = new Date(),
): boolean {
  if (account.billing_status === "lifetime") return true;

  if (account.billing_status === "trialing") {
    return account.trial_ends_at
      ? new Date(account.trial_ends_at).getTime() > now.getTime()
      : false;
  }

  if (account.billing_status === "active") {
    return account.subscription_ends_at
      ? new Date(account.subscription_ends_at).getTime() > now.getTime()
      : true;
  }

  return false;
}

export function daysUntil(value: string | null, now = new Date()): number | null {
  if (!value) return null;
  const ms = new Date(value).getTime() - now.getTime();
  return Math.max(0, Math.ceil(ms / 86_400_000));
}

export function getBillingLabel(status: BillingStatus): string {
  const labels: Record<BillingStatus, string> = {
    trialing: "Acesso temporário",
    active: "Ativo",
    past_due: "Pagamento pendente",
    expired: "Expirado",
    canceled: "Cancelado",
    lifetime: "Vitalicio",
  };
  return labels[status];
}
