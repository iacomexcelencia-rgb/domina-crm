import { describe, expect, it } from 'vitest';

import { parseMicrosoftMessage } from './mail';

describe('parseMicrosoftMessage', () => {
  it('normalizes an inbound Microsoft Graph message', () => {
    const parsed = parseMicrosoftMessage(
      {
        id: 'message-1',
        conversationId: 'thread-1',
        subject: 'Pedido de proposta',
        bodyPreview: 'Olá',
        body: { contentType: 'html', content: '<p>Olá &amp; obrigado</p>' },
        from: {
          emailAddress: { name: 'Cliente', address: 'CLIENTE@EXAMPLE.COM' },
        },
        toRecipients: [{ emailAddress: { address: 'vendas@domina.example' } }],
        receivedDateTime: '2026-09-25T12:00:00Z',
      },
      'vendas@domina.example'
    );

    expect(parsed.direction).toBe('inbound');
    expect(parsed.from_email).toBe('cliente@example.com');
    expect(parsed.body_text).toContain('Olá & obrigado');
    expect(parsed.external_thread_id).toBe('thread-1');
  });

  it('recognizes an outbound message from the connected account', () => {
    const parsed = parseMicrosoftMessage(
      {
        id: 'message-2',
        from: { emailAddress: { address: 'vendas@domina.example' } },
        toRecipients: [{ emailAddress: { address: 'cliente@example.com' } }],
      },
      'vendas@domina.example'
    );

    expect(parsed.direction).toBe('outbound');
    expect(parsed.to_emails).toEqual(['cliente@example.com']);
  });
});
