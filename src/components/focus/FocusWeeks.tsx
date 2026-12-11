"use client";

import { fromDateKey, isoWeek, weekRangeLabel } from "@/lib/dates";
import { FOCUS_GOAL_HOURS, formatFocus, formatHoursShort } from "@/lib/focus";

export type WeekTotal = { key: string; seconds: number };

/**
 * Recent weeks of focus as columns, the weekly goal as a dashed line across
 * them. One measure, so one colour: the week in view in the accent, the rest a
 * quiet grey. A column is a button — it opens that week's log, which is also
 * where its exact time is read off.
 */
export default function FocusWeeks({
  weeks,
  selected,
  onSelect,
}: {
  /** Oldest first. */
  weeks: WeekTotal[];
  selected: string;
  onSelect: (key: string) => void;
}) {
  const goal = FOCUS_GOAL_HOURS * 3600;
  const highest = Math.max(goal, ...weeks.map((w) => w.seconds));
  // Headroom over the tallest column for its label; whole hours keep it calm.
  const top = Math.ceil((highest * 1.2) / 3600) * 3600;
  const goalAt = (goal / top) * 100;

  return (
    <div className="pt-4" role="group" aria-label="Focus per week">
      <div className="flex">
        {/* the plot */}
        <div className="relative h-28 min-w-0 flex-1">
          <div className="absolute inset-x-0 bottom-0 h-px bg-neutral-800" aria-hidden />
          <div
            className="pointer-events-none absolute inset-x-0 z-10 border-t-[1.5px] border-dashed border-neutral-500"
            style={{ bottom: `${goalAt}%` }}
            aria-hidden
          />
          <div className="absolute inset-0 flex items-end">
            {weeks.map((week) => {
              const share = (week.seconds / top) * 100;
              const active = week.key === selected;
              const kw = isoWeek(fromDateKey(week.key));
              return (
                <button
                  key={week.key}
                  type="button"
                  onClick={() => onSelect(week.key)}
                  aria-pressed={active}
                  aria-label={`KW ${kw}, ${weekRangeLabel(fromDateKey(week.key))}: ${formatFocus(week.seconds)}`}
                  title={`KW ${kw} · ${formatFocus(week.seconds)}`}
                  className="group relative flex h-full min-w-0 flex-1 items-end justify-center px-[3px]"
                >
                  {active && week.seconds > 0 && (
                    // On the card's own colour, so the goal line never runs through it.
                    <span
                      className="absolute z-20 rounded-[3px] bg-neutral-900 px-1 text-[0.6875rem] font-semibold leading-4 text-neutral-100"
                      style={{ bottom: `calc(${share}% + 3px)` }}
                    >
                      {formatHoursShort(week.seconds)} h
                    </span>
                  )}
                  <span
                    className={`block w-full max-w-6 rounded-t-[4px] transition-[height,background-color] duration-300 ${
                      active ? "bg-accent" : "bg-neutral-600 group-hover:bg-neutral-500"
                    }`}
                    style={{ height: `${share}%` }}
                  />
                </button>
              );
            })}
          </div>
        </div>
        {/* the goal line's name, in a gutter of its own so no column covers it */}
        <div className="relative w-9 shrink-0" aria-hidden>
          <span
            className="absolute right-0 translate-y-1/2 text-right text-[0.6875rem] font-medium leading-3.5 text-neutral-400"
            style={{ bottom: `${goalAt}%` }}
          >
            Goal
            <br />
            {FOCUS_GOAL_HOURS} h
          </span>
        </div>
      </div>
      <div className="mt-1.5 flex pr-9" aria-hidden>
        {weeks.map((week) => (
          <span
            key={week.key}
            className={`min-w-0 flex-1 truncate text-center text-[0.6875rem] leading-4 ${
              week.key === selected ? "font-semibold text-neutral-100" : "text-neutral-500"
            }`}
          >
            {isoWeek(fromDateKey(week.key))}
          </span>
        ))}
      </div>
    </div>
  );
}
