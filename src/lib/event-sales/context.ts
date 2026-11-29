import type { SupabaseClient } from '@supabase/supabase-js';
import type { ChatMessage } from '@/lib/ai/types';
import { aiContextMessageLimit } from '@/lib/ai/defaults';

export type ContextMessage = ChatMessage & { occurredAt?: string; source?: 'customer' | 'human' | 'crm' };

/** Keep raw text for extraction; annotate only the copy passed to the provider. */
export function eventSalesModelContext(messages: ChatMessage[]): ChatMessage[] {
  return messages.map(message => {
    const { occurredAt, source } = message as ContextMessage;
    if (!occurredAt || !Number.isFinite(Date.parse(occurredAt))) return { role: message.role, content: message.content };
    const at = new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Fortaleza', dateStyle: 'short', timeStyle: 'short' }).format(new Date(occurredAt));
    const author = source === 'human' ? 'atendente humano' : source === 'customer' ? 'cliente' : 'CRM/Fabi';
    return { role: message.role, content: `[${at}, Aracaju; ${author}]\n${message.content}` };
  });
}

/** Multiple short bubbles form a turn; keep at least 60 chronological messages. */
export async function buildEventSalesContext(db: SupabaseClient, conversationId: string): Promise<ChatMessage[]> {
  const { data, error } = await db.from('messages')
    .select('sender_type, content_text, content_type, status, created_at, human_intervention, provider_direction')
    .eq('conversation_id', conversationId)
    .or('status.is.null,status.not.in.(failed,sending)')
    .order('created_at', { ascending: false })
    .limit(Math.max(60, aiContextMessageLimit()));
  if (error) throw error;
  return (data ?? []).reverse()
    .filter((message) => !['failed', 'sending'].includes(message.status) &&
      (message.content_text?.trim() || !['text', 'reaction', 'protocol', 'system', 'unknown'].includes(message.content_type)))
    .map((message) => ({
      role: message.sender_type === 'customer' ? 'user' as const : 'assistant' as const,
      content: message.content_text?.trim() || `[${message.content_type}: conteúdo não interpretado]`,
      ...(message.created_at ? { occurredAt: message.created_at,
        source: message.sender_type === 'customer' ? 'customer' as const :
          message.human_intervention || message.provider_direction === 'phone_outbound' ? 'human' as const : 'crm' as const } : {}),
    }));
}
