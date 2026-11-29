import { describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { buildEventSalesContext } from './context';

vi.mock('@/lib/ai/defaults', () => ({ aiContextMessageLimit: () => 5 }));

describe('event sales context', () => {
  it('loads at least 60 valid messages and preserves chronology and media', async () => {
    const query = {
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      or: vi.fn().mockReturnThis(),
      order: vi.fn().mockReturnThis(),
      limit: vi.fn().mockResolvedValue({ data: [
        { sender_type: 'customer', content_text: '', content_type: 'image', status: 'received' },
        { sender_type: 'agent', content_text: ' Link enviado ', content_type: 'text', status: 'sent' },
      ], error: null }),
    };
    const db = { from: vi.fn(() => query) } as unknown as SupabaseClient;
    expect(await buildEventSalesContext(db, 'conversation')).toEqual([
      { role: 'assistant', content: 'Link enviado' },
      { role: 'user', content: '[image: conteúdo não interpretado]' },
    ]);
    expect(query.limit).toHaveBeenCalledWith(60);
    expect(query.or).toHaveBeenCalledWith('status.is.null,status.not.in.(failed,sending)');
    expect(query.eq).toHaveBeenCalledWith('conversation_id', 'conversation');
  });
});
