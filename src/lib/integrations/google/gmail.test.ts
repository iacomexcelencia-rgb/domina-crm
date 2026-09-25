import { describe, expect, it } from 'vitest';

import { buildRawEmail } from './client';
import { parseGoogleMessage } from './gmail';

describe('Google Gmail adapter', () => {
  it('parses inbound headers and the plain-text body', () => {
    const parsed = parseGoogleMessage(
      {
        id: 'message-1',
        threadId: 'thread-1',
        internalDate: String(Date.parse('2026-09-25T12:00:00.000Z')),
        payload: {
          headers: [
            { name: 'From', value: 'Maria <maria@example.com>' },
            { name: 'To', value: 'atendimento@domina.test' },
            { name: 'Subject', value: 'Quero uma proposta' },
          ],
          mimeType: 'text/plain',
          body: { data: Buffer.from('Olá, tudo bem?').toString('base64url') },
        },
      },
      'atendimento@domina.test'
    );

    expect(parsed).toMatchObject({
      direction: 'inbound',
      from_email: 'maria@example.com',
      from_name: 'Maria',
      subject: 'Quero uma proposta',
      body_text: 'Olá, tudo bem?',
    });
  });

  it('builds a base64url MIME message and strips injected header lines', () => {
    const raw = buildRawEmail({
      from: 'atendimento@domina.test',
      to: ['maria@example.com\r\nBcc: attacker@example.com'],
      subject: 'Resposta',
      text: 'Mensagem segura',
    });
    const mime = Buffer.from(raw, 'base64url').toString('utf8');

    expect(mime).toContain('To: maria@example.comBcc: attacker@example.com');
    expect(mime).not.toContain('\r\nBcc:');
    expect(mime).toContain(Buffer.from('Mensagem segura').toString('base64'));
  });
});
