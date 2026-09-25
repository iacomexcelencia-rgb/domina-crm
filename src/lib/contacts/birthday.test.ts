import { describe, expect, it } from 'vitest';
import {
  formatBirthday,
  getUpcomingBirthdays,
  parseBirthdayInput,
} from './birthday';

describe('birthday helpers', () => {
  it('accepts a birthday without a known year', () => {
    expect(parseBirthdayInput('18/02', 2026)).toEqual({
      ok: true,
      value: { day: 18, month: 2, year: null },
    });
  });

  it('rejects invalid calendar dates and future years', () => {
    expect(parseBirthdayInput('31/04/1990', 2026).ok).toBe(false);
    expect(parseBirthdayInput('10/03/2027', 2026).ok).toBe(false);
  });

  it('sorts birthdays across the end of the year', () => {
    const result = getUpcomingBirthdays(
      [
        { id: 'jan', name: 'Janeiro', phone: '', day: 2, month: 1, year: null },
        { id: 'dec', name: 'Dezembro', phone: '', day: 31, month: 12, year: 1990 },
      ],
      new Date(2026, 11, 30, 12),
      5,
    );

    expect(result.map((item) => [item.id, item.daysUntil])).toEqual([
      ['dec', 1],
      ['jan', 3],
    ]);
    expect(result[0].turningAge).toBe(36);
  });

  it('reminds leap-day birthdays on 28 February in non-leap years', () => {
    const [result] = getUpcomingBirthdays(
      [{ id: 'leap', name: 'Leap', phone: '', day: 29, month: 2, year: 2000 }],
      new Date(2026, 1, 27, 10),
      2,
    );

    expect(result.daysUntil).toBe(1);
    expect(result.nextDate.getDate()).toBe(28);
  });

  it('formats complete and partial birthdays', () => {
    expect(formatBirthday({ birthday_day: 3, birthday_month: 9, birthday_year: 1985 })).toBe('03/09/1985');
    expect(formatBirthday({ birthday_day: 3, birthday_month: 9, birthday_year: null })).toBe('03/09');
  });
});
