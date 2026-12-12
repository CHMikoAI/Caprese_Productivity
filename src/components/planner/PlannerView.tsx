"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Archive,
  Ban,
  CalendarClock,
  CalendarDays,
  CalendarRange,
  Check,
  ChevronRight,
  ChevronsRight,
  CircleAlert,
  Ellipsis,
  FolderCog,
  Hourglass,
  Inbox,
  ListFilter,
  Plus,
  RotateCcw,
  Search,
  Trash2,
  Trophy,
  X,
  type LucideIcon,
} from "lucide-react";
import {
  createEntry,
  deleteEntry,
  postponeEntry,
  restoreEntry,
  setEntryStatus,
  updateEntry,
} from "@/app/actions";
import EntryModal, {
  type EntryFormResult,
} from "@/components/calendar/EntryModal";
import {
  createInitial,
  editInitial,
} from "@/components/calendar/entryModalInitial";
import PageHeader from "@/components/PageHeader";
import PlanModal from "@/components/planner/PlanModal";
import ProjectsModal from "@/components/tasks/ProjectsModal";
import RewardToast, { useRewardToast } from "@/components/RewardToast";
import Section from "@/components/Section";
import Sheet from "@/components/Sheet";
import Switch from "@/components/Switch";
import Toast, { useToast } from "@/components/Toast";
import {
  addDays,
  formatTime,
  fromDateKey,
  isoWeek,
  isSameDay,
  nextHalfHour,
  startOfDay,
  startOfWeek,
  toDateKey,
  WEEKDAYS_SHORT,
  weekRangeLabel,
} from "@/lib/dates";
import { ENTRY_TYPE_ICON } from "@/lib/entryIcons";
import { isResolved, phaseOf, STATUS_LABEL } from "@/lib/entryStatus";
import { scrollAppToTop } from "@/lib/scroll";
import { useShortcuts } from "@/lib/useShortcuts";
import { type Category, type Entry, type EntryStatus } from "@/lib/types";

type ModalState = { mode: "create" } | { mode: "edit"; entry: Entry };
type TypeFilter = "all" | "task" | "todo" | "goal";

const TYPE_FILTERS: { key: TypeFilter; label: string }[] = [
  { key: "all", label: "All" },
  { key: "task", label: "Tasks" },
  { key: "todo", label: "To-dos" },
  { key: "goal", label: "Goals" },
];

/**
 * The planner is one list that runs by time: what is late, this week, next
 * week, later, what has no date yet — and, folded away, what is finished.
 */
type SectionKey = "overdue" | "week" | "next" | "later" | "nodate" | "archive";

/** Top to bottom, as the list runs — and as the sidebar lists it. */
const SECTION_ORDER: SectionKey[] = ["overdue", "week", "next", "later", "nodate", "archive"];
const SECTION_ICON: Record<SectionKey, LucideIcon> = {
  overdue: CircleAlert,
  week: CalendarDays,
  next: CalendarRange,
  later: Hourglass,
  nodate: Inbox,
  archive: Archive,
};
const sectionId = (key: SectionKey) => `planner-${key}`;
const SECTION_LABEL: Record<SectionKey, string> = {
  overdue: "Overdue",
  week: "This week",
  next: "Next week",
  later: "Later",
  nodate: "No date",
  archive: "Archive",
};

/** What an entry without a project is drawn in — the same grey as on the calendar. */
const NO_PROJECT_COLOR = "#6B7280";

const SECTIONS_STORAGE_KEY = "caprese_planner_sections_v1";
/** Folded until opened; after that every section stays the way it was left. */
const DEFAULT_COLLAPSED: SectionKey[] = ["archive"];
/** The archive lists this many before it offers the rest. */
const ARCHIVE_PREVIEW = 20;
const DAY_MS = 86_400_000;

/** What the toast says once an entry has been resolved (or brought back). */
const STATUS_TOAST: Record<EntryStatus, string> = {
  active: "Reopened",
  done: "Marked done",
  cancelled: "Cancelled",
  achieved: "Goal achieved",
  missed: "Marked not achieved",
};

/** One line of the list: the entry, where it sorts, and when it is due. */
type Item = {
  entry: Entry;
  /** Sort position in ms: its time when dated, its creation otherwise. */
  at: number;
  /** Has a day (or, in Later, a week) — sorts ahead of the anytime items. */
  timed: boolean;
  /** "Today 21:00", "Thu", "KW 52" — nothing for anytime-this-week. */
  label?: string;
};

type Groups = Record<Exclude<SectionKey, "archive">, Item[]> & {
  archive: Entry[];
};

/** "KW 52" for a week key (its Monday, yyyy-mm-dd). */
function kwLabel(key: string): string {
  return `KW ${isoWeek(fromDateKey(key))}`;
}

/**
 * A day as short as it can be without getting ambiguous: "Today", "Tomorrow",
 * a weekday up to the end of next week, then "Tue 22.12." (with the year once
 * it is another one). Past days always carry their date.
 */
function dayLabel(d: Date, today: Date, laterStart: Date): string {
  const diff = Math.round((startOfDay(d).getTime() - today.getTime()) / DAY_MS);
  if (diff === 0) return "Today";
  if (diff === 1) return "Tomorrow";
  if (diff === -1) return "Yesterday";
  const weekday = WEEKDAYS_SHORT[(d.getDay() + 6) % 7];
  if (diff > 0 && d.getTime() < laterStart.getTime()) return weekday;
  if (d.getFullYear() !== today.getFullYear()) {
    return `${d.getDate()}.${d.getMonth() + 1}.${d.getFullYear()}`;
  }
  return `${weekday} ${d.getDate()}.${d.getMonth() + 1}.`;
}

/** When a dated entry is due — or how long it still runs once it has begun. */
function whenLabel(entry: Entry, now: Date, day: (d: Date) => string): string {
  const start = new Date(entry.start_at!);
  const end = entry.end_at ? new Date(entry.end_at) : start;
  if (entry.all_day) {
    if (start.getTime() > now.getTime()) return day(start);
    const lastDay = new Date(end.getTime() - 1);
    return isSameDay(lastDay, now) ? "Today" : `Until ${day(lastDay)}`;
  }
  if (start.getTime() > now.getTime()) return `${day(start)} ${formatTime(start)}`;
  return isSameDay(end, now) ? `Until ${formatTime(end)}` : `Until ${day(end)}`;
}

/**
 * Sort what is shown into the sections. Dated entries go to the week their
 * moment falls in (one that has begun counts as now); entries planned for a
 * week sit in that week without a day; whatever has neither waits under No
 * date. Late is late, whatever the kind: a task whose time has passed, a week
 * that is over, a to-do past its (old-style) deadline.
 */
function groupEntries(
  entries: Entry[],
  now: Date,
  show: (entry: Entry) => boolean,
  withEvents: boolean,
): Groups {
  const nowMs = now.getTime();
  const today = startOfDay(now);
  const weekStart = startOfWeek(now);
  const nextStart = addDays(weekStart, 7);
  const laterStart = addDays(weekStart, 14);
  const thisKey = toDateKey(weekStart);
  const nextKey = toDateKey(nextStart);
  const day = (d: Date) => dayLabel(d, today, laterStart);
  const g: Groups = {
    overdue: [],
    week: [],
    next: [],
    later: [],
    nodate: [],
    archive: [],
  };
  const created = (entry: Entry) => new Date(entry.created_at).getTime();

  const dated = (entry: Entry, at: number, label: string) => {
    const bucket =
      at < nextStart.getTime() ? g.week : at < laterStart.getTime() ? g.next : g.later;
    bucket.push({ entry, at, timed: true, label });
  };
  const weekly = (entry: Entry, key: string) => {
    if (key === thisKey) g.week.push({ entry, at: created(entry), timed: false });
    else if (key === nextKey) g.next.push({ entry, at: created(entry), timed: false });
    else {
      g.later.push({
        entry,
        at: fromDateKey(key).getTime(),
        timed: true,
        label: kwLabel(key),
      });
    }
  };

  for (const entry of entries) {
    if (!show(entry)) continue;

    if (entry.type === "event") {
      if (!withEvents || !entry.start_at) continue;
      if (phaseOf(entry, now) !== "event-upcoming") continue;
      const start = new Date(entry.start_at).getTime();
      dated(entry, Math.max(start, nowMs), whenLabel(entry, now, day));
      continue;
    }

    if (isResolved(entry.status)) {
      g.archive.push(entry);
      continue;
    }

    if (entry.type === "todo") {
      const deadline = entry.end_at ? new Date(new Date(entry.end_at).getTime() - 1) : null;
      const weekOver = entry.plan_week != null && entry.plan_week < thisKey;
      if (weekOver) {
        g.overdue.push({
          entry,
          at: fromDateKey(entry.plan_week!).getTime(),
          timed: true,
          label: kwLabel(entry.plan_week!),
        });
      } else if (deadline && deadline.getTime() < nowMs) {
        g.overdue.push({ entry, at: deadline.getTime(), timed: true, label: day(deadline) });
      } else if (entry.plan_week) {
        weekly(entry, entry.plan_week);
      } else if (deadline) {
        dated(entry, deadline.getTime(), `Due ${day(deadline)}`);
      } else {
        g.nodate.push({ entry, at: created(entry), timed: false });
      }
      continue;
    }

    // Tasks and goals.
    const phase = phaseOf(entry, now);
    if (phase === "open") {
      if (entry.start_at) {
        const start = new Date(entry.start_at);
        // A multi-day entry is late from its last day, not its first.
        const due =
          entry.all_day && entry.end_at
            ? new Date(new Date(entry.end_at).getTime() - 1)
            : start;
        g.overdue.push({
          entry,
          at: start.getTime(),
          timed: true,
          label:
            isSameDay(due, now) && !entry.all_day
              ? `Today ${formatTime(start)}`
              : day(due),
        });
      } else if (entry.plan_week) {
        g.overdue.push({
          entry,
          at: fromDateKey(entry.plan_week).getTime(),
          timed: true,
          label: kwLabel(entry.plan_week),
        });
      }
    } else if (phase === "unplanned") {
      g.nodate.push({ entry, at: created(entry), timed: false });
    } else if (entry.start_at) {
      const start = new Date(entry.start_at).getTime();
      dated(entry, Math.max(start, nowMs), whenLabel(entry, now, day));
    } else if (entry.plan_week) {
      weekly(entry, entry.plan_week);
    }
  }

  // Dated first, in time order; then the anytime items in the order they
  // were added, so a new one lands right above the row it was typed into.
  const byTime = (a: Item, b: Item) =>
    a.timed !== b.timed ? (a.timed ? -1 : 1) : a.at - b.at;
  g.overdue.sort((a, b) => a.at - b.at);
  g.week.sort(byTime);
  g.next.sort(byTime);
  g.later.sort(byTime);
  g.nodate.sort((a, b) => a.at - b.at);
  g.archive.sort((a, b) => (a.created_at < b.created_at ? 1 : -1));
  return g;
}

/** An action on a row: an icon on desktop, a line in the ⋯ menu on a phone. */
type RowAction = {
  key: string;
  icon: LucideIcon;
  label: string;
  /** The tooltip, when the label alone says too little. */
  hint?: string;
  run: () => void;
  /** Only in the ⋯ menu — never an icon on the row (Delete). */
  menuOnly?: boolean;
  destructive?: boolean;
};

/** A line of the sidebar's overview: a section, how much is in it. */
type NavItem = {
  key: SectionKey;
  label: string;
  icon: LucideIcon;
  count: number;
  /** Overdue: its count is the one red number. */
  late?: boolean;
  /** Not on the page right now (empty, or hidden by a search). */
  disabled?: boolean;
};

let tempSeq = 0;
/** An id for an entry that is still on its way to the server. */
function tempId(): string {
  tempSeq += 1;
  return `temp-${Date.now()}-${tempSeq}`;
}

function readCollapsed(): Set<SectionKey> {
  try {
    const stored = localStorage.getItem(SECTIONS_STORAGE_KEY);
    if (stored) return new Set(JSON.parse(stored) as SectionKey[]);
  } catch {
    /* storage unavailable or unreadable — start from the default */
  }
  return new Set(DEFAULT_COLLAPSED);
}

export default function PlannerView({
  initialEntries,
  initialCategories,
  archivedPartnerGoals = 0,
  archivedJournalEntries = 0,
}: {
  initialEntries: Entry[];
  initialCategories: Category[];
  /** Goals on the archived Partner track — the archive links to them. */
  archivedPartnerGoals?: number;
  /** Entries of the archived Journal — linked from the archive as well. */
  archivedJournalEntries?: number;
}) {
  const router = useRouter();
  const { message: toast, show: showToast, dismiss: dismissToast } = useToast();
  const { reward, showReward } = useRewardToast();

  const [entries, setEntries] = useState(initialEntries);
  const [categories, setCategories] = useState(initialCategories);
  const [modal, setModal] = useState<ModalState | null>(null);
  const [planEntry, setPlanEntry] = useState<Entry | null>(null);
  const [menu, setMenu] = useState<{ entry: Entry; section: SectionKey } | null>(null);
  const [filterOpen, setFilterOpen] = useState(false);
  const [projectsOpen, setProjectsOpen] = useState(false);
  const [archiveAll, setArchiveAll] = useState(false);
  const [now, setNow] = useState(() => new Date());

  const [typeFilter, setTypeFilter] = useState<TypeFilter>("all");
  const [projectFilter, setProjectFilter] = useState<string>("all");
  const [showEvents, setShowEvents] = useState(false);
  const [search, setSearch] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);

  // The page only renders in the browser (see ClientOnly on the page), so
  // the stored state can be read straight away.
  const [collapsed, setCollapsed] = useState<Set<SectionKey>>(readCollapsed);
  useEffect(() => {
    try {
      localStorage.setItem(SECTIONS_STORAGE_KEY, JSON.stringify([...collapsed]));
    } catch {
      /* not remembered, then */
    }
  }, [collapsed]);
  const toggleSection = (key: SectionKey) =>
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });

  const weekAddRef = useRef<HTMLInputElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  function openSearch() {
    setSearchOpen(true);
    scrollAppToTop();
    // Focus also when the field is already there (autoFocus only fires on mount).
    requestAnimationFrame(() => searchRef.current?.focus());
  }

  useShortcuts({
    n: () => setModal({ mode: "create" }),
    q: () => {
      // A to-do for this week: make sure its row is there and open, then
      // focus it on the next frame (it may have just mounted).
      if (typeFilter === "task" || typeFilter === "goal") setTypeFilter("all");
      setSearch("");
      setSearchOpen(false);
      setCollapsed((prev) => {
        if (!prev.has("week")) return prev;
        const next = new Set(prev);
        next.delete("week");
        return next;
      });
      requestAnimationFrame(() => weekAddRef.current?.focus());
    },
    "/": openSearch,
  });

  // Re-adopt server state whenever a fresh payload arrives (router.refresh).
  const [syncedEntries, setSyncedEntries] = useState(initialEntries);
  if (syncedEntries !== initialEntries) {
    setSyncedEntries(initialEntries);
    setEntries(initialEntries);
  }
  const [syncedCategories, setSyncedCategories] = useState(initialCategories);
  if (syncedCategories !== initialCategories) {
    setSyncedCategories(initialCategories);
    setCategories(initialCategories);
  }

  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 60_000);
    return () => clearInterval(t);
  }, []);

  const categoryById = useMemo(
    () => new Map(categories.map((c) => [c.id, c])),
    [categories],
  );
  // A project filter outlives nothing: once the project is gone, so is it.
  const activeProject =
    projectFilter === "all" ? undefined : categoryById.get(projectFilter);
  const query = search.trim().toLowerCase();

  const groups = useMemo(() => {
    const show = (e: Entry) => {
      if (query && !e.title.toLowerCase().includes(query)) return false;
      if (activeProject && e.category_id !== activeProject.id) return false;
      if (e.type === "event") return typeFilter === "all";
      return typeFilter === "all" || e.type === typeFilter;
    };
    return groupEntries(entries, now, show, showEvents && typeFilter === "all");
  }, [entries, now, query, activeProject, typeFilter, showEvents]);

  const weekStart = startOfWeek(now);
  const nextStart = addDays(weekStart, 7);
  const thisKey = toDateKey(weekStart);
  const nextKey = toDateKey(nextStart);
  const thisKw = isoWeek(weekStart);
  const nextKw = isoWeek(nextStart);

  // Open items per project for the sidebar: the kind filter counts, search not.
  const projectCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const e of entries) {
      if (e.type === "event" || isResolved(e.status) || !e.category_id) continue;
      if (typeFilter !== "all" && e.type !== typeFilter) continue;
      counts.set(e.category_id, (counts.get(e.category_id) ?? 0) + 1);
    }
    return counts;
  }, [entries, typeFilter]);

  // The section at the top of the list, so the sidebar can mark where you are.
  // A jump from the sidebar keeps its section marked until you scroll (or
  // filter) yourself: the last sections can't always reach the top, the list
  // ends first, and the mark would land on the one above.
  const [activeSection, setActiveSection] = useState<SectionKey | null>(null);
  const jumpedTo = useRef<SectionKey | null>(null);
  useEffect(() => {
    jumpedTo.current = null;
  }, [query, typeFilter, projectFilter, showEvents]);
  useEffect(() => {
    const main = document.querySelector("main");
    if (!main) return;
    let frame = 0;
    const update = () => {
      frame = 0;
      if (jumpedTo.current) {
        setActiveSection(jumpedTo.current);
        return;
      }
      const line = main.getBoundingClientRect().top + 96;
      let current: SectionKey | null = null;
      for (const key of SECTION_ORDER) {
        const el = document.getElementById(sectionId(key));
        if (!el) continue;
        if (el.getBoundingClientRect().top <= line || current === null) current = key;
        else break;
      }
      setActiveSection(current);
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(update);
    };
    // Scrolling of your own (wheel, touch, keys, the scrollbar — a press on
    // the scroller itself) hands the mark back to the scroll position.
    const release = () => {
      if (!jumpedTo.current) return;
      jumpedTo.current = null;
      schedule();
    };
    const onPointerDown = (e: PointerEvent) => {
      if (e.target === main) release();
    };
    schedule();
    main.addEventListener("scroll", schedule, { passive: true });
    main.addEventListener("wheel", release, { passive: true });
    main.addEventListener("touchstart", release, { passive: true });
    main.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", release);
    return () => {
      main.removeEventListener("scroll", schedule);
      main.removeEventListener("wheel", release);
      main.removeEventListener("touchstart", release);
      main.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", release);
      if (frame) cancelAnimationFrame(frame);
    };
  }, [groups, collapsed]);

  /** Sidebar: open the section if it is folded and bring it to the top. */
  function jumpTo(key: SectionKey) {
    jumpedTo.current = key;
    setActiveSection(key);
    setCollapsed((prev) => {
      if (!prev.has(key)) return prev;
      const next = new Set(prev);
      next.delete(key);
      return next;
    });
    requestAnimationFrame(() =>
      document
        .getElementById(sectionId(key))
        ?.scrollIntoView({ behavior: "smooth", block: "start" }),
    );
  }

  // ----- mutations (optimistic; a failure puts back exactly what it changed) -----

  function patchLocal(id: string, patch: Partial<Entry>) {
    setEntries((list) => list.map((e) => (e.id === id ? { ...e, ...patch } : e)));
  }

  /**
   * Resolve an entry (done / cancelled / achieved / missed) or reopen it. One
   * tap is all it takes, so a resolution always comes with an Undo.
   */
  function resolve(entry: Entry, status: EntryStatus) {
    const previous = entry.status;
    patchLocal(entry.id, { status });
    setEntryStatus(entry.id, status)
      .then(({ picksAwarded }) => {
        router.refresh();
        if (picksAwarded > 0) showReward(picksAwarded);
      })
      .catch(() => {
        patchLocal(entry.id, { status: previous });
        showToast("Could not update the entry.");
      });
    showToast(
      STATUS_TOAST[status],
      status === "active"
        ? undefined
        : { label: "Undo", run: () => resolve({ ...entry, status }, "active") },
    );
  }

  /** Plan dialog result: a slot (or whole days). Also revives overdue items. */
  function schedule(entry: Entry, start: Date, end: Date, allDay: boolean) {
    const before = {
      start_at: entry.start_at,
      end_at: entry.end_at,
      all_day: entry.all_day,
      status: entry.status,
      plan_week: entry.plan_week ?? null,
    };
    // A date replaces a week the task may have been planned for.
    patchLocal(entry.id, {
      start_at: start.toISOString(),
      end_at: end.toISOString(),
      all_day: allDay,
      status: "active",
      plan_week: null,
    });
    setPlanEntry(null);
    postponeEntry(entry.id, start.toISOString(), end.toISOString(), allDay)
      .then(() => router.refresh())
      .catch(() => {
        patchLocal(entry.id, before);
        showToast("Could not plan the entry.");
      });
  }

  /** Plan dialog result: no date and no week — it waits under No date. */
  function unschedule(entry: Entry) {
    const before = {
      start_at: entry.start_at,
      end_at: entry.end_at,
      all_day: entry.all_day,
      status: entry.status,
      plan_week: entry.plan_week ?? null,
    };
    const patch = {
      start_at: null,
      end_at: null,
      all_day: false,
      status: "active" as const,
      plan_week: null,
    };
    patchLocal(entry.id, patch);
    setPlanEntry(null);
    updateEntry(entry.id, patch)
      .then(() => router.refresh())
      .catch(() => {
        patchLocal(entry.id, before);
        showToast("Could not move the entry.");
      });
  }

  /**
   * Put a to-do on a week's plan. A deadline it carried from before weeks
   * existed goes once it has passed — the week takes over from it.
   */
  function moveTodo(entry: Entry, week: string) {
    const lapsed =
      entry.end_at != null && new Date(entry.end_at).getTime() <= now.getTime();
    const before = {
      plan_week: entry.plan_week ?? null,
      ...(lapsed ? { end_at: entry.end_at } : {}),
    };
    const patch = { plan_week: week, ...(lapsed ? { end_at: null } : {}) };
    patchLocal(entry.id, patch);
    const moved = updateEntry(entry.id, patch)
      .then(() => {
        router.refresh();
        return true;
      })
      .catch(() => {
        patchLocal(entry.id, before);
        showToast("Could not move the to-do.");
        return false;
      });
    showToast(week === thisKey ? "Moved to this week" : `Moved to ${kwLabel(week)}`, {
      label: "Undo",
      run: () => {
        patchLocal(entry.id, before);
        // Wait for the move to land first, or the two would cross.
        moved
          .then((ok) => (ok ? updateEntry(entry.id, before) : undefined))
          .then(() => router.refresh())
          .catch(() => {
            patchLocal(entry.id, patch);
            showToast("Could not move the to-do back.");
          });
      },
    });
  }

  /** Delete an entry. It is gone for good on the server, so offer the way back. */
  function remove(entry: Entry) {
    setEntries((list) => list.filter((e) => e.id !== entry.id));
    const deleted = deleteEntry(entry.id)
      .then(() => router.refresh())
      .catch(() => {
        setEntries((list) =>
          list.some((e) => e.id === entry.id) ? list : [entry, ...list],
        );
        showToast("Could not delete the entry.");
      });
    showToast("Entry deleted", {
      label: "Undo",
      run: () => {
        setEntries((list) =>
          list.some((e) => e.id === entry.id) ? list : [entry, ...list],
        );
        // Wait for the delete to land first, or the two would cross.
        deleted
          .then(() => restoreEntry(entry))
          .then(() => router.refresh())
          .catch(() => {
            setEntries((list) => list.filter((e) => e.id !== entry.id));
            showToast("Could not restore the entry.");
          });
      },
    });
  }

  /**
   * The add row at the end of a section: a to-do for that week (or for no
   * week), in the project being looked at. It shows at once; a failure takes
   * it back out and says so.
   */
  async function addTodo(title: string, week: string | null): Promise<boolean> {
    const id = tempId();
    const categoryId = activeProject?.id ?? null;
    const optimistic: Entry = {
      id,
      type: "todo",
      title,
      category_id: categoryId,
      start_at: null,
      end_at: null,
      all_day: true,
      description: null,
      status: "active",
      plan_week: week,
      created_at: new Date().toISOString(),
    };
    setEntries((list) => [optimistic, ...list]);
    try {
      const created = await createEntry({
        type: "todo",
        title,
        categoryId,
        startAt: null,
        endAt: null,
        allDay: true,
        description: null,
        planWeek: week,
      });
      setEntries((list) => list.map((e) => (e.id === id ? created : e)));
      router.refresh();
      return true;
    } catch {
      setEntries((list) => list.filter((e) => e.id !== id));
      showToast("Could not add the to-do.");
      return false;
    }
  }

  function onModalSave(result: EntryFormResult) {
    if (!modal) return;
    const current = modal;
    setModal(null);
    if (current.mode === "create") {
      const id = tempId();
      const optimistic: Entry = {
        id,
        type: result.type,
        title: result.title,
        category_id: result.categoryId,
        start_at: result.startAt,
        end_at: result.endAt,
        all_day: result.allDay,
        description: result.description,
        status: "active",
        plan_week: result.planWeek,
        created_at: new Date().toISOString(),
      };
      setEntries((list) => [optimistic, ...list]);
      createEntry({
        type: result.type,
        title: result.title,
        categoryId: result.categoryId,
        startAt: result.startAt,
        endAt: result.endAt,
        allDay: result.allDay,
        description: result.description,
        planWeek: result.planWeek,
      })
        .then((created) => {
          setEntries((list) => list.map((e) => (e.id === id ? created : e)));
          router.refresh();
        })
        .catch(() => {
          setEntries((list) => list.filter((e) => e.id !== id));
          showToast("Could not create the entry.");
        });
    } else {
      const entry = current.entry;
      const patch = {
        type: result.type,
        title: result.title,
        category_id: result.categoryId,
        start_at: result.startAt,
        end_at: result.endAt,
        all_day: result.allDay,
        description: result.description,
        plan_week: result.planWeek,
      };
      patchLocal(entry.id, patch);
      updateEntry(entry.id, patch)
        .then(() => router.refresh())
        .catch(() => {
          patchLocal(entry.id, {
            type: entry.type,
            title: entry.title,
            category_id: entry.category_id,
            start_at: entry.start_at,
            end_at: entry.end_at,
            all_day: entry.all_day,
            description: entry.description,
            plan_week: entry.plan_week ?? null,
          });
          showToast("Could not save the entry.");
        });
    }
  }

  // ----- rows -----

  /**
   * What can be done to an entry where it stands. The first ones are icons
   * on the row (on desktop, under the pointer); Delete lives in the ⋯ menu
   * and the entry dialog only.
   */
  function actionsFor(entry: Entry, section: SectionKey): RowAction[] {
    const del: RowAction = {
      key: "delete",
      icon: Trash2,
      label: "Delete",
      run: () => remove(entry),
      destructive: true,
    };
    if (section === "archive") {
      return [
        { key: "reopen", icon: RotateCcw, label: "Reopen", run: () => resolve(entry, "active") },
        del,
      ];
    }
    if (entry.type === "event") return [del];

    const list: RowAction[] = [];
    if (entry.type === "todo") {
      const toThisWeek: RowAction = {
        key: "this-week",
        icon: CalendarClock,
        label: `Move to this week · KW ${thisKw}`,
        run: () => moveTodo(entry, thisKey),
      };
      const toNextWeek: RowAction = {
        key: "next-week",
        icon: ChevronsRight,
        label: `Move to next week · KW ${nextKw}`,
        hint: `Not this week — move to KW ${nextKw}`,
        run: () => moveTodo(entry, nextKey),
      };
      if (section === "week") list.push(toNextWeek);
      else list.push(toThisWeek);
      if (section === "later" || section === "nodate") {
        list.push({ ...toNextWeek, menuOnly: true });
      }
    } else {
      list.push({
        key: "plan",
        icon: CalendarClock,
        label: "Plan",
        hint: "Plan — give it a new date",
        run: () => setPlanEntry(entry),
      });
    }
    list.push(
      entry.type === "goal"
        ? { key: "cancel", icon: X, label: "Not achieved", run: () => resolve(entry, "missed") }
        : {
            key: "cancel",
            icon: Ban,
            label: "Cancel",
            hint: "Cancel — drop it",
            run: () => resolve(entry, "cancelled"),
          },
    );
    list.push({ ...del, menuOnly: true });
    return list;
  }

  function row(item: Item, section: SectionKey) {
    const { entry } = item;
    // Entries still being created have no id on the server to act on yet.
    const pending = entry.id.startsWith("temp-");
    const finished = section === "archive";
    return (
      <Row
        key={entry.id}
        entry={entry}
        project={entry.category_id ? categoryById.get(entry.category_id) : undefined}
        label={item.label}
        late={section === "overdue"}
        struck={finished}
        pending={pending}
        // Late items need a decision: their actions are always out.
        mode={section === "overdue" ? "always" : "hover"}
        actions={actionsFor(entry, section)}
        onOpen={() => setModal({ mode: "edit", entry })}
        onMenu={() => setMenu({ entry, section })}
        leading={
          finished || entry.type === "event" ? (
            <TypeGlyph entry={entry} />
          ) : (
            <CheckButton
              entry={entry}
              disabled={pending}
              onClick={() => resolve(entry, entry.type === "goal" ? "achieved" : "done")}
            />
          )
        }
      />
    );
  }

  // ----- sections -----

  const canAddTodos = !query && (typeFilter === "all" || typeFilter === "todo");
  const addPlaceholder = activeProject
    ? `Add a to-do to ${activeProject.name}`
    : "Add a to-do";

  function listSection(
    key: SectionKey,
    title: string,
    items: Item[],
    opts: {
      hint?: string;
      /** The week a new to-do goes to — `null` for none; omit for no add row. */
      addWeek?: string | null;
      addLabel?: string;
      /** Shown even when empty (unless searching): the weeks. */
      keep?: boolean;
    } = {},
  ) {
    const withAdd = opts.addWeek !== undefined && canAddTodos;
    if (items.length === 0 && !withAdd && !(opts.keep && !query)) return null;
    return (
      <Section
        key={key}
        id={sectionId(key)}
        title={title}
        count={items.length > 0 ? items.length : undefined}
        hint={opts.hint}
        collapsed={collapsed.has(key)}
        onToggle={() => toggleSection(key)}
        className="mt-6 scroll-mt-6"
      >
        <ul className="card list-group overflow-hidden" aria-label={title}>
          {items.map((item) => row(item, key))}
          {withAdd ? (
            <AddRow
              inputRef={key === "week" ? weekAddRef : undefined}
              placeholder={addPlaceholder}
              label={opts.addLabel ?? "Add a to-do"}
              onAdd={(text) => addTodo(text, opts.addWeek ?? null)}
            />
          ) : (
            items.length === 0 && (
              <li className="px-4 py-4 text-center text-sm text-neutral-500">
                Nothing planned.
              </li>
            )
          )}
        </ul>
      </Section>
    );
  }

  const filterCount =
    (typeFilter !== "all" ? 1 : 0) +
    (activeProject ? 1 : 0) +
    (showEvents && typeFilter === "all" ? 1 : 0);
  const filtering = Boolean(query) || filterCount > 0;
  const nothingShown =
    groups.overdue.length +
      groups.week.length +
      groups.next.length +
      groups.later.length +
      groups.nodate.length +
      groups.archive.length ===
    0;
  const hasArchive =
    groups.archive.length > 0 ||
    (!filtering && (archivedPartnerGoals > 0 || archivedJournalEntries > 0));
  const archiveShown = archiveAll
    ? groups.archive
    : groups.archive.slice(0, ARCHIVE_PREVIEW);

  // Which sections are on the page — the same rules `listSection` follows.
  const listShown = !(filtering && nothingShown);
  const sectionShown: Record<SectionKey, boolean> = {
    overdue: listShown && groups.overdue.length > 0,
    week: listShown && (groups.week.length > 0 || !query),
    next: listShown && (groups.next.length > 0 || !query),
    later: listShown && groups.later.length > 0,
    nodate: listShown && (groups.nodate.length > 0 || canAddTodos),
    archive: listShown && hasArchive,
  };
  const navItems: NavItem[] = SECTION_ORDER.map((key) => ({
    key,
    label: SECTION_LABEL[key],
    icon: SECTION_ICON[key],
    count: groups[key].length,
    late: key === "overdue",
    disabled: !sectionShown[key],
  }));

  function clearFilters() {
    setTypeFilter("all");
    setProjectFilter("all");
    setShowEvents(false);
    setSearch("");
    setSearchOpen(false);
  }

  const newButton = (
    <button
      onClick={() => setModal({ mode: "create" })}
      title="New entry (N)"
      className="btn-primary px-3.5 sm:py-1.5"
    >
      <Plus className="h-4 w-4" strokeWidth={2.5} />
      New
    </button>
  );

  return (
    // A phone (or a narrow window) gets one column. From `lg` on, a sidebar
    // carries the overview and the filters, and the list takes the width.
    <div className="mx-auto w-full max-w-2xl flex-1 px-4 pt-5 pb-page sm:px-6 sm:pt-6 lg:max-w-7xl">
      {/* The sidebar's column runs the list's full height, so it can stay in view. */}
      <div className="lg:grid lg:grid-cols-[14rem_minmax(0,1fr)] lg:gap-10 xl:grid-cols-[15rem_minmax(0,1fr)] xl:gap-14">
        <PlannerSidebar
          nav={navItems}
          active={activeSection}
          onJump={jumpTo}
          typeFilter={typeFilter}
          onTypeFilter={setTypeFilter}
          categories={categories}
          projectCounts={projectCounts}
          projectFilter={activeProject ? projectFilter : "all"}
          onProjectFilter={setProjectFilter}
          showEvents={showEvents}
          onShowEvents={setShowEvents}
          onManageProjects={() => setProjectsOpen(true)}
        />
        <div className="min-w-0">
          <PageHeader
            title="Planner"
            meta={
              // The Overdue section says it too; on a phone the title row only
              // has room for the actions.
              groups.overdue.length > 0 && (
                <span className="hidden sm:inline lg:hidden">{groups.overdue.length} overdue</span>
              )
            }
            actions={
              <>
                <button
                  onClick={() => (searchOpen ? setSearchOpen(false) : openSearch())}
                  className="btn-plain px-3 sm:py-1.5"
                  aria-label="Search"
                  aria-expanded={searchOpen}
                  title="Search (/)"
                >
                  <Search className="h-[18px] w-[18px] sm:h-4 sm:w-4" />
                </button>
                <button
                  onClick={() => setFilterOpen(true)}
                  className={`btn-plain px-3 sm:py-1.5 lg:hidden ${
                    filterCount > 0 ? "bg-neutral-600 text-white" : ""
                  }`}
                  aria-label={filterCount > 0 ? `Filter, ${filterCount} on` : "Filter"}
                  title="Filter"
                >
                  <ListFilter className="h-[18px] w-[18px] sm:h-4 sm:w-4" />
                  <span className="hidden sm:inline">Filter</span>
                  {filterCount > 0 && <span className="tabular-nums">{filterCount}</span>}
                </button>
                {newButton}
              </>
            }
            compactActions={newButton}
          />

          {/* search: opens on demand and gets out of the way when empty */}
          {(searchOpen || search) && (
            <div className="relative mt-3">
              <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-neutral-500" />
              <input
                ref={searchRef}
                autoFocus
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                onBlur={() => {
                  if (!search.trim()) setSearchOpen(false);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Escape") {
                    setSearch("");
                    setSearchOpen(false);
                  }
                }}
                placeholder="Search by title…"
                aria-label="Search by title"
                enterKeyHint="search"
                className="field pl-10 pr-11"
              />
              <button
                // Keep the focus in the field while clearing it.
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  setSearch("");
                  setSearchOpen(false);
                }}
                className="icon-btn absolute right-0.5 top-1/2 -translate-y-1/2"
                aria-label="Clear search"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          )}

          {/* the filters that are on, each one tap away from off */}
          {filterCount > 0 && (
            <div className="mt-3 flex flex-wrap gap-1.5 lg:hidden" aria-label="Active filters">
              {typeFilter !== "all" && (
                <FilterChip
                  label={TYPE_FILTERS.find((f) => f.key === typeFilter)?.label ?? ""}
                  onClear={() => setTypeFilter("all")}
                />
              )}
              {activeProject && (
                <FilterChip
                  label={activeProject.name}
                  onClear={() => setProjectFilter("all")}
                />
              )}
              {showEvents && typeFilter === "all" && (
                <FilterChip label="With events" onClear={() => setShowEvents(false)} />
              )}
            </div>
          )}

          {filtering && nothingShown ? (
            <div className="card mt-6 flex flex-col items-center gap-3 px-4 py-8 text-center">
              <p className="text-sm text-neutral-400">No matches.</p>
              <button onClick={clearFilters} className="btn-plain px-3.5 py-2 text-xs">
                Clear search and filters
              </button>
            </div>
          ) : (
            <>
              {listSection("overdue", "Overdue", groups.overdue, {
                hint: "Time's up — tick it off, plan it again, or cancel it.",
              })}
              {listSection("week", `This week · KW ${thisKw}`, groups.week, {
                hint: weekRangeLabel(weekStart),
                addWeek: thisKey,
                addLabel: `Add a to-do for this week (KW ${thisKw})`,
                keep: true,
              })}
              {listSection("next", `Next week · KW ${nextKw}`, groups.next, {
                hint: weekRangeLabel(nextStart),
                addWeek: nextKey,
                addLabel: `Add a to-do for next week (KW ${nextKw})`,
                keep: true,
              })}
              {listSection("later", "Later", groups.later)}
              {listSection("nodate", "No date", groups.nodate, {
                hint: "No day or week yet — plan them when you know.",
                addWeek: null,
                addLabel: "Add a to-do without a week",
              })}

              {hasArchive && (
                <Section
                  id={sectionId("archive")}
                  title="Archive"
                  count={groups.archive.length > 0 ? groups.archive.length : undefined}
                  collapsed={collapsed.has("archive")}
                  onToggle={() => toggleSection("archive")}
                  className="mt-8 scroll-mt-6"
                >
                  {groups.archive.length > 0 && (
                    <ul className="card list-group overflow-hidden" aria-label="Archive">
                      {archiveShown.map((entry) =>
                        row(
                          { entry, at: 0, timed: false, label: STATUS_LABEL[entry.status] },
                          "archive",
                        ),
                      )}
                    </ul>
                  )}
                  {groups.archive.length > archiveShown.length && (
                    <button
                      onClick={() => setArchiveAll(true)}
                      className="mt-2 min-h-11 w-full rounded-2xl text-xs font-medium text-neutral-400 transition-colors hover:text-neutral-200"
                    >
                      Show all {groups.archive.length}
                    </button>
                  )}
                  {!filtering && (archivedPartnerGoals > 0 || archivedJournalEntries > 0) && (
                    <ul className="card list-group mt-2 overflow-hidden">
                      {archivedPartnerGoals > 0 && (
                        // The Partner track left the tab bar; its record lives on here.
                        <ArchiveLink
                          href="/partner"
                          title="Partner track"
                          meta={`Archived · ${archivedPartnerGoals} weekly ${
                            archivedPartnerGoals === 1 ? "goal" : "goals"
                          } and their notes`}
                        />
                      )}
                      {archivedJournalEntries > 0 && (
                        // Focus took the Journal's tab; what was written is kept here.
                        <ArchiveLink
                          href="/journal"
                          title="Journal"
                          meta={`Archived · ${archivedJournalEntries} ${
                            archivedJournalEntries === 1 ? "entry" : "entries"
                          }`}
                        />
                      )}
                    </ul>
                  )}
                </Section>
              )}
            </>
          )}
        </div>
      </div>

      {modal && (
        <EntryModal
          mode={modal.mode}
          initial={
            modal.mode === "edit"
              ? editInitial(modal.entry)
              : createInitial(
                  typeFilter === "goal"
                    ? "goal"
                    : typeFilter === "todo"
                      ? "todo"
                      : "task",
                  nextHalfHour(),
                  typeFilter === "goal",
                )
          }
          categories={categories}
          onSave={onModalSave}
          onDelete={
            modal.mode === "edit"
              ? () => {
                  remove(modal.entry);
                  setModal(null);
                }
              : undefined
          }
          onClose={() => setModal(null)}
        />
      )}

      {planEntry && (
        <PlanModal
          entry={planEntry}
          onSchedule={(start, end, allDay) =>
            schedule(planEntry, start, end, allDay)
          }
          onUnschedule={() => unschedule(planEntry)}
          onClose={() => setPlanEntry(null)}
        />
      )}

      {menu && (
        <ActionSheet
          entry={menu.entry}
          actions={actionsFor(menu.entry, menu.section)}
          onClose={() => setMenu(null)}
        />
      )}

      {filterOpen && (
        <FilterSheet
          typeFilter={typeFilter}
          onTypeFilter={setTypeFilter}
          projectFilter={activeProject ? projectFilter : "all"}
          onProjectFilter={setProjectFilter}
          showEvents={showEvents}
          onShowEvents={setShowEvents}
          categories={categories}
          onManageProjects={() => {
            setFilterOpen(false);
            setProjectsOpen(true);
          }}
          onClose={() => setFilterOpen(false)}
        />
      )}

      {projectsOpen && (
        <ProjectsModal
          categories={categories}
          setCategories={setCategories}
          tasks={entries.filter((e) => e.status === "active" && e.type !== "event")}
          onError={showToast}
          onClose={() => setProjectsOpen(false)}
        />
      )}

      <Toast message={toast} onDismiss={dismissToast} />
      <RewardToast reward={reward} />
    </div>
  );
}

/**
 * The round (task), square (to-do) or trophy (goal) mark that resolves an entry
 * in one tap — the shape says what kind of thing it is. A full 44px target
 * around a quiet ring; a to-do gets a smaller square box and, under a mouse, a
 * slightly lower line — a checklist item next to the blocks.
 */
function CheckButton({
  entry,
  disabled,
  onClick,
}: {
  entry: Entry;
  disabled?: boolean;
  onClick: () => void;
}) {
  const isGoal = entry.type === "goal";
  const isTodo = entry.type === "todo";
  const label = isGoal ? "Mark achieved" : "Mark done";
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={`${label}: ${entry.title}`}
      title={label}
      className={`group/check flex h-11 w-11 shrink-0 items-center justify-center disabled:opacity-40 ${
        isTodo ? "pointer-fine:h-10" : ""
      }`}
    >
      <span
        className={`flex items-center justify-center border-[1.5px] border-neutral-600 text-transparent transition-colors group-hover/check:border-accent-bright group-hover/check:text-accent-bright group-active/check:border-accent group-active/check:bg-accent group-active/check:text-white ${
          isTodo ? "h-5 w-5 rounded-[5px]" : "h-[22px] w-[22px] rounded-full"
        }`}
      >
        {isGoal ? (
          <Trophy className="h-3 w-3 text-neutral-500 transition-colors group-hover/check:text-accent-bright group-active/check:text-white" />
        ) : (
          <Check className={isTodo ? "h-3 w-3" : "h-3.5 w-3.5"} strokeWidth={3} />
        )}
      </span>
    </button>
  );
}

/** The entry's type icon, parked where the check sits on rows that have one. */
function TypeGlyph({ entry }: { entry: Entry }) {
  const Icon = ENTRY_TYPE_ICON[entry.type];
  return (
    <span className="flex h-11 w-11 shrink-0 items-center justify-center text-neutral-500">
      <Icon className="h-4 w-4" aria-label={entry.type} />
    </span>
  );
}

/**
 * One line of a section: the check, the title, its project and when it is
 * due. Tasks, goals and events are blocks on the calendar, so they carry their
 * project's colour down the left edge, as their block does there; to-dos never
 * go on the grid and stay plain checklist lines.
 *
 * On a wide screen the project and the date get columns of their own, so the
 * list reads across like a table. The actions stay out of sight until they are
 * wanted: under a mouse they fade in at the end of the row (on hover or with
 * the keyboard focus), on a phone they sit behind ⋯. `always` keeps them out
 * (Overdue).
 */
function Row({
  entry,
  project,
  label,
  late,
  struck,
  pending,
  mode,
  actions,
  onOpen,
  onMenu,
  leading,
}: {
  entry: Entry;
  project?: Category;
  label?: string;
  late?: boolean;
  struck?: boolean;
  pending?: boolean;
  mode: "always" | "hover";
  actions: RowAction[];
  onOpen: () => void;
  onMenu: () => void;
  leading: React.ReactNode;
}) {
  const icons = actions
    .filter((a) => !a.menuOnly)
    .map((a) => {
      const Icon = a.icon;
      return (
        <button
          key={a.key}
          type="button"
          onClick={a.run}
          disabled={pending}
          className="icon-btn disabled:opacity-40"
          aria-label={`${a.label}: ${entry.title}`}
          title={a.hint ?? a.label}
        >
          <Icon className="h-[18px] w-[18px]" />
        </button>
      );
    });
  const hover = mode === "hover";
  const isTodo = entry.type === "todo";
  const stripe = isTodo ? null : (project?.color ?? NO_PROJECT_COLOR);
  const tone = late ? "font-medium text-accent-bright" : "text-neutral-400";
  // With its actions always out, a phone row has no room left for the date
  // beside the title — it goes under it instead.
  const dateBelow = !hover && Boolean(label);
  return (
    <li className="group relative flex items-center pl-2 pr-1 transition-colors hover:bg-neutral-800/50 active:bg-neutral-800/50">
      {stripe && (
        <span
          aria-hidden
          className={`pointer-events-none absolute bottom-2 left-1 top-2 w-[3px] rounded-full ${
            struck ? "opacity-40" : ""
          }`}
          style={{ backgroundColor: stripe }}
        />
      )}
      {leading}
      <button
        type="button"
        onClick={onOpen}
        className={`flex min-w-0 flex-1 items-center gap-3 self-stretch pr-2 text-left ${
          isTodo ? "py-2" : "py-2.5"
        }`}
      >
        <span className="min-w-0 flex-1">
          <span
            className={`line-clamp-2 text-sm leading-snug sm:line-clamp-1 ${
              struck ? "text-neutral-500 line-through" : "text-neutral-100"
            }`}
          >
            {entry.title}
          </span>
          {(project || dateBelow) && (
            <span
              className={`mt-0.5 flex min-w-0 items-center gap-x-2 text-xs text-neutral-500 lg:hidden ${
                project ? "" : "sm:hidden"
              }`}
            >
              {dateBelow && (
                <span className={`shrink-0 tabular-nums sm:hidden ${tone}`}>{label}</span>
              )}
              {project && <span className="truncate">{project.name}</span>}
            </span>
          )}
        </span>
        {/* wide screens: the project in a column of its own */}
        <span className="hidden w-36 shrink-0 truncate text-xs text-neutral-500 lg:block xl:w-44">
          {project?.name}
        </span>
        <span
          className={`shrink-0 text-xs tabular-nums lg:w-28 lg:text-right ${tone} ${
            dateBelow ? "hidden sm:block" : label ? "" : "hidden lg:block"
          }`}
        >
          {label}
        </span>
      </button>
      {hover ? (
        <>
          {/* Under a mouse: a column of their own, faded in on hover or with
              the keyboard focus. Faded rather than hidden — a hidden button
              cannot take the focus, so tabbing onto it would drop it. */}
          <span className="pointer-events-none hidden w-[4.5rem] shrink-0 items-center justify-end opacity-0 transition-opacity duration-150 pointer-fine:flex group-hover:pointer-events-auto group-hover:opacity-100 group-has-[:focus-visible]:pointer-events-auto group-has-[:focus-visible]:opacity-100">
            {icons}
          </span>
          <button
            type="button"
            onClick={onMenu}
            disabled={pending}
            className="icon-btn text-neutral-500 disabled:opacity-40 pointer-fine:hidden"
            aria-label={`More: ${entry.title}`}
            title="More"
          >
            <Ellipsis className="h-[18px] w-[18px]" />
          </button>
        </>
      ) : (
        <span className="flex shrink-0 items-center pointer-fine:w-[4.5rem] pointer-fine:justify-end">
          {icons}
        </span>
      )}
    </li>
  );
}

/**
 * The last row of a section: type, Enter, and the to-do is there — the field
 * stays focused for the next one.
 */
function AddRow({
  placeholder,
  label,
  onAdd,
  inputRef,
}: {
  placeholder: string;
  label: string;
  /** Resolves false when the to-do could not be saved. */
  onAdd: (title: string) => Promise<boolean>;
  inputRef?: React.Ref<HTMLInputElement>;
}) {
  const [title, setTitle] = useState("");

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const text = title.trim();
    if (!text) return;
    setTitle("");
    // Not saved: hand the text back unless something new was typed meanwhile.
    if (!(await onAdd(text))) setTitle((current) => current || text);
  }

  return (
    <li className="transition-colors focus-within:bg-neutral-800/40">
      <form onSubmit={submit} className="flex items-center pl-2 pr-2">
        <span
          className="flex h-11 w-11 shrink-0 items-center justify-center text-neutral-500 pointer-fine:h-10"
          aria-hidden
        >
          <Plus className="h-4 w-4" />
        </span>
        <input
          ref={inputRef}
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder={placeholder}
          aria-label={label}
          title={label}
          enterKeyHint="done"
          autoComplete="off"
          className="min-w-0 flex-1 bg-transparent py-2.5 text-sm text-neutral-100 outline-none placeholder:text-neutral-500"
        />
        {title.trim() && (
          <button
            type="submit"
            className="shrink-0 rounded-lg px-2.5 py-1.5 text-sm font-semibold text-accent-bright transition-opacity active:opacity-60"
          >
            Add
          </button>
        )}
      </form>
    </li>
  );
}

/** A filter that is on, as a chip that turns it off. */
function FilterChip({ label, onClear }: { label: string; onClear: () => void }) {
  return (
    <button
      type="button"
      onClick={onClear}
      data-active="true"
      className="chip pr-2.5"
      aria-label={`Remove filter: ${label}`}
    >
      {label}
      <X className="h-3.5 w-3.5 opacity-70" />
    </button>
  );
}

/** The row actions as a list — the ⋯ menu on a phone. */
function ActionSheet({
  entry,
  actions,
  onClose,
}: {
  entry: Entry;
  actions: RowAction[];
  onClose: () => void;
}) {
  return (
    <Sheet title={entry.title} onClose={onClose}>
      <ul className="divide-y divide-neutral-700/60 overflow-hidden rounded-xl bg-neutral-800">
        {actions.map((a) => {
          const Icon = a.icon;
          return (
            <li key={a.key}>
              <button
                type="button"
                onClick={() => {
                  onClose();
                  a.run();
                }}
                className={`flex min-h-12 w-full items-center gap-3 px-4 text-left text-[15px] transition-colors active:bg-neutral-700 ${
                  a.destructive ? "text-accent-bright" : "text-neutral-100"
                }`}
              >
                <Icon className="h-[18px] w-[18px] shrink-0" />
                {a.label}
              </button>
            </li>
          );
        })}
      </ul>
    </Sheet>
  );
}

/** What the list shows: one kind or all, one project or all, events or not. */
function FilterSheet({
  typeFilter,
  onTypeFilter,
  projectFilter,
  onProjectFilter,
  showEvents,
  onShowEvents,
  categories,
  onManageProjects,
  onClose,
}: {
  typeFilter: TypeFilter;
  onTypeFilter: (value: TypeFilter) => void;
  projectFilter: string;
  onProjectFilter: (value: string) => void;
  showEvents: boolean;
  onShowEvents: (value: boolean) => void;
  categories: Category[];
  onManageProjects: () => void;
  onClose: () => void;
}) {
  const active = typeFilter !== "all" || projectFilter !== "all" || showEvents;
  return (
    <Sheet
      title="Filter"
      icon={<ListFilter className="h-5 w-5 shrink-0 text-neutral-400" />}
      onClose={onClose}
      footer={(close) => (
        <>
          {active && (
            <button
              type="button"
              onClick={() => {
                onTypeFilter("all");
                onProjectFilter("all");
                onShowEvents(false);
              }}
              className="btn-ghost -ml-2 px-2.5"
            >
              Reset
            </button>
          )}
          <button type="button" onClick={close} className="btn-primary ml-auto px-5">
            Done
          </button>
        </>
      )}
    >
      <section aria-label="Kind">
        <p className="section-label">Show</p>
        <div className="segmented mt-2 flex w-full" role="group" aria-label="Kind">
          {TYPE_FILTERS.map((f) => (
            <button
              key={f.key}
              type="button"
              onClick={() => onTypeFilter(f.key)}
              aria-pressed={typeFilter === f.key}
              className="flex-1"
            >
              {f.label}
            </button>
          ))}
        </div>
      </section>

      <section className="mt-6" aria-label="Project">
        <div className="flex items-center justify-between gap-2">
          <p className="section-label">Project</p>
          <button
            type="button"
            onClick={onManageProjects}
            className="btn-ghost -mr-2 px-2.5 py-1.5 text-xs"
          >
            <FolderCog className="h-3.5 w-3.5" />
            Manage projects
          </button>
        </div>
        {categories.length > 0 ? (
          <div className="mt-2 flex flex-wrap gap-1.5">
            <button
              type="button"
              onClick={() => onProjectFilter("all")}
              aria-pressed={projectFilter === "all"}
              className="chip chip-raised"
            >
              All projects
            </button>
            {categories.map((category) => (
              <button
                key={category.id}
                type="button"
                onClick={() =>
                  onProjectFilter(projectFilter === category.id ? "all" : category.id)
                }
                aria-pressed={projectFilter === category.id}
                className="chip chip-raised"
              >
                {category.name}
              </button>
            ))}
          </div>
        ) : (
          <p className="mt-2 text-sm text-neutral-500">No projects yet.</p>
        )}
      </section>

      {typeFilter === "all" && (
        <div className="mt-6 rounded-xl bg-neutral-800 px-3.5">
          <Switch checked={showEvents} onChange={onShowEvents} label="Show events" />
        </div>
      )}
    </Sheet>
  );
}

/** A record kept in the archive: the Partner track, the Journal. */
function ArchiveLink({ href, title, meta }: { href: string; title: string; meta: string }) {
  return (
    <li>
      <Link
        href={href}
        className="flex items-center gap-3 px-4 py-3 transition-colors hover:bg-neutral-800/50 active:opacity-60"
      >
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-neutral-800 text-neutral-400">
          <Archive className="h-4 w-4" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-sm text-neutral-100">{title}</span>
          <span className="block text-xs text-neutral-500">{meta}</span>
        </span>
        <ChevronRight className="h-4 w-4 shrink-0 text-neutral-600" />
      </Link>
    </li>
  );
}

/**
 * The planner's sidebar on wide screens — the overview a phone gets from
 * scrolling and the filter sheet: what to show, where each section starts and
 * how full it is (the one at the top of the list is marked), and the projects
 * with their colour (the stripe on their tasks) as one-click filters.
 */
function PlannerSidebar({
  nav,
  active,
  onJump,
  typeFilter,
  onTypeFilter,
  categories,
  projectCounts,
  projectFilter,
  onProjectFilter,
  showEvents,
  onShowEvents,
  onManageProjects,
}: {
  nav: NavItem[];
  active: SectionKey | null;
  onJump: (key: SectionKey) => void;
  typeFilter: TypeFilter;
  onTypeFilter: (value: TypeFilter) => void;
  categories: Category[];
  projectCounts: Map<string, number>;
  projectFilter: string;
  onProjectFilter: (value: string) => void;
  showEvents: boolean;
  onShowEvents: (value: boolean) => void;
  onManageProjects: () => void;
}) {
  const item =
    "flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left text-sm transition-colors";
  return (
    <aside className="hidden lg:block" aria-label="Planner overview">
      {/* On a short screen it scrolls on its own. Its scrollbar gets a gutter
          out in the gap beside the list, clear of the content (which keeps the
          column's width), and the bottom edge fades so the cut says "more". */}
      <div className="sticky top-6 -mr-6 flex max-h-[calc(100dvh-7.5rem)] flex-col gap-6 overflow-y-auto pb-6 pr-3 [scrollbar-gutter:stable] [mask-image:linear-gradient(to_bottom,#000_calc(100%_-_1.5rem),transparent)]">
        <div className="segmented flex w-full" role="group" aria-label="Show">
          {TYPE_FILTERS.map((f) => (
            <button
              key={f.key}
              type="button"
              onClick={() => onTypeFilter(f.key)}
              aria-pressed={typeFilter === f.key}
              className="flex-1 px-1"
            >
              {f.label}
            </button>
          ))}
        </div>

        <nav aria-label="Sections">
          <ul className="flex flex-col gap-0.5">
            {nav.map((n) => {
              const Icon = n.icon;
              const current = active === n.key && !n.disabled;
              return (
                <li key={n.key}>
                  <button
                    type="button"
                    onClick={() => onJump(n.key)}
                    disabled={n.disabled}
                    aria-current={current ? "location" : undefined}
                    className={`${item} disabled:opacity-35 ${
                      current
                        ? "bg-neutral-800 text-white"
                        : "text-neutral-300 enabled:hover:bg-neutral-900"
                    }`}
                  >
                    <Icon
                      className={`h-4 w-4 shrink-0 ${
                        n.late && n.count > 0 ? "text-accent-bright" : "text-neutral-500"
                      }`}
                    />
                    <span className="min-w-0 flex-1 truncate">{n.label}</span>
                    {n.count > 0 && (
                      <span
                        className={`text-xs tabular-nums ${
                          n.late ? "font-semibold text-accent-bright" : "text-neutral-500"
                        }`}
                      >
                        {n.count}
                      </span>
                    )}
                  </button>
                </li>
              );
            })}
          </ul>
        </nav>

        <section aria-label="Projects">
          <div className="flex items-center justify-between gap-2 pl-2.5">
            <p className="section-label">Projects</p>
            <button
              type="button"
              onClick={onManageProjects}
              className="icon-btn h-8 w-8"
              aria-label="Manage projects"
              title="Manage projects"
            >
              <FolderCog className="h-4 w-4" />
            </button>
          </div>
          {categories.length > 0 ? (
            <ul className="mt-1 flex flex-col gap-0.5">
              {categories.map((c) => {
                const on = projectFilter === c.id;
                const count = projectCounts.get(c.id) ?? 0;
                return (
                  <li key={c.id}>
                    <button
                      type="button"
                      onClick={() => onProjectFilter(on ? "all" : c.id)}
                      aria-pressed={on}
                      title={on ? "Show all projects" : `Only ${c.name}`}
                      className={`${item} ${
                        on ? "bg-neutral-800 text-white" : "text-neutral-300 hover:bg-neutral-900"
                      }`}
                    >
                      <span
                        className="h-2.5 w-2.5 shrink-0 rounded-full"
                        style={{ backgroundColor: c.color }}
                        aria-hidden
                      />
                      <span className="min-w-0 flex-1 truncate">{c.name}</span>
                      {count > 0 && (
                        <span className="text-xs tabular-nums text-neutral-500">{count}</span>
                      )}
                    </button>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="px-2.5 pt-1 text-sm text-neutral-500">No projects yet.</p>
          )}
        </section>

        {typeFilter === "all" && (
          <div className="rounded-xl bg-neutral-900 px-3">
            <Switch checked={showEvents} onChange={onShowEvents} label="Show events" />
          </div>
        )}
      </div>
    </aside>
  );
}
