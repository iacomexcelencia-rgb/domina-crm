import { describe, expect, it } from 'vitest'
import {
  indexBaileysContactNames,
  preferredBaileysContactIdentity,
  preferredBaileysContactName,
  resolveBaileysContactName,
} from './baileys-contact-names'

describe('Baileys contact names', () => {
  it('prefers the name saved in the WhatsApp address book', () => {
    expect(
      preferredBaileysContactName({
        id: '557999774702@s.whatsapp.net',
        name: 'Suzy Seroa',
        notify: 'Suzy',
        verifiedName: 'Empresa Suzy',
      }),
    ).toBe('Suzy Seroa')
  })

  it('marks profile names separately from address-book names', () => {
    expect(
      preferredBaileysContactIdentity({
        id: '68285718655075@lid',
        notify: 'Suzy Perfil',
      }),
    ).toEqual({ name: 'Suzy Perfil', source: 'peer_profile' })
  })

  it('resolves a peer name from either its LID or phone JID', () => {
    const names = new Map<string, string>()
    indexBaileysContactNames(names, [
      {
        id: '68285718655075@lid',
        lid: '68285718655075@lid',
        phoneNumber: '557999774702@s.whatsapp.net',
        name: 'Suzy Seroa',
      },
    ])

    expect(
      resolveBaileysContactName(
        names,
        {
          remoteJid: '68285718655075@lid',
          remoteJidAlt: '557999774702@s.whatsapp.net',
          fromMe: true,
        },
        '5579999774702',
      ),
    ).toBe('Suzy Seroa')
  })

  it('returns null when WhatsApp has not supplied a trustworthy peer name', () => {
    expect(
      resolveBaileysContactName(
        new Map(),
        {
          remoteJid: '557999774702@s.whatsapp.net',
          fromMe: true,
        },
        '5579999774702',
      ),
    ).toBeNull()
  })
})
