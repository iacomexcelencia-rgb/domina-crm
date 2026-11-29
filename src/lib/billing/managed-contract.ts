import type { SupabaseClient } from '@supabase/supabase-js';

export const OPERATION_360 = {
  code: 'operation_360',
  name: 'Operação 360',
  monthlyFeeCents: 150_000,
} as const;

export function isMissingManagedContractsTable(
  error: { code?: string; message?: string } | null
) {
  return (
    (error?.code === 'PGRST205' || error?.code === '42P01') &&
    /managed_service_contracts/.test(error.message ?? '')
  );
}

export async function hasManagedContract(db: SupabaseClient, accountId: string) {
  const { data, error } = await db
    .from('managed_service_contracts')
    .select('account_id')
    .eq('account_id', accountId)
    .maybeSingle();
  if (error && !isMissingManagedContractsTable(error)) throw error;
  return Boolean(data);
}
