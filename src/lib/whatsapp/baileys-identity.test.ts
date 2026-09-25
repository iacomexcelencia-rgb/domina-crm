import { describe, expect, it, vi } from 'vitest';
import {
  normalizeBaileysPhone,
  phoneFromBaileysJid,
  resolveBaileysPeerPhone,
} from './baileys-identity';

describe('Baileys contact identity', () => {
  it('prefers the real phone JID supplied alongside a LID', async () => {
    const lookup = vi.fn(async () => null);

    await expect(
      resolveBaileysPeerPhone(
        {
          remoteJid: '68285718655075@lid',
          remoteJidAlt: '557999774702@s.whatsapp.net',
        },
        lookup
      )
    ).resolves.toBe('5579999774702');
    expect(lookup).not.toHaveBeenCalled();
  });

  it('uses the persisted LID mapping when the alternate JID is absent', async () => {
    const lookup = vi.fn(async () => '557999774702:0@s.whatsapp.net');

    await expect(
      resolveBaileysPeerPhone({ remoteJid: '68285718655075@lid' }, lookup)
    ).resolves.toBe('5579999774702');
    expect(lookup).toHaveBeenCalledWith('68285718655075@lid');
  });

  it('resolves a group participant LID without treating the group JID as a phone', async () => {
    const lookup = vi.fn(async () => '557999774702:0@s.whatsapp.net');

    await expect(
      resolveBaileysPeerPhone(
        {
          remoteJid: '120363000000000000@g.us',
          participantAlt: '68285718655075@lid',
        },
        lookup
      )
    ).resolves.toBe('5579999774702');
    expect(lookup).toHaveBeenCalledWith('68285718655075@lid');
  });

  it('never turns an unresolved LID into a phone number', async () => {
    await expect(
      resolveBaileysPeerPhone(
        { remoteJid: '68285718655075@lid' },
        async () => null
      )
    ).resolves.toBeNull();
    expect(phoneFromBaileysJid('68285718655075@lid')).toBeNull();
  });

  it('restores the ninth digit only for legacy Brazilian mobile JIDs', () => {
    expect(normalizeBaileysPhone('557999774702')).toBe('5579999774702');
    expect(normalizeBaileysPhone('557932341234')).toBe('557932341234');
    expect(normalizeBaileysPhone('14155550123')).toBe('14155550123');
  });
});
