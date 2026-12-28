"use client";

import { useRef, useState } from "react";
import { AlignLeft, Minus, Plus, Trash2, X } from "lucide-react";
import type { RecurrenceInput } from "@/app/actions";
import { dayLabel, InlineCalendar } from "@/components/calendar/EntryModal";
import ProjectPicker from "@/components/calendar/ProjectPicker";
import RichTextEditor from "@/components/RichTextEditor";
import Sheet from "@/components/Sheet";
import Switch from "@/components/Switch";
import TimeSelect from "@/components/TimeSelect";
import {
  addDays,
  durationLabel,
  formatDayMonth,
  fromDateKey,
  isoWeek,
  startOfDay,
  toDateKey,
  WEEKDAYS_LONG,
} from "@/lib/dates";
import { ENTRY_TYPE_ICON } from "@/lib/entryIcons";
import {
  everyLabel,
  isByWeek,
  isoWeekday,
  rhythmLabel,
  upcomingDates,
} from "@/lib/recurrence";
import {
  ENTRY_TYPE_LABEL,
  type Category,
  type Recurrence,
  type RecurrenceFreq,
} from "@/lib/types";

const TYPES = ["task", "event"] as const;
const FREQS: { key: RecurrenceFreq; label: string }[] = [
  { key: "daily", label: "Daily" },
  { key: "weekly", label: "Weekly" },
  { key: "monthly", label: "Monthly" },
  { key: "yearly", label: "Yearly" },
];
/** How many of the coming dates the form shows. */
const PREVIEW = 3;

const rowClass = "flex min-h-[3.25rem] items-center justify-between gap-3";
const rowLabel = "text-sm font-medium text-neutral-200";
const dateButton =
  "-mr-1.5 rounded-lg px-1.5 py-2 text-sm text-neutral-300 transition-opacity active:opacity-50";
const stepButton =
  "flex h-9 w-9 items-center justify-center rounded-full bg-neutral-700 text-neutral-100 transition-opacity active:opacity-60 disabled:opacity-35";

/**
 * A recurring task or event: what it is, and one card that says when it comes
 * back — how often, on which days, at what time, from when until when. The
 * line under the card spells the rule out with the next dates, so there is no
 * guessing what will land in the calendar.
 */
export default function RecurringModal({
  series,
  initialCategoryId,
  categories,
  onSave,
  onDelete,
  onClose,
}: {
  /** The series being edited; none for a new one. */
  series?: Recurrence;
  initialCategoryId?: string | null;
  categories: Category[];
  onSave: (type: Recurrence["type"], input: RecurrenceInput) => void;
  onDelete?: () => void;
  onClose: () => void;
}) {
  const [today] = useState(() => startOfDay(new Date()));
  const [type, setType] = useState<Recurrence["type"]>(series?.type ?? "task");
  const [title, setTitle] = useState(series?.title ?? "");
  const [categoryId, setCategoryId] = useState(
    series ? (series.category_id ?? "") : (initialCategoryId ?? ""),
  );
  const [description, setDescription] = useState(series?.description ?? "");

  const [freq, setFreq] = useState<RecurrenceFreq>(series?.freq ?? "weekly");
  const [every, setEvery] = useState(series?.every ?? 1);
  const [startDate, setStartDate] = useState(() =>
    series ? fromDateKey(series.start_date) : startOfDay(new Date()),
  );
  const [endDate, setEndDate] = useState<Date | null>(() =>
    series?.end_date ? fromDateKey(series.end_date) : null,
  );
  // The weekdays follow the first day until they are chosen on purpose.
  const [pickedDays, setPickedDays] = useState<number[] | null>(() =>
    series && series.weekdays.length > 0 ? series.weekdays : null,
  );
  const weekdays = pickedDays ?? [isoWeekday(toDateKey(startDate))];
  const [anyDay, setAnyDay] = useState(series ? isByWeek(series) : false);
  // A task is a thing to do that day, an event has its time — until said
  // otherwise.
  const [pickedAllDay, setPickedAllDay] = useState<boolean | null>(() =>
    series && !isByWeek(series) ? series.start_min === null : null,
  );
  const allDay = pickedAllDay ?? type === "task";
  const [startMin, setStartMin] = useState(series?.start_min ?? 9 * 60);
  const [durationMin, setDurationMin] = useState(series?.duration_min ?? 60);

  const [picker, setPicker] = useState<"start" | "end" | null>(null);
  const [notesOpen, setNotesOpen] = useState(
    () => (series?.description ?? "").replace(/<[^>]*>/g, "").trim() !== "",
  );
  const [notesFocus, setNotesFocus] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // As in the entry dialog: straight into the title, but not under a finger.
  const [focusTitle] = useState(
    () => !series && !window.matchMedia("(pointer: coarse)").matches,
  );
  const titleRef = useRef<HTMLInputElement>(null);
  const errorRef = useRef<HTMLParagraphElement>(null);

  const byWeek = freq === "weekly" && type === "task" && anyDay;
  const timed = !byWeek && !allDay;
  const input: RecurrenceInput = {
    title: title.trim(),
    category_id: categoryId || null,
    description: description.replace(/<[^>]*>/g, "").trim() ? description : null,
    freq,
    every,
    weekdays: freq === "weekly" && !byWeek ? weekdays : [],
    start_date: toDateKey(startDate),
    end_date: endDate ? toDateKey(endDate) : null,
    start_min: timed ? startMin : null,
    duration_min: timed ? durationMin : null,
  };
  const noDays = freq === "weekly" && !byWeek && weekdays.length === 0;
  const upcoming = noDays ? [] : upcomingDates(input, toDateKey(today), PREVIEW);

  const upcomingLabel = upcoming
    .map((key) =>
      byWeek
        ? `KW ${isoWeek(fromDateKey(key))}`
        : formatDayMonth(fromDateKey(key)),
    )
    .join(", ");

  function fail(message: string) {
    setError(message);
    requestAnimationFrame(() => errorRef.current?.scrollIntoView({ block: "nearest" }));
  }

  function toggleDay(day: number) {
    setPickedDays(
      weekdays.includes(day) ? weekdays.filter((d) => d !== day) : [...weekdays, day],
    );
  }

  function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!input.title) return fail("Give it a title.");
    if (noDays) return fail("Pick at least one weekday.");
    if (endDate && endDate < startDate) return fail("The end has to be after the start.");
    // An ended series may be renamed; a new one has to come up at least once.
    if (!series && upcoming.length === 0) {
      return fail("It never comes up between its start and its end.");
    }
    onSave(type, input);
  }

  const typeLabel = ENTRY_TYPE_LABEL[type].toLowerCase();

  return (
    <Sheet
      title={series ? `Edit recurring ${typeLabel}` : `New recurring ${typeLabel}`}
      size="lg"
      onClose={onClose}
      onSubmit={submit}
      submitLabel="Save"
      dismissOnBackdrop={false}
      fill="phone"
      headerExtra={
        // What it is stays what it is: finished tasks have earned picks.
        !series && (
          <div className="px-5 pb-3 sm:px-6">
            <div
              className="segmented flex w-full sm:inline-flex sm:w-auto"
              role="group"
              aria-label="Type"
            >
              {TYPES.map((t) => {
                const Icon = ENTRY_TYPE_ICON[t];
                return (
                  <button
                    key={t}
                    type="button"
                    onClick={() => setType(t)}
                    aria-pressed={type === t}
                    className={`flex flex-1 items-center justify-center gap-1.5 sm:flex-none ${
                      type === t ? "bg-accent text-white" : ""
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5" />
                    {ENTRY_TYPE_LABEL[t]}
                  </button>
                );
              })}
            </div>
          </div>
        )
      }
      footer={(close) => (
        <>
          {onDelete && (
            <button
              type="button"
              onClick={onDelete}
              className="btn-ghost -ml-2 px-2.5 hover:text-accent-bright"
            >
              <Trash2 className="h-4 w-4" />
              Delete series
            </button>
          )}
          <div className="ml-auto flex gap-2">
            <button type="button" onClick={close} className="btn-ghost">
              Cancel
            </button>
            <button type="submit" className="btn-primary px-6">
              Save
            </button>
          </div>
        </>
      )}
    >
      <div
        className="flex flex-col gap-5 pt-1"
        onKeyDown={(e) => {
          // The notes editor has no Enter-to-submit; ⌘/Ctrl+Enter saves.
          if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
            e.preventDefault();
            e.currentTarget.closest("form")?.requestSubmit();
          }
        }}
        onClickCapture={(e) => {
          if (error) setError(null);
          // On to the rest of the form: put the keyboard away.
          const field = titleRef.current;
          if (
            field &&
            document.activeElement === field &&
            (e.target as HTMLElement).closest("button")
          ) {
            field.blur();
          }
        }}
      >
        <div>
          <input
            ref={titleRef}
            autoFocus={focusTitle}
            value={title}
            onChange={(e) => {
              setTitle(e.target.value);
              if (error) setError(null);
            }}
            onKeyDown={(e) => {
              // On a phone "done" only puts the keyboard away.
              if (
                e.key === "Enter" &&
                !e.metaKey &&
                !e.ctrlKey &&
                window.matchMedia("(pointer: coarse)").matches
              ) {
                e.preventDefault();
                e.currentTarget.blur();
              }
            }}
            placeholder="Title"
            aria-label="Title"
            enterKeyHint="done"
            autoComplete="off"
            className="title-input"
          />
          {error && (
            <p
              ref={errorRef}
              role="alert"
              className="mt-1 text-sm font-medium text-accent-bright"
            >
              {error}
            </p>
          )}
        </div>

        <section className="flex flex-col gap-2.5" aria-label="Repeats">
          <p className="section-label">Repeats</p>
          <div className="segmented flex w-full" role="group" aria-label="How often">
            {FREQS.map((f) => (
              <button
                key={f.key}
                type="button"
                onClick={() => setFreq(f.key)}
                aria-pressed={freq === f.key}
                className="flex-1"
              >
                {f.label}
              </button>
            ))}
          </div>

          <div className="divide-y divide-neutral-700/60 rounded-2xl bg-neutral-800 px-4">
            <div className={rowClass}>
              <span className={rowLabel}>Every</span>
              <span className="flex items-center gap-2" role="group" aria-label="Interval">
                <button
                  type="button"
                  onClick={() => setEvery((n) => Math.max(1, n - 1))}
                  disabled={every <= 1}
                  aria-label="Less often"
                  className={stepButton}
                >
                  <Minus className="h-4 w-4" />
                </button>
                <span
                  className="min-w-[5rem] text-center text-sm tabular-nums text-neutral-100"
                  aria-live="polite"
                >
                  {everyLabel(freq, every)}
                </span>
                <button
                  type="button"
                  onClick={() => setEvery((n) => Math.min(99, n + 1))}
                  disabled={every >= 99}
                  aria-label="More rarely"
                  className={stepButton}
                >
                  <Plus className="h-4 w-4" />
                </button>
              </span>
            </div>

            {freq === "weekly" && type === "task" && (
              <Switch
                checked={anyDay}
                onChange={setAnyDay}
                label="Any day of the week"
                className="min-h-[3.25rem]"
              />
            )}

            {freq === "weekly" && !byWeek && (
              <div className="grid grid-cols-7 gap-1.5 py-2.5" role="group" aria-label="Weekdays">
                {WEEKDAYS_LONG.map((name, i) => {
                  const on = weekdays.includes(i + 1);
                  return (
                    <button
                      key={name}
                      type="button"
                      onClick={() => toggleDay(i + 1)}
                      aria-pressed={on}
                      aria-label={name}
                      className={`mx-auto flex h-10 w-10 items-center justify-center rounded-full text-sm font-semibold transition-colors ${
                        on ? "bg-accent text-white" : "bg-neutral-700/70 text-neutral-300"
                      }`}
                    >
                      {name[0]}
                    </button>
                  );
                })}
              </div>
            )}

            {!byWeek && (
              <Switch
                checked={allDay}
                onChange={setPickedAllDay}
                label="All day"
                className="min-h-[3.25rem]"
              />
            )}
            {timed && (
              <div className={rowClass}>
                <span className={rowLabel}>
                  Time
                  <span className="ml-2 font-normal text-neutral-500">
                    {durationLabel(durationMin)}
                  </span>
                </span>
                <span className="flex items-center gap-1.5">
                  <TimeSelect label="Start time" value={startMin} onChange={setStartMin} />
                  <span className="text-neutral-500">–</span>
                  {/* An end before the start is one on the next day. */}
                  <TimeSelect
                    label="End time"
                    value={startMin + durationMin}
                    onChange={(min) =>
                      setDurationMin((((min - startMin) % 1440) + 1440) % 1440 || 1440)
                    }
                  />
                </span>
              </div>
            )}

            <div>
              <div className={rowClass}>
                <span className={rowLabel}>
                  {/* Monthly and yearly fall on this day, so it is more than a start. */}
                  {freq === "monthly" || freq === "yearly" ? "First on" : "Starts"}
                </span>
                <button
                  type="button"
                  onClick={() => setPicker((p) => (p === "start" ? null : "start"))}
                  aria-expanded={picker === "start"}
                  className={dateButton}
                >
                  {dayLabel(startDate)}
                </button>
              </div>
              {picker === "start" && (
                <div className="pb-3">
                  <InlineCalendar
                    value={startDate}
                    onChange={(day) => {
                      setStartDate(startOfDay(day));
                      setPicker(null);
                    }}
                  />
                </div>
              )}
            </div>

            <div>
              <div className={rowClass}>
                <span className={rowLabel}>Ends</span>
                <span className="flex items-center">
                  {endDate && (
                    <button
                      type="button"
                      onClick={() => {
                        setEndDate(null);
                        setPicker(null);
                      }}
                      className="icon-btn -my-1"
                      aria-label="No end"
                      title="No end"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setPicker((p) => (p === "end" ? null : "end"))}
                    aria-expanded={picker === "end"}
                    className={dateButton}
                  >
                    {endDate ? dayLabel(endDate) : "Never"}
                  </button>
                </span>
              </div>
              {picker === "end" && (
                <div className="pb-3">
                  <InlineCalendar
                    value={endDate ?? addDays(startDate > today ? startDate : today, 28)}
                    onChange={(day) => {
                      setEndDate(startOfDay(day));
                      setPicker(null);
                    }}
                  />
                </div>
              )}
            </div>
          </div>

          {!noDays && (
            <p className="text-xs leading-relaxed text-neutral-500">
              <span className="font-medium text-neutral-300">{rhythmLabel(input)}.</span>{" "}
              {upcomingLabel ? `Next: ${upcomingLabel}.` : "Nothing coming up."}{" "}
              {byWeek && "It shows on the week’s plan, not on a day."}
            </p>
          )}
        </section>

        <ProjectPicker categories={categories} value={categoryId} onChange={setCategoryId} />

        {/* a div, not a <label> — see the entry dialog */}
        {notesOpen ? (
          <div className="flex flex-col gap-2.5">
            <span className="section-label">Notes</span>
            <RichTextEditor
              value={description}
              onChange={setDescription}
              placeholder="Add details…"
              ariaLabel="Notes"
              autoFocus={notesFocus}
            />
          </div>
        ) : (
          <button
            type="button"
            onClick={() => {
              setNotesFocus(true);
              setNotesOpen(true);
            }}
            className="flex min-h-[3.25rem] items-center gap-3 rounded-2xl bg-neutral-800 px-4 text-left text-sm font-medium text-neutral-400 transition-opacity active:opacity-60"
          >
            <AlignLeft className="h-4 w-4" />
            Add notes
          </button>
        )}

        {onDelete && (
          <button
            type="button"
            onClick={onDelete}
            className="flex min-h-[3.25rem] items-center justify-center gap-2 rounded-2xl bg-neutral-800 text-sm font-medium text-accent-bright transition-opacity active:opacity-60 sm:hidden"
          >
            <Trash2 className="h-4 w-4" />
            Delete series
          </button>
        )}
      </div>
    </Sheet>
  );
}
