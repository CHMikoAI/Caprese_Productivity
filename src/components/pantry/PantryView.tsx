"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import {
  BookOpenText,
  Check,
  CheckCircle2,
  Flame,
  Gift,
  History as HistoryIcon,
  Info,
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
  // The page runs the way the pantry works: ① picks are drawn into
  // ② ingredients, which are crafted into ③ salads, which are redeemed — and
  // the history keeps what they became. One column on a phone; on a wide
  // screen the three steps stand side by side, the history under them.

  const missing = INGREDIENTS.filter((ing) => inventory[ing] < SALAD_RECIPE[ing])
    .map((ing) => `${SALAD_RECIPE[ing] - inventory[ing]} ${INGREDIENT_META[ing].label.toLowerCase()}`)
    .join(", ");
  const drawing = table.length > 0;

  const picksCard = (
    <StepCard
      step={1}
      title="Picks"
      aside={
        // With nothing to draw, the card's own button says it instead.
        (drawing || picks > 0) && (
          <button
            type="button"
            onClick={() => setEarnOpen(true)}
            className="icon-btn -my-2 -mr-2"
            aria-label="How to earn picks"
            title="How to earn picks"
          >
            <Info className="h-[18px] w-[18px]" />
          </button>
        )
      }
      footer={
        drawing ? (
          unflipped === 0 && (
            <button onClick={() => setTable([])} className="btn-plain w-full">
              {picks > 0
                ? `Back to the deck (${picks} ${picks === 1 ? "pick" : "picks"} left)`
                : "Done"}
            </button>
          )
        ) : picks > 0 ? (
          <div className={`grid gap-2 ${picks > 1 ? "grid-cols-2" : ""}`}>
            <button
              onClick={() => draw(1)}
              disabled={busyDraw}
              title="Draw (D)"
              className="btn-primary"
            >
              Draw 1
            </button>
            {picks > 1 && (
              <button onClick={() => draw(picks)} disabled={busyDraw} className="btn-plain">
                Draw all {picks}
              </button>
            )}
          </div>
        ) : (
          <button type="button" onClick={() => setEarnOpen(true)} className="btn-plain w-full">
            How to earn picks
          </button>
        )
      }
    >
      {drawing ? (
        <>
          <p className="text-sm text-neutral-300">
            {unflipped > 0
              ? `Tap a card to flip it — ${unflipped} left.`
              : "All revealed and added to your ingredients."}
          </p>
          <div className="mt-4 grid grid-cols-3 justify-items-center gap-3 sm:grid-cols-4 lg:grid-cols-3">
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
        </>
      ) : (
        <div className="flex items-center gap-4">
          <MiniDeck art={art.tomato} empty={picks === 0} />
          <div className="min-w-0 flex-1">
            <Figure value={picks} unit={picks === 1 ? "card to draw" : "cards to draw"} />
            <p className="mt-1 text-sm leading-snug text-neutral-400">
              {picks > 0
                ? "Every pick draws one ingredient."
                : "Focus, finish tasks and goals to earn picks."}
            </p>
          </div>
        </div>
      )}
    </StepCard>
  );

  const ingredientsCard = (
    <StepCard
      step={2}
      title="Ingredients"
      footer={
        <div className={`grid gap-2 ${canMake > 1 ? "grid-cols-2" : ""}`}>
          <button
            onClick={() => craft(1)}
            disabled={canMake === 0 || busyCraft}
            className={canMake > 0 ? "btn-primary" : "btn-plain"}
          >
            {busyCraft ? "Crafting…" : "Craft salad"}
          </button>
          {canMake > 1 && (
            <button onClick={() => craft(canMake)} disabled={busyCraft} className="btn-plain">
              Craft all {canMake}
            </button>
          )}
        </div>
      }
    >
      <ul className="grid grid-cols-4 gap-2 sm:gap-3">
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
      <p className="mt-4 text-sm leading-snug text-neutral-400">
        {canMake > 1
          ? `Enough for ${canMake} salads.`
          : canMake === 1
            ? "Enough for a salad."
            : `Missing ${missing} for a salad.`}
      </p>
    </StepCard>
  );

  const saladsCard = (
    <StepCard
      step={3}
      title="Salads"
      label="Salads ready"
      aside={
        <span className="text-xs text-neutral-500">
          1 salad ≈ {formatChf(SALAD_VALUE_CHF)}
        </span>
      }
      footer={
        <button
          onClick={() => setRedeeming(true)}
          disabled={ready === 0}
          className={`w-full ${ready > 0 ? "btn-primary" : "btn-plain"}`}
        >
          <Gift className="h-4 w-4" />
          {ready > 1 ? "Redeem salads" : "Redeem salad"}
        </button>
      }
    >
      <div className="flex items-center gap-4">
        {/* a freshly crafted salad lands here */}
        <span className="relative shrink-0">
          <ArtTile
            src={art.salad}
            alt="Caprese salad"
            size={72}
            warm
            className={celebrating ? "animate-pop-in" : ""}
          />
          {celebrating && <ConfettiBurst />}
        </span>
        <div className="min-w-0 flex-1">
          <Figure value={ready} unit={ready === 1 ? "salad ready" : "salads ready"} />
          <p
            className={`mt-0.5 text-base font-semibold tabular-nums ${
              ready > 0 ? MONEY : "text-neutral-500"
            }`}
          >
            ≈ {formatChf(ready * SALAD_VALUE_CHF)}
          </p>
        </div>
      </div>
    </StepCard>
  );

  const history = (
    <section aria-label="History" className="card mt-4 overflow-hidden lg:mt-5">
      <div className="px-5 pb-4 pt-5">
        <CardHeader
          badge={<HistoryIcon className="h-3.5 w-3.5" />}
          title="History"
          aside={
            redeemedCount > 0 && (
              <span className="text-sm tabular-nums text-neutral-500">
                Total{" "}
                <span className={`font-semibold ${MONEY}`}>
                  {formatChf(redeemedCount * SALAD_VALUE_CHF)}
                </span>
              </span>
            )
          }
        />
      </div>
      {redemptions.length > 0 ? (
        <ul className="list-group border-t-[0.5px] border-neutral-800">
          {redemptions.map((r) => {
            const date = formatDMY(new Date(r.at));
            const amount = `${r.count} ${r.count === 1 ? "salad" : "salads"}`;
            return (
              <li key={r.at} className="flex items-center gap-3 px-5 py-3">
                <ArtTile src={art.salad} alt="" size={36} warm />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm text-neutral-100">{r.note || "A treat"}</p>
                  <p className="text-xs text-neutral-500 lg:hidden">
                    {date} · {amount}
                  </p>
                </div>
                {/* wide screens: date and amount in columns of their own */}
                <span className="hidden w-28 shrink-0 text-sm tabular-nums text-neutral-400 lg:block">
                  {date}
                </span>
                <span className="hidden w-24 shrink-0 text-sm tabular-nums text-neutral-400 lg:block">
                  {amount}
                </span>
                <span
                  className={`w-20 shrink-0 text-right text-sm font-semibold tabular-nums ${MONEY}`}
                >
                  {formatChf(r.count * SALAD_VALUE_CHF)}
                </span>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="px-5 pb-5 text-sm text-neutral-500">
          Nothing redeemed yet — what you treat yourself to shows up here.
        </p>
      )}
    </section>
  );

  return (
    <div className="mx-auto w-full max-w-xl flex-1 px-4 pt-5 pb-page sm:px-6 sm:pt-6 lg:max-w-6xl">
      <PageHeader title="Pantry" />

      {/* Side by side the cards share one height, so their actions line up;
          the middle one is a little wider for its four tiles. While cards are
          on the table the row grows with them — the others keep their
          content centred rather than jumping to a height of their own. */}
      <div className="mt-4 grid gap-4 lg:grid-cols-[1fr_1.2fr_1fr] lg:gap-5">
        {picksCard}
        {ingredientsCard}
        {saladsCard}
      </div>
      {history}

      {earnOpen && <EarnSheet onClose={() => setEarnOpen(false)} />}

      {redeeming && (
        <RedeemSheet ready={ready} onConfirm={redeem} onClose={() => setRedeeming(false)} />
      )}

      <Toast message={toast} onDismiss={dismissToast} />
    </div>
  );
}

/** A section's title row: a badge (a step's number, or an icon), the title, and what it adds. */
function CardHeader({
  badge,
  title,
  aside,
}: {
  badge: React.ReactNode;
  title: string;
  aside?: React.ReactNode;
}) {
  return (
    <div className="flex min-h-7 items-center gap-2.5">
      <span
        className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-neutral-800 text-xs font-semibold tabular-nums text-neutral-300"
        aria-hidden
      >
        {badge}
      </span>
      <h2 className="min-w-0 flex-1 truncate text-base font-semibold text-neutral-50">{title}</h2>
      {aside}
    </div>
  );
}

/**
 * One step of the pantry, built the same way every time: its title row, what
 * there is (centred when the card is stretched to its neighbours' height),
 * and its actions at the bottom — one filled button when there is something
 * to do, a quiet one when there is not.
 */
function StepCard({
  step,
  title,
  label,
  aside,
  footer,
  children,
}: {
  step: number;
  title: string;
  /** The region's name, when it should say more than the title. */
  label?: string;
  aside?: React.ReactNode;
  footer?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <section
      aria-label={label ?? title}
      className="card relative flex min-w-0 flex-col overflow-hidden p-5"
    >
      <CardHeader badge={step} title={title} aside={aside} />
      <div className="mt-4 flex flex-1 flex-col justify-center">{children}</div>
      {footer && <div className="mt-5">{footer}</div>}
    </section>
  );
}

/** A step's headline number with what it counts. */
function Figure({ value, unit }: { value: number; unit: string }) {
  return (
    <p className="flex items-baseline gap-2">
      <span
        key={value}
        className="inline-block animate-count-pulse text-4xl font-bold tabular-nums tracking-tight text-neutral-50"
      >
        {value}
      </span>
      <span className="text-base font-medium text-neutral-400">{unit}</span>
    </p>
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

/**
 * Small CSS-only confetti burst used when a salad is crafted — out of the
 * middle of whatever positioned box it sits in (the salad), flying past its
 * edges; the card around it clips them.
 */
function ConfettiBurst() {
  const colors = ["#E63946", "#86A34A", "#C7A93B", "#F6F1E7"];
  return (
    <span className="pointer-events-none absolute inset-0 z-10" aria-hidden>
      {Array.from({ length: 16 }).map((_, i) => {
        const angle = (i / 16) * Math.PI * 2;
        const dist = 70 + (i % 4) * 26;
        return (
          <span
            key={i}
            className="absolute left-1/2 top-1/2 -ml-1 -mt-1 h-2 w-2 animate-confetti rounded-[2px]"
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
    </span>
  );
}
