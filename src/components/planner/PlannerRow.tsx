"use client";

import { Check, Ellipsis, Trophy, type LucideIcon } from "lucide-react";
import Sheet from "@/components/Sheet";
import { ENTRY_TYPE_ICON } from "@/lib/entryIcons";
import type { Category, Entry } from "@/lib/types";

/*
 * The planner's list line and its parts, shared by the plan (entries) and the
 * recurring tab (series).
 */

/** What an entry without a project is drawn in — the same grey as on the calendar. */
const NO_PROJECT_COLOR = "#6B7280";

/** What a line is about: an entry, or a recurring series. */
type RowSubject = Pick<Entry, "type" | "title">;

/** An action on a row: an icon on desktop, a line in the ⋯ menu on a phone. */
export type RowAction = {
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

/**
 * The round (task), square (to-do) or trophy (goal) mark that resolves an entry
 * in one tap — the shape says what kind of thing it is. A full 44px target
 * around a quiet ring; a to-do gets a smaller square box and, under a mouse, a
 * slightly lower line — a checklist item next to the blocks.
 */
export function CheckButton({
  entry,
  checked = false,
  disabled,
  onClick,
}: {
  entry: RowSubject;
  /** Already ticked off — a tap takes it back (a recurring task's turn). */
  checked?: boolean;
  disabled?: boolean;
  onClick: () => void;
}) {
  const isGoal = entry.type === "goal";
  const isTodo = entry.type === "todo";
  const label = checked ? "Reopen" : isGoal ? "Mark achieved" : "Mark done";
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-pressed={checked || undefined}
      aria-label={`${label}: ${entry.title}`}
      title={label}
      className={`group/check flex h-11 w-11 shrink-0 items-center justify-center disabled:opacity-40 ${
        isTodo ? "pointer-fine:h-10" : ""
      }`}
    >
      <span
        className={`flex items-center justify-center border-[1.5px] transition-colors ${
          checked
            ? "border-accent bg-accent text-white"
            : "border-neutral-600 text-transparent group-hover/check:border-accent-bright group-hover/check:text-accent-bright group-active/check:border-accent group-active/check:bg-accent group-active/check:text-white"
        } ${isTodo ? "h-5 w-5 rounded-[5px]" : "h-[22px] w-[22px] rounded-full"}`}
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
export function TypeGlyph({ entry }: { entry: RowSubject }) {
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
export function Row({
  entry,
  detail,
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
  entry: RowSubject;
  /** A second line that stays on every screen (a series' rhythm). */
  detail?: string;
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
          {(detail || project || dateBelow) && (
            <span
              className={`mt-0.5 flex min-w-0 items-center gap-x-2 text-xs text-neutral-500 ${
                detail ? "" : project ? "lg:hidden" : "sm:hidden"
              }`}
            >
              {dateBelow && (
                <span className={`shrink-0 tabular-nums sm:hidden ${tone}`}>{label}</span>
              )}
              {(detail || project) && (
                <span className="truncate">
                  {detail}
                  {project && (
                    // Next to a detail a phone has no room for it (the stripe
                    // has its colour).
                    <span className={detail ? "hidden sm:inline lg:hidden" : "lg:hidden"}>
                      {detail && " · "}
                      {project.name}
                    </span>
                  )}
                </span>
              )}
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

/** The row actions as a list — the ⋯ menu on a phone. */
export function ActionSheet({
  entry,
  actions,
  onClose,
}: {
  entry: RowSubject;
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
