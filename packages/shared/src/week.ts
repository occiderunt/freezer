export interface WeekWindow {
  /** Monday 00:00 (label midnight, UTC) */
  start: Date;
  /** Sunday 23:59:59.999 (label end, UTC) */
  end: Date;
  /** Stable integer id for the week, e.g. 202647 */
  period: number;
  /** e.g. "2026 · W47" */
  label: string;
  isoYear: number;
  isoWeek: number;
}

const ET_FORMAT = new Intl.DateTimeFormat("en-CA", {
  timeZone: "America/New_York",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

/**
 * Basketball slates are scheduled in US Eastern time, and a 7:30pm ET tip is
 * already "tomorrow" in UTC. Every day label in Freezer is therefore an ET
 * calendar date stored as midnight UTC, so grouping never straddles a slate.
 */
export function etDateKey(date: Date = new Date()): string {
  return ET_FORMAT.format(date);
}

export function dateKey(date: Date = new Date()): string {
  return etDateKey(date);
}

function dayFromKey(key: string): Date {
  return new Date(`${key}T00:00:00.000Z`);
}

export function etDayRange(date: Date = new Date()): { start: Date; end: Date } {
  const start = dayFromKey(etDateKey(date));
  const end = new Date(start.getTime() + 86400000);
  return { start, end };
}

export function dayRange(date: Date = new Date()): { start: Date; end: Date } {
  return etDayRange(date);
}

export function etDayFromIso(iso: string): Date {
  return dayFromKey(etDateKey(new Date(iso)));
}

/** ISO-8601 week number (weeks start Monday, week 1 contains the first Thursday). */
export function isoWeek(date: Date): { year: number; week: number } {
  const d = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  const day = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - day);
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  const week = Math.ceil(((d.getTime() - yearStart.getTime()) / 86400000 + 1) / 7);
  return { year: d.getUTCFullYear(), week };
}

export function weekWindow(now: Date = new Date()): WeekWindow {
  const today = dayFromKey(etDateKey(now));
  const day = today.getUTCDay() || 7; // Mon=1 .. Sun=7
  const start = new Date(today.getTime() - (day - 1) * 86400000);
  const end = new Date(start.getTime() + 7 * 86400000 - 1);
  const { year, week } = isoWeek(start);
  return {
    start,
    end,
    period: year * 100 + week,
    label: `${year} · W${`${week}`.padStart(2, "0")}`,
    isoYear: year,
    isoWeek: week,
  };
}

export function previousWeekWindow(now: Date = new Date()): WeekWindow {
  const thisWeek = weekWindow(now);
  return weekWindow(new Date(thisWeek.start.getTime() - 86400000));
}

export function daysBack(count: number, from: Date = new Date()): Date[] {
  const out: Date[] = [];
  for (let i = 0; i < count; i++) {
    out.push(new Date(from.getTime() - i * 86400000));
  }
  return out;
}

export function yyyymmdd(date: Date): string {
  return etDateKey(date).replace(/-/g, "");
}
