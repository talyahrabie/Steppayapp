-- ─────────────────────────────────────────────────────────────────────────────
-- StePPay migration 2026-11-29 — profiles + avatars (profile cloud sync).
--
-- Owner step: run this ONCE in the Supabase dashboard
-- (SQL Editor → New query → paste → Run) to activate profile cloud
-- sync (display name + avatar). The same section is included in
-- supabase/schema.sql, so a fresh full-schema run covers it too.
--
-- Until this runs, the app degrades gracefully: lib/profileSync.ts
-- swallows every failure and the app keeps using the local on-device
-- profile cache exactly as before — nothing breaks.
--
-- Everything here is IDEMPOTENT: safe to re-run.
-- ─────────────────────────────────────────────────────────────────────────────

-- ── Profiles (profile cloud sync, 2026-11-29) ──────────────────────────────
-- One row per user: lib/profileSync.ts upserts the display name and
-- avatar URL on save and reads them back on sign-in, so a reinstall or
-- a new device restores the profile. Own-row RLS throughout.
create table if not exists public.profiles (
  id           uuid primary key references auth.users (id) on delete cascade,
  display_name text,
  avatar_url   text,
  updated_at   timestamptz not null default now()
);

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
