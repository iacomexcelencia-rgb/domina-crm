import { describe, expect, it } from 'vitest';
import {
  decideSalesTransition,
  eventSalesSummary,
  maySendSessionFollowUp,
  warmIntroduction,
  renderCampaignMessage,
} from './policy';

describe('event sales safeguards', () => {
  it('stops automation and hands off an unrelated topic without changing the sales stage', () => {
    expect(decideSalesTransition('other', 'link_sent')).toMatchObject({
      stage: null, handoff: true, suppressOutreach: true,
    });
  });
  it('does not invent a name from a phone number', () => {
    expect(warmIntroduction('+5579991189938')).toMatch(/^Oi! Aqui/);
    expect(warmIntroduction('Maria Silva')).toMatch(/^Oi, Maria!/);
  });

  it('personalizes a manual campaign and includes an opt-out', () => {
    expect(renderCampaignMessage('Oi, {primeiro_nome}! Novo evento da Suzy.', 'Maria Silva'))
      .toContain('Oi, Maria!');
    expect(renderCampaignMessage('Oi, {primeiro_nome}! Novo evento da Suzy.', 'Maria Silva'))
      .toContain('não receber novidades');
  });

  it('never lets the AI mark a purchase', () => {
    expect(decideSalesTransition('payment_proof', 'link_sent')).toMatchObject({
      stage: 'payment_pending', handoff: true,
    });
    expect(decideSalesTransition('interested', 'payment_pending').stage).toBeNull();
  });

  it('suppresses future outreach after refusal', () => {
    expect(decideSalesTransition('opt_out', 'base')).toMatchObject({
      stage: 'disqualified', suppressOutreach: true,
    });
  });

  it('does not send free-form follow-ups outside a customer session', () => {
    const now = new Date('2026-10-13T18:00:00Z');
    expect(maySendSessionFollowUp({
      now, lastInboundAt: null, optedOut: false, purchased: false,
      humanAssigned: false, followUpsSent: 0,
    })).toBe(false);
    expect(maySendSessionFollowUp({
      now, lastInboundAt: new Date('2026-10-12T17:00:00Z'),
      optedOut: false, purchased: false, humanAssigned: false, followUpsSent: 0,
    })).toBe(false);
  });

  it('summarizes the last customer request without altering human notes', () => {
    expect(eventSalesSummary({
      inboundText: 'Quero dois ingressos no Pix',
      intent: 'payment_choice', quantity: 2, paymentMethod: 'pix', handoff: true,
    })).toContain('2 ingresso(s) · Pix · ação humana necessária');
    const pendingChoice = eventSalesSummary({
      inboundText: 'Se chama ExcelêncIA',
      intent: 'payment_choice', quantity: 1, paymentMethod: null, handoff: false,
    });
    expect(pendingChoice).toContain('Quer avançar na compra');
    expect(pendingChoice).not.toContain('Escolheu forma de pagamento');
  });
});
