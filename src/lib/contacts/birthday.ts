export interface BirthdayParts {
  day: number;
  month: number;
  year: number | null;
}

export interface BirthdayContact extends BirthdayParts {
  id: string;
  name: string | null;
  phone: string;
}

export interface UpcomingBirthday extends BirthdayContact {
  nextDate: Date;
  daysUntil: number;
  turningAge: number | null;
}

export type BirthdayParseResult =
  | { ok: true; value: BirthdayParts | null }
  | { ok: false; message: string };

function isLeapYear(year: number): boolean {
  return year % 400 === 0 || (year % 4 === 0 && year % 100 !== 0);
}

function daysInMonth(month: number, year: number | null): number {
  if (month === 2) return year !== null && !isLeapYear(year) ? 28 : 29;
  if ([4, 6, 9, 11].includes(month)) return 30;
  return 31;
}

export function parseBirthdayInput(
  raw: string,
  currentYear = new Date().getFullYear(),
): BirthdayParseResult {
  const value = raw.trim();
  if (!value) return { ok: true, value: null };

  const match = /^(\d{1,2})\/(\d{1,2})(?:\/(\d{4}))?$/.exec(value);
  if (!match) {
    return {
      ok: false,
      message: 'Informe o aniversário como DD/MM ou DD/MM/AAAA.',
    };
  }

  const day = Number(match[1]);
  const month = Number(match[2]);
  const year = match[3] ? Number(match[3]) : null;

  if (month < 1 || month > 12 || day < 1 || day > daysInMonth(month, year)) {
    return { ok: false, message: 'Informe uma data de aniversário válida.' };
  }
  if (year !== null && (year < 1900 || year > currentYear)) {
    return {
      ok: false,
      message: `O ano deve estar entre 1900 e ${currentYear}.`,
    };
  }

  return { ok: true, value: { day, month, year } };
}

export function formatBirthday(parts: {
  birthday_day?: number | null;
  birthday_month?: number | null;
  birthday_year?: number | null;
}): string {
  if (!parts.birthday_day || !parts.birthday_month) return '';
  const day = String(parts.birthday_day).padStart(2, '0');
  const month = String(parts.birthday_month).padStart(2, '0');
  return parts.birthday_year ? `${day}/${month}/${parts.birthday_year}` : `${day}/${month}`;
}

function birthdayDateForYear(parts: BirthdayParts, year: number): Date {
  // In non-leap years, remind a 29/02 birthday on 28/02 rather than
  // silently moving it into March.
  const day = parts.month === 2 && parts.day === 29 && !isLeapYear(year)
    ? 28
    : parts.day;
  return new Date(year, parts.month - 1, day);
}

function startOfLocalDay(value: Date): Date {
  return new Date(value.getFullYear(), value.getMonth(), value.getDate());
}

function calendarDayDifference(from: Date, to: Date): number {
  const fromUtc = Date.UTC(from.getFullYear(), from.getMonth(), from.getDate());
  const toUtc = Date.UTC(to.getFullYear(), to.getMonth(), to.getDate());
  return Math.round((toUtc - fromUtc) / 86_400_000);
}

export function getUpcomingBirthdays(
  contacts: BirthdayContact[],
  now = new Date(),
  windowDays = 30,
): UpcomingBirthday[] {
  const today = startOfLocalDay(now);

  return contacts
    .map((contact) => {
      const parts: BirthdayParts = {
        day: contact.day,
        month: contact.month,
        year: contact.year,
      };
      let nextDate = birthdayDateForYear(parts, today.getFullYear());
      if (nextDate < today) {
        nextDate = birthdayDateForYear(parts, today.getFullYear() + 1);
      }
      const daysUntil = calendarDayDifference(today, nextDate);
      return {
        ...contact,
        nextDate,
        daysUntil,
        turningAge: contact.year ? nextDate.getFullYear() - contact.year : null,
      };
    })
    .filter((birthday) => birthday.daysUntil <= windowDays)
    .sort((a, b) => {
      if (a.daysUntil !== b.daysUntil) return a.daysUntil - b.daysUntil;
      return (a.name ?? '').localeCompare(b.name ?? '', 'pt-BR');
    });
}
