# Caprese

Personal weekly planning — calendar, tasks, thoughts, a weekly focus timer. Dark, quiet, one tomato-red accent.

## Features

- **One "New" dialog, four kinds** — Task, Event, To do and Goal share a single dialog built for one-handed entry: type the title, tap a day in the two-week strip (or open the full month in place), set *Starts* / *Ends* on the 24-hour clock or tap a duration chip, pick the project from chips (the chosen one wears its colour), and add notes if needed (bold, italic, strikethrough, bullet & numbered lists). An **All day** toggle turns any dated task/event into a date-only entry (no time); goals default to all-day. A **Task** is dated by default but can instead be planned for a calendar week (*Date | Week*): it then has no time on the calendar, shows on that week's plan and in the Planner under its KW (upcoming until the week is over, then *Overdue*), and giving it a date later clears the week. A **To do** is a short reminder — a title, a project and notes; no date, never placed on the calendar grid. It can be given a **calendar week** (a row of the coming weeks, or none) and then shows on that week's plan. Under the hood they are one `entries` table with a `type` discriminator plus an `all_day` flag.
- **Calendar** — Day / Workweek / Week / Month views on desktop; phones get a compact Day / 3 days / Month set (Day by default) plus the week plan; their month view is iPhone-style — big dates, today in red, a dot per entry in its project colour, and the chosen day's entries listed below the grid (tap a day to choose it, tap it again or *Open day* to open it) where a horizontal swipe pages the grid endlessly (one day at a time, or three in the 3-day view; the month view pages by month). A drag past a fifth of the width or a quick flick turns the page, a flick back cancels it; a touch on a page that is still settling catches it, so quick swipes in a row each turn a page, and that touch is never taken as a tap. Monday start, 24h times, "KW" week numbers, dashed 30-minute lines. Hover a 30-minute slot to add (tap it on a phone); drag blocks to move them in 30-minute steps across days. Events and scheduled tasks/goals appear as blocks (a check circle for tasks, a target for goals; goals also get a colored frame).
- **Week plan** — the calendar's own weekly planner, not a tab of its own: on desktop a panel beside the grid (the *Week plan* button, `P`) that grows with the screen (30 % of its width, 384–608 px), on a phone the *Plan* view next to Day / 3 days / Month. It follows the week in view and leads with that week's **to-dos** — tick them off, add one inline, push one to next week, pull in what is still open from earlier weeks or from the to-dos without a week. Three rings show the progress — to-dos, tasks and the week's **focus hours** (filling up to the 5-hour goal; tap it to open the timer), side by side; on a phone the week sits above it as seven days with the colours of what is on (tap a day to open it). The week's tasks & goals are listed underneath (open by default), its events fold away below them. From Friday — and through the week after — the week can be **closed** (the prompt sums the week up, focus time included): as a good week, which pays 3 picks once, or not; a closed week can be reopened. Tasks planned for the week rather than a day ("any day this week") are listed with the week's tasks and can be pushed to next week; the panel, like the phone, shows the week as seven days with the colours of what is on.
- **Planner** — one list that runs by time, the same on phone and desktop: **Overdue** (time has passed — tick it off, plan it again, or cancel it; its dates are the only red on the page), **This week · KW n** and **Next week · KW n+1** (dated items in time order with their day and time on the right — *Today 21:00*, *Thu*, *Until 22:30* for something already running — then what is planned for the week without a day), **Later** (beyond next week, with its date or KW), **No date** (tasks and goals still waiting for a date, to-dos without a week) and a folded **Archive** (the latest 20 with *Show all*, plus links to the archived Partner track and Journal). Tasks, goals and to-dos are mixed; every row leads with its check — round for a task, square for a to-do, a trophy for a goal — so resolving takes one tap, and every resolution, move and delete comes with an **Undo**. Both weeks and No date end in an inline *Add a to-do* row (Enter adds it and keeps the field ready for the next one; `Q` jumps to this week's). Rows stay calm: on desktop their actions (*Plan*, *Cancel*, for to-dos a move to next or this week) take the date's place under the pointer or the keyboard focus; on a phone they sit behind ⋯ in an action sheet (with *Delete*); only overdue rows keep *Plan* and *Cancel* out. The *Plan* dialog offers Today / Tomorrow / Next week, sets date, time and duration — or whole days for an all-day entry — or takes the date away (it then waits under No date). Filters (kind, project, events) live in a sheet behind *Filter*, the active ones show as removable chips under the title, and `/` searches the titles. Every section folds and remembers it. Project management (create, rename, recolor, delete) opens from the filter sheet, with a muted color palette.
- **Thoughts** — a capture inbox. Thoughts are added on this tab: **New** opens a text field, the microphone records a voice note that is transcribed and shown for a quick review before saving (either way you can switch). A thought lives in exactly one place: the **Inbox** until it is sorted, **Sorted** once it belongs to a project (optionally right at capture), the **Archive** once completed — where it can be restored or deleted.
- **Focus** — a weekly productivity timer. Start a session, pause and resume it, finish it with *Done*; an optional note says what it was for. Sessions add up per calendar week, shown in an Apple-style ring: one lap is the **5-hour weekly goal**, the ring keeps going in lighter laps to 10 and 15 hours. Every full hour of the week pays a pick, and the milestone hours pay more instead: hour 5 pays 5, hour 10 pays 7, hour 15 pays 10 — **34 picks** for a full 15-hour week; hours past 15 still count, they just pay nothing more. Picks are paid as the hours fill up — live while the Focus page is open, otherwise when the session is paused or done — and taken back if the week's time is corrected below an hour already paid. A **log** lists the week's sessions by day, with an 8-week chart against the goal line; sessions can be added afterwards (a session you forgot to time), edited and deleted (with Undo) — overlapping sessions and sessions in the future are refused. A session counts for the week it started in; sessions under a minute are dropped, and no session counts for more than 12 hours (a timer left running stops counting there). Only one session runs at a time, across devices; while it runs, the Focus tab wears a dot (green running, orange paused) and, on desktop, its time.
- **Journal (archived)** — one sentence per day, assigned to one of three pillars: Freedom, Health, Relationship. Archived to make room for Focus: it is off the navigation, its entries are shown read-only at `/journal` (linked from the Planner's archive) and its server actions refuse changes, so it pays no picks. Set `JOURNAL_ARCHIVED` to `false` in [`src/lib/features.ts`](src/lib/features.ts) to bring the tab back (streak + per-pillar stats, history grouped by calendar week).
- **Partner (archived)** — the "find a life partner" track of weekly goals and debriefs is archived: it is off the navigation, its goals and notes stay in the database and are shown read-only at `/partner` (linked from the Planner's archive), and its server actions refuse changes. Nothing was deleted — set `PARTNER_ARCHIVED` to `false` in [`src/lib/features.ts`](src/lib/features.ts) and the tab is back exactly as it was (weekly goals closed with an outcome, a difficulty rating and a note; stats, streak and picks by outcome).
- **Pantry (gamification)** — doing things earns *picks*: every hour of focus +1 (hours 5, 10 and 15 of a week +5, +7 and +10 instead), completed task +2, achieved goal +3, +1 for every 3 completed to-dos, and +3 for a week closed as a good one (while the journal was active: journal entry +1, +2 for every 10 consecutive journal days). Each pick draws one card (flip it to reveal): tomato 50 %, basil 20 %, olive oil 20 %, mozzarella 10 % — rolled per card, server-side. Collect 5 tomatoes + 2 basil + 2 olive oil + 1 mozzarella to craft a caprese salad (one at a time or all you have the ingredients for). Each salad is worth roughly **CHF 50** in real life: redeem one or several at once (ten = CHF 500) with a note of what you are getting; the history lists every redemption with its amount and the total. On a phone the page is one column (salads ready and their value first, then drawing, ingredients, history), on a wide screen two; how picks are earned opens in a sheet from the ⓘ in the draw card or from the picks count. Awards are idempotent (a ledger with unique source keys), drawing and crafting run atomically in Postgres functions.
- **Keyboard shortcuts** — app-style single keys (never while typing, never in dialogs): `1–5` switch pages in tab order (Calendar, Planner, Thoughts, Focus, Pantry), `?` shows the full overview (also behind the keyboard button in the top bar), `Esc` closes dialogs. Calendar mirrors Google Calendar: `N` new, `T` today, `D`/`W`/`M` views, `←`/`→` navigate, `P` week plan. Planner: `N` new, `Q` add a to-do for this week, `/` search. Thoughts: `N` new, `V` voice note. Focus: `S` start / pause the timer, `N` add a session. Pantry: `D` draw a card.
- **Phone layout** — full-screen: no top bar, the page runs from the status bar to the bottom edge and the tab bar floats over it as a glass pill (Calendar, Planner, Thoughts, Focus and Pantry, which carries the salad tracker and the picks badge). Content scrolls behind the bar; every scroller keeps `--tabbar-space` free at its end so the last row clears it. Tapping the open tab scrolls back to the top (the calendar jumps to today), and Planner and Thoughts fold their title into a compact bar with *New* once it has scrolled away. Dialogs are bottom sheets that can be flicked away and that follow the on-screen keyboard (via the visual viewport), so nothing ends up underneath it; the entry dialog keeps *Cancel* and *Save* in its title row and opens whole — the keyboard comes with a tap on the title, not on its own. On desktop the same dialogs are centred cards and the tabs live in the top bar.
- **Installable (PWA)** — a web manifest, maskable icons and an Apple touch icon make it installable on the home screen. Every icon — favicon, home-screen icon, the logo in the app — is the same tomato illustration (`public/icons/`, `public/favicon.ico`). On iOS it runs standalone (no browser chrome) from below an opaque black status bar to the bottom edge, with `env(safe-area-inset-*)` padding so nothing hides under the home indicator. (Not `black-translucent`: on iOS 26 that sizes an installed app one status bar short of the screen — WebKit bug 301108 — leaving a dead band at the bottom. An already installed icon picks the change up only once removed and added again.) A deliberately minimal service worker ([`public/sw.js`](public/sw.js)) caches nothing but the icons and an `/offline` fallback page — pages come from live, gated data and are never cached.
- **Gate** — no accounts. A single PIN (env var) unlocks the app; a hashed cookie keeps you signed in for 30 days. PWA assets (manifest, icons, service worker, offline page) stay public so the phone can fetch them outside a session.

### Pantry artwork

The pantry ships with built-in SVG illustrations. To use the nicer hand-made PNG set instead, drop the files into `public/pantry/` as `tomato.png`, `basil.png`, `oil.png`, `mozzarella.png` and `salad.png` — they are picked up automatically (no rebuild needed).

## Setup

1. **Install dependencies**

   ```bash
   npm install
   ```

2. **Database** — the schema (`categories`, `entries`, `journal_entries`, `week_reviews`, `partner_goals`, `thoughts`, `focus_sessions`, pantry tables) is already provisioned in the Supabase project "Caprese App". To recreate it elsewhere, run [`supabase/schema.sql`](supabase/schema.sql) in the SQL editor.

3. **Configure `.env.local`** (copy from [`.env.example`](.env.example))

   ```bash
   APP_PASSWORD=your-pin
   SUPABASE_URL=https://your-project-ref.supabase.co
   SUPABASE_SERVICE_ROLE_KEY=your-service-role-key
   ```

   The service-role key lives under **Project Settings → API Keys → `service_role`**. Without it the UI still runs, but nothing is saved (a banner reminds you).

4. **Run**

   ```bash
   npm run dev
   ```

   Open http://localhost:3000, enter the PIN, plan your week.

## Security & hosting

Keys are stored so they can't be stolen:

- **Never in the repo.** `.env.local` is git-ignored (only the secret-free [`.env.example`](.env.example) template is committed).
- **Never in the browser.** The service-role key is read only in server code. `src/lib/supabase.ts` starts with `import "server-only"`, so the build fails if it is ever pulled into a Client Component — the key cannot end up in the JS bundle.
- **Database locked down.** Row-level security is enabled on every table with **no policies**, so the public anon/publishable key can read and write nothing. Only the Next.js server, holding the secret key, reaches the data.

**Hosting (Vercel / Netlify / …):** do *not* put keys in the code. Add `APP_PASSWORD`, `SUPABASE_URL`, and `SUPABASE_SERVICE_ROLE_KEY` in the host's **Environment Variables** settings (mark the service-role key as *Sensitive* on Vercel so it is write-only after saving). Redeploy to pick them up.

## Stack

- Next.js 16 (App Router, Server Actions), TypeScript, Tailwind CSS 4
- Supabase (Postgres) via `@supabase/supabase-js`, server-side only
- lucide-react icons

## Notes

- The password gate is convenience, not security — fine for uncritical personal planning data.
- Moving and resizing calendar blocks by drag is a mouse affordance — on a phone a touch on the grid scrolls and pages it, and a tap opens the entry.
- Pages are drawn in the browser, not on the server: the layout depends on the viewer's time zone (where 09:00 sits, what counts as today) and device, and the server runs in UTC. The server sends the data and a skeleton (`ClientOnly`).
