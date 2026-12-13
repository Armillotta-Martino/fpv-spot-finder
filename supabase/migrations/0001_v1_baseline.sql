-- Migration 0001: the v1 community schema, exactly as it runs on the live project today.
-- Safe to run again: it only adds what is missing. Changes for the rebuild live in 0002 onwards.

-- ---------------------------------------------------------------- people
create table if not exists public.profiles (
  id         uuid primary key references auth.users(id) on delete cascade,
  name       text not null default 'Pilot' check (char_length(name) between 1 and 40),
  is_admin   boolean not null default false,
  banned     boolean not null default false,
  created_at timestamptz not null default now()
);

-- a new sign-in gets a profile, named from the Google account
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, name)
  values (new.id, coalesce(nullif(split_part(coalesce(new.raw_user_meta_data->>'full_name',
                                                      new.raw_user_meta_data->>'name',''),' ',1),''),'Pilot'))
  on conflict (id) do nothing;
  return new;
end $$;
drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- ---------------------------------------------------------------- spots
create table if not exists public.places (
  id         bigint generated always as identity primary key,
  user_id    uuid not null references public.profiles(id) on delete cascade,
  lat        double precision not null check (lat between -90 and 90),
  lon        double precision not null check (lon between -180 and 180),
  kind       text not null default 'bando'
             check (kind in ('bando','ruins','works','site','lot','open','quarry','beach')),
  name       text not null check (char_length(name) between 2 and 80),
  notes      text check (notes is null or char_length(notes) <= 1000),
  rating     smallint check (rating is null or rating between 0 and 5),
  status     text not null default 'ok' check (status in ('ok','hidden','gone')),
  reports    integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists places_box  on public.places (lat, lon);
create index if not exists places_user on public.places (user_id);

create or replace function public.touch_updated() returns trigger
language plpgsql as $$ begin new.updated_at = now(); return new; end $$;
drop trigger if exists places_touch on public.places;
create trigger places_touch before update on public.places
  for each row execute function public.touch_updated();

-- ---------------------------------------------------------------- photos
create table if not exists public.place_photos (
  id         bigint generated always as identity primary key,
  place_id   bigint not null references public.places(id) on delete cascade,
  user_id    uuid not null references public.profiles(id) on delete cascade,
  path       text not null unique,
  status     text not null default 'ok' check (status in ('ok','hidden')),
  created_at timestamptz not null default now()
);
create index if not exists photos_place on public.place_photos (place_id);

-- ---------------------------------------------------------------- reports
create table if not exists public.reports (
  id         bigint generated always as identity primary key,
  place_id   bigint not null references public.places(id) on delete cascade,
  user_id    uuid not null references public.profiles(id) on delete cascade,
  reason     text not null check (reason in ('wrong','gone','private','danger','spam','other')),
  note       text check (note is null or char_length(note) <= 300),
  created_at timestamptz not null default now(),
  unique (place_id, user_id)
);

-- three reports hide a spot until you look at it
create or replace function public.on_report() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  update public.places
     set reports = reports + 1,
         status  = case when reports + 1 >= 3 and status = 'ok' then 'hidden' else status end
   where id = new.place_id;
  return new;
end $$;
drop trigger if exists reports_bump on public.reports;
create trigger reports_bump after insert on public.reports
  for each row execute function public.on_report();

-- ---------------------------------------------------------------- helpers
create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select is_admin from public.profiles where id = auth.uid()), false) $$;
create or replace function public.is_banned() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select banned from public.profiles where id = auth.uid()), false) $$;

-- --------------------------------------------------------------- access
-- who may touch which table at all; the policies below then say which rows
grant usage on schema public to anon, authenticated;
grant select on public.profiles, public.places, public.place_photos to anon, authenticated;
grant insert, update        on public.profiles to authenticated;
grant insert, update, delete on public.places, public.place_photos to authenticated;
grant select, insert         on public.reports to authenticated;
grant usage, select on all sequences in schema public to anon, authenticated;

-- ---------------------------------------------------------------- security
alter table public.profiles     enable row level security;
alter table public.places       enable row level security;
alter table public.place_photos enable row level security;
alter table public.reports      enable row level security;

drop policy if exists profiles_read    on public.profiles;
drop policy if exists profiles_insert  on public.profiles;
drop policy if exists profiles_update  on public.profiles;
drop policy if exists places_read      on public.places;
drop policy if exists places_insert    on public.places;
drop policy if exists places_update    on public.places;
drop policy if exists places_delete    on public.places;
drop policy if exists photos_read      on public.place_photos;
drop policy if exists photos_insert    on public.place_photos;
drop policy if exists photos_delete    on public.place_photos;
drop policy if exists reports_insert   on public.reports;
drop policy if exists reports_read     on public.reports;

-- names are public (they show under a spot). Note: this lets anyone read every admin and ban flag
-- too; 0004 closes that after the switch-over.
create policy profiles_read   on public.profiles for select using (true);
create policy profiles_insert on public.profiles for insert to authenticated with check (id = auth.uid());
create policy profiles_update on public.profiles for update to authenticated
  using (id = auth.uid() or public.is_admin())
  with check (id = auth.uid() or public.is_admin());

-- everyone sees the good spots; you and the admin also see hidden ones
create policy places_read on public.places for select
  using (status = 'ok' or user_id = auth.uid() or public.is_admin());
-- adding: only your own rows, only if you are not banned, at most 30 a day
create policy places_insert on public.places for insert to authenticated with check (
  user_id = auth.uid() and not public.is_banned()
  and (select count(*) from public.places p
        where p.user_id = auth.uid() and p.created_at > now() - interval '1 day') < 30);
create policy places_update on public.places for update to authenticated
  using ((user_id = auth.uid() and not public.is_banned()) or public.is_admin())
  with check ((user_id = auth.uid() and not public.is_banned()) or public.is_admin());
create policy places_delete on public.places for delete to authenticated
  using (user_id = auth.uid() or public.is_admin());

create policy photos_read   on public.place_photos for select
  using (status = 'ok' or user_id = auth.uid() or public.is_admin());
create policy photos_insert on public.place_photos for insert to authenticated with check (
  user_id = auth.uid() and not public.is_banned()
  and (select count(*) from public.place_photos f
        where f.user_id = auth.uid() and f.created_at > now() - interval '1 day') < 60);
create policy photos_delete on public.place_photos for delete to authenticated
  using (user_id = auth.uid() or public.is_admin());

create policy reports_insert on public.reports for insert to authenticated
  with check (user_id = auth.uid());
create policy reports_read   on public.reports for select using (public.is_admin());

-- ---------------------------------------------------------------- photo files
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('place-photos','place-photos', true, 3000000, array['image/jpeg','image/webp'])
on conflict (id) do update
  set public = true, file_size_limit = 3000000, allowed_mime_types = array['image/jpeg','image/webp'];

drop policy if exists photo_files_read   on storage.objects;
drop policy if exists photo_files_write  on storage.objects;
drop policy if exists photo_files_delete on storage.objects;
create policy photo_files_read on storage.objects for select
  using (bucket_id = 'place-photos');
create policy photo_files_write on storage.objects for insert to authenticated with check (
  bucket_id = 'place-photos' and (storage.foldername(name))[1] = auth.uid()::text and not public.is_banned());
create policy photo_files_delete on storage.objects for delete to authenticated using (
  bucket_id = 'place-photos' and ((storage.foldername(name))[1] = auth.uid()::text or public.is_admin()));
