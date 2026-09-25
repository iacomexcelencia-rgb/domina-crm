import {
  addDays,
  endOfMonth,
  endOfWeek,
  startOfDay,
  startOfMonth,
  startOfWeek,
} from 'date-fns';

export type CalendarView = 'month' | 'week' | 'list';

const WEEK_OPTIONS = { weekStartsOn: 1 as const };

export function getCalendarRange(anchor: Date, view: CalendarView) {
  if (view === 'month') {
    return {
      start: startOfWeek(startOfMonth(anchor), WEEK_OPTIONS),
      end: endOfWeek(endOfMonth(anchor), WEEK_OPTIONS),
    };
  }

  if (view === 'week') {
    return {
      start: startOfWeek(anchor, WEEK_OPTIONS),
      end: endOfWeek(anchor, WEEK_OPTIONS),
    };
  }

  return {
    start: startOfDay(anchor),
    end: addDays(startOfDay(anchor), 30),
  };
}

export function getCalendarDays(anchor: Date, view: CalendarView): Date[] {
  const range = getCalendarRange(anchor, view);
  const days: Date[] = [];
  let cursor = range.start;

  while (cursor <= range.end) {
    days.push(cursor);
    cursor = addDays(cursor, 1);
  }

  return days;
}

export function isAppointmentOverdue(
  scheduledAt: string,
  status: string,
  now = new Date()
): boolean {
  return (
    status === 'scheduled' && new Date(scheduledAt).getTime() < now.getTime()
  );
}

export function normalizePhoneSearch(value: string): string {
  return value.replace(/[^\d+]/g, '');
}
