import { describe, expect, it } from 'vitest';
import { isPaidTrafficFirstInbound } from './origin-tags';

describe('contact origin tags', () => {
  it('recognizes provider ad metadata on the first inbound message', () => {
    expect(isPaidTrafficFirstInbound({
      isFirstInbound: true,
      text: 'Quero saber mais',
      raw: { message: { extendedTextMessage: { contextInfo: { externalAdReply: { sourceUrl: 'https://example.test' } } } } },
    })).toBe(true);
  });

  it('recognizes the stable paid-traffic CTA when metadata is absent', () => {
    expect(isPaidTrafficFirstInbound({
      isFirstInbound: true,
      text: 'Olá, Tenho interesse e quero mais informações sobre o evento 📲',
      raw: null,
    })).toBe(true);
  });

  it('does not relabel later turns or ordinary organic greetings', () => {
    expect(isPaidTrafficFirstInbound({
      isFirstInbound: false,
      text: 'Olá, Tenho interesse e quero mais informações sobre o evento 📲',
      raw: { referral: {} },
    })).toBe(false);
    expect(isPaidTrafficFirstInbound({
      isFirstInbound: true,
      text: 'Oi, você está aí?',
      raw: null,
    })).toBe(false);
  });
});
