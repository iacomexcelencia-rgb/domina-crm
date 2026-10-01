import { describe, expect, it } from 'vitest';

import { extractBaileysReadReceiptKey } from './read-receipts';

describe('extractBaileysReadReceiptKey', () => {
  it('preserva o JID exato recebido do WhatsApp', () => {
    expect(
      extractBaileysReadReceiptKey(
        {
          key: {
            id: 'provider-id',
            remoteJid: '68285718655075@lid',
            remoteJidAlt: '557999774702@s.whatsapp.net',
          },
        },
        'stored-provider-id'
      )
    ).toEqual({
      id: 'stored-provider-id',
      remoteJid: '68285718655075@lid',
      participant: null,
    });
  });

  it('recusa payload sem identidade suficiente', () => {
    expect(extractBaileysReadReceiptKey({}, 'provider-id')).toBeNull();
    expect(
      extractBaileysReadReceiptKey(
        { key: { remoteJid: '5511@s.whatsapp.net' } },
        null
      )
    ).toBeNull();
  });

  it('não cria confirmação individual para grupo ou status', () => {
    expect(
      extractBaileysReadReceiptKey(
        { key: { remoteJid: '120363000000000000@g.us' } },
        'provider-id'
      )
    ).toBeNull();
    expect(
      extractBaileysReadReceiptKey(
        { key: { remoteJid: 'status@broadcast' } },
        'provider-id'
      )
    ).toBeNull();
  });
});
