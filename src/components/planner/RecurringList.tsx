"use client";

import { useState } from "react";
import { Pencil, Plus, Repeat, RotateCcw, SkipForward, Trash2 } from "lucide-react";
import {
  ActionSheet,
  CheckButton,
  Row,
  TypeGlyph,
  type RowAction,
} from "@/components/planner/PlannerRow";
import type { Recurring } from "@/components/recurring/useRecurring";
import Section from "@/components/Section";
import { formatDMY, fromDateKey, isoWeek, relativeDayLabel, weekKey } from "@/lib/dates";
import { ruleLabel, type SeriesStatus } from "@/lib/recurrence";
import type { Category, Entry, Recurrence } from "@/lib/types";

type GroupKey = "tasks" | "events" | "ended";
type Item = { series: Recurrence; status: SeriesStatus };

/** The occurrence a line is about: the open one whose turn it is, or the next. */
function shownOf({ status }: Item): Entry | null {
  return status.due?.status === "active" ? status.due : status.next;
}

/** "Today", "Thu", "Mon 11.1." — or the week, for one that has no day. */
function whenLabel(entry: Entry, now: Date): string {
  if (entry.start_at) return relativeDayLabel(new Date(entry.start_at), now);
  return entry.plan_week === weekKey(now)
    ? "This week"
    : `KW ${isoWeek(fromDateKey(entry.plan_week!))}`;
}

/**
 * The planner's recurring tab: every series as one line — its rhythm, when it
 * is up next, and for a task the check for the one whose turn it is. The
 * single dates are the calendar's business.
 */
export default function RecurringList({
  recurring,
  items,
  categoryById,
  now,
  filtering,
  onNew,
  onClearFilters,
}: {
  recurring: Recurring;
  /** What the search and the project filter leave. */
  items: Item[];
  categoryById: Map<string, Category>;
  now: Date;
  filtering: boolean;
  onNew: () => void;
  onClearFilters: () => void;
}) {
  const [folded, setFolded] = useState<Set<GroupKey>>(() => new Set(["ended"]));
  const [menuId, setMenuId] = useState<string | null>(null);
  const menuItem = items.find((item) => item.series.id === menuId);

  if (items.length === 0) {
    return filtering ? (
      <div className="card mt-6 flex flex-col items-center gap-3 px-4 py-8 text-center">
        <p className="text-sm text-neutral-400">No matches.</p>
        <button onClick={onClearFilters} className="btn-plain px-3.5 py-2 text-xs">
          Clear search and filters
        </button>
      </div>
    ) : (
      <div className="card mt-6 flex flex-col items-center px-6 py-10 text-center">
        <Repeat className="h-7 w-7 text-neutral-500" aria-hidden />
        <p className="mt-3 text-base font-semibold text-neutral-50">Nothing repeats yet</p>
        <p className="mt-1 max-w-sm text-sm leading-relaxed text-neutral-400">
          Add the tasks and events that keep coming back. They show in the calendar on
          their own — and a finished task earns its picks every time.
        </p>
        <button onClick={onNew} className="btn-primary mt-5">
          <Plus className="h-4 w-4" strokeWidth={2.5} />
          New recurring
        </button>
      </div>
    );
  }

  /** Late first, then in the order they come up; those with nothing ahead last. */
  const at = (item: Item) => {
    const entry = shownOf(item);
    return entry?.start_at
      ? new Date(entry.start_at).getTime()
      : entry?.plan_week
        ? fromDateKey(entry.plan_week).getTime()
        : Infinity;
  };
  const byNext = (a: Item, b: Item) =>
    at(a) === at(b) ? a.series.title.localeCompare(b.series.title) : at(a) - at(b);
  const running = items.filter((item) => !item.status.ended).sort(byNext);
  const groups: { key: GroupKey; title: string; list: Item[] }[] = [
    {
      key: "tasks",
      title: "Tasks",
      list: running.filter((item) => item.series.type === "task"),
    },
    {
      key: "events",
      title: "Events",
      list: running.filter((item) => item.series.type === "event"),
    },
    {
      key: "ended",
      title: "Ended",
      list: items
        .filter((item) => item.status.ended)
        .sort((a, b) => (a.series.end_date! < b.series.end_date! ? 1 : -1)),
    },
  ];

  function actionsFor({ series, status }: Item): RowAction[] {
    const { due } = status;
    const list: RowAction[] = [];
    if (status.ended) {
      list.push({
        key: "resume",
        icon: RotateCcw,
        label: "Repeat again",
        hint: "Repeat again, from today on",
        run: () => recurring.resume(series),
      });
    } else if (due?.status === "active") {
      list.push({
        key: "skip",
        icon: SkipForward,
        label: "Skip this time",
        run: () => recurring.skip(due),
      });
    }
    list.push(
      {
        key: "edit",
        icon: Pencil,
        label: "Edit",
        run: () => recurring.open({ kind: "edit", series }),
        menuOnly: true,
      },
      {
        key: "delete",
        icon: Trash2,
        label: status.ended ? "Delete" : "Stop or delete",
        run: () => recurring.askDelete(series),
        destructive: true,
      },
    );
    return list;
  }

  function row(item: Item) {
    const { series, status } = item;
    const { due } = status;
    const pending = series.id.startsWith("temp-");
    const shown = shownOf(item);
    return (
      <Row
        key={series.id}
        entry={series}
        detail={ruleLabel(series)}
        project={series.category_id ? categoryById.get(series.category_id) : undefined}
        label={
          status.ended
            ? `Until ${formatDMY(fromDateKey(series.end_date!))}`
            : shown
              ? whenLabel(shown, now)
              : undefined
        }
        late={status.late}
        pending={pending}
        mode="hover"
        actions={actionsFor(item)}
        onOpen={() => {
          if (!pending) recurring.open({ kind: "edit", series });
        }}
        onMenu={() => setMenuId(series.id)}
        leading={
          due ? (
            <CheckButton
              entry={series}
              checked={due.status === "done"}
              disabled={pending}
              onClick={() => recurring.toggle(due)}
            />
          ) : (
            <TypeGlyph entry={series} />
          )
        }
      />
    );
  }

  return (
    <>
      {groups.map(
        ({ key, title, list }) =>
          list.length > 0 && (
            <Section
              key={key}
              title={title}
              count={list.length}
              collapsed={folded.has(key)}
              onToggle={() =>
                setFolded((prev) => {
                  const next = new Set(prev);
                  if (next.has(key)) next.delete(key);
                  else next.add(key);
                  return next;
                })
              }
              className="mt-6"
            >
              <ul className="card list-group overflow-hidden" aria-label={title}>
                {list.map(row)}
              </ul>
            </Section>
          ),
      )}
      {menuItem && (
        <ActionSheet
          entry={menuItem.series}
          actions={actionsFor(menuItem)}
          onClose={() => setMenuId(null)}
        />
      )}
    </>
  );
}
