-- Migration 0002: accounts and community for the rebuilt app.
-- Adds reviews, saved spots, flights, private settings, the shared scan cache, photos and reports
-- for any spot (not only shared ones), moderation tools and "Delete my account".
-- Keeps the old app working while both run: old tables and columns stay, only widened.
-- Safe to run again.

-- ---------------------------------------------------------------- closing two holes in 0001
-- 1. A pilot could set is_admin or banned on their own profile. Only an admin (or the database
--    owner, from the Supabase dashboard) may change those two columns now.
-- 2. A pilot could un-hide their own reported spot or reset its report count. Moderation columns
--    (status, reports) and the owner column can only be set by an admin now; for everyone else
--    new rows start as 'ok' with 0 reports and changing them is refused.
-- These two triggers run with the caller's rights on purpose: current_user is then the pilot's role
-- ('authenticated'), while moderation functions below run as the owner and pass.
create or replace function public.guard_profile() returns trigger
language plpgsql set search_path = public as $$
begin
  if current_user not in ('anon', 'authenticated') or public.is_admin() then return new; end if;
  if tg_op = 'INSERT' then
    new.is_admin := false;
    new.banned := false;
  elsif new.is_admin is distinct from old.is_admin or new.banned is distinct from old.banned or new.id <> old.id then
    raise exception 'only an admin can change this' using errcode = '42501';
  end if;
  return new;
end $$;
-- A pilot's own flags. The rebuilt app reads them here, so 0004 can hide the flag columns from
-- everyone once the old app (which reads them from the table) is switched off.
create or replace function public.my_profile()
returns table (id uuid, name text, is_admin boolean, banned boolean)
language sql stable security definer set search_path = public as $$
  select p.id, p.name, p.is_admin, p.banned from public.profiles p where p.id = auth.uid() $$;
revoke execute on function public.my_profile() from public, anon;
grant execute on function public.my_profile() to authenticated;

drop trigger if exists profiles_guard on public.profiles;
create trigger profiles_guard before insert or update on public.profiles
  for each row execute function public.guard_profile();

create or replace function public.guard_moderation() returns trigger
language plpgsql set search_path = public as $$
begin
  if current_user not in ('anon', 'authenticated') or public.is_admin() then
    return new;
  end if;
  if tg_op = 'INSERT' then
    new.status := 'ok';
    new.reports := 0;
    new.created_at := now();             -- the daily limits count this: never trust the browser's
  elsif new.status is distinct from old.status or new.reports is distinct from old.reports
     or new.user_id is distinct from old.user_id then
    raise exception 'only an admin can change this' using errcode = '42501';
  end if;
  return new;
end $$;

drop trigger if exists places_guard on public.places;
create trigger places_guard before insert or update on public.places
  for each row execute function public.guard_moderation();

-- ---------------------------------------------------------------- photos of any spot
-- A spot key names any spot: 'place:42' (shared by a pilot), 'osm:way123' (from OpenStreetMap)
-- or 'pin:7.85364,98.33024' (a dropped pin). The old app's photos keep their place_id.
alter table public.place_photos alter column place_id drop not null;
alter table public.place_photos add column if not exists spot_key text;
alter table public.place_photos add column if not exists reports integer not null default 0;
update public.place_photos set spot_key = 'place:' || place_id where spot_key is null and place_id is not null;

create or replace function public.photo_key() returns trigger
language plpgsql as $$
begin
  if new.spot_key is null and new.place_id is not null then
    new.spot_key := 'place:' || new.place_id;
  elsif new.place_id is null and new.spot_key ~ '^place:[0-9]+$' then
    new.place_id := substring(new.spot_key from 7)::bigint;
  end if;
  return new;
end $$;
drop trigger if exists photos_key on public.place_photos;
create trigger photos_key before insert on public.place_photos
  for each row execute function public.photo_key();
drop trigger if exists photos_guard on public.place_photos;
create trigger photos_guard before insert or update on public.place_photos
  for each row execute function public.guard_moderation();

do $$ begin
  alter table public.place_photos add constraint photos_key_ok
    check (spot_key is not null and spot_key ~ '^(place|osm|pin):[a-z0-9.,:-]{1,60}$');
exception when duplicate_object then null; end $$;
create index if not exists photos_spot on public.place_photos (spot_key);
create index if not exists photos_user on public.place_photos (user_id, created_at);

-- ---------------------------------------------------------------- reviews
create table if not exists public.reviews (
  id         bigint generated always as identity primary key,
  spot_key   text not null check (spot_key ~ '^(place|osm|pin):[a-z0-9.,:-]{1,60}$'),
  user_id    uuid not null references public.profiles(id) on delete cascade,
  stars      smallint not null check (stars between 1 and 5),
  comment    text check (comment is null or char_length(comment) <= 500),
  status     text not null default 'ok' check (status in ('ok','hidden')),
  reports    integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (spot_key, user_id)
);
create index if not exists reviews_user on public.reviews (user_id, created_at);
drop trigger if exists reviews_touch on public.reviews;
create trigger reviews_touch before update on public.reviews
  for each row execute function public.touch_updated();
drop trigger if exists reviews_guard on public.reviews;
create trigger reviews_guard before insert or update on public.reviews
  for each row execute function public.guard_moderation();

-- ---------------------------------------------------------------- my spots (private)
create table if not exists public.saved_spots (
  id         bigint generated always as identity primary key,
  user_id    uuid not null references public.profiles(id) on delete cascade,
  spot_key   text not null check (char_length(spot_key) <= 64),
  lat        double precision not null check (lat between -90 and 90),
  lon        double precision not null check (lon between -180 and 180),
  name       text not null check (char_length(name) between 1 and 80),
  kind       text not null default '' check (char_length(kind) <= 40),
  note       text check (note is null or char_length(note) <= 300),
  created_at timestamptz not null default now(),
  unique (user_id, spot_key)
);

create table if not exists public.flights (
  id         bigint generated always as identity primary key,
  user_id    uuid not null references public.profiles(id) on delete cascade,
  spot_key   text not null check (char_length(spot_key) <= 64),
  lat        double precision not null check (lat between -90 and 90),
  lon        double precision not null check (lon between -180 and 180),
  name       text not null check (char_length(name) between 1 and 80),
  flown_on   date not null check (flown_on between date '2000-01-01' and current_date + 1),
  created_at timestamptz not null default now()
);
create index if not exists flights_user on public.flights (user_id, flown_on desc);

create table if not exists public.profile_settings (
  user_id    uuid primary key references public.profiles(id) on delete cascade,
  settings   jsonb not null check (pg_column_size(settings) <= 2000),
  updated_at timestamptz not null default now()
);

-- ---------------------------------------------------------------- shared scan cache
-- One row per map tile (0.1 x 0.1 degrees) and scoring version: the raw OpenStreetMap candidates
-- and hazards, packed. Everyone reads; signed-in pilots write what they scanned.
create table if not exists public.scan_tiles (
  v          smallint not null check (v between 1 and 100),
  tx         integer  not null check (tx between 0 and 3600),
  ty         integer  not null check (ty between 0 and 1800),
  payload    text     not null check (char_length(payload) <= 400000 and payload ~ '^(gz|js):'),
  written_by uuid references public.profiles(id) on delete set null,
  written_at timestamptz not null default now(),
  primary key (v, tx, ty)
);
create index if not exists scan_tiles_writer on public.scan_tiles (written_by, written_at);

create or replace function public.stamp_tile() returns trigger
language plpgsql as $$
begin
  new.written_at := now();               -- the server's clock, not the browser's
  if current_user in ('anon', 'authenticated') then new.written_by := auth.uid(); end if;
  return new;
end $$;
drop trigger if exists scan_tiles_stamp on public.scan_tiles;
create trigger scan_tiles_stamp before insert or update on public.scan_tiles
  for each row execute function public.stamp_tile();

-- ---------------------------------------------------------------- reports on anything
-- The old app's rows have place_id; the new ones say what (target) and which (target_id).
alter table public.reports alter column place_id drop not null;
alter table public.reports add column if not exists target text;
alter table public.reports add column if not exists target_id bigint;
update public.reports set target = 'place', target_id = place_id where target is null;

create or replace function public.report_target() returns trigger
language plpgsql as $$
begin
  if current_user in ('anon', 'authenticated') then new.created_at := now(); end if;
  if new.target is null and new.place_id is not null then
    new.target := 'place';
    new.target_id := new.place_id;
  elsif new.target = 'place' and new.place_id is null then
    new.place_id := new.target_id;
  end if;
  return new;
end $$;
drop trigger if exists reports_target on public.reports;
create trigger reports_target before insert on public.reports
  for each row execute function public.report_target();

do $$ begin
  alter table public.reports add constraint reports_target_ok
    check (target in ('place','photo','review','meetup','comment') and target_id is not null);
exception when duplicate_object then null; end $$;
create unique index if not exists reports_once on public.reports (target, target_id, user_id);
create index if not exists reports_user on public.reports (user_id, created_at);

-- three reports hide anything until an admin looks at it
create or replace function public.on_report() returns trigger
language plpgsql security definer set search_path = public as $$
declare tbl text := case new.target
  when 'place' then 'places' when 'photo' then 'place_photos' when 'review' then 'reviews'
  when 'meetup' then 'meetups' when 'comment' then 'meetup_comments' end;
begin
  if tbl is null or to_regclass('public.' || tbl) is null then return new; end if;
  execute format(
    'update public.%I set reports = reports + 1,
       status = case when reports + 1 >= 3 and status = ''ok'' then ''hidden'' else status end
     where id = $1', tbl) using new.target_id;
  return new;
end $$;

-- ---------------------------------------------------------------- access
-- Supabase gives anon and authenticated every right on new tables by default; take them all back
-- first, so only the rights below apply (column lists included).
revoke all on public.reviews, public.scan_tiles, public.saved_spots, public.flights, public.profile_settings
  from anon, authenticated;
grant select on public.reviews, public.scan_tiles to anon, authenticated;
grant insert, delete on public.reviews to authenticated;
-- the key columns too, so the app can upsert; the policy keeps user_id your own
grant update (spot_key, user_id, stars, comment) on public.reviews to authenticated;
grant select, insert, update, delete on public.saved_spots, public.flights, public.profile_settings to authenticated;
grant insert, update on public.scan_tiles to authenticated;
grant usage, select on all sequences in schema public to anon, authenticated;

alter table public.reviews          enable row level security;
alter table public.saved_spots      enable row level security;
alter table public.flights          enable row level security;
alter table public.profile_settings enable row level security;
alter table public.scan_tiles       enable row level security;

drop policy if exists reviews_read   on public.reviews;
drop policy if exists reviews_insert on public.reviews;
drop policy if exists reviews_update on public.reviews;
drop policy if exists reviews_delete on public.reviews;
create policy reviews_read on public.reviews for select
  using (status = 'ok' or user_id = auth.uid() or public.is_admin());
create policy reviews_insert on public.reviews for insert to authenticated with check (
  user_id = auth.uid() and not public.is_banned()
  and (select count(*) from public.reviews r
        where r.user_id = auth.uid() and r.created_at > now() - interval '1 day') < 50);
create policy reviews_update on public.reviews for update to authenticated
  using (user_id = auth.uid() and not public.is_banned())
  with check (user_id = auth.uid());
create policy reviews_delete on public.reviews for delete to authenticated
  using (user_id = auth.uid() or public.is_admin());

-- my spots, flights and settings: nobody else can see them, not even an admin.
-- (Separate read and write rules: a rule that counts its own table cannot also guard reading it.)
drop policy if exists saved_own    on public.saved_spots;
drop policy if exists flights_own  on public.flights;
drop policy if exists settings_own on public.profile_settings;
do $$ declare t text; begin
  foreach t in array array['saved_spots','flights'] loop
    execute format('drop policy if exists %1$s_read on public.%1$I', t);
    execute format('drop policy if exists %1$s_add on public.%1$I', t);
    execute format('drop policy if exists %1$s_change on public.%1$I', t);
    execute format('drop policy if exists %1$s_remove on public.%1$I', t);
    execute format('create policy %1$s_read on public.%1$I for select to authenticated using (user_id = auth.uid())', t);
    execute format('create policy %1$s_change on public.%1$I for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid())', t);
    execute format('create policy %1$s_remove on public.%1$I for delete to authenticated using (user_id = auth.uid())', t);
  end loop;
end $$;
create policy saved_spots_add on public.saved_spots for insert to authenticated with check (
  user_id = auth.uid() and (select count(*) from public.saved_spots s where s.user_id = auth.uid()) < 2000);
create policy flights_add on public.flights for insert to authenticated with check (
  user_id = auth.uid() and (select count(*) from public.flights f where f.user_id = auth.uid()) < 5000);
create policy settings_own on public.profile_settings for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

-- photos: any spot now (the old rules stay, plus the 4-a-spot limit per pilot)
drop policy if exists photos_insert on public.place_photos;
create policy photos_insert on public.place_photos for insert to authenticated with check (
  user_id = auth.uid() and not public.is_banned()
  and (select count(*) from public.place_photos f
        where f.user_id = auth.uid() and f.created_at > now() - interval '1 day') < 60
  and (select count(*) from public.place_photos f
        where f.user_id = auth.uid() and f.spot_key = place_photos.spot_key) < 4
  and path like auth.uid()::text || '/%');

-- photo files: at most 600 kB (the app shrinks photos to about 300 kB), 60 uploads a day, and only
-- your own folder can be listed (public links to shown photos still work: the bucket is public)
update storage.buckets set file_size_limit = 614400 where id = 'place-photos';
drop policy if exists photo_files_read  on storage.objects;
drop policy if exists photo_files_write on storage.objects;
create policy photo_files_read on storage.objects for select using (
  bucket_id = 'place-photos' and ((storage.foldername(name))[1] = auth.uid()::text or public.is_admin()));
create policy photo_files_write on storage.objects for insert to authenticated with check (
  bucket_id = 'place-photos' and (storage.foldername(name))[1] = auth.uid()::text and not public.is_banned()
  and (select count(*) from storage.objects o where o.bucket_id = 'place-photos'
        and (storage.foldername(o.name))[1] = auth.uid()::text and o.created_at > now() - interval '1 day') < 60);

-- the scan cache: anyone reads; a signed-in, not banned pilot writes at most 100 tiles and 20 MB a
-- day and replaces only a tile older than a day (so nobody can keep overwriting fresh data).
-- 100 tiles cover far more than a day's flying; the byte cap keeps the free 500 MB database safe.
drop policy if exists tiles_read   on public.scan_tiles;
drop policy if exists tiles_insert on public.scan_tiles;
drop policy if exists tiles_update on public.scan_tiles;
create policy tiles_read on public.scan_tiles for select using (true);
create or replace function public.my_tiles_today() returns table (n bigint, bytes bigint)
language sql stable security definer set search_path = public as $$
  select count(*), coalesce(sum(char_length(payload)), 0) from public.scan_tiles
   where written_by = auth.uid() and written_at > now() - interval '1 day' $$;
create policy tiles_insert on public.scan_tiles for insert to authenticated with check (
  not public.is_banned()
  and (select n < 100 and bytes < 20000000 from public.my_tiles_today()));
create policy tiles_update on public.scan_tiles for update to authenticated
  using (written_at < now() - interval '1 day' and not public.is_banned())
  with check ((select n < 100 and bytes < 20000000 from public.my_tiles_today()));

-- reports: your own name only, once per thing, at most 30 a day, not when banned.
-- Pilots cannot read reports, so the count runs with the owner's rights.
create or replace function public.my_reports_today() returns bigint
language sql stable security definer set search_path = public as $$
  select count(*) from public.reports where user_id = auth.uid() and created_at > now() - interval '1 day' $$;
drop policy if exists reports_insert on public.reports;
create policy reports_insert on public.reports for insert to authenticated with check (
  user_id = auth.uid() and not public.is_banned() and public.my_reports_today() < 30);

-- ---------------------------------------------------------------- delete my account
-- Removes the sign-in and, through "on delete cascade", the profile, shared spots, photos (rows),
-- reviews, saved spots, flights, settings and reports. Scan tiles stay (they hold no personal
-- data) but lose the writer's id. The app deletes the photo files first.
create or replace function public.delete_my_account() returns void
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid();
begin
  if me is null then raise exception 'not signed in' using errcode = '42501'; end if;
  delete from auth.users where id = me;
end $$;
revoke all on function public.delete_my_account() from public, anon;
grant execute on function public.delete_my_account() to authenticated;

-- ---------------------------------------------------------------- moderation (admins only)
create or replace function public.need_admin() returns void
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'admins only' using errcode = '42501'; end if;
end $$;

-- everything that has reports or is hidden, worst first
create or replace function public.reported_items()
returns table (target text, id bigint, title text, detail text, user_id uuid, author text, status text,
               reports integer, reasons text[], lat double precision, lon double precision)
language plpgsql stable security definer set search_path = public as $$
begin
  perform public.need_admin();
  return query
  with items as (
    select 'place'::text t, p.id, p.name::text ti, coalesce(p.notes, '')::text de, p.user_id u, p.status::text st,
           p.reports r, p.lat la, p.lon lo
      from public.places p where p.reports > 0 or p.status = 'hidden'
    union all
    select 'photo', f.id, f.path, coalesce(f.spot_key, ''), f.user_id, f.status, f.reports, null, null
      from public.place_photos f where f.reports > 0 or f.status = 'hidden'
    union all
    select 'review', v.id, coalesce(v.comment, ''), v.stars || ' stars on ' || v.spot_key, v.user_id, v.status, v.reports, null, null
      from public.reviews v where v.reports > 0 or v.status = 'hidden'
  )
  select i.t, i.id, i.ti, i.de, i.u, coalesce(pr.name, 'Pilot')::text, i.st, i.r,
         coalesce((select array_agg(distinct rp.reason) from public.reports rp
                    where rp.target = i.t and rp.target_id = i.id), '{}'),
         i.la, i.lo
    from items i left join public.profiles pr on pr.id = i.u
   order by i.r desc, i.id desc
   limit 200;
end $$;

create or replace function public.mod_table(p_target text) returns text
language sql immutable as $$
  select case p_target when 'place' then 'places' when 'photo' then 'place_photos' when 'review' then 'reviews'
                       when 'meetup' then 'meetups' when 'comment' then 'meetup_comments' end $$;

create or replace function public.mod_put_back(p_target text, p_id bigint) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform public.need_admin();
  if public.mod_table(p_target) is null then raise exception 'unknown target'; end if;
  -- only a hidden item comes back; a cancelled meetup stays cancelled
  execute format('update public.%I set status = case when status = ''hidden'' then ''ok'' else status end, reports = 0 where id = $1',
                 public.mod_table(p_target)) using p_id;
  delete from public.reports where target = p_target and target_id = p_id;
end $$;

create or replace function public.mod_remove(p_target text, p_id bigint) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform public.need_admin();
  if public.mod_table(p_target) is null then raise exception 'unknown target'; end if;
  delete from public.reports where target = p_target and target_id = p_id;
  execute format('delete from public.%I where id = $1', public.mod_table(p_target)) using p_id;
end $$;

-- ban: the pilot can no longer post, and everything they posted is hidden
create or replace function public.mod_ban(p_user uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform public.need_admin();
  if p_user = auth.uid() then raise exception 'you cannot ban yourself'; end if;
  update public.profiles set banned = true where id = p_user;
  update public.places       set status = 'hidden' where user_id = p_user and status = 'ok';
  update public.place_photos set status = 'hidden' where user_id = p_user and status = 'ok';
  update public.reviews      set status = 'hidden' where user_id = p_user and status = 'ok';
end $$;

revoke all on function public.reported_items(), public.mod_put_back(text, bigint), public.mod_remove(text, bigint),
                       public.mod_ban(uuid) from public, anon;
grant execute on function public.reported_items(), public.mod_put_back(text, bigint), public.mod_remove(text, bigint),
                          public.mod_ban(uuid) to authenticated;
