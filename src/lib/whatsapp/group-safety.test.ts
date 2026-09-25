import { describe, expect, it } from 'vitest';

import {
  canGroupMessageEnterCrmAutomation,
  isWhatsAppGroupJid,
  sanitizeGroupFilename,
} from './group-safety';

describe('WhatsApp group safety boundary', () => {
  it('recognizes only WhatsApp group jids', () => {
    expect(isWhatsAppGroupJid('120363000000000000@g.us')).toBe(true);
    expect(isWhatsAppGroupJid('5579999999999@s.whatsapp.net')).toBe(false);
    expect(isWhatsAppGroupJid('status@broadcast')).toBe(false);
  });

  it('never admits group messages into CRM automations', () => {
    expect(canGroupMessageEnterCrmAutomation()).toBe(false);
  });

  it('removes unsafe filename characters', () => {
    expect(sanitizeGroupFilename('NF: setembro/2026.pdf')).toBe(
      'NF_ setembro_2026.pdf'
    );
  });
});
