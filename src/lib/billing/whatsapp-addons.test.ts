import { describe, expect, it } from 'vitest';

import {
  dominaMonthlyCents,
  extraWhatsappConnections,
  formatBrlFromCents,
  whatsappAddonMonthlyCents,
} from './whatsapp-addons';

describe('WhatsApp connection add-ons', () => {
  it('keeps one connection inside the base plan', () => {
    expect(extraWhatsappConnections(1)).toBe(0);
    expect(whatsappAddonMonthlyCents(1)).toBe(0);
    expect(dominaMonthlyCents(1)).toBe(7_990);
  });

  it('charges R$ 19,90 for each connection after the first', () => {
    expect(extraWhatsappConnections(4)).toBe(3);
    expect(whatsappAddonMonthlyCents(4)).toBe(5_970);
    expect(dominaMonthlyCents(4)).toBe(13_960);
    expect(formatBrlFromCents(dominaMonthlyCents(4))).toBe('R$\u00a0139,60');
  });
});
