"use client";

import { ChevronRight, NotebookPen, Repeat } from "lucide-react";
import {
  addDays,
  formatDayFull,
  formatDayMonth,
  formatTime,
  isSameDay,
  monthLabel,
  startOfDay,
  startOfMonth,
  startOfWeek,
  toDateKey,
  WEEKDAYS_SHORT,
} from "@/lib/dates";
import { ENTRY_TYPE_ICON } from "@/lib/entryIcons";
import { isFinished } from "@/lib/entryStatus";
import { isOccurrence } from "@/lib/recurrence";
import { PILLAR_META } from "@/lib/pillarIcons";
import type { Category, Entry, JournalEntry } from "@/lib/types";

/*
 * The phone's month view, the way the iPhone calendar shows it: the month as
 * a calm grid of big dates — today in red, the chosen day in a circle, a dot
 * per entry in its project colour — and the chosen day's entries listed
 * underneath at a size that can actually be read.
 */

const NEUTRAL = "#6B7280"; // an entry without a project
const MAX_DOTS = 3;

function inMonth(day: Date, month: Date) {
  return day.getFullYear() === month.getFullYear() && day.getMonth() === month.getMonth();
}

export function PhoneMonthGrid({
  month,
  now,
  entriesByDay,
  categoryById,
  selectedKey,
  onTapDay,
}: {
  month: Date;
  now: Date;
  entriesByDay: Map<string, Entry[]>;
  categoryById: Map<string, Category>;
  /** The chosen day (yyyy-mm-dd), if it is in this month. */
  selectedKey: string | null;
  onTapDay: (day: Date) => void;
}) {
  // Always six weeks, so the list below never moves from month to month.
  const start = startOfWeek(startOfMonth(month));
  const cells = Array.from({ length: 42 }, (_, i) => addDays(start, i));

  return (
    <div className="px-2" role="group" aria-label={monthLabel(month)}>
      <div className="grid grid-cols-7 pb-1.5" aria-hidden>
        {WEEKDAYS_SHORT.map((name, i) => (
          <span
            key={name}
            className={`text-center text-xs font-medium ${
              i >= 5 ? "text-neutral-600" : "text-neutral-500"
            }`}
          >
            {name[0]}
          </span>
        ))}
      </div>
      <div className="grid grid-cols-7">
        {cells.map((day) => {
          const key = toDateKey(day);
          const own = inMonth(day, month);
          const today = isSameDay(day, now);
          const selected = own && key === selectedKey;
          const list = entriesByDay.get(key) ?? [];
          const weekend = (day.getDay() + 6) % 7 >= 5;
          return (
            <button
              key={key}
              type="button"
              onClick={() => onTapDay(day)}
              aria-pressed={selected}
              aria-current={today ? "date" : undefined}
              aria-label={`${formatDayFull(day)}${
                list.length > 0
                  ? ` — ${list.length} ${list.length === 1 ? "entry" : "entries"}`
                  : ""
              }`}
              className="flex h-[3.25rem] flex-col items-center border-t border-neutral-800/70 pt-1 transition-colors active:bg-neutral-900"
            >
              <span
                className={`flex h-9 w-9 items-center justify-center rounded-full text-lg tabular-nums ${
                  selected
                    ? today
                      ? "bg-accent font-semibold text-white"
                      : "bg-neutral-100 font-semibold text-neutral-950"
                    : today
                      ? "font-semibold text-accent-bright"
                      : !own
                        ? "text-neutral-700"
                        : weekend
                          ? "text-neutral-400"
                          : "text-neutral-100"
                }`}
              >
                {day.getDate()}
              </span>
              <span
                className={`flex h-1.5 items-center gap-[3px] ${own ? "" : "opacity-40"}`}
                aria-hidden
              >
                {list.slice(0, MAX_DOTS).map((entry) => (
                  <span
                    key={entry.id}
                    className="h-[5px] w-[5px] rounded-full"
                    style={{
                      backgroundColor:
                        (entry.category_id && categoryById.get(entry.category_id)?.color) ||
                        NEUTRAL,
                    }}
                  />
                ))}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

/** Covers the whole of `day` (all-day, or a span from before to after it). */
function coversDay(entry: Entry, day: Date) {
  if (entry.all_day) return true;
  const dayStart = startOfDay(day).getTime();
  const dayEnd = addDays(startOfDay(day), 1).getTime();
  const start = new Date(entry.start_at!).getTime();
  const end = entry.end_at ? new Date(entry.end_at).getTime() : start;
  return start <= dayStart && end >= dayEnd;
}

/** The time column: when the entry starts and ends, as seen from `day`. */
function timeColumn(entry: Entry, day: Date): [string, string] {
  if (coversDay(entry, day)) return ["All day", ""];
  const start = new Date(entry.start_at!);
  const end = entry.end_at ? new Date(entry.end_at) : start;
  const endsToday = isSameDay(new Date(end.getTime() - 1), day) || end.getTime() === start.getTime();
  if (isSameDay(start, day)) return [formatTime(start), endsToday ? formatTime(end) : "→"];
  return ["Until", formatTime(end)];
}

/** A multi-day entry says how far it reaches. */
function spanNote(entry: Entry): string | null {
  if (!entry.start_at || !entry.end_at) return null;
  const start = new Date(entry.start_at);
  const last = new Date(new Date(entry.end_at).getTime() - 1);
  if (isSameDay(start, last) || last < start) return null;
  return `${formatDayMonth(start)} – ${formatDayMonth(last)}`;
}

export function DayAgenda({
  day,
  now,
  entries,
  categoryById,
  journal,
  onOpenEntry,
  onOpenDay,
}: {
  day: Date;
  now: Date;
  /** The day's entries, in start order. */
  entries: Entry[];
  categoryById: Map<string, Category>;
  journal: JournalEntry | undefined;
  onOpenEntry: (entry: Entry) => void;
  onOpenDay: () => void;
}) {
  // Whole-day things first, then by time — like the top band of the day view.
  const sorted = [...entries].sort(
    (a, b) =>
      Number(!coversDay(a, day)) - Number(!coversDay(b, day)) ||
      ((a.start_at ?? "") < (b.start_at ?? "") ? -1 : 1),
  );
  const JournalIcon = journal ? PILLAR_META[journal.pillar].icon : null;

  return (
    <section aria-label={`Entries on ${formatDayFull(day)}`} className="px-4 pt-4">
      <div className="flex items-center justify-between gap-2 pb-2">
        <h2 className="truncate text-base font-semibold text-neutral-50">
          {formatDayFull(day)}
        </h2>
        <button
          type="button"
          onClick={onOpenDay}
          className="-mr-2 flex shrink-0 items-center gap-0.5 rounded-lg px-2 py-1.5 text-sm font-medium text-accent-bright transition-opacity active:opacity-50"
        >
          Open day
          <ChevronRight className="h-4 w-4" />
        </button>
      </div>

      {sorted.length === 0 ? (
        <p className="card px-4 py-5 text-center text-sm text-neutral-500">
          Nothing planned.
        </p>
      ) : (
        <ul className="card list-group overflow-hidden">
          {sorted.map((entry) => {
            const category = entry.category_id
              ? categoryById.get(entry.category_id)
              : undefined;
            const finished = isFinished(entry, now);
            const struck = finished && entry.type !== "event";
            const [from, to] = timeColumn(entry, day);
            const TypeIcon = entry.type === "event" ? null : ENTRY_TYPE_ICON[entry.type];
            const meta = [spanNote(entry), category?.name].filter(Boolean).join(" · ");
            return (
              <li key={entry.id}>
                <button
                  type="button"
                  onClick={() => onOpenEntry(entry)}
                  className={`flex w-full items-center gap-3 py-2.5 pl-3 pr-4 text-left transition-opacity active:opacity-60 ${
                    finished ? "opacity-55" : ""
                  }`}
                >
                  <span className="w-12 shrink-0 text-right text-xs leading-4 tabular-nums">
                    <span className="block font-medium text-neutral-200">{from}</span>
                    {to && <span className="block text-neutral-500">{to}</span>}
                  </span>
                  <span
                    className="w-1 self-stretch rounded-full"
                    style={{ backgroundColor: category?.color ?? NEUTRAL }}
                    aria-hidden
                  />
                  <span className="min-w-0 flex-1">
                    <span
                      className={`block truncate text-[0.9375rem] leading-5 ${
                        struck ? "text-neutral-500 line-through" : "text-neutral-100"
                      }`}
                    >
                      {entry.title}
                    </span>
                    {(TypeIcon || meta || isOccurrence(entry)) && (
                      <span className="mt-0.5 flex min-w-0 items-center gap-1.5 text-xs text-neutral-500">
                        {TypeIcon && (
                          <TypeIcon className="h-3 w-3 shrink-0" aria-label={entry.type} />
                        )}
                        {isOccurrence(entry) && (
                          <Repeat className="h-3 w-3 shrink-0" aria-label="Repeats" />
                        )}
                        {meta && <span className="truncate">{meta}</span>}
                      </span>
                    )}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}

      {journal && JournalIcon && (
        <div className="card mt-2 flex gap-3 px-4 py-3">
          <NotebookPen className="mt-0.5 h-4 w-4 shrink-0 text-neutral-500" aria-hidden />
          <div className="min-w-0">
            <p className="flex items-center gap-1.5 text-xs font-medium text-neutral-400">
              <JournalIcon className="h-3 w-3" aria-hidden />
              Journal · {PILLAR_META[journal.pillar].label}
            </p>
            <p className="mt-0.5 line-clamp-2 text-sm text-neutral-300">{journal.content}</p>
          </div>
        </div>
      )}
    </section>
  );
}
