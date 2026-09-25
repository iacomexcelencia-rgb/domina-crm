import { describe, expect, it, vi } from 'vitest';

import {
  MirrorRecipientError,
  resolveMirrorRecipientJid,
} from './mirror-recipient';

describe('resolveMirrorRecipientJid', () => {
  it('uses the WhatsApp-confirmed jid instead of constructing one', async () => {
    const lookup = vi.fn(async () => [
      { jid: '5579999999999@s.whatsapp.net', exists: true },
    ]);

    await expect(
      resolveMirrorRecipientJid('+55 (79) 99999-9999', lookup)
    ).resolves.toBe('5579999999999@s.whatsapp.net');
    expect(lookup).toHaveBeenCalledWith('5579999999999');
  });

  it('rejects a number that WhatsApp does not recognize', async () => {
    const lookup = vi.fn(async () => []);

    await expect(
      resolveMirrorRecipientJid('5579999999999', lookup)
    ).rejects.toBeInstanceOf(MirrorRecipientError);
  });

  it('rejects an invalid destination before consulting WhatsApp', async () => {
    const lookup = vi.fn();

    await expect(resolveMirrorRecipientJid('---', lookup)).rejects.toThrow(
      'Numero de destino invalido.'
    );
    expect(lookup).not.toHaveBeenCalled();
  });
});
