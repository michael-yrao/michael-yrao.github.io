/** `date`'s calendar date as `YYYY-MM-DD` in the VIEWER's local timezone — deliberately NOT
 *  `toISOString()`, which is UTC and can be off by a day depending on the viewer's timezone
 *  and time of day. The shared building block behind `todayLocalISO()` below and the Events
 *  page's day grouping, so both read a date the same way. */
export function localISODate(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/** Today's date as `YYYY-MM-DD` in the VIEWER's local timezone. Used everywhere a component
 *  compares against a server-emitted ISO date (nextReview, schedule day dates, study-day
 *  dates): the server never bakes in "today" for exactly this reason — a summary can be
 *  viewed days after it was generated, and only the viewer's own clock can say what "today"
 *  means to them right now. */
export function todayLocalISO(): string {
  return localISODate(new Date());
}

/** Local hours before this belong to the previous day's session. Mirrors cse-progress
 *  `scripts/session_date.py` `SMALL_HOURS_CUTOFF`. */
export const SMALL_HOURS_CUTOFF = 5;

/** The study session's date as `YYYY-MM-DD`: the local date, except before `SMALL_HOURS_CUTOFF`
 *  local time, when it is still the previous day. Mirrors cse-progress `scripts/session_date.py`;
 *  the attempt save path and the pending lookup both use it so they name the same folder. */
export function sessionDateISO(now: Date, rolloverHour: number = SMALL_HOURS_CUTOFF): string {
  if (now.getHours() >= rolloverHour) return localISODate(now);
  return localISODate(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1));
}

const ISO_DATE_SHAPE = /^\d{4}-\d{2}-\d{2}$/;

// Fixed offsets into a `YYYY-MM-DD` string — named so the slice calls below read as "month"
// and "day" rather than a pair of bare numbers.
const MONTH_SLICE_START = 5;
const MONTH_SLICE_END = 7;
const DAY_SLICE_START = 8;
const DAY_SLICE_END = 10;

const MONTH_ABBREVIATIONS = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
] as const;

/** Short "Mon D" rendering of a fixed `YYYY-MM-DD` date, e.g. `'2026-10-21'` -> `'Oct 21'`,
 *  `'2026-01-05'` -> `'Jan 5'`. Slice-based like `todayLocalISO()` above — no `Date`
 *  construction, so no timezone shift risk. Returns the input unchanged when it doesn't match
 *  the `YYYY-MM-DD` shape (fail-visible, not silent). */
export function shortMonthDay(iso: string): string {
  if (!ISO_DATE_SHAPE.test(iso)) return iso;
  const month = MONTH_ABBREVIATIONS[Number(iso.slice(MONTH_SLICE_START, MONTH_SLICE_END)) - 1];
  if (!month) return iso;
  const day = Number(iso.slice(DAY_SLICE_START, DAY_SLICE_END));
  return `${month} ${day}`;
}

const WEEKDAY_ABBREVIATIONS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;

/** Short weekday abbreviation ("Sun".."Sat") of a fixed `YYYY-MM-DD` date, via `Date.UTC` —
 *  same drift-free approach as `weekStartISO` below: a bare `new Date(iso)` reads UTC midnight
 *  in the viewer's own zone and can name the wrong day. Returns the input unchanged when it
 *  doesn't match the `YYYY-MM-DD` shape. */
export function weekdayShort(iso: string): string {
  if (!ISO_DATE_SHAPE.test(iso)) return iso;
  return WEEKDAY_ABBREVIATIONS[new Date(toUTCMillis(iso)).getUTCDay()];
}

const YEAR_SLICE_START = 0;
const YEAR_SLICE_END = 4;
const DAYS_PER_WEEK = 7;
// `Date.UTC(...).getUTCDay()` is 0=Sun..6=Sat; shifting Sunday to the END of the week (6)
// turns it into a Monday-start ordinal (Mon=0 ... Sun=6), which is how far back to walk to
// reach that week's Monday.
const SUNDAY_UTC_DAY = 0;
const MONDAY_START_OFFSET = DAYS_PER_WEEK - 1;

/** `YYYY-MM-DD` -> the UTC millis midnight of that date, via `Date.UTC` (never `new
 *  Date(iso)`, which parses as UTC for a bare date but would invite drift if this ever grew
 *  a time component) — the shared building block for `weekStartISO`/`addDaysISO` below. */
function toUTCMillis(iso: string): number {
  const year = Number(iso.slice(YEAR_SLICE_START, YEAR_SLICE_END));
  const month = Number(iso.slice(MONTH_SLICE_START, MONTH_SLICE_END));
  const day = Number(iso.slice(DAY_SLICE_START, DAY_SLICE_END));
  return Date.UTC(year, month - 1, day);
}

/** The UTC millis -> `YYYY-MM-DD`, the inverse of `toUTCMillis`. */
function fromUTCMillis(millis: number): string {
  const d = new Date(millis);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

const MS_PER_DAY = 24 * 60 * 60 * 1000;

/** `iso` shifted by `n` days (negative walks backward) — `Date.UTC` handles month/year
 *  rollover, so no manual day-count arithmetic is needed. */
export function addDaysISO(iso: string, n: number): string {
  return fromUTCMillis(toUTCMillis(iso) + n * MS_PER_DAY);
}

/** The number of days from `fromISO` to `toISO` (both `YYYY-MM-DD`, UTC-millis based like
 *  `addDaysISO`/`toUTCMillis` above) — positive when `toISO` is the later date, e.g.
 *  `daysBetweenISO('2026-09-25', '2026-09-26')` -> `1`. */
export function daysBetweenISO(fromISO: string, toISO: string): number {
  return Math.round((toUTCMillis(toISO) - toUTCMillis(fromISO)) / MS_PER_DAY);
}

/** The Monday of the ISO week `iso` falls in (Monday-start, unlike `Date`'s native
 *  Sunday-start week) — computed from `Date.UTC` parts, so there's no viewer-timezone drift
 *  the way a local `Date` constructor would introduce. Used to group daily workload entries
 *  into weekly bars. */
export function weekStartISO(iso: string): string {
  const utcDay = new Date(toUTCMillis(iso)).getUTCDay();
  const daysSinceMonday = utcDay === SUNDAY_UTC_DAY ? MONDAY_START_OFFSET : utcDay - 1;
  return addDaysISO(iso, -daysSinceMonday);
}

/** The Monday of the week containing `todayISO` — the Overview board's "current week" when
 *  no explicit week is picked. Same Monday-start week arithmetic as `weekStartISO` above
 *  (whose name generalizes to any date, not just "today"); kept as its own export so a call
 *  site reads as intent ("what week is today in") rather than the general-purpose grouping
 *  helper's name. */
export function currentWeekStart(todayISO: string): string {
  return weekStartISO(todayISO);
}
