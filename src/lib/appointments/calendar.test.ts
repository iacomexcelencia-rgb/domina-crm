import { describe, expect, it } from 'vitest';
import {
  getCalendarDays,
  getCalendarRange,
  isAppointmentOverdue,
  normalizePhoneSearch,
} from './calendar';

describe('appointment calendar helpers', () => {
  it('creates a monday-first month grid', () => {
    const days = getCalendarDays(new Date(2026, 8, 15), 'month');

    expect(days[0].getDay()).toBe(1);
    expect(days.at(-1)?.getDay()).toBe(0);
    expect(days.length % 7).toBe(0);
  });

  it('creates a seven-day week range', () => {
    const range = getCalendarRange(new Date(2026, 8, 15), 'week');
    const days = getCalendarDays(new Date(2026, 8, 15), 'week');

    expect(range.start.getDay()).toBe(1);
    expect(range.end.getDay()).toBe(0);
    expect(days).toHaveLength(7);
  });

  it('only marks scheduled past appointments as overdue', () => {
    const now = new Date('2026-09-15T12:00:00.000Z');

    expect(
      isAppointmentOverdue('2026-09-15T11:00:00.000Z', 'scheduled', now)
    ).toBe(true);
    expect(
      isAppointmentOverdue('2026-09-15T11:00:00.000Z', 'completed', now)
    ).toBe(false);
    expect(
      isAppointmentOverdue('2026-09-15T13:00:00.000Z', 'scheduled', now)
    ).toBe(false);
  });

  it('keeps only phone-search characters', () => {
    expect(normalizePhoneSearch('+55 (79) 99999-0000')).toBe('+5579999990000');
  });
});
