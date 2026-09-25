import { describe, expect, it } from 'vitest';

import {
  generateAvailableSlots,
  isValidAvailability,
  zonedLocalToUtc,
} from './slots';

describe('public booking slots', () => {
  it('converts local business time to UTC without changing the wall clock', () => {
    expect(
      zonedLocalToUtc('2026-09-28', '09:30', 'America/Fortaleza').toISOString()
    ).toBe('2026-09-28T12:30:00.000Z');
  });

  it('removes conflicts and respects meeting duration', () => {
    const slots = generateAvailableSlots({
      date: '2026-09-28',
      timeZone: 'America/Fortaleza',
      availability: { '1': [['09:00', '11:00']] },
      durationMinutes: 30,
      intervalMinutes: 30,
      minimumNoticeMinutes: 0,
      bufferBeforeMinutes: 0,
      bufferAfterMinutes: 0,
      busy: [
        { start: '2026-09-28T12:30:00.000Z', end: '2026-09-28T13:00:00.000Z' },
      ],
      now: new Date('2026-09-25T00:00:00.000Z'),
    });

    expect(slots.map((slot) => slot.label)).toEqual([
      '09:00',
      '10:00',
      '10:30',
    ]);
  });

  it('rejects malformed availability ranges', () => {
    expect(isValidAvailability({ '1': [['09:00', '18:00']] })).toBe(true);
    expect(isValidAvailability({ '1': [['18:00', '09:00']] })).toBe(false);
    expect(isValidAvailability({ monday: [['09:00', '18:00']] })).toBe(false);
  });
});
