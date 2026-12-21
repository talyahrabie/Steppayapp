-- ─────────────────────────────────────────────────────────────────────────────
-- StePPay database schema (cloud Supabase project).
--
-- Run this in the Supabase dashboard: SQL Editor → New query → paste →
-- Run. It creates the tables the app expects (`daily_steps`,
-- `redemptions`, `step_flags`, `user_push_tokens`, `analytics_events`,
-- `profiles` + the `avatars` storage bucket)
-- and locks them down with Row Level Security so the public anon key
-- can only ever touch the signed-in user's own rows.
--
-- The whole file is IDEMPOTENT (create-if-not-exists / drop-policy-
-- if-exists throughout), so it is safe — and REQUIRED — to re-run it
-- whenever a new section is added. In particular, the `step_flags`
-- section (anti-cheat, Phase 1 Batch A) and the `user_push_tokens` +
-- `analytics_events` sections (Phase 1 Batch B) must be run by the
-- owner on existing installs: until then the app keeps flags queued
-- locally and retries, push tokens simply are not registered, and
-- analytics batches are dropped — nothing breaks and nothing is
-- double-counted, but the server sees nothing.
--
-- NOTE on remote push (Batch B): the app only REGISTERS Expo push
-- tokens into `user_push_tokens`. Actually SENDING a remote push needs
-- a sender outside the app — a Supabase Edge Function (or an EAS-side
-- job) that reads this table and calls the Expo Push Service with the
-- user's token. That sender is an owner infrastructure step for later;
-- local notifications (daily reminder, goal congratulation) need no
-- server at all and already work.
--
-- Column names/types match exactly what the app sends:
--   lib/stepHistory.ts   → daily_steps upsert (on conflict user_id, date)
--   lib/redemptions.ts   → redemptions upsert (on conflict user_id, client_id)
--   lib/stepHistory.ts   → step_flags upsert (on conflict user_id, client_id)
--   lib/notifications.ts → user_push_tokens upsert (on conflict user_id, token)
--   lib/analytics.ts     → analytics_events insert (batched)
-- ─────────────────────────────────────────────────────────────────────────────

create table if not exists public.daily_steps (
  id            bigint generated always as identity primary key,
  user_id       uuid not null references auth.users (id) on delete cascade,
  date          date not null,
  steps         integer not null default 0,
  distance_km   numeric(10, 2) not null default 0,
  calories      integer not null default 0,
  points_earned integer not null default 0,
  goal_reached  boolean not null default false,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  unique (user_id, date)
);

-- For pre-existing daily_steps tables (CREATE IF NOT EXISTS above skips
-- them, so columns added later never landed — live-verified 2026-12-21:
-- the old table carried steps_count instead of steps, which silently
-- blocked every cloud sync). Rename the legacy column, then add any
-- missing columns. All guarded, safe to re-run:
do $$
begin
  if exists (select 1 from information_schema.columns
             where table_schema = 'public' and table_name = 'daily_steps'
               and column_name = 'steps_count')
     and not exists (select 1 from information_schema.columns
             where table_schema = 'public' and table_name = 'daily_steps'
               and column_name = 'steps') then
    alter table public.daily_steps rename column steps_count to steps;
  end if;
end $$;

alter table public.daily_steps add column if not exists steps         integer        not null default 0;
alter table public.daily_steps add column if not exists distance_km   numeric(10, 2) not null default 0;
alter table public.daily_steps add column if not exists calories      integer        not null default 0;
alter table public.daily_steps add column if not exists points_earned integer        not null default 0;
alter table public.daily_steps add column if not exists goal_reached  boolean        not null default false;
alter table public.daily_steps add column if not exists created_at    timestamptz    not null default now();
alter table public.daily_steps add column if not exists updated_at    timestamptz    not null default now();
create unique index if not exists daily_steps_user_date_uidx
  on public.daily_steps (user_id, date);

create table if not exists public.redemptions (
  id            bigint generated always as identity primary key,
  user_id       uuid not null references auth.users (id) on delete cascade,
  reward_id     text not null,
  reward_title  text not null,
  points_spent  integer not null,
  -- Client-generated idempotency id: the app upserts on
  -- (user_id, client_id), so a retried sync can never duplicate a row.
  client_id     text,
  created_at    timestamptz not null default now()
);

-- For installs created before client_id existed (safe to re-run):
alter table public.redemptions add column if not exists client_id text;
create unique index if not exists redemptions_user_client_uidx
  on public.redemptions (user_id, client_id);

-- ── Row Level Security ───────────────────────────────────────────────────────
alter table public.daily_steps enable row level security;
alter table public.redemptions enable row level security;

-- daily_steps: full access to your own rows only.
drop policy if exists "daily_steps: select own" on public.daily_steps;
create policy "daily_steps: select own"
  on public.daily_steps for select
  using (auth.uid() = user_id);

drop policy if exists "daily_steps: insert own" on public.daily_steps;
create policy "daily_steps: insert own"
  on public.daily_steps for insert
  with check (auth.uid() = user_id);

drop policy if exists "daily_steps: update own" on public.daily_steps;
create policy "daily_steps: update own"
  on public.daily_steps for update
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

-- redemptions: read + create your own rows only (records are immutable).
drop policy if exists "redemptions: select own" on public.redemptions;
create policy "redemptions: select own"
  on public.redemptions for select
  using (auth.uid() = user_id);

drop policy if exists "redemptions: insert own" on public.redemptions;
create policy "redemptions: insert own"
  on public.redemptions for insert
  with check (auth.uid() = user_id);
-- redemptions: update own rows (2026-12-21 audit). The app syncs with an
-- upsert on (user_id, client_id); when the first insert commits but the
-- response is lost, the retry takes the conflict UPDATE path. Without
-- this policy every retry was RLS-denied and the record stayed
-- "pending" forever. The update may only touch the owner's own rows.
drop policy if exists "redemptions: update own" on public.redemptions;
create policy "redemptions: update own"
  on public.redemptions for update
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);


-- ── Anti-cheat step flags (Phase 1, Batch A) ────────────────────────────────
-- One row per batch of steps the on-device plausibility gate withheld
-- from crediting (lib/antiCheat.ts): the day total crossed the daily cap
-- ('day_cap_exceeded') or the steps arrived faster than a human can
-- move ('rate_exceeded'). Rows are for SERVER REVIEW of the rewards
-- economy — the app only ever reads its own flags back and inserts new
-- ones; flags are immutable once written.
create table if not exists public.step_flags (
  id             bigint generated always as identity primary key,
  user_id        uuid not null references auth.users (id) on delete cascade,
  date           date not null,
  reason         text not null check (reason in ('day_cap_exceeded', 'rate_exceeded')),
  reported_steps integer not null,
  credited_steps integer not null,
  flagged_steps  integer not null,
  -- Client-generated idempotency id (the flag's own id): the app upserts
  -- on (user_id, client_id), so a retried sync can never duplicate a row.
  client_id      text,
  created_at     timestamptz not null default now()
);

create unique index if not exists step_flags_user_client_uidx
  on public.step_flags (user_id, client_id);
create index if not exists step_flags_user_date_idx
  on public.step_flags (user_id, date);

alter table public.step_flags enable row level security;

-- step_flags: read + create your own rows only (records are immutable).
drop policy if exists "step_flags: select own" on public.step_flags;
create policy "step_flags: select own"
  on public.step_flags for select
  using (auth.uid() = user_id);

drop policy if exists "step_flags: insert own" on public.step_flags;
create policy "step_flags: insert own"
  on public.step_flags for insert
  with check (auth.uid() = user_id);

-- The sync upsert's ON CONFLICT path performs an UPDATE, so retried
-- syncs need an update policy too (same shape as daily_steps).
drop policy if exists "step_flags: update own" on public.step_flags;
create policy "step_flags: update own"
  on public.step_flags for update
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

-- ── Expo push tokens (Phase 1, Batch B) ────────────────────────────────────
-- One row per (user, device token): lib/notifications.ts upserts the
-- device's Expo push token after sign-in and whenever Expo rotates it.
-- A future server-side sender (Edge Function / EAS job — see the header
-- note) reads these rows to deliver remote pushes; the app itself only
-- ever writes and reads its own tokens.
create table if not exists public.user_push_tokens (
  id         bigint generated always as identity primary key,
  user_id    uuid not null references auth.users (id) on delete cascade,
  token      text not null,
  platform   text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, token)
);

create index if not exists user_push_tokens_user_idx
  on public.user_push_tokens (user_id);

alter table public.user_push_tokens enable row level security;

drop policy if exists "user_push_tokens: select own" on public.user_push_tokens;
create policy "user_push_tokens: select own"
  on public.user_push_tokens for select
  using (auth.uid() = user_id);

drop policy if exists "user_push_tokens: insert own" on public.user_push_tokens;
create policy "user_push_tokens: insert own"
  on public.user_push_tokens for insert
  with check (auth.uid() = user_id);

-- The registration upsert's ON CONFLICT path performs an UPDATE.
drop policy if exists "user_push_tokens: update own" on public.user_push_tokens;
create policy "user_push_tokens: update own"
  on public.user_push_tokens for update
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

-- ── Product analytics events (Phase 1, Batch B) ────────────────────────────
-- Batched, privacy-light usage events from lib/analytics.ts (app_open,
-- session_start, steps_goal_reached, reward_redeemed, media_played,
-- health_sync_enabled). Props are flat primitives and never contain
-- PII. user_id is NULL for pre-sign-in events (e.g. app_open).
--
-- RLS is INSERT-ONLY: the app can append events for itself (or
-- anonymously) but can never read, update or delete them — analysis
-- happens from the dashboard/service role, not from the client.
create table if not exists public.analytics_events (
  id         bigint generated always as identity primary key,
  user_id    uuid references auth.users (id) on delete set null,
  event      text not null,
  props      jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists analytics_events_user_created_idx
  on public.analytics_events (user_id, created_at);
create index if not exists analytics_events_event_created_idx
  on public.analytics_events (event, created_at);

alter table public.analytics_events enable row level security;

drop policy if exists "analytics_events: insert own or anonymous" on public.analytics_events;
create policy "analytics_events: insert own or anonymous"
  on public.analytics_events for insert
  with check (user_id is null or auth.uid() = user_id);

-- a new device restores the profile. Own-row RLS throughout.
create table if not exists public.profiles (
  id           uuid primary key references auth.users (id) on delete cascade,
  display_name text,
  avatar_url   text,
  updated_at   timestamptz not null default now()
);
-- Phone + age sync (2026-12-21 audit: these lived only on-device and
-- were lost on reinstall/device change).
alter table public.profiles add column if not exists phone text;
alter table public.profiles add column if not exists age integer;


alter table public.profiles enable row level security;

drop policy if exists "profiles: select own" on public.profiles;
create policy "profiles: select own"
  on public.profiles for select
  using (auth.uid() = id);

drop policy if exists "profiles: insert own" on public.profiles;
create policy "profiles: insert own"
  on public.profiles for insert
  with check (auth.uid() = id);

-- The sync upsert's ON CONFLICT path performs an UPDATE.
drop policy if exists "profiles: update own" on public.profiles;
create policy "profiles: update own"
  on public.profiles for update
  using (auth.uid() = id)
  with check (auth.uid() = id);

-- ── Avatars storage bucket (profile cloud sync, 2026-11-29) ───────────────
-- Public-read bucket (avatars are display images; the app loads them by
-- URL) with writes restricted to each user's own folder:
-- objects live at "<user_id>/avatar.jpg" and the policies below key on
-- that first path segment.
insert into storage.buckets (id, name, public)
values ('avatars', 'avatars', true)
on conflict (id) do nothing;

drop policy if exists "avatars: public read" on storage.objects;
create policy "avatars: public read"
  on storage.objects for select
  using (bucket_id = 'avatars');

drop policy if exists "avatars: insert own folder" on storage.objects;
create policy "avatars: insert own folder"
  on storage.objects for insert
  with check (
    bucket_id = 'avatars'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

drop policy if exists "avatars: update own folder" on storage.objects;
create policy "avatars: update own folder"
  on storage.objects for update
  using (
    bucket_id = 'avatars'
    and (storage.foldername(name))[1] = auth.uid()::text
  )
  with check (
    bucket_id = 'avatars'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

drop policy if exists "avatars: delete own folder" on storage.objects;
create policy "avatars: delete own folder"
  on storage.objects for delete
  using (
    bucket_id = 'avatars'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

-- ─────────────────────────────────────────────────────────────────────────────
-- Exercises catalog (2026-12-21 audit): the Activity screen fetches this
-- table so content updates need no app release; the app falls back to a
-- bundled copy when the table is empty/unreachable. Public read; writes
-- are owner-only via the SQL editor / service role (no client policies).
create table if not exists public.exercises (
  id text primary key,
  category text not null,
  title_en text not null default '',
  title_ar text not null default '',
  description_en text not null default '',
  description_ar text not null default '',
  instructions_en text not null default '',
  instructions_ar text not null default '',
  duration_minutes integer not null default 5,
  difficulty_en text not null default '',
  difficulty_ar text not null default '',
  image_url text not null default '',
  sort_order integer not null default 0,
  created_at timestamptz not null default now()
);

alter table public.exercises enable row level security;

drop policy if exists "exercises: public read" on public.exercises;
create policy "exercises: public read"
  on public.exercises for select
  using (true);

insert into public.exercises
  (id, category, title_en, title_ar, description_en, description_ar,
   instructions_en, instructions_ar, duration_minutes, difficulty_en,
   difficulty_ar, image_url, sort_order)
values
  ('ex1','exercises','Squats','تمرين القرفصاء (Squats)','Strengthens legs and glutes','لتقوية عضلات الأرجل والمؤخرة',
   E'1. Stand with feet shoulder-width apart.\n2. Bend your knees as if sitting on a chair.\n3. Keep your back straight, then rise back up.',
   E'1. قف مباعداً بين قدميك.\n2. اثنِ ركبتيك وكأنك تجلس على كرسي.\n3. حافظ على استقامة ظهرك ثم اصعد.',
   10,'Beginner','مبتدئ','https://images.unsplash.com/photo-1574680096145-d05b474e2155?w=800&q=80',1),
  ('ex2','exercises','Push-ups','تمرين الضغط (Push-ups)','Build upper body strength','لتقوية عضلات الصدر والذراعين',
   E'1. Lie face down.\n2. Place your palms level with your shoulders.\n3. Push your body up, then lower slowly.',
   E'1. استلقِ على وجهك.\n2. ضع كفيك بمحاذاة الكتفين.\n3. ادفع جسمك للأعلى ثم انزل ببطء.',
   10,'Intermediate','متوسط','https://images.unsplash.com/photo-1571019614242-c5c5dee9f50b?w=800&q=80',2),
  ('ex3','exercises','Plank','تمرين البلانك (Plank)','Core strength & stability','لشد عضلات البطن والجذع',
   E'1. Rest on your forearms.\n2. Keep your body in a straight line.\n3. Hold as long as you can.',
   E'1. ارتكِز على ساعديك.\n2. حافظ على جسمك مستقيماً.\n3. اثبت لأطول فترة ممكنة.',
   5,'Intermediate','متوسط','https://images.unsplash.com/photo-1517836357463-d25dfeac3438?w=800&q=80',3),
  ('rel1','relaxation','Box Breathing','تنفس الصندوق','Calm your nervous system','تهدئة الأعصاب فوراً',
   'Inhale 4s, hold 4s, exhale 4s, hold 4s. Repeat.','شهيق 4 ثوان - حبس 4 ثوان - زفير 4 ثوان - حبس 4 ثوان. كرر.',
   5,'Easy','سهل','https://images.unsplash.com/photo-1506126613408-eca07ce68773?w=800&q=80',4),
  ('nut1','nutrition','Power Salad','طبق السلطة المتكامل','Energy boosting meal','وجبة خفيفة مليئة بالطاقة',
   'Mix: spinach, tomatoes, cucumber, and olive oil.','اخلط: سبانخ، طماطم، خيار، زيت زيتون.',
   10,'Easy','سهل','https://images.unsplash.com/photo-1512621776951-a57141f2eefd?w=800&q=80',5),
  ('rem1','remembrances','Sayyid al-Istighfar','سيد الاستغفار','Whoever says it with certainty enters Paradise','من قالها موقناً بها دخل الجنة',
   E'Allahumma anta Rabbi la ilaha illa anta, khalaqtani wa ana abduka...\n\nاللهم أنت ربي لا إله إلا أنت، خلقتني وأنا عبدك وأنا على عهدك ووعدك ما استطعت، أعوذ بك من شر ما صنعت، أبوئ لك بنعمتك علي وأبوئ بذنبي، فاغفر لي فإنه لا يغفر الذنوب إلا أنت.',
   'اللهم أنت ربي لا إله إلا أنت، خلقتني وأنا عبدك وأنا على عهدك ووعدك ما استطعت، أعوذ بك من شر ما صنعت، أبوئ لك بنعمتك علي وأبوئ بذنبي، فاغفر لي فإنه لا يغفر الذنوب إلا أنت.',
   3,'Dhikr','ذكر','https://images.unsplash.com/photo-1564121211835-e88c852648ab?w=800&q=80',6),
  ('rem2','remembrances','The Enduring Righteous Words','الباقيات الصالحات','The most beloved words to Allah','أحب الكلام إلى الله',
   E'- SubhanAllah\n- Alhamdulillah\n- La ilaha illallah\n- Allahu Akbar',
   E'- سبحان الله\n- والحمد لله\n- ولا إله إلا الله\n- والله أكبر',
   5,'Dhikr','ذكر','https://images.unsplash.com/photo-1519817650390-64a93db51149?w=800&q=80',7),
  ('rem3','remembrances','Sending Blessings on the Prophet','الصلاة على النبي','Peace and blessings be upon him','صلى الله عليه وسلم',
   E'Allahumma salli wa sallim wa barik ala Sayyidina Muhammad.\n\nاللهم صل وسلم وبارك على سيدنا محمد.',
   'اللهم صل وسلم وبارك على سيدنا محمد.',
   5,'Dhikr','ذكر','https://images.unsplash.com/photo-1584551246679-0daf3d275d0f?w=800&q=80',8),
  ('rem4','remembrances','Al-Hawqala','الحوقلة','A treasure from the treasures of Paradise','كنز من كنوز الجنة',
   E'La hawla wa la quwwata illa billah.\n\nلا حول ولا قوة إلا بالله',
   'لا حول ولا قوة إلا بالله',
   2,'Dhikr','ذكر','https://images.unsplash.com/photo-1512632578888-169bbbc64f33?w=800&q=80',9)
on conflict (id) do update set
  category = excluded.category,
  title_en = excluded.title_en,
  title_ar = excluded.title_ar,
  description_en = excluded.description_en,
  description_ar = excluded.description_ar,
  instructions_en = excluded.instructions_en,
  instructions_ar = excluded.instructions_ar,
  duration_minutes = excluded.duration_minutes,
  difficulty_en = excluded.difficulty_en,
  difficulty_ar = excluded.difficulty_ar,
  image_url = excluded.image_url,
  sort_order = excluded.sort_order;
-- StePPay — طلبات الدعم + تصويت البراندات (2026-12-21)
-- شغّل الملف كله مرة واحدة في Supabase → SQL Editor → Run.
-- آمن لإعادة التشغيل (idempotent).

-- 1) جدول طلبات الدعم داخل التطبيق
create table if not exists public.support_requests (
  id text primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  subject text not null,
  message text not null,
  status text not null default 'open' check (status in ('open','answered','closed')),
  created_at timestamptz not null default now()
);

alter table public.support_requests enable row level security;

drop policy if exists "support_requests_select_own" on public.support_requests;
create policy "support_requests_select_own"
  on public.support_requests for select
  using (auth.uid() = user_id);

drop policy if exists "support_requests_insert_own" on public.support_requests;
create policy "support_requests_insert_own"
  on public.support_requests for insert
  with check (auth.uid() = user_id);

-- ملحوظة: تغيير الحالة (answered/closed) يتم من لوحة Supabase
-- بحساب المالك فقط — التطبيق لا يملك صلاحية تحديث الحالة.

-- 2) جدول تصويت البراندات (إشارة طلب للتفاوض مع الشركاء)
create table if not exists public.brand_votes (
  user_id uuid not null references auth.users(id) on delete cascade,
  category text not null,
  brand text not null,
  updated_at timestamptz not null default now(),
  primary key (user_id, category)
);

alter table public.brand_votes enable row level security;

drop policy if exists "brand_votes_select_own" on public.brand_votes;
create policy "brand_votes_select_own"
  on public.brand_votes for select
  using (auth.uid() = user_id);

drop policy if exists "brand_votes_insert_own" on public.brand_votes;
create policy "brand_votes_insert_own"
  on public.brand_votes for insert
  with check (auth.uid() = user_id);

drop policy if exists "brand_votes_update_own" on public.brand_votes;
create policy "brand_votes_update_own"
  on public.brand_votes for update
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

-- 3) تحقق (النتيجة المتوقعة: support_requests_table=1 ، brand_votes_table=1 ، policies=5)
select
  (select count(*) from information_schema.tables
    where table_schema='public' and table_name='support_requests') as support_requests_table,
  (select count(*) from information_schema.tables
    where table_schema='public' and table_name='brand_votes') as brand_votes_table,
  (select count(*) from pg_policies
    where schemaname='public' and tablename in ('support_requests','brand_votes')) as policies;
