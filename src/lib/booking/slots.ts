export type Availability = Record<string, Array<[string, string]>>;

export interface BusyWindow {
  start: string | Date;
  end: string | Date;
}

function datePartsInZone(value: Date, timeZone: string) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(value);
  const map = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return {
    year: Number(map.year),
    month: Number(map.month),
    day: Number(map.day),
    hour: Number(map.hour),
    minute: Number(map.minute),
    second: Number(map.second),
  };
}

function zoneOffset(value: Date, timeZone: string) {
  const parts = datePartsInZone(value, timeZone);
  return (
    Date.UTC(
      parts.year,
      parts.month - 1,
      parts.day,
      parts.hour,
      parts.minute,
      parts.second
    ) - value.getTime()
  );
}

export function zonedLocalToUtc(date: string, time: string, timeZone: string) {
  const [year, month, day] = date.split('-').map(Number);
  const [hour, minute] = time.split(':').map(Number);
  if (
    !year ||
    !month ||
    !day ||
    !Number.isInteger(hour) ||
    !Number.isInteger(minute)
  ) {
    throw new Error('Invalid local date or time');
  }
  const localEpoch = Date.UTC(year, month - 1, day, hour, minute, 0);
  let candidate = new Date(localEpoch);
  for (let attempt = 0; attempt < 3; attempt += 1) {
    candidate = new Date(localEpoch - zoneOffset(candidate, timeZone));
  }
  const actual = datePartsInZone(candidate, timeZone);
  if (
    actual.year !== year ||
    actual.month !== month ||
    actual.day !== day ||
    actual.hour !== hour ||
    actual.minute !== minute
  ) {
    throw new Error('Local time does not exist in the selected timezone');
  }
  return candidate;
}

export function isValidAvailability(value: unknown): value is Availability {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  return Object.entries(value).every(([weekday, ranges]) => {
    if (!/^[0-6]$/.test(weekday) || !Array.isArray(ranges)) return false;
    return ranges.every(
      (range) =>
        Array.isArray(range) &&
        range.length === 2 &&
        range.every(
          (time) =>
            typeof time === 'string' && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time)
        ) &&
        range[0] < range[1]
    );
  });
}

function minutes(value: string) {
  const [hour, minute] = value.split(':').map(Number);
  return hour * 60 + minute;
}

function timeString(value: number) {
  return `${String(Math.floor(value / 60)).padStart(2, '0')}:${String(value % 60).padStart(2, '0')}`;
}

function overlaps(
  start: Date,
  end: Date,
  busy: BusyWindow[],
  bufferBeforeMinutes: number,
  bufferAfterMinutes: number
) {
  const bufferedStart = start.getTime() - bufferBeforeMinutes * 60_000;
  const bufferedEnd = end.getTime() + bufferAfterMinutes * 60_000;
  return busy.some((window) => {
    const busyStart = new Date(window.start).getTime();
    const busyEnd = new Date(window.end).getTime();
    return busyStart < bufferedEnd && busyEnd > bufferedStart;
  });
}

export function generateAvailableSlots(input: {
  date: string;
  timeZone: string;
  availability: Availability;
  durationMinutes: number;
  intervalMinutes: number;
  minimumNoticeMinutes: number;
  bufferBeforeMinutes: number;
  bufferAfterMinutes: number;
  busy: BusyWindow[];
  now?: Date;
}) {
  const [year, month, day] = input.date.split('-').map(Number);
  const weekday = new Date(Date.UTC(year, month - 1, day, 12)).getUTCDay();
  const ranges = input.availability[String(weekday)] ?? [];
  const earliest =
    (input.now?.getTime() ?? Date.now()) + input.minimumNoticeMinutes * 60_000;
  const slots: Array<{ start: string; end: string; label: string }> = [];

  for (const [rangeStart, rangeEnd] of ranges) {
    const startMinutes = minutes(rangeStart);
    const endMinutes = minutes(rangeEnd);
    for (
      let cursor = startMinutes;
      cursor + input.durationMinutes <= endMinutes;
      cursor += input.intervalMinutes
    ) {
      const label = timeString(cursor);
      const start = zonedLocalToUtc(input.date, label, input.timeZone);
      const end = new Date(start.getTime() + input.durationMinutes * 60_000);
      if (start.getTime() < earliest) continue;
      if (
        overlaps(
          start,
          end,
          input.busy,
          input.bufferBeforeMinutes,
          input.bufferAfterMinutes
        )
      ) {
        continue;
      }
      slots.push({ start: start.toISOString(), end: end.toISOString(), label });
    }
  }
  return slots;
}
