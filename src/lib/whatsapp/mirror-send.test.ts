import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';

const messageInserts: Record<string, unknown>[] = [];
const jobInserts: Record<string, unknown>[] = [];
let mirrorSendEnabled = true;

function builder(
  table: string,
  target: 'user' | 'admin'
): Record<string, unknown> {
  let operation: 'select' | 'insert' | 'update' = 'select';
  const chain: Record<string, unknown> = {};
  const keep = () => chain;

  chain.select = vi.fn(keep);
  chain.eq = vi.fn(keep);
  chain.update = vi.fn(() => {
    operation = 'update';
    return chain;
  });
  chain.insert = vi.fn((payload: Record<string, unknown>) => {
    operation = 'insert';
    if (table === 'messages') messageInserts.push(payload);
    if (table === 'mirror_outbound_jobs') jobInserts.push(payload);
    return chain;
  });

  const result = () => {
    if (table === 'conversations' && operation === 'select') {
      return {
        data: {
          id: 'conv-1',
          account_id: 'acct-1',
          whatsapp_config_id: 'config-1',
          contact: { id: 'contact-1', phone: '+5579999999999' },
        },
        error: null,
      };
    }
    if (table === 'whatsapp_config') {
      return {
        data: {
          id: 'config-1',
          account_id: 'acct-1',
          provider: 'baileys',
          provider_mode: 'mirror',
          provider_status: 'connected',
        },
        error: null,
      };
    }
    if (table === 'accounts') {
      return { data: { mirror_send_enabled: mirrorSendEnabled }, error: null };
    }
    if (table === 'messages' && operation === 'insert') {
      return { data: { id: 'message-1' }, error: null };
    }
    if (
      target === 'admin' &&
      table === 'mirror_outbound_jobs' &&
      operation === 'insert'
    ) {
      return { data: { id: 'job-1' }, error: null };
    }
    return { data: null, error: null };
  };

  chain.single = vi.fn(async () => result());
  chain.maybeSingle = vi.fn(async () => result());
  chain.then = (resolve: (value: unknown) => unknown) => resolve(result());
  return chain;
}

const adminDb = {
  from: vi.fn((table: string) => builder(table, 'admin')),
};

vi.mock('@/lib/flows/admin-client', () => ({
  supabaseAdmin: () => adminDb,
}));

const { sendMessageToConversation } = await import('./send-message');

function userDb() {
  return {
    from: vi.fn((table: string) => builder(table, 'user')),
  } as unknown as SupabaseClient;
}

describe('DOMINA Mirror paid send', () => {
  beforeEach(() => {
    messageInserts.length = 0;
    jobInserts.length = 0;
    mirrorSendEnabled = true;
    vi.clearAllMocks();
  });

  it('queues a text message for the correct account session', async () => {
    const result = await sendMessageToConversation(userDb(), 'acct-1', {
      conversationId: 'conv-1',
      messageType: 'text',
      contentText: 'Olá pelo DOMINA',
    });

    expect(result).toEqual({
      messageId: 'message-1',
      whatsappMessageId: 'mirror-job:job-1',
    });
    expect(messageInserts[0]).toMatchObject({
      conversation_id: 'conv-1',
      content_text: 'Olá pelo DOMINA',
      status: 'sending',
      provider: 'baileys',
      provider_direction: 'crm_outbound',
    });
    expect(jobInserts[0]).toMatchObject({
      account_id: 'acct-1',
      whatsapp_config_id: 'config-1',
      conversation_id: 'conv-1',
      message_id: 'message-1',
      recipient_phone: '5579999999999',
      content_type: 'text',
    });
  });

  it('queues an image for manual Mirror delivery', async () => {
    const result = await sendMessageToConversation(userDb(), 'acct-1', {
      conversationId: 'conv-1',
      messageType: 'image',
      contentText: 'Carteirinha do plano',
      mediaUrl: 'https://cdn.example/carteirinha.jpg',
      mediaMimeType: 'image/jpeg',
      filename: 'carteirinha.jpg',
    });

    expect(result.whatsappMessageId).toBe('mirror-job:job-1');
    expect(messageInserts[0]).toMatchObject({
      content_type: 'image',
      media_url: 'https://cdn.example/carteirinha.jpg',
      status: 'sending',
    });
    expect(jobInserts[0]).toMatchObject({
      content_type: 'image',
      media_url: 'https://cdn.example/carteirinha.jpg',
      media_mime_type: 'image/jpeg',
    });
  });

  it('refuses Mirror send when the account entitlement is disabled', async () => {
    mirrorSendEnabled = false;

    await expect(
      sendMessageToConversation(userDb(), 'acct-1', {
        conversationId: 'conv-1',
        messageType: 'text',
        contentText: 'Não deve sair',
      })
    ).rejects.toMatchObject({
      code: 'mirror_send_unavailable',
      status: 403,
    });
    expect(messageInserts).toHaveLength(0);
    expect(jobInserts).toHaveLength(0);
  });
});
