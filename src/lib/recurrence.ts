import {
  addDays,
  addMinutes,
  formatDayMonth,
  fromDateKey,
  toDateKey,
  weekKey,
  WEEKDAYS_LONG,
  WEEKDAYS_SHORT,
  withMinutes,
} from "@/lib/dates";
import type { Entry, PastRule, Recurrence, RecurrenceFreq, RecurrenceRule } from "@/lib/types";

/*
 * Recurring tasks and events. A series is stored once, as a rule; its single
 * occurrences are worked out from it wherever they are shown, in the viewer's
 * own time zone — so 18:00 stays 18:00 across a clock change, and a series
 * without an end costs nothing. Only an occurrence that differs from the rule
 * gets a row of its own in `entries`: one that was done, moved or skipped.
 *
 * Days are handled as whole numbers (days since 1970-01-01) while counting:
 * adding 7 is a week, whatever the clocks do.
 */

const DAY_MS = 86_400_000;

function dayIndex(key: string): number {
  const [y, m, d] = key.split("-").map(Number);
  return Math.round(Date.UTC(y, m - 1, d) / DAY_MS);
}

function indexKey(index: number): string {
  return new Date(index * DAY_MS).toISOString().slice(0, 10);
}

/** 0 = Monday … 6 = Sunday (1970-01-01 was a Thursday). */
function weekdayOf(index: number): number {
  return (((index + 3) % 7) + 7) % 7;
}

/** The Monday (yyyy-mm-dd) of the week a day is in. */
export function mondayOf(key: string): string {
  const index = dayIndex(key);
  return indexKey(index - weekdayOf(index));
}

/** ISO weekday of a day: 1 = Monday … 7 = Sunday, as `weekdays` counts them. */
export function isoWeekday(key: string): number {
  return weekdayOf(dayIndex(key)) + 1;
}

/**
 * Weekly without a weekday: any day of the week (tasks only). It shows on the
 * week's plan rather than on a day, and its occurrences go by the Monday.
 */
export function isByWeek(rule: Pick<RecurrenceRule, "freq" | "weekdays">): boolean {
  return rule.freq === "weekly" && rule.weekdays.length === 0;
}

/** The days (as indexes, in order) a rule falls on within [lo, hi]. */
function ruleDays(rule: RecurrenceRule, lo: number, hi: number): number[] {
  const start = dayIndex(rule.start_date);
  const every = Math.max(1, rule.every);
  const out: number[] = [];

  if (rule.freq === "daily") {
    const first = start + Math.ceil(Math.max(0, lo - start) / every) * every;
    for (let day = first; day <= hi; day += every) out.push(day);
    return out;
  }

  if (rule.freq === "weekly") {
    const firstMonday = start - weekdayOf(start);
    const step = 7 * every;
    const skip = Math.floor(Math.max(0, lo - firstMonday) / step);
    const weekdays = [...rule.weekdays].sort((a, b) => a - b);
    for (let monday = firstMonday + skip * step; monday <= hi; monday += step) {
      if (weekdays.length === 0) {
        if (monday >= lo) out.push(monday);
        continue;
      }
      for (const weekday of weekdays) {
        const day = monday + weekday - 1;
        if (day >= start && day >= lo && day <= hi) out.push(day);
      }
    }
    return out;
  }

  // Monthly and yearly fall on the start's day — on the last one of a month
  // that is too short for it.
  const [year, month, dayOfMonth] = rule.start_date.split("-").map(Number);
  const step = rule.freq === "yearly" ? 12 * every : every;
  const from = new Date(lo * DAY_MS);
  const monthsAhead = (from.getUTCFullYear() - year) * 12 + (from.getUTCMonth() - (month - 1));
  for (let k = Math.max(0, Math.floor(monthsAhead / step)); ; k++) {
    const m = month - 1 + k * step;
    const lastDay = new Date(Date.UTC(year, m + 1, 0)).getUTCDate();
    const day = Math.round(Date.UTC(year, m, Math.min(dayOfMonth, lastDay)) / DAY_MS);
    if (day > hi) return out;
    if (day >= start && day >= lo) out.push(day);
  }
}

type Scheduled = { date: string; rule: RecurrenceRule };

/**
 * When a series falls between two days (both included). Earlier versions of
 * its rule count for the days they applied to.
 */
function schedule(series: Recurrence, from: string, to: string): Scheduled[] {
  const lo = dayIndex(from);
  const hi = dayIndex(to);
  const out: Scheduled[] = [];
  const collect = (rule: RecurrenceRule, since: string | null, until: string | null) => {
    const first = since === null ? lo : Math.max(lo, dayIndex(since));
    const last = until === null ? hi : Math.min(hi, dayIndex(until));
    if (first > last) return;
    for (const day of ruleDays(rule, first, last)) out.push({ date: indexKey(day), rule });
  };
  for (const past of series.history) collect(past, past.from, past.to);
  collect(series, series.rule_from, series.end_date);
  return out;
}

/** Where an occurrence sits: a time, a whole day, or a week's plan. */
function slotOf(rule: RecurrenceRule, date: string) {
  if (isByWeek(rule)) {
    return { start_at: null, end_at: null, all_day: false, plan_week: date };
  }
  const day = fromDateKey(date);
  if (rule.start_min === null) {
    return {
      start_at: day.toISOString(),
      end_at: addDays(day, 1).toISOString(),
      all_day: true,
      plan_week: null,
    };
  }
  const start = withMinutes(day, rule.start_min);
  return {
    start_at: start.toISOString(),
    end_at: addMinutes(start, rule.duration_min ?? 60).toISOString(),
    all_day: false,
    plan_week: null,
  };
}

/** An occurrence as the entry it stands for. Its id is made up, not stored. */
function occurrenceEntry(series: Recurrence, { date, rule }: Scheduled): Entry {
  return {
    id: `occ:${series.id}:${date}`,
    type: series.type,
    title: series.title,
    category_id: series.category_id,
    description: series.description,
    status: "active",
    created_at: series.created_at,
    recurrence_id: series.id,
    occurrence_date: date,
    ...slotOf(rule, date),
  };
}

/** Names one occurrence, whether it has a row of its own or not. */
function occurrenceKey(entry: Entry): string {
  return `${entry.recurrence_id}:${entry.occurrence_date}`;
}

/** An occurrence of a series — now or once (the series may be gone). */
export function isOccurrence(entry: Entry): boolean {
  return entry.occurrence_date != null;
}

/** Taken out of the series on its own ("Skip this one"): it shows nowhere. */
export function isSkipped(entry: Entry): boolean {
  return isOccurrence(entry) && entry.status === "cancelled";
}

/**
 * The entries plus every occurrence that falls between two days (both
 * included). A stored occurrence takes the place of the one the rule gives for
 * its date, wherever it has been moved to; a skipped one leaves it empty. What
 * was done stays, even once its series has been deleted.
 */
export function withOccurrences(
  entries: Entry[],
  series: Recurrence[],
  from: string,
  to: string,
): Entry[] {
  const byId = new Map(series.map((s) => [s.id, s]));
  const stored = new Set<string>();
  const out: Entry[] = [];
  for (const entry of entries) {
    if (!isOccurrence(entry)) {
      out.push(entry);
      continue;
    }
    stored.add(occurrenceKey(entry));
    if (isSkipped(entry)) continue;
    if (entry.status === "active") {
      const own = entry.recurrence_id ? byId.get(entry.recurrence_id) : undefined;
      if (!own || (own.end_date && entry.occurrence_date! > own.end_date)) continue;
    }
    out.push(entry);
  }
  for (const s of series) {
    for (const item of schedule(s, from, to)) {
      if (!stored.has(`${s.id}:${item.date}`)) out.push(occurrenceEntry(s, item));
    }
  }
  return out;
}

/** `list` with this occurrence in place of whatever it held for it. */
export function putOccurrence(list: Entry[], occurrence: Entry): Entry[] {
  const key = occurrenceKey(occurrence);
  const index = list.findIndex((e) => isOccurrence(e) && occurrenceKey(e) === key);
  if (index === -1) return [...list, occurrence];
  return list.map((e, i) => (i === index ? occurrence : e));
}

/** Put one occurrence back to what `before` held for it (nothing, maybe). */
export function revertOccurrence(list: Entry[], before: Entry[], occurrence: Entry): Entry[] {
  const key = occurrenceKey(occurrence);
  const previous = before.find((e) => isOccurrence(e) && occurrenceKey(e) === key);
  return previous
    ? putOccurrence(list, previous)
    : list.filter((e) => !isOccurrence(e) || occurrenceKey(e) !== key);
}

// ---------- where a series stands ----------

export type SeriesStatus = {
  /** Its last day has passed. */
  ended: boolean;
  /**
   * Tasks: the occurrence whose turn it is — today's, this week's, or an
   * earlier one that is still the latest. It gives way to the next one, so a
   * missed week never piles up.
   */
  due: Entry | null;
  /** `due` is still open and its day (or week) is over. */
  late: boolean;
  /** The next open occurrence after today — for an event, today's until it is over. */
  next: Entry | null;
};

/** Days between two occurrences at most, for one step of each rhythm. */
const FREQ_DAYS: Record<RecurrenceFreq, number> = {
  daily: 1,
  weekly: 7,
  monthly: 31,
  yearly: 366,
};

/** The day an occurrence is on — for one on a week's plan, the Monday. */
function dayOf(entry: Entry): string {
  return entry.start_at ? toDateKey(new Date(entry.start_at)) : (entry.plan_week ?? "");
}

export function seriesStatus(series: Recurrence, rows: Entry[], now: Date): SeriesStatus {
  const today = toDateKey(now);
  const ended = series.end_date !== null && series.end_date < today;
  // One step of the rhythm either way, with a week to spare for moved ones.
  // A series that starts later is looked at from its start on.
  const reach = FREQ_DAYS[series.freq] * series.every + 7;
  const ahead = Math.max(dayIndex(today), dayIndex(series.start_date)) + reach;
  const own = rows.filter((e) => e.recurrence_id === series.id);
  const shown = withOccurrences(
    own,
    [series],
    indexKey(dayIndex(today) - reach),
    indexKey(ahead),
  ).sort((a, b) => ((a.start_at ?? dayOf(a)) < (b.start_at ?? dayOf(b)) ? -1 : 1));

  let due: Entry | null = null;
  if (!ended && series.type === "task") {
    due = shown.findLast((e) => dayOf(e) <= today) ?? null;
    // The latest one was skipped or put off: the one before has had its turn
    // all the same.
    const passed = own.some(
      (e) =>
        due !== null &&
        e.occurrence_date! <= today &&
        e.occurrence_date! > due.occurrence_date! &&
        (isSkipped(e) || dayOf(e) > today),
    );
    if (passed) due = null;
  }
  const over = (e: Entry) =>
    e.start_at ? dayOf(e) < today : (e.plan_week ?? "") < weekKey(now);
  const toCome = (e: Entry) =>
    dayOf(e) > today ||
    (e.type === "event" && dayOf(e) === today && new Date(e.end_at!) > now);
  return {
    ended,
    due,
    late: due !== null && due.status === "active" && over(due),
    next: shown.find((e) => toCome(e) && e.status === "active") ?? null,
  };
}

/** The next `count` occurrences the rule gives from a day on — for a preview. */
export function upcomingDates(
  rule: RecurrenceRule & { end_date: string | null },
  from: string,
  count: number,
): string[] {
  const first = isByWeek(rule) ? mondayOf(from) : from;
  const lo = Math.max(dayIndex(first), dayIndex(rule.start_date) - 6);
  let hi = lo + FREQ_DAYS[rule.freq] * Math.max(1, rule.every) * (count + 1) + 7;
  if (rule.end_date) hi = Math.min(hi, dayIndex(rule.end_date));
  return ruleDays(rule, lo, hi).slice(0, count).map(indexKey);
}

// ---------- changing a series ----------

const sameRule = (a: RecurrenceRule, b: RecurrenceRule) =>
  a.freq === b.freq &&
  a.every === b.every &&
  a.start_date === b.start_date &&
  a.start_min === b.start_min &&
  a.duration_min === b.duration_min &&
  [...a.weekdays].sort().join() === [...b.weekdays].sort().join();

const pickRule = (r: RecurrenceRule): RecurrenceRule => ({
  freq: r.freq,
  every: r.every,
  weekdays: r.weekdays,
  start_date: r.start_date,
  start_min: r.start_min,
  duration_min: r.duration_min,
});

export type Revision = {
  rule_from: string | null;
  history: PastRule[];
  /** Occurrences from this day on that were moved go back to the new rule. */
  resetFrom: string | null;
};

/**
 * Give a series a new rule. What is behind stays as it was: the old rule is
 * kept for the days it applied to, and the new one counts from today (from
 * this week on when it goes by the week). The same goes for a series that has
 * ended and is picked up again — the gap stays a gap.
 */
export function reviseSeries(
  current: Recurrence,
  next: RecurrenceRule & { end_date: string | null },
  today: string,
): Revision {
  const revived =
    current.end_date !== null &&
    current.end_date < today &&
    (next.end_date === null || next.end_date >= today);
  if (sameRule(current, next) && !revived) {
    return { rule_from: current.rule_from, history: current.history, resetFrom: null };
  }

  const todayIndex = dayIndex(today);
  const monday = dayIndex(mondayOf(today));
  const oldUntil = (isByWeek(current) ? monday : todayIndex) - 1;
  const to =
    current.end_date === null ? oldUntil : Math.min(oldUntil, dayIndex(current.end_date));
  const since = dayIndex(current.rule_from ?? mondayOf(current.start_date));
  const past = since <= to ? ruleDays(current, since, to) : [];

  // A weekly one "any day" starts this week — unless the old rule has already
  // had its turn in it.
  const from = !isByWeek(next)
    ? todayIndex
    : past.some((day) => day >= monday)
      ? monday + 7
      : monday;

  if (past.length === 0 && current.history.length === 0) {
    // Nothing has happened yet: the new rule simply replaces the old one.
    return { rule_from: null, history: [], resetFrom: indexKey(from) };
  }
  return {
    rule_from: indexKey(from),
    history:
      past.length > 0
        ? [...current.history, { ...pickRule(current), from: current.rule_from, to: indexKey(to) }]
        : current.history,
    resetFrom: indexKey(from),
  };
}

/** The last day a series keeps when it is ended today: yesterday, or the end
 * of last week for one that goes by the week. */
export function endedYesterday(series: Recurrence, now: Date): string {
  const today = toDateKey(now);
  return indexKey(dayIndex(isByWeek(series) ? mondayOf(today) : today) - 1);
}

/** Whether a series has had an occurrence before today — a past worth keeping. */
export function hasBegun(series: Recurrence, now: Date): boolean {
  const until = endedYesterday(series, now);
  const start = mondayOf(series.history[0]?.start_date ?? series.start_date);
  return start <= until && schedule(series, start, until).length > 0;
}

// ---------- in words ----------

const UNIT: Record<RecurrenceFreq, string> = {
  daily: "day",
  weekly: "week",
  monthly: "month",
  yearly: "year",
};

/** "week", "2 weeks" — what comes after "Every". */
export function everyLabel(freq: RecurrenceFreq, every: number): string {
  return every === 1 ? UNIT[freq] : `${every} ${UNIT[freq]}s`;
}

function ordinal(n: number): string {
  const tens = n % 100;
  if (tens >= 11 && tens <= 13) return `${n}th`;
  return `${n}${["th", "st", "nd", "rd"][n % 10] ?? "th"}`;
}

function weekdaysLabel(weekdays: number[]): string {
  const days = [...weekdays].sort((a, b) => a - b);
  if (days.join() === "1,2,3,4,5") return "Mon – Fri";
  if (days.length === 7) return "every day";
  return days.map((d) => WEEKDAYS_SHORT[d - 1]).join(", ");
}

/** The rhythm in words: "Every Monday", "Every 2 weeks · Mon, Thu". */
export function rhythmLabel(rule: RecurrenceRule): string {
  const every = `Every ${everyLabel(rule.freq, rule.every)}`;
  if (rule.freq === "weekly") {
    if (isByWeek(rule)) return `${every} · any day`;
    if (rule.every > 1) return `${every} · ${weekdaysLabel(rule.weekdays)}`;
    if (rule.weekdays.length === 7) return "Every day";
    if (rule.weekdays.length === 1) return `Every ${WEEKDAYS_LONG[rule.weekdays[0] - 1]}`;
    return weekdaysLabel(rule.weekdays);
  }
  if (rule.freq === "monthly") {
    const day = Number(rule.start_date.slice(8));
    return `${every} on the ${day === 31 ? "last day" : ordinal(day)}`;
  }
  if (rule.freq === "yearly") {
    return `${every} on ${formatDayMonth(fromDateKey(rule.start_date))}`;
  }
  return every;
}

function clock(min: number): string {
  const m = ((min % 1440) + 1440) % 1440;
  return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
}

/** "18:00 – 19:30" — nothing for a whole day or any day of the week. */
export function ruleTimeLabel(rule: RecurrenceRule): string {
  if (rule.start_min === null) return "";
  return `${clock(rule.start_min)} – ${clock(rule.start_min + (rule.duration_min ?? 60))}`;
}

/** The rhythm with its time: "Every Monday · 18:00 – 19:30". */
export function ruleLabel(rule: RecurrenceRule): string {
  return [rhythmLabel(rule), ruleTimeLabel(rule)].filter(Boolean).join(" · ");
}
