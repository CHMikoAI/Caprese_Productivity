"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import {
  BookOpenText,
  Check,
  CheckCircle2,
  Flame,
  Gift,
  Info,
  Layers,
  ListChecks,
  Minus,
  Plus,
  Timer,
  Trophy,
} from "lucide-react";
import { craftSalad, drawCards, redeemSalads } from "@/app/actions";
import PageHeader from "@/components/PageHeader";
import FlipCard from "@/components/pantry/FlipCard";
import PantryArt from "@/components/pantry/PantryArt";
import Sheet from "@/components/Sheet";
import Toast, { useToast } from "@/components/Toast";
import { useShortcuts } from "@/lib/useShortcuts";
import { formatDMY } from "@/lib/dates";
import { JOURNAL_ARCHIVED } from "@/lib/features";
import { FOCUS_MILESTONES, FOCUS_WEEK_PICKS } from "@/lib/focus";
import {
  craftableCount,
  formatChf,
  INGREDIENT_META,
  INGREDIENTS,
  PICKS_FOR,
  SALAD_RECIPE,
  SALAD_VALUE_CHF,
  STREAK_MILESTONE,
  TODO_BATCH,
  type Ingredient,
  type Inventory,
  type Salad,
} from "@/lib/rewards";

type ArtMap = Record<Ingredient | "salad", string>;

type TableCard = { id: string; ingredient: Ingredient; flipped: boolean };

/** One redemption: the salads cashed in together (same time, same note). */
type Redemption = { at: string; note: string | null; count: number };

/** The olive green used for "you have it" — and for money to spend. */
const MONEY = "text-[#A9C46F]";

type EarnRow = { icon: typeof Timer; label: string; picks: number };

/** Focus pays by the hour — its milestone hours pay more instead of one. */
const EARN_FOCUS: EarnRow[] = [
  { icon: Timer, label: "Every hour of focus", picks: 1 },
  ...FOCUS_MILESTONES.map((m) => ({
    icon: Timer,
    label: `Hour ${m.hours} of a week`,
    picks: m.picks,
  })),
];

const EARN: EarnRow[] = [
  ...(JOURNAL_ARCHIVED
    ? []
    : [{ icon: BookOpenText, label: "Journal entry", picks: PICKS_FOR.journal }]),
  { icon: CheckCircle2, label: "Task done", picks: PICKS_FOR.task },
  { icon: Trophy, label: "Goal achieved", picks: PICKS_FOR.goal },
  { icon: ListChecks, label: `${TODO_BATCH} to-dos done`, picks: PICKS_FOR.todoBatch },
  ...(JOURNAL_ARCHIVED
    ? []
    : [
        {
          icon: Flame,
          label: `${STREAK_MILESTONE}-day journal streak`,
          picks: PICKS_FOR.journalStreak,
        },
      ]),
  { icon: Gift, label: "Good week closed", picks: PICKS_FOR.weekReview },
];

export default function PantryView({
  initialPicks,
  initialInventory,
  initialSalads,
  art,
}: {
  initialPicks: number;
  initialInventory: Inventory;
  initialSalads: Salad[];
  art: ArtMap;
}) {
  const router = useRouter();
  const { message: toast, show: showToast, dismiss: dismissToast } = useToast();

  const [picks, setPicks] = useState(initialPicks);
  const [inventory, setInventory] = useState(initialInventory);
  const [salads, setSalads] = useState(initialSalads);
  const [table, setTable] = useState<TableCard[]>([]);
  const [busyDraw, setBusyDraw] = useState(false);
  const [busyCraft, setBusyCraft] = useState(false);
  const [celebrating, setCelebrating] = useState(false);
  const [redeeming, setRedeeming] = useState(false);
  const [earnOpen, setEarnOpen] = useState(false);

  // Re-adopt server state whenever a fresh payload arrives (router.refresh).
  const [syncedPicks, setSyncedPicks] = useState(initialPicks);
  if (syncedPicks !== initialPicks) {
    setSyncedPicks(initialPicks);
    setPicks(initialPicks);
  }
  const [syncedSalads, setSyncedSalads] = useState(initialSalads);
  if (syncedSalads !== initialSalads) {
    setSyncedSalads(initialSalads);
    setSalads(initialSalads);
  }
  // Server truth includes cards that are still face-down on the table; keep
  // those hidden from the tiles until they are flipped.
  const [syncedInventory, setSyncedInventory] = useState(initialInventory);
  if (syncedInventory !== initialInventory) {
    setSyncedInventory(initialInventory);
    const next = { ...initialInventory };
    for (const card of table) {
      if (!card.flipped) {
        next[card.ingredient] = Math.max(0, next[card.ingredient] - 1);
      }
    }
    setInventory(next);
  }

  const unflipped = useMemo(() => table.filter((c) => !c.flipped).length, [table]);

  useShortcuts({
    d: () => {
      if (picks > 0) draw(1);
    },
  });

  const canMake = craftableCount(inventory);
  const ready = useMemo(() => salads.filter((s) => !s.redeemed_at).length, [salads]);
  const redemptions = useMemo(() => {
    const byTime = new Map<string, Redemption>();
    for (const s of salads) {
      if (!s.redeemed_at) continue;
      const group = byTime.get(s.redeemed_at);
      if (group) group.count += 1;
      else byTime.set(s.redeemed_at, { at: s.redeemed_at, note: s.reward_note, count: 1 });
    }
    return [...byTime.values()].sort((a, b) => (a.at < b.at ? 1 : -1));
  }, [salads]);
  const redeemedCount = redemptions.reduce((sum, r) => sum + r.count, 0);

  // ----- actions -----

  async function draw(count: number) {
    if (busyDraw || count < 1 || unflipped > 0) return;
    setBusyDraw(true);
    try {
      const ingredients = await drawCards(count);
      setPicks((p) => Math.max(0, p - ingredients.length));
      setTable(
        ingredients.map((ingredient) => ({
          id: crypto.randomUUID(),
          ingredient,
          flipped: false,
        })),
      );
    } catch {
      showToast("Could not draw cards.");
    }
    setBusyDraw(false);
  }

  function flip(id: string) {
    const card = table.find((c) => c.id === id);
    if (!card || card.flipped) return;
    const next = table.map((c) => (c.id === id ? { ...c, flipped: true } : c));
    setTable(next);
    setInventory((inv) => ({
      ...inv,
      [card.ingredient]: inv[card.ingredient] + 1,
    }));
    // Once everything is revealed, pull fresh server state (badge included).
    if (next.every((c) => c.flipped)) {
      window.setTimeout(() => router.refresh(), 700);
    }
  }

  /** Craft `count` salads, one after the other (each is its own transaction). */
  async function craft(count: number) {
    if (count < 1 || busyCraft) return;
    setBusyCraft(true);
    let made = 0;
    try {
      for (let i = 0; i < count; i++) {
        const salad = await craftSalad();
        made += 1;
        setInventory((inv) => {
          const next = { ...inv };
          for (const ing of INGREDIENTS) next[ing] -= SALAD_RECIPE[ing];
          return next;
        });
        setSalads((list) => [salad, ...list]);
      }
    } catch {
      showToast(made > 0 ? `Crafted ${made}, then something went wrong.` : "Could not craft the salad.");
    }
    if (made > 0) {
      setCelebrating(true);
      window.setTimeout(() => setCelebrating(false), 1600);
      router.refresh();
    }
    setBusyCraft(false);
  }

  async function redeem(count: number, note: string) {
    setRedeeming(false);
    const prev = salads;
    // Optimistic: the oldest ready salads, with one shared time and note.
    const at = new Date().toISOString();
    const chosen = new Set(
      [...salads]
        .filter((s) => !s.redeemed_at)
        .sort((a, b) => (a.created_at < b.created_at ? -1 : 1))
        .slice(0, count)
        .map((s) => s.id),
    );
    setSalads((list) =>
      list.map((s) =>
        chosen.has(s.id) ? { ...s, redeemed_at: at, reward_note: note.trim() || null } : s,
      ),
    );
    try {
      await redeemSalads(count, note);
      showToast(
        `${count} ${count === 1 ? "salad" : "salads"} redeemed — enjoy ${formatChf(count * SALAD_VALUE_CHF)}`,
      );
      router.refresh();
    } catch {
      setSalads(prev);
      showToast("Could not redeem the salads.");
    }
  }

  // ----- render -----

  const bank = (
    <section aria-label="Salads ready" className="card relative overflow-hidden p-5">
      <div className="flex items-center gap-4">
        <ArtTile src={art.salad} alt="Caprese salad" size={72} warm />
        <div className="min-w-0 flex-1">
          <p className="text-sm text-neutral-400">Ready to redeem</p>
          <p className="flex items-baseline gap-2">
            <span
              key={ready}
              className="inline-block animate-count-pulse text-4xl font-bold tabular-nums tracking-tight text-neutral-50"
            >
              {ready}
            </span>
            <span className="text-base font-medium text-neutral-400">
              {ready === 1 ? "salad" : "salads"}
            </span>
          </p>
          <p className={`text-base font-semibold tabular-nums ${ready > 0 ? MONEY : "text-neutral-500"}`}>
            ≈ {formatChf(ready * SALAD_VALUE_CHF)}
          </p>
        </div>
      </div>
      <button
        onClick={() => setRedeeming(true)}
        disabled={ready === 0}
        className="btn-primary mt-4 w-full"
      >
        <Gift className="h-4 w-4" />
        {ready > 1 ? "Redeem salads" : "Redeem salad"}
      </button>
      <p className="mt-3 text-xs leading-relaxed text-neutral-500">
        One salad ≈ {formatChf(SALAD_VALUE_CHF)} to spend on something real.
      </p>
    </section>
  );

  const drawArea = (
    <section aria-label="Draw cards" className="card p-5">
      {table.length === 0 ? (
        <>
          <div className="flex items-center gap-4">
            <MiniDeck art={art.tomato} empty={picks === 0} />
            <div className="min-w-0 flex-1">
              <p className="text-base font-semibold text-neutral-50">
                {picks > 0
                  ? `${picks} ${picks === 1 ? "card" : "cards"} to draw`
                  : "No picks right now"}
              </p>
              <p className="mt-0.5 text-sm leading-snug text-neutral-400">
                {picks > 0
                  ? "Every pick draws one ingredient."
                  : "Focus, finish tasks and goals to earn picks."}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setEarnOpen(true)}
              className="icon-btn -mr-2 -mt-1 self-start"
              aria-label="How to earn picks"
              title="How to earn picks"
            >
              <Info className="h-5 w-5" />
            </button>
          </div>
          {picks > 0 && (
            <div className="mt-4 grid grid-cols-2 gap-2">
              <button
                onClick={() => draw(1)}
                disabled={busyDraw}
                title="Draw (D)"
                className="btn-primary"
              >
                Draw 1
              </button>
              <button
                onClick={() => draw(picks)}
                disabled={busyDraw || picks < 2}
                className="btn-plain"
              >
                Draw all {picks}
              </button>
            </div>
          )}
        </>
      ) : (
        <>
          <p className="text-sm text-neutral-300">
            {unflipped > 0
              ? `Tap a card to flip it — ${unflipped} left.`
              : "All revealed and added to your ingredients."}
          </p>
          <div className="mt-4 grid grid-cols-3 justify-items-center gap-3 sm:grid-cols-4">
            {table.map((card, i) => (
              <FlipCard
                key={card.id}
                ingredient={card.ingredient}
                art={art[card.ingredient]}
                flipped={card.flipped}
                dealDelay={i * 90}
                onFlip={() => flip(card.id)}
              />
            ))}
          </div>
          {unflipped === 0 && (
            <button onClick={() => setTable([])} className="btn-plain mt-4 w-full">
              {picks > 0
                ? `Back to the deck (${picks} ${picks === 1 ? "pick" : "picks"} left)`
                : "Done"}
            </button>
          )}
        </>
      )}
    </section>
  );

  const missing = INGREDIENTS.filter((ing) => inventory[ing] < SALAD_RECIPE[ing])
    .map((ing) => `${SALAD_RECIPE[ing] - inventory[ing]} ${INGREDIENT_META[ing].label.toLowerCase()}`)
    .join(", ");

  const ingredients = (
    <section aria-label="Ingredients" className="card relative overflow-hidden p-5">
      {celebrating && <ConfettiBurst />}
      <h2 className="text-base font-semibold text-neutral-50">Ingredients</h2>
      <ul className="mt-4 grid grid-cols-4 gap-2 sm:gap-3">
        {INGREDIENTS.map((ing) => {
          const have = inventory[ing];
          const need = SALAD_RECIPE[ing];
          const met = have >= need;
          return (
            <li key={ing} className="flex min-w-0 flex-col items-center text-center">
              <span className="relative w-full max-w-[5.5rem]">
                <ArtTile src={art[ing]} alt={INGREDIENT_META[ing].label} fluid />
                {met && (
                  <span className="absolute -right-1 -top-1 flex h-5 w-5 items-center justify-center rounded-full bg-[#86A34A] text-white ring-2 ring-neutral-900">
                    <Check className="h-3 w-3" strokeWidth={3} />
                  </span>
                )}
              </span>
              <p className="mt-2 text-sm font-semibold tabular-nums text-neutral-100">
                <span key={have} className="inline-block animate-count-pulse">
                  {have}
                </span>
                <span className="font-normal text-neutral-500">/{need}</span>
              </p>
              <p className="w-full truncate text-xs text-neutral-500">
                {INGREDIENT_META[ing].label}
              </p>
            </li>
          );
        })}
      </ul>

      <div className="mt-5 flex items-center gap-3 border-t border-neutral-800 pt-4">
        <ArtTile
          src={art.salad}
          alt=""
          size={48}
          warm
          className={celebrating ? "animate-pop-in" : ""}
        />
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold text-neutral-100">Caprese salad</p>
          <p className="truncate text-xs text-neutral-500">
            {canMake > 1
              ? `Enough for ${canMake} salads`
              : canMake === 1
                ? "Ready to craft"
                : `Missing ${missing}`}
          </p>
        </div>
        {canMake > 1 && (
          <button
            onClick={() => craft(canMake)}
            disabled={busyCraft}
            className="btn-plain shrink-0 px-3.5"
          >
            All {canMake}
          </button>
        )}
        <button
          onClick={() => craft(1)}
          disabled={canMake === 0 || busyCraft}
          className={`shrink-0 px-4 ${canMake > 0 ? "btn-primary" : "btn-plain"}`}
        >
          {busyCraft ? "Crafting…" : "Craft"}
        </button>
      </div>
    </section>
  );


  const history =
    redemptions.length > 0 ? (
      <section aria-label="Redeemed">
        <h2 className="flex items-baseline justify-between px-1 text-xs font-semibold uppercase tracking-wide text-neutral-500">
          Redeemed
          <span className={`normal-case tracking-normal ${MONEY}`}>
            {formatChf(redeemedCount * SALAD_VALUE_CHF)}
          </span>
        </h2>
        <ul className="card list-group mt-2 overflow-hidden">
          {redemptions.map((r) => (
            <li key={r.at} className="flex items-center gap-3 px-4 py-3">
              <ArtTile src={art.salad} alt="" size={36} warm />
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm text-neutral-100">{r.note || "A treat"}</p>
                <p className="text-xs text-neutral-500">
                  {formatDMY(new Date(r.at))} · {r.count} {r.count === 1 ? "salad" : "salads"}
                </p>
              </div>
              <span className={`shrink-0 text-sm font-semibold tabular-nums ${MONEY}`}>
                {formatChf(r.count * SALAD_VALUE_CHF)}
              </span>
            </li>
          ))}
        </ul>
      </section>
    ) : null;

  return (
    <div className="mx-auto w-full max-w-xl flex-1 px-4 pt-5 pb-page sm:px-6 sm:pt-6 lg:max-w-5xl">
      <PageHeader
        title="Pantry"
        meta={
          <button
            type="button"
            onClick={() => setEarnOpen(true)}
            title="How to earn picks"
            className="flex items-center gap-1.5 rounded-full bg-neutral-900 px-3 py-1 text-sm text-neutral-200 transition-opacity active:opacity-60"
          >
            <Layers className="h-3.5 w-3.5 text-accent" />
            <span
              key={picks}
              className="inline-block animate-count-pulse font-semibold tabular-nums"
            >
              {picks}
            </span>
            {picks === 1 ? "pick" : "picks"}
          </button>
        }
      />

      {/* One column on a phone; side by side on a wide screen. */}
      <div className="mt-4 grid gap-4 lg:grid-cols-2 lg:items-start lg:gap-6">
        <div className="flex min-w-0 flex-col gap-4">
          {bank}
          {drawArea}
        </div>
        <div className="flex min-w-0 flex-col gap-4 lg:gap-6">
          {ingredients}
          {history}
        </div>
      </div>

      {earnOpen && <EarnSheet onClose={() => setEarnOpen(false)} />}

      {redeeming && (
        <RedeemSheet ready={ready} onConfirm={redeem} onClose={() => setRedeeming(false)} />
      )}

      <Toast message={toast} onDismiss={dismissToast} />
    </div>
  );
}

/**
 * An illustration in its tile. The tile has a fixed size (or fills its
 * column, `fluid`, as a square); the art inside is scaled to fit and keeps
 * its proportions.
 */
function ArtTile({
  src,
  alt,
  size,
  fluid = false,
  warm = false,
  className = "",
}: {
  src: string;
  alt: string;
  size?: number;
  fluid?: boolean;
  /** The cream plate colour (salads); ingredients sit on the dark card tone. */
  warm?: boolean;
  className?: string;
}) {
  return (
    <span
      className={`flex shrink-0 items-center justify-center rounded-2xl ${
        warm ? "bg-[#F6F1E7]" : "bg-neutral-800/80"
      } ${fluid ? "aspect-square w-full p-2.5" : ""} ${className}`}
      // Fixed tiles get their padding in px: a percentage would be taken from
      // the parent's width, not the tile's, and squeeze the art out.
      style={
        fluid
          ? undefined
          : { width: size, height: size, padding: Math.round((size ?? 48) * 0.1) }
      }
    >
      <PantryArt
        src={src}
        alt={alt}
        size={fluid ? 96 : (size ?? 48)}
        className="h-full w-full object-contain"
      />
    </span>
  );
}

/** The face-down deck, small. */
function MiniDeck({ art, empty }: { art: string; empty: boolean }) {
  return (
    <span className={`relative h-[5.5rem] w-16 shrink-0 ${empty ? "opacity-40" : ""}`} aria-hidden>
      <span className="absolute inset-0 -rotate-6 rounded-xl border border-neutral-700/70 bg-neutral-800" />
      <span className="absolute inset-0 rotate-3 rounded-xl border border-neutral-700/70 bg-neutral-800" />
      <span className="absolute inset-0 flex items-center justify-center rounded-xl border border-neutral-600 bg-neutral-800 bg-[repeating-linear-gradient(45deg,transparent,transparent_6px,rgba(255,255,255,0.04)_6px,rgba(255,255,255,0.04)_12px)]">
        <span className="flex h-9 w-9 items-center justify-center rounded-full bg-neutral-950/60">
          <PantryArt src={art} alt="" size={22} className="h-[22px] w-[22px] object-contain" />
        </span>
      </span>
    </span>
  );
}

/** How picks are earned — on demand, not on the page all the time. */
function EarnSheet({ onClose }: { onClose: () => void }) {
  return (
    <Sheet title="How to earn picks" onClose={onClose}>
      <p className="text-sm text-neutral-400">
        Every pick draws one ingredient card.
      </p>
      <h3 className="section-label mt-4 px-1">Focus</h3>
      <EarnList rows={EARN_FOCUS} />
      <p className="mt-1.5 px-1 text-xs leading-relaxed text-neutral-500">
        Hours 5, 10 and 15 pay their bonus instead of the one pick — up to{" "}
        {FOCUS_WEEK_PICKS} picks a week.
      </p>
      <h3 className="section-label mt-4 px-1">Planning</h3>
      <EarnList rows={EARN} />
    </Sheet>
  );
}

function EarnList({ rows }: { rows: EarnRow[] }) {
  return (
    <ul className="card list-group mt-1.5 overflow-hidden bg-neutral-800/60">
      {rows.map(({ icon: Icon, label, picks: n }) => (
        <li key={label} className="flex items-center gap-3 px-4 py-3 text-sm">
          <Icon className="h-4 w-4 shrink-0 text-neutral-400" />
          <span className="min-w-0 flex-1 text-neutral-100">{label}</span>
          <span className="shrink-0 font-semibold tabular-nums text-neutral-50">+{n}</span>
        </li>
      ))}
    </ul>
  );
}

/** Choose how many salads to cash in, see what they are worth, say what for. */
function RedeemSheet({
  ready,
  onConfirm,
  onClose,
}: {
  ready: number;
  onConfirm: (count: number, note: string) => void;
  onClose: () => void;
}) {
  const [count, setCount] = useState(1);
  const [note, setNote] = useState("");
  const quick = [...new Set([1, 2, 5, 10].filter((n) => n < ready).concat(ready))];
  const set = (n: number) => setCount(Math.min(ready, Math.max(1, n)));

  return (
    <Sheet
      title="Redeem salads"
      onClose={onClose}
      onSubmit={(e) => {
        e.preventDefault();
        onConfirm(count, note);
      }}
      submitLabel="Redeem"
      footer={(close) => (
        <div className="ml-auto flex gap-2">
          <button type="button" onClick={close} className="btn-ghost">
            Cancel
          </button>
          <button type="submit" className="btn-primary">
            Redeem {count}
          </button>
        </div>
      )}
    >
      <div className="flex items-center justify-center gap-6 pt-2">
        <button
          type="button"
          onClick={() => set(count - 1)}
          disabled={count <= 1}
          aria-label="One less"
          className="flex h-12 w-12 items-center justify-center rounded-full bg-neutral-800 text-neutral-100 transition-opacity active:opacity-60 disabled:opacity-30"
        >
          <Minus className="h-5 w-5" />
        </button>
        <div className="w-24 text-center" aria-live="polite">
          <p className="text-5xl font-bold tabular-nums tracking-tight text-neutral-50">{count}</p>
          <p className="text-sm text-neutral-400">
            {count === 1 ? "salad" : "salads"} of {ready}
          </p>
        </div>
        <button
          type="button"
          onClick={() => set(count + 1)}
          disabled={count >= ready}
          aria-label="One more"
          className="flex h-12 w-12 items-center justify-center rounded-full bg-neutral-800 text-neutral-100 transition-opacity active:opacity-60 disabled:opacity-30"
        >
          <Plus className="h-5 w-5" />
        </button>
      </div>

      {quick.length > 1 && (
        <div className="mt-4 flex flex-wrap justify-center gap-2" role="group" aria-label="Quick amounts">
          {quick.map((n) => (
            <button
              key={n}
              type="button"
              onClick={() => set(n)}
              aria-pressed={count === n}
              className="chip chip-raised"
            >
              {n === ready ? `All ${n}` : n}
            </button>
          ))}
        </div>
      )}

      <div className="mt-5 rounded-2xl bg-[#86A34A]/10 px-4 py-3 text-center">
        <p className="text-xs text-neutral-400">To spend on something real</p>
        <p className={`text-2xl font-bold tabular-nums ${MONEY}`}>
          ≈ {formatChf(count * SALAD_VALUE_CHF)}
        </p>
      </div>

      <label className="mt-5 block">
        <span className="section-label">What are you getting?</span>
        <textarea
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder="e.g. new running shoes, a weekend away…"
          rows={2}
          className="field mt-1.5 resize-none leading-relaxed"
        />
      </label>
    </Sheet>
  );
}

/** Small CSS-only confetti burst used when a salad is crafted. */
function ConfettiBurst() {
  const colors = ["#E63946", "#86A34A", "#C7A93B", "#F6F1E7"];
  return (
    <div className="pointer-events-none absolute inset-0 z-10 overflow-hidden">
      {Array.from({ length: 16 }).map((_, i) => {
        const angle = (i / 16) * Math.PI * 2;
        const dist = 70 + (i % 4) * 26;
        return (
          <span
            key={i}
            className="absolute bottom-10 left-12 h-2 w-2 animate-confetti rounded-[2px]"
            style={
              {
                backgroundColor: colors[i % colors.length],
                "--dx": `${Math.round(Math.cos(angle) * dist)}px`,
                "--dy": `${Math.round(Math.sin(angle) * dist - 40)}px`,
                animationDelay: `${(i % 5) * 45}ms`,
              } as React.CSSProperties
            }
          />
        );
      })}
    </div>
  );
}
