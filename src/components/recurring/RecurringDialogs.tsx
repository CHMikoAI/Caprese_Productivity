"use client";

import {
  CalendarClock,
  CalendarX2,
  Check,
  CircleStop,
  Pencil,
  Repeat,
  RotateCcw,
  SkipForward,
  Trash2,
  type LucideIcon,
} from "lucide-react";
import { dayLabel } from "@/components/calendar/EntryModal";
import PlanModal from "@/components/planner/PlanModal";
import RecurringModal from "@/components/recurring/RecurringModal";
import type { Recurring } from "@/components/recurring/useRecurring";
import Sheet from "@/components/Sheet";
import { formatTime, fromDateKey, isoWeek, toDateKey } from "@/lib/dates";
import { ENTRY_TYPE_ICON } from "@/lib/entryIcons";
import { ruleLabel, withOccurrences } from "@/lib/recurrence";
import { sanitizeHtml } from "@/lib/sanitize";
import type { Category, Entry, Recurrence } from "@/lib/types";

/** Whichever dialog about recurring things is open — one at a time. */
export default function RecurringDialogs({
  recurring,
  categories,
}: {
  recurring: Recurring;
  categories: Category[];
}) {
  const { dialog, series, close, open } = recurring;
  if (!dialog) return null;

  if (dialog.kind === "create" || dialog.kind === "edit") {
    const current = dialog.kind === "edit" ? dialog.series : undefined;
    return (
      <RecurringModal
        series={current}
        initialCategoryId={dialog.kind === "create" ? dialog.categoryId : null}
        categories={categories}
        onSave={(type, input) => {
          close();
          if (current) recurring.update(current, input);
          else recurring.create(type, input);
        }}
        onDelete={current ? () => recurring.askDelete(current) : undefined}
        onClose={close}
      />
    );
  }

  if (dialog.kind === "delete") {
    return (
      <DeleteSeries
        series={dialog.series}
        onStop={() => recurring.stop(dialog.series)}
        onDelete={() => recurring.remove(dialog.series)}
        onClose={close}
      />
    );
  }

  const { entry } = dialog;
  if (dialog.kind === "move") {
    return (
      <PlanModal
        title="Move this one"
        entry={entry}
        onSchedule={(start, end, allDay) => {
          close();
          recurring.move(entry, start, end, allDay);
        }}
        onClose={close}
      />
    );
  }

  return (
    <OccurrenceSheet
      entry={entry}
      series={series.find((s) => s.id === entry.recurrence_id)}
      project={categories.find((c) => c.id === entry.category_id)}
      onToggle={() => recurring.toggle(entry)}
      onMove={() => open({ kind: "move", entry })}
      onSkip={() => recurring.skip(entry)}
      onReset={() => recurring.reset(entry)}
      onEdit={(current) => open({ kind: "edit", series: current })}
      onClose={close}
    />
  );
}

type Choice = {
  icon: LucideIcon;
  label: string;
  /** What it does, where the label alone leaves that open. */
  note?: string;
  run: () => void;
  destructive?: boolean;
};

/** Choices as a list of full-width lines, as in the ⋯ menu. */
function Choices({ items }: { items: Choice[] }) {
  return (
    <ul className="divide-y divide-neutral-700/60 overflow-hidden rounded-xl bg-neutral-800">
      {items.map((item) => {
        const Icon = item.icon;
        return (
          <li key={item.label}>
            <button
              type="button"
              onClick={item.run}
              className={`flex min-h-12 w-full items-center gap-3 px-4 py-2.5 text-left text-[15px] transition-colors hover:bg-neutral-700/50 active:bg-neutral-700 ${
                item.destructive ? "text-accent-bright" : "text-neutral-100"
              }`}
            >
              <Icon className="h-[18px] w-[18px] shrink-0" />
              <span className="min-w-0">
                {item.label}
                {item.note && (
                  <span className="block text-xs leading-relaxed text-neutral-500">
                    {item.note}
                  </span>
                )}
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

function whenLabel(entry: Entry): string {
  if (!entry.start_at) return `KW ${isoWeek(fromDateKey(entry.plan_week!))} · any day`;
  const start = new Date(entry.start_at);
  if (entry.all_day || !entry.end_at) return dayLabel(start);
  return `${dayLabel(start)} · ${formatTime(start)} – ${formatTime(new Date(entry.end_at))}`;
}

/** Whether an occurrence sits somewhere else than its rule puts it. */
function isMoved(entry: Entry, series: Recurrence): boolean {
  const date = entry.occurrence_date!;
  const own = withOccurrences([], [series], date, date)[0];
  const at = (iso: string | null) => (iso ? new Date(iso).getTime() : null);
  return (
    own !== undefined &&
    (at(own.start_at) !== at(entry.start_at) || at(own.end_at) !== at(entry.end_at))
  );
}

/**
 * One occurrence, opened from the calendar: when it is, what it belongs to,
 * and what can be done to it alone — the series is one tap further.
 */
function OccurrenceSheet({
  entry,
  series,
  project,
  onToggle,
  onMove,
  onSkip,
  onReset,
  onEdit,
  onClose,
}: {
  entry: Entry;
  /** Gone for a finished task whose series was deleted. */
  series?: Recurrence;
  project?: Category;
  onToggle: () => void;
  onMove: () => void;
  onSkip: () => void;
  onReset: () => void;
  onEdit: (series: Recurrence) => void;
  onClose: () => void;
}) {
  const TypeIcon = ENTRY_TYPE_ICON[entry.type];
  const done = entry.status === "done";
  const then = (run: () => void) => () => {
    onClose();
    run();
  };
  const choices: Choice[] = [];
  if (series) {
    if (entry.type === "task") {
      choices.push(
        done
          ? { icon: RotateCcw, label: "Reopen", run: then(onToggle) }
          : { icon: Check, label: "Mark done", run: then(onToggle) },
      );
    }
    if (!done) {
      choices.push({ icon: CalendarClock, label: "Move this one", run: onMove });
      if (isMoved(entry, series)) {
        choices.push({
          icon: RotateCcw,
          label: "Back to its usual time",
          run: then(onReset),
        });
      }
      choices.push({ icon: SkipForward, label: "Skip this one", run: then(onSkip) });
    }
    choices.push({ icon: Pencil, label: "Edit series", run: () => onEdit(series) });
  }

  return (
    <Sheet
      title={entry.title}
      icon={<TypeIcon className="h-5 w-5 shrink-0 text-neutral-400" />}
      onClose={onClose}
    >
      <p className="text-[15px] text-neutral-100">
        {whenLabel(entry)}
        {done && <span className="text-neutral-500"> · Done</span>}
      </p>
      <p className="mt-1.5 flex items-center gap-2 text-sm text-neutral-400">
        <Repeat className="h-3.5 w-3.5 shrink-0" aria-label="Repeats" />
        {series ? ruleLabel(series) : "Its series was deleted"}
      </p>
      {project && (
        <p className="mt-1.5 flex items-center gap-2 text-sm text-neutral-400">
          <span
            className="mx-0.5 h-2.5 w-2.5 shrink-0 rounded-full"
            style={{ backgroundColor: project.color }}
            aria-hidden
          />
          {project.name}
        </p>
      )}
      {entry.description && (
        <div
          className="mt-4 text-sm leading-relaxed text-neutral-300 [&_ol]:list-decimal [&_ol]:pl-5 [&_ul]:list-disc [&_ul]:pl-5"
          dangerouslySetInnerHTML={{ __html: sanitizeHtml(entry.description) }}
        />
      )}
      {choices.length > 0 && (
        <div className="mt-5">
          <Choices items={choices} />
        </div>
      )}
    </Sheet>
  );
}

/** Deleting a series that has a past: stop it, or take the past along. */
function DeleteSeries({
  series,
  onStop,
  onDelete,
  onClose,
}: {
  series: Recurrence;
  onStop: () => void;
  onDelete: () => void;
  onClose: () => void;
}) {
  const ended = series.end_date !== null && series.end_date < toDateKey(new Date());
  const then = (run: () => void) => () => {
    onClose();
    run();
  };
  const choices: Choice[] = [];
  if (!ended) {
    choices.push({
      icon: CircleStop,
      label: "Stop repeating",
      note: "Nothing from today on. The past stays in the calendar.",
      run: then(onStop),
    });
  }
  choices.push({
    icon: Trash2,
    label: "Delete the whole series",
    note:
      series.type === "task"
        ? "Finished ones stay in the calendar, all others go."
        : "Past ones go from the calendar as well.",
    run: then(onDelete),
    destructive: true,
  });
  return (
    <Sheet
      title={ended ? "Delete this series?" : "Stop or delete?"}
      icon={<CalendarX2 className="h-5 w-5 shrink-0 text-neutral-400" />}
      onClose={onClose}
    >
      <p className="line-clamp-2 text-sm text-neutral-400">
        {series.title} · {ruleLabel(series)}
      </p>
      <div className="mt-4">
        <Choices items={choices} />
      </div>
    </Sheet>
  );
}
