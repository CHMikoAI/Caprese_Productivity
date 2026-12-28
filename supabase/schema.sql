-- Caprese schema — run this once in the Supabase SQL editor.

create extension if not exists pgcrypto;

create table if not exists categories (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  color text not null default '#8E9196',
  created_at timestamptz not null default now()
);

-- One unified table for the four creatable kinds: task, event, goal, todo.
-- They share all fields; `type` is the only discriminator.
--  * event         -> always timed, shown on the calendar; never tracked
--                     (just past or future).
--  * task / goal    -> timed entries show on the calendar; a task with no
--                      start_at is "unscheduled". Their lifecycle is
--                      upcoming (dated, future) -> open (time passed / undated)
--                      -> terminal `status`: done/cancelled (task),
--                      achieved/missed (goal).
--  * todo           -> short reminder, never on the calendar grid (start_at
--                      stays null). It may be planned for a calendar week
--                      (plan_week = that week's Monday) and then shows on that
--                      week's plan. Resolves done/cancelled like a task; every
--                      3 done pays 1 pick. (end_at once held a deadline.)
-- all_day marks date-only entries (no time); goals default to it.
create table if not exists entries (
  id uuid primary key default gen_random_uuid(),
  type text not null check (type in ('task', 'event', 'goal', 'todo')),
  title text not null,
  category_id uuid references categories(id) on delete set null,
  start_at timestamptz,
  end_at timestamptz,
  all_day boolean not null default false,
  description text,           -- rich text stored as sanitized HTML
  status text not null default 'active'
    check (status in ('active', 'done', 'cancelled', 'achieved', 'missed')),
  created_at timestamptz not null default now(),
  constraint entries_event_timed
    check (type <> 'event' or (start_at is not null and end_at is not null))
);

-- `add column if not exists` for databases created before the week plan.
alter table entries add column if not exists plan_week date;

create index if not exists entries_type_idx on entries (type);
create index if not exists entries_plan_week_idx on entries (plan_week)
  where plan_week is not null;

-- Recurring tasks and events (managed in the Planner's "Recurring" tab). A
-- series is one row: the rule, not its occurrences. The app works those out in
-- the viewer's time zone (src/lib/recurrence.ts) and stores one in `entries`
-- only once it differs from the rule — done, moved or skipped — with
-- recurrence_id and occurrence_date (the date the rule gives for it) as key.
--  * weekdays     -> weekly only, 1 = Monday … 7 = Sunday. Empty = any day of
--                    the week: a task on that week's plan (occurrence_date is
--                    the Monday), never at a time.
--  * start_date   -> the first day it can fall on. Sets the beat of `every`
--                    and, for monthly / yearly, the day it falls on (the last
--                    of the month when that is too short).
--  * start_min    -> minutes since midnight, local time. null = all day.
--  * rule_from,
--    history      -> a changed rule counts from rule_from on; the ones before
--                    it are kept with the days they applied to, so changing a
--                    series never rewrites the past.
--  * deleted_at   -> deleted series are only hidden: finished tasks keep their
--                    row, and an Undo brings everything back.
create table if not exists recurrences (
  id uuid primary key default gen_random_uuid(),
  type text not null check (type in ('task', 'event')),
  title text not null,
  category_id uuid references categories(id) on delete set null,
  description text,           -- rich text stored as sanitized HTML
  freq text not null check (freq in ('daily', 'weekly', 'monthly', 'yearly')),
  every int not null default 1 check (every between 1 and 99),
  weekdays smallint[] not null default '{}',
  start_date date not null,
  end_date date,              -- the last day it can fall on; null = no end
  start_min int check (start_min between 0 and 1439),
  duration_min int check (duration_min between 1 and 1440),
  rule_from date,
  history jsonb not null default '[]'::jsonb,
  deleted_at timestamptz,
  created_at timestamptz not null default now(),
  constraint recurrences_weekdays_weekly
    check (
      weekdays <@ '{1,2,3,4,5,6,7}'::smallint[]
      and (freq = 'weekly' or cardinality(weekdays) = 0)
    ),
  constraint recurrences_event_has_day
    check (type <> 'event' or freq <> 'weekly' or cardinality(weekdays) > 0),
  constraint recurrences_time_complete
    check ((start_min is null) = (duration_min is null)),
  constraint recurrences_any_day_untimed
    check (freq <> 'weekly' or cardinality(weekdays) > 0 or start_min is null)
);

alter table entries add column if not exists recurrence_id uuid
  references recurrences(id) on delete set null;
alter table entries add column if not exists occurrence_date date;
alter table entries drop constraint if exists entries_occurrence_has_date;
alter table entries add constraint entries_occurrence_has_date
  check (recurrence_id is null or occurrence_date is not null);
-- One row per occurrence, whichever device touches it first.
create unique index if not exists entries_occurrence_key
  on entries (recurrence_id, occurrence_date);

-- Week plan: a week is reviewed at its end and closed as a good one or not
-- (week_start is that week's Monday). No row = still open. A good week pays
-- picks once ('week_review' in reward_grants, keyed by the week).
create table if not exists week_reviews (
  week_start date primary key,
  successful boolean not null,
  closed_at timestamptz not null default now()
);
create index if not exists entries_start_at_idx on entries (start_at);
create index if not exists entries_status_idx on entries (status);

create table if not exists journal_entries (
  id uuid primary key default gen_random_uuid(),
  entry_date date not null unique,
  pillar text not null check (pillar in ('freedom', 'health', 'relationship')),
  content text not null,
  created_at timestamptz not null default now()
);

-- Thoughts: a fast capture inbox for spontaneous ideas, captured from any device
-- as a voice note (transcribed via Whisper) or typed text. All captures land
-- here `triaged = false` (the "Open" inbox). Triage = tagging a thought to a
-- project (categories) purely for filtering, or marking it done — either way the
-- thought stays forever in the full list. updated_at bumps only on content edits
-- (voice transcripts are often imprecise and get refined later).
create table if not exists thoughts (
  id uuid primary key default gen_random_uuid(),
  content text not null,               -- rich text stored as sanitized HTML
  source text not null check (source in ('voice', 'text')),  -- capture method (not shown)
  linked_project_id uuid references categories(id) on delete set null,
  triaged boolean not null default false,  -- kept in sync with "has a project"
  archived_at timestamptz,             -- set once completed; hidden in the archive
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists thoughts_triaged_idx on thoughts (triaged);
create index if not exists thoughts_archived_at_idx on thoughts (archived_at);
create index if not exists thoughts_created_at_idx on thoughts (created_at desc);

-- Partner: the "find a life partner" track, run week by week. Every week gets
-- two or three small, independent goals (week_start is that week's Monday). A
-- goal can only be closed with a debrief — how it went (outcome), how hard it
-- felt (difficulty 1-5) and a short note; the check constraint enforces that.
-- Picks follow the outcome (achieved 2, partial 1, missed 0, see
-- 'partner_goal'); a week where every goal was at least partly achieved pays a
-- bonus ('partner_week').
create table if not exists partner_goals (
  id uuid primary key default gen_random_uuid(),
  week_start date not null,            -- Monday of the week the goal belongs to
  title text not null,
  notes text,                          -- how it went: what worked, what didn't
  difficulty smallint check (difficulty between 1 and 5),  -- how hard it felt
  outcome text check (outcome in ('achieved', 'partial', 'missed')),
  done_at timestamptz,                 -- null = still open
  position int not null default 0,     -- order within the week
  created_at timestamptz not null default now()
);

-- `add column if not exists` for databases created before these columns did.
alter table partner_goals
  add column if not exists difficulty smallint
    check (difficulty between 1 and 5);
alter table partner_goals
  add column if not exists outcome text
    check (outcome in ('achieved', 'partial', 'missed'));

-- Goals closed before outcomes existed counted as fully achieved.
update partner_goals set outcome = 'achieved'
where done_at is not null and outcome is null;

alter table partner_goals drop constraint if exists partner_goals_done_needs_debrief;
alter table partner_goals add constraint partner_goals_done_needs_debrief
  check (
    done_at is null
    or (
      outcome is not null
      and difficulty is not null
      and notes is not null
      and btrim(notes) <> ''
    )
  );

create index if not exists partner_goals_week_idx
  on partner_goals (week_start desc, position);

-- One row per tracked week, holding the week's takeaway (the one thing to carry
-- forward). Written once the week is finished; optional.
create table if not exists partner_weeks (
  week_start date primary key,
  takeaway text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Focus: the weekly productivity timer. One row per stretch of productive
-- work. A running session has no ended_at; a paused one also has paused_at (the
-- moment it stopped). Its time is the span minus its pauses — once it is done
-- that is stored as duration_seconds, which is what its week adds up (and what
-- a correction changes). week_start is the Monday of the week it counts for, in
-- local time (sent by the app). Every full hour of a week pays picks ('focus'
-- in reward_grants, keyed by week and hour): 1 an hour, the 5th 5, the 10th 7,
-- the 15th 10 — nothing past 15. Unlike other awards they are taken back when
-- a correction or a delete leaves the week with fewer hours.
create table if not exists focus_sessions (
  id uuid primary key default gen_random_uuid(),
  week_start date not null,
  started_at timestamptz not null,
  ended_at timestamptz,                -- null = running or paused
  paused_at timestamptz,               -- set while paused
  paused_seconds int not null default 0,
  duration_seconds int,                -- productive time, once done
  note text,                           -- what it was for
  created_at timestamptz not null default now(),
  constraint focus_sessions_week_monday check (extract(isodow from week_start) = 1),
  constraint focus_sessions_paused_nonnegative check (paused_seconds >= 0),
  constraint focus_sessions_duration_range
    check (duration_seconds is null or duration_seconds between 0 and 86400),
  constraint focus_sessions_done_has_duration
    check ((ended_at is null) = (duration_seconds is null)),
  constraint focus_sessions_ends_after_start
    check (ended_at is null or ended_at >= started_at),
  constraint focus_sessions_done_not_paused
    check (ended_at is null or paused_at is null)
);

-- One timer: at most one session is running (or paused) at any time.
create unique index if not exists focus_sessions_one_open
  on focus_sessions ((true)) where ended_at is null;
create index if not exists focus_sessions_week_idx
  on focus_sessions (week_start, started_at);

-- ---------------------------------------------------------------------------
-- Pantry gamification: picks are earned via focus/tasks/goals, spent on
-- card draws; drawn ingredients are crafted into caprese salads.

create table if not exists salads (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  redeemed_at timestamptz,
  reward_note text
);

-- Ledger of earned picks. unique (source, source_key) makes every award
-- idempotent: re-completing a task or re-saving a journal day never pays twice.
create table if not exists reward_grants (
  id uuid primary key default gen_random_uuid(),
  source text not null check (source in ('journal', 'task', 'goal', 'journal_streak',
                                        'todo_streak', 'partner_goal', 'partner_week',
                                        'week_review', 'focus')),
  source_key text not null,
  picks int not null check (picks > 0),
  created_at timestamptz not null default now(),
  unique (source, source_key)
);

-- `create table if not exists` leaves an existing table's check untouched, so
-- restate the source list for databases created before a source was added.
alter table reward_grants drop constraint if exists reward_grants_source_check;
alter table reward_grants add constraint reward_grants_source_check
  check (source in ('journal', 'task', 'goal', 'journal_streak', 'todo_streak',
                    'partner_goal', 'partner_week', 'week_review', 'focus'));

-- One row per drawn card; salad_id is set when the ingredient is spent.
create table if not exists card_draws (
  id uuid primary key default gen_random_uuid(),
  ingredient text not null check (ingredient in ('tomato', 'basil', 'oil', 'mozzarella')),
  salad_id uuid references salads(id) on delete set null,
  created_at timestamptz not null default now()
);

create index if not exists card_draws_open_idx
  on card_draws (ingredient) where salad_id is null;

-- Picks earned minus cards drawn.
create or replace function picks_available()
returns int
language sql
as $$
  select coalesce((select sum(picks) from reward_grants), 0)::int
       - (select count(*) from card_draws)::int;
$$;

-- Draw `draw_count` cards atomically. Rates per card (not per set):
-- tomato 50 %, basil 20 %, oil 20 %, mozzarella 10 %.
-- Keep in sync with INGREDIENT_META in src/lib/rewards.ts (display only).
create or replace function draw_cards(draw_count int)
returns text[]
language plpgsql
as $$
declare
  available int;
  result text[] := '{}';
  roll double precision;
  ingredient_name text;
begin
  if draw_count < 1 or draw_count > 100 then
    raise exception 'draw count out of range';
  end if;

  -- Serialize pantry writes so the balance check cannot race.
  perform pg_advisory_xact_lock(hashtext('caprese_pantry'));

  available := picks_available();
  if available < draw_count then
    raise exception 'not enough picks';
  end if;

  for i in 1..draw_count loop
    roll := random();
    ingredient_name := case
      when roll < 0.50 then 'tomato'
      when roll < 0.70 then 'basil'
      when roll < 0.90 then 'oil'
      else 'mozzarella'
    end;
    insert into card_draws (ingredient) values (ingredient_name);
    result := result || ingredient_name;
  end loop;

  return result;
end;
$$;

-- Craft one salad from 5 tomatoes, 2 basil, 2 oil, 1 mozzarella (oldest cards
-- are spent first). Keep in sync with SALAD_RECIPE in src/lib/rewards.ts.
create or replace function craft_caprese_salad()
returns uuid
language plpgsql
as $$
declare
  new_salad uuid;
begin
  perform pg_advisory_xact_lock(hashtext('caprese_pantry'));

  if (select count(*) from card_draws where salad_id is null and ingredient = 'tomato') < 5
     or (select count(*) from card_draws where salad_id is null and ingredient = 'basil') < 2
     or (select count(*) from card_draws where salad_id is null and ingredient = 'oil') < 2
     or (select count(*) from card_draws where salad_id is null and ingredient = 'mozzarella') < 1
  then
    raise exception 'not enough ingredients';
  end if;

  insert into salads default values returning id into new_salad;

  update card_draws set salad_id = new_salad
  where id in (
    select id from (
      select id, ingredient,
             row_number() over (partition by ingredient order by created_at, id) as rn
      from card_draws
      where salad_id is null
    ) ranked
    where (ingredient = 'tomato' and rn <= 5)
       or (ingredient = 'basil' and rn <= 2)
       or (ingredient = 'oil' and rn <= 2)
       or (ingredient = 'mozzarella' and rn <= 1)
  );

  return new_salad;
end;
$$;

-- The app talks to the database exclusively through the Next.js server using
-- the secret (service-role) key. RLS stays enabled with no policies, so the
-- public anon/publishable keys cannot read or write anything.
alter table categories enable row level security;
alter table entries enable row level security;
alter table recurrences enable row level security;
alter table journal_entries enable row level security;
alter table thoughts enable row level security;
alter table partner_goals enable row level security;
alter table partner_weeks enable row level security;
alter table week_reviews enable row level security;
alter table focus_sessions enable row level security;
alter table salads enable row level security;
alter table reward_grants enable row level security;
alter table card_draws enable row level security;

-- Optional starter categories
insert into categories (name, color) values
  ('Work', '#6E7F98'),
  ('Personal', '#7C8B6F'),
  ('Health', '#A67C7C')
on conflict (name) do nothing;
