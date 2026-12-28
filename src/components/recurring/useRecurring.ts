"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import {
  createRecurrence,
  resetOccurrence,
  saveOccurrence,
  setRecurrenceDeleted,
  setRecurrenceEnd,
  updateRecurrence,
  type RecurrenceInput,
} from "@/app/actions";
import type { ToastAction } from "@/components/Toast";
import { toDateKey } from "@/lib/dates";
import {
  endedYesterday,
  hasBegun,
  putOccurrence,
  revertOccurrence,
  reviseSeries,
} from "@/lib/recurrence";
import type { Entry, Recurrence } from "@/lib/types";

/** The one dialog about recurring things that is open (see RecurringDialogs). */
export type RecurringDialog =
  | { kind: "create"; categoryId: string | null }
  | { kind: "edit"; series: Recurrence }
  | { kind: "delete"; series: Recurrence }
  | { kind: "occurrence"; entry: Entry }
  | { kind: "move"; entry: Entry };

export type Recurring = ReturnType<typeof useRecurring>;

/**
 * The recurring series of a page and everything that can be done to them —
 * shared by the planner, where they are managed, and the calendar, where their
 * occurrences show. Like every change in the app it shows at once, and a
 * failure puts back what was there.
 */
export function useRecurring({
  initial,
  entries,
  setEntries,
  showToast,
  showReward,
}: {
  initial: Recurrence[];
  /** The page's entries: occurrences that differ from their rule live there. */
  entries: Entry[];
  setEntries: React.Dispatch<React.SetStateAction<Entry[]>>;
  showToast: (text: string, action?: ToastAction) => void;
  showReward: (picks: number) => void;
}) {
  const router = useRouter();
  const [series, setSeries] = useState(initial);
  const [dialog, setDialog] = useState<RecurringDialog | null>(null);

  // Re-adopt server state whenever a fresh payload arrives (router.refresh).
  const [synced, setSynced] = useState(initial);
  if (synced !== initial) {
    setSynced(initial);
    setSeries(initial);
  }

  // ----- single occurrences -----

  /** Change one occurrence — done, open, moved, skipped — and only that one. */
  function change(
    occurrence: Entry,
    patch: Partial<Entry>,
    message: string,
    undoable = true,
  ) {
    const before = entries;
    const stored = before.find(
      (e) =>
        e.recurrence_id === occurrence.recurrence_id &&
        e.occurrence_date === occurrence.occurrence_date,
    );
    const next = { ...occurrence, ...patch };
    const putBack = () =>
      setEntries((list) => revertOccurrence(list, before, occurrence));

    setEntries((list) => putOccurrence(list, next));
    const saved = saveOccurrence(next)
      .then(({ picksAwarded }) => {
        router.refresh();
        if (picksAwarded > 0) showReward(picksAwarded);
        return true;
      })
      .catch(() => {
        putBack();
        showToast("Could not update the entry.");
        return false;
      });
    const undo = () => {
      putBack();
      // Wait for the change to land first, or the two would cross.
      saved
        .then(async (ok) => {
          if (!ok) return;
          if (stored) await saveOccurrence(stored);
          else await resetOccurrence(occurrence.recurrence_id!, occurrence.occurrence_date!);
        })
        .then(() => router.refresh())
        .catch(() => {
          setEntries((list) => putOccurrence(list, next));
          showToast("Could not undo that.");
        });
    };
    showToast(message, undoable ? { label: "Undo", run: undo } : undefined);
  }

  /** Tick a task's occurrence off, or open it again. */
  function toggle(occurrence: Entry) {
    if (occurrence.status === "done") {
      change(occurrence, { status: "active" }, "Reopened", false);
    } else {
      change(occurrence, { status: "done" }, "Marked done");
    }
  }

  function move(occurrence: Entry, start: Date, end: Date, allDay: boolean) {
    change(
      occurrence,
      {
        start_at: start.toISOString(),
        end_at: end.toISOString(),
        all_day: allDay,
        plan_week: null,
      },
      "Moved — only this one",
    );
  }

  function skip(occurrence: Entry) {
    change(occurrence, { status: "cancelled" }, "Skipped — only this one");
  }

  /** Take a moved occurrence back to where its rule puts it. */
  function reset(occurrence: Entry) {
    const before = entries;
    setEntries((list) => revertOccurrence(list, [], occurrence));
    resetOccurrence(occurrence.recurrence_id!, occurrence.occurrence_date!)
      .then(() => router.refresh())
      .catch(() => {
        setEntries((list) => revertOccurrence(list, before, occurrence));
        showToast("Could not update the entry.");
      });
  }

  // ----- series -----

  const replace = (next: Recurrence) =>
    setSeries((list) => list.map((s) => (s.id === next.id ? next : s)));

  function create(type: Recurrence["type"], input: RecurrenceInput) {
    const temp: Recurrence = {
      ...input,
      id: `temp-${Date.now()}`,
      type,
      rule_from: null,
      history: [],
      created_at: new Date().toISOString(),
    };
    setSeries((list) => [...list, temp]);
    createRecurrence(type, input)
      .then((created) => {
        setSeries((list) => list.map((s) => (s.id === temp.id ? created : s)));
        router.refresh();
      })
      .catch(() => {
        setSeries((list) => list.filter((s) => s.id !== temp.id));
        showToast(`Could not create the recurring ${type}.`);
      });
  }

  function update(current: Recurrence, input: RecurrenceInput) {
    const today = toDateKey(new Date());
    const { resetFrom, ...revision } = reviseSeries(current, input, today);
    const before = entries;
    replace({ ...current, ...input, ...revision });
    // The same the server does: open occurrences follow the series.
    const own = (e: Entry) => e.recurrence_id === current.id;
    setEntries((list) =>
      list
        .filter(
          (e) =>
            !own(e) ||
            e.status === "done" ||
            resetFrom === null ||
            e.occurrence_date! < resetFrom,
        )
        .map((e) =>
          own(e) && e.status === "active"
            ? {
                ...e,
                title: input.title,
                category_id: input.category_id,
                description: input.description,
              }
            : e,
        ),
    );
    updateRecurrence(current.id, input, today)
      .then(() => router.refresh())
      .catch(() => {
        replace(current);
        setEntries(before);
        showToast("Could not save the series.");
      });
  }

  /** Stop a series: nothing from today on, what is behind stays. */
  function stop(current: Recurrence) {
    const setEnd = (from: Recurrence, end: string | null) => {
      const next = { ...from, end_date: end };
      replace(next);
      return setRecurrenceEnd(from.id, end)
        .then(() => router.refresh())
        .catch(() => {
          replace(from);
          showToast("Could not update the series.");
        });
    };
    const end = endedYesterday(current, new Date());
    const stopped = setEnd(current, end);
    showToast("Stopped repeating", {
      label: "Undo",
      run: () =>
        void stopped.then(() =>
          setEnd({ ...current, end_date: end }, current.end_date),
        ),
    });
  }

  /** Pick an ended series up again, from today on. */
  function resume(current: Recurrence) {
    update(current, { ...current, end_date: null });
    showToast("Repeats again from today");
  }

  function remove(current: Recurrence) {
    const putBack = () =>
      setSeries((list) =>
        list.some((s) => s.id === current.id)
          ? list
          : [...list, current].sort((a, b) => (a.created_at < b.created_at ? -1 : 1)),
      );
    const takeOut = () => setSeries((list) => list.filter((s) => s.id !== current.id));
    takeOut();
    const deleted = setRecurrenceDeleted(current.id, true)
      .then(() => router.refresh())
      .catch(() => {
        putBack();
        showToast("Could not delete the series.");
      });
    showToast("Series deleted", {
      label: "Undo",
      run: () => {
        putBack();
        deleted
          .then(() => setRecurrenceDeleted(current.id, false))
          .then(() => router.refresh())
          .catch(() => {
            takeOut();
            showToast("Could not restore the series.");
          });
      },
    });
  }

  /**
   * Delete, asked for on a row or in the dialog. A series with a past would
   * take that along, so there it is a question: stop it, or remove it all.
   */
  function askDelete(current: Recurrence) {
    if (hasBegun(current, new Date())) {
      setDialog({ kind: "delete", series: current });
    } else {
      setDialog(null);
      remove(current);
    }
  }

  return {
    series,
    dialog,
    open: setDialog,
    close: () => setDialog(null),
    toggle,
    move,
    skip,
    reset,
    create,
    update,
    stop,
    resume,
    remove,
    askDelete,
  };
}
