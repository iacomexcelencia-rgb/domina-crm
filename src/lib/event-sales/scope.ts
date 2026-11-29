import type { SupabaseClient } from '@supabase/supabase-js';
import { ForbiddenError } from '@/lib/auth/account';

const SS27_OWNER_EMAIL = 'omaestrodaia@gmail.com';
const SS27_ACCOUNT_ID = '871ea986-9d9b-4d7b-a0f8-da44687a1de3';

/** Keep this one-off operation outside every other customer's account. */
export async function requireSs27Account(supabase: SupabaseClient, accountId: string) {
  if (accountId !== SS27_ACCOUNT_ID) {
    throw new ForbiddenError('Operação indisponível nesta conta.');
  }
  const { data: account, error: accountError } = await supabase.from('accounts')
    .select('owner_user_id').eq('id', accountId).maybeSingle();
  if (accountError) throw accountError;
  if (!account) throw new ForbiddenError('Operação indisponível nesta conta.');

  const { data: owner, error: ownerError } = await supabase.from('profiles')
    .select('user_id')
    .eq('user_id', account.owner_user_id)
    .eq('account_id', accountId)
    .ilike('email', SS27_OWNER_EMAIL)
    .maybeSingle();
  if (ownerError) throw ownerError;
  if (!owner) throw new ForbiddenError('Operação indisponível nesta conta.');
}
