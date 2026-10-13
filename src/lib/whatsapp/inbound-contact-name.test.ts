import { describe, expect, it } from 'vitest'
import { shouldUpdateAutomaticContactName } from './inbound'

describe('automatic WhatsApp contact naming', () => {
  it('replaces a phone placeholder with a trusted peer name', () => {
    expect(
      shouldUpdateAutomaticContactName({
        currentName: '557999774702',
        suggestedName: 'Suzy Seroa',
        phone: '557999774702',
        contactNameSource: 'peer_profile',
      }),
    ).toBe(true)
  })

  it('replaces a legacy privacy-masked phone with the WhatsApp profile name', () => {
    expect(
      shouldUpdateAutomaticContactName({
        currentName: '+55∙∙∙∙∙∙∙∙38',
        suggestedName: 'Samuel T. Hipólito',
        phone: '5579991189938',
        contactNameSource: 'peer_profile',
      }),
    ).toBe(true)
  })

  it('does not treat a different masked number as this contact', () => {
    expect(
      shouldUpdateAutomaticContactName({
        currentName: '+55∙∙∙∙∙∙∙∙39',
        suggestedName: 'Outro Nome',
        phone: '5579991189938',
        contactNameSource: 'peer_profile',
      }),
    ).toBe(false)
  })

  it('preserves an existing or manually edited contact name', () => {
    expect(
      shouldUpdateAutomaticContactName({
        currentName: 'Cliente Congresso',
        suggestedName: 'Suzy',
        phone: '557999774702',
        contactNameSource: 'peer_profile',
      }),
    ).toBe(false)
  })

  it('repairs a contact wrongly named after the connected company', () => {
    expect(
      shouldUpdateAutomaticContactName({
        currentName: 'LUCENA E SEROA EDUCACAO CORPORATIVA',
        suggestedName: 'Marisa Martins',
        phone: '5582991519320',
        contactNameSource: 'address_book',
        providerAccountName: 'LUCENA E SEROA EDUCACAO CORPORATIVA',
      }),
    ).toBe(true)
  })

  it('repairs the wrong company name after the lead replies', () => {
    expect(
      shouldUpdateAutomaticContactName({
        currentName: 'LUCENA E SEROA EDUCACAO CORPORATIVA',
        suggestedName: 'Chico Jhunior',
        phone: '5579998634642',
        contactNameSource: 'peer_profile',
        providerAccountName: 'LUCENA E SEROA EDUCACAO CORPORATIVA',
      }),
    ).toBe(true)
  })

  it('does not replace a real name when an outbound event has no peer name', () => {
    expect(
      shouldUpdateAutomaticContactName({
        currentName: 'Marisa Martins',
        suggestedName: null,
        phone: '5582991519320',
        providerAccountName: 'LUCENA E SEROA EDUCACAO CORPORATIVA',
      }),
    ).toBe(false)
  })
})
