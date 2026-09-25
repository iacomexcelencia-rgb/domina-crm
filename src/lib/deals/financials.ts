import type { SupabaseClient } from "@supabase/supabase-js";
import type { DealFinancial } from "@/types";

export function extractDealFinancial(
  relation: DealFinancial | DealFinancial[] | null | undefined,
): DealFinancial | null {
  if (Array.isArray(relation)) return relation[0] ?? null;
  return relation ?? null;
}

export async function upsertDealFinancial(
  db: SupabaseClient,
  input: {
    dealId: string;
    accountId: string;
    value: number;
    currency: string;
  },
): Promise<void> {
  const { error } = await db.from("deal_financials").upsert(
    {
      deal_id: input.dealId,
      account_id: input.accountId,
      value: Number.isFinite(input.value) ? input.value : 0,
      currency: input.currency,
    },
    { onConflict: "deal_id" },
  );

  if (error) throw error;
}
