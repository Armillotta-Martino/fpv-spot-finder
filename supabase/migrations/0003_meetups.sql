-- Migration 0003: meetups. A pilot plans a session at any spot; others say they are going and
-- talk in a short comment thread. Meetups disappear from the app a day after they start.
-- No email, no full name: pilots show as first name and last initial. Safe to run again.

-- ---------------------------------------------------------------- last initial
-- "Ann L." tells two Anns apart without showing a full name. Filled from the Google name.
alter table public.profiles add column if not exists initial text not null default ''
  check (char_length(initial) <= 1);

create or replace function public.last_initial(meta jsonb) returns text
language sql immutable as $$
  select coalesce(upper(left(nullif(
    case when array_length(regexp_split_to_array(trim(coalesce(meta->>'full_name', meta->>'name', '')), '\s+'), 1) > 1
         then (regexp_split_to_array(trim(coalesce(meta->>'full_name', meta->>'name', '')), '\s+'))[
                array_length(regexp_split_to_array(trim(coalesce(meta->>'full_name', meta->>'name', '')), '\s+'), 1)]
    end, ''), 1)), '') $$;

create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, name, initial)
  values (new.id,
          coalesce(nullif(split_part(coalesce(new.raw_user_meta_data->>'full_name',
                                              new.raw_user_meta_data->>'name',''),' ',1),''),'Pilot'),
          public.last_initial(new.raw_user_meta_data))
  on conflict (id) do nothing;
  return new;
end $$;

update public.profiles p set initial = public.last_initial(u.raw_user_meta_data)
  from auth.users u where u.id = p.id and p.initial = '';

-- ---------------------------------------------------------------- meetups
create table if not exists public.meetups (
  id         bigint generated always as identity primary key,
  user_id    uuid not null references public.profiles(id) on delete cascade,
  spot_key   text not null check (spot_key ~ '^(place|osm|pin):[a-z0-9.,:-]{1,60}$'),
  lat        double precision not null check (lat between -90 and 90),
  lon        double precision not null check (lon between -180 and 180),
  spot_name  text not null check (char_length(spot_name) between 1 and 80),
  starts_at  timestamptz not null,
  note       text check (note is null or char_length(note) <= 500),
  max_pilots smallint check (max_pilots is null or max_pilots between 2 and 100),
  going      integer not null default 0,
  status     text not null default 'ok' check (status in ('ok','hidden','cancelled')),
  reports    integer not null default 0,
  created_at timestamptz not null default now()
);
create index if not exists meetups_box  on public.meetups (lat, lon);
create index if not exists meetups_when on public.meetups (starts_at);
create index if not exists meetups_spot on public.meetups (spot_key);
create index if not exists meetups_user on public.meetups (user_id, created_at);

-- a new meetup must start in the future (within 90 days); the organiser is going; the count of
-- pilots going is kept by the database, never by the app
create or replace function public.meetup_new() returns trigger
language plpgsql as $$
begin
  if new.starts_at < now() or new.starts_at > now() + interval '90 days' then
    raise exception 'pick a time in the next 90 days' using errcode = '22023';
  end if;
  new.going := 0;
  return new;
end $$;
drop trigger if exists meetups_new on public.meetups;
create trigger meetups_new before insert on public.meetups
  for each row execute function public.meetup_new();
drop trigger if exists meetups_guard on public.meetups;
create trigger meetups_guard before insert or update on public.meetups
  for each row execute function public.guard_moderation();

create table if not exists public.meetup_attendees (
  meetup_id  bigint not null references public.meetups(id) on delete cascade,
  user_id    uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (meetup_id, user_id)
);
create index if not exists attendees_user on public.meetup_attendees (user_id);

create table if not exists public.meetup_comments (
  id         bigint generated always as identity primary key,
  meetup_id  bigint not null references public.meetups(id) on delete cascade,
  user_id    uuid not null references public.profiles(id) on delete cascade,
  body       text not null check (char_length(body) between 1 and 500),
  status     text not null default 'ok' check (status in ('ok','hidden')),
  reports    integer not null default 0,
  created_at timestamptz not null default now()
);
create index if not exists comments_meetup on public.meetup_comments (meetup_id, created_at);
create index if not exists comments_user on public.meetup_comments (user_id, created_at);
drop trigger if exists comments_guard on public.meetup_comments;
create trigger comments_guard before insert or update on public.meetup_comments
  for each row execute function public.guard_moderation();

-- going: only to an open, upcoming meetup that is not full. Runs as the owner so it can read the
-- meetup and lock it (two pilots taking the last place at once cannot both get in).
create or replace function public.attend_check() returns trigger
language plpgsql security definer set search_path = public as $$
declare m public.meetups;
begin
  select * into m from public.meetups where id = new.meetup_id for update;
  if not found or m.status <> 'ok' or m.starts_at < now() then
    raise exception 'this meetup is not open' using errcode = '22023';
  end if;
  if m.max_pilots is not null and m.going >= m.max_pilots then
    raise exception 'meetup is full' using errcode = '22023';
  end if;
  update public.meetups set going = going + 1 where id = new.meetup_id;
  return new;
end $$;
drop trigger if exists attendees_check on public.meetup_attendees;
create trigger attendees_check before insert on public.meetup_attendees
  for each row execute function public.attend_check();

create or replace function public.attend_left() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  update public.meetups set going = greatest(going - 1, 0) where id = old.meetup_id;
  return old;
end $$;
drop trigger if exists attendees_left on public.meetup_attendees;
create trigger attendees_left after delete on public.meetup_attendees
  for each row execute function public.attend_left();

create or replace function public.meetup_organiser_goes() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.status = 'ok' and new.starts_at > now() then
    insert into public.meetup_attendees (meetup_id, user_id) values (new.id, new.user_id) on conflict do nothing;
  end if;
  return new;
end $$;
drop trigger if exists meetups_organiser on public.meetups;
create trigger meetups_organiser after insert on public.meetups
  for each row execute function public.meetup_organiser_goes();

-- the organiser (or an admin) cancels; pilots who are going still see it, marked cancelled
create or replace function public.cancel_meetup(p_id bigint) returns void
language plpgsql security definer set search_path = public as $$
begin
  update public.meetups set status = 'cancelled'
   where id = p_id and status = 'ok' and (user_id = auth.uid() or public.is_admin());
  if not found then raise exception 'not your meetup' using errcode = '42501'; end if;
end $$;

-- ---------------------------------------------------------------- access
grant select on public.meetups, public.meetup_comments to anon, authenticated;
grant insert (user_id, spot_key, lat, lon, spot_name, starts_at, note, max_pilots) on public.meetups to authenticated;
grant update (note) on public.meetups to authenticated;
grant delete on public.meetups to authenticated;
grant select, insert, delete on public.meetup_attendees to authenticated;
grant insert (meetup_id, user_id, body) on public.meetup_comments to authenticated;
grant delete on public.meetup_comments to authenticated;
grant usage, select on all sequences in schema public to anon, authenticated;
revoke all on function public.cancel_meetup(bigint) from public, anon;
grant execute on function public.cancel_meetup(bigint) to authenticated;

alter table public.meetups          enable row level security;
alter table public.meetup_attendees enable row level security;
alter table public.meetup_comments  enable row level security;

-- a meetup can be seen until a day after it starts (the organiser and admins see their old ones)
create or replace function public.meetup_visible(p_id bigint) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.meetups m where m.id = p_id
                  and ((m.status in ('ok','cancelled') and m.starts_at > now() - interval '1 day')
                       or m.user_id = auth.uid() or public.is_admin())) $$;

drop policy if exists meetups_read   on public.meetups;
drop policy if exists meetups_insert on public.meetups;
drop policy if exists meetups_update on public.meetups;
drop policy if exists meetups_delete on public.meetups;
create policy meetups_read on public.meetups for select using (
  (status in ('ok','cancelled') and starts_at > now() - interval '1 day') or user_id = auth.uid() or public.is_admin());
create policy meetups_insert on public.meetups for insert to authenticated with check (
  user_id = auth.uid() and not public.is_banned()
  and (select count(*) from public.meetups x
        where x.user_id = auth.uid() and x.created_at > now() - interval '1 day') < 10);
create policy meetups_update on public.meetups for update to authenticated
  using (user_id = auth.uid() and not public.is_banned()) with check (user_id = auth.uid());
create policy meetups_delete on public.meetups for delete to authenticated
  using (user_id = auth.uid() or public.is_admin());

-- who is going: signed-in pilots only (guests see the count on the meetup)
drop policy if exists attendees_read   on public.meetup_attendees;
drop policy if exists attendees_insert on public.meetup_attendees;
drop policy if exists attendees_delete on public.meetup_attendees;
create policy attendees_read on public.meetup_attendees for select to authenticated
  using (public.meetup_visible(meetup_id));
create policy attendees_insert on public.meetup_attendees for insert to authenticated
  with check (user_id = auth.uid() and not public.is_banned());
create policy attendees_delete on public.meetup_attendees for delete to authenticated
  using (user_id = auth.uid());

drop policy if exists comments_read   on public.meetup_comments;
drop policy if exists comments_insert on public.meetup_comments;
drop policy if exists comments_delete on public.meetup_comments;
create policy comments_read on public.meetup_comments for select using (
  public.meetup_visible(meetup_id) and (status = 'ok' or user_id = auth.uid() or public.is_admin()));
create policy comments_insert on public.meetup_comments for insert to authenticated with check (
  user_id = auth.uid() and not public.is_banned() and public.meetup_visible(meetup_id)
  and (select count(*) from public.meetup_comments c
        where c.user_id = auth.uid() and c.created_at > now() - interval '1 day') < 100);
create policy comments_delete on public.meetup_comments for delete to authenticated
  using (user_id = auth.uid() or public.is_admin());

-- ---------------------------------------------------------------- moderation, now with meetups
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
    union all
    select 'meetup', m.id, m.spot_name, coalesce(m.note, ''), m.user_id, m.status, m.reports, m.lat, m.lon
      from public.meetups m where m.reports > 0 or m.status = 'hidden'
    union all
    select 'comment', c.id, c.body, '', c.user_id, c.status, c.reports, null, null
      from public.meetup_comments c where c.reports > 0 or c.status = 'hidden'
  )
  select i.t, i.id, i.ti, i.de, i.u, coalesce(pr.name, 'Pilot')::text, i.st, i.r,
         coalesce((select array_agg(distinct rp.reason) from public.reports rp
                    where rp.target = i.t and rp.target_id = i.id), '{}'),
         i.la, i.lo
    from items i left join public.profiles pr on pr.id = i.u
   order by i.r desc, i.id desc
   limit 200;
end $$;

create or replace function public.mod_ban(p_user uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform public.need_admin();
  if p_user = auth.uid() then raise exception 'you cannot ban yourself'; end if;
  update public.profiles set banned = true where id = p_user;
  update public.places          set status = 'hidden' where user_id = p_user and status = 'ok';
  update public.place_photos    set status = 'hidden' where user_id = p_user and status = 'ok';
  update public.reviews         set status = 'hidden' where user_id = p_user and status = 'ok';
  update public.meetups         set status = 'hidden' where user_id = p_user and status = 'ok';
  update public.meetup_comments set status = 'hidden' where user_id = p_user and status = 'ok';
end $$;
