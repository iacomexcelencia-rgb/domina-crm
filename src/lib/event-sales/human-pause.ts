import type { SupabaseClient } from '@supabase/supabase-js';

export const FABI_PAUSE_ACCOUNT = '871ea986-9d9b-4d7b-a0f8-da44687a1de3';
export class HumanPauseError extends Error {
  constructor(readonly until: string) { super('human_pause'); }
}

export function humanTurnDecision(
  conversation: { ai_paused_until?: string | null; ai_last_human_at?: string | null },
  sourceAt: string, now = Date.now(),
): 'superseded' | 'paused' | 'allowed' {
  if (conversation.ai_last_human_at && Date.parse(conversation.ai_last_human_at) >= Date.parse(sourceAt)) return 'superseded';
  if (conversation.ai_paused_until && Date.parse(conversation.ai_paused_until) > now) return 'paused';
  return 'allowed';
}

export async function checkHumanTurn(db: SupabaseClient, accountId: string, conversationId: string, sourceAt: string) {
  if (accountId !== FABI_PAUSE_ACCOUNT) return true;
  const { data, error } = await db.from('conversations').select('ai_paused_until,ai_last_human_at')
    .eq('id', conversationId).eq('account_id', accountId).single();
  if (error) throw error;
  const decision = humanTurnDecision(data, sourceAt);
  if (decision === 'paused') throw new HumanPauseError(data.ai_paused_until);
  return decision !== 'superseded';
}
