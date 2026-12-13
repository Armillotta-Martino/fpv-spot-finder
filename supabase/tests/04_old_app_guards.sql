-- More security checks on the v1 baseline (migration 0001): guests, other pilots' profiles,
-- photos and photo files, reports, banned pilots and the moderator.
-- Every check prints PASS or FAIL; a write that gets through is undone, so one failure does not
-- change the data the next checks use. The file fails at the end if any check failed.
\set QUIET on
\set ON_ERROR_STOP on

-- Supabase grants these on storage.objects; the policies are what protect the files
grant usage on schema storage to anon, authenticated;
grant select, insert, update, delete on storage.objects to anon, authenticated;

-- t_try runs one statement as the current role and undoes it: 'denied', 'none' (no rows) or 'changed'
create function public.t_try(q text) returns text language plpgsql as $$
declare rc bigint := 0; res text;
begin
  begin
    execute q;
    get diagnostics rc = row_count;
    res := case when rc > 0 then 'changed' else 'none' end;
    raise exception using errcode = 'P0001', message = 'fpv-undo';
  exception
    when insufficient_privilege then res := 'denied';
    when raise_exception then if sqlerrm <> 'fpv-undo' then res := 'error ' || sqlerrm; end if;
    when others then res := 'error ' || sqlstate || ' ' || sqlerrm;
  end;
  return res;
end $$;
-- t_expect: 'blocked' means denied or no rows touched
create function public.t_expect(got text, want text, label text) returns void language plpgsql as $$
begin
  if (want = 'blocked' and got in ('denied', 'none')) or got = want then
    raise notice 'PASS %', label;
  else
    raise notice 'FAIL % (got: %)', label, got;
    perform set_config('fpvtest.failed', coalesce(current_setting('fpvtest.failed', true), '') || label || '; ', false);
  end if;
end $$;

-- people: A and B are pilots, C is banned, M is the moderator
insert into auth.users(id,email,raw_user_meta_data) values
 ('11111111-1111-1111-1111-111111111111','a@x.com','{"full_name":"Anna A"}'),
 ('22222222-2222-2222-2222-222222222222','b@x.com','{"full_name":"Bruno B"}'),
 ('33333333-3333-3333-3333-333333333333','c@x.com','{"full_name":"Carlo C"}'),
 ('44444444-4444-4444-4444-444444444444','m@x.com','{"full_name":"Mod M"}');
update public.profiles set banned = true where id = '33333333-3333-3333-3333-333333333333';
update public.profiles set is_admin = true where id = '44444444-4444-4444-4444-444444444444';
insert into public.places(user_id,lat,lon,name) values
 ('11111111-1111-1111-1111-111111111111',7.85,98.33,'A spot'),
 ('33333333-3333-3333-3333-333333333333',7.86,98.33,'C spot');
insert into public.places(user_id,lat,lon,name,status) values ('11111111-1111-1111-1111-111111111111',7.87,98.33,'A hidden','hidden');
insert into public.place_photos(place_id,user_id,path)
 select id,'11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-111111111111/a.jpg' from public.places where name='A spot';
insert into storage.objects(bucket_id,name,owner)
 values ('place-photos','11111111-1111-1111-1111-111111111111/a.jpg','11111111-1111-1111-1111-111111111111');
insert into public.reports(place_id,user_id,reason)
 select id,'22222222-2222-2222-2222-222222222222','wrong' from public.places where name='A spot';

-- ------------------------------------------------------------------ guests (not signed in)
begin;
 set local role anon; set local request.jwt.claim.sub = '';
 select public.t_expect((select count(*)::text from public.places), '2', 'guest sees the public spots only, not hidden ones');
 select public.t_expect(public.t_try($q$insert into public.places(user_id,lat,lon,name) values('11111111-1111-1111-1111-111111111111',8,98,'Guest spot')$q$), 'blocked', 'guest cannot add a spot');
 select public.t_expect(public.t_try($q$update public.places set name='Guest edit'$q$), 'blocked', 'guest cannot edit a spot');
 select public.t_expect(public.t_try($q$delete from public.places$q$), 'blocked', 'guest cannot delete a spot');
 select public.t_expect(public.t_try($q$insert into public.place_photos(place_id,user_id,path) select id,'11111111-1111-1111-1111-111111111111','x/guest.jpg' from public.places limit 1$q$), 'blocked', 'guest cannot add a photo');
 select public.t_expect(public.t_try($q$insert into storage.objects(bucket_id,name) values('place-photos','guest/x.jpg')$q$), 'blocked', 'guest cannot upload a photo file');
 select public.t_expect(public.t_try($q$delete from storage.objects$q$), 'blocked', 'guest cannot delete a photo file');
 select public.t_expect(public.t_try($q$insert into public.reports(place_id,user_id,reason) select id,'11111111-1111-1111-1111-111111111111','spam' from public.places limit 1$q$), 'blocked', 'guest cannot report');
 select public.t_expect(public.t_try($q$update public.profiles set name='Guest'$q$), 'blocked', 'guest cannot change a profile');
 select public.t_expect(public.t_try($q$select * from public.reports$q$), 'blocked', 'guest cannot read reports');
 -- the migration says: "nobody can read anyone's admin or ban flag but themselves"
 select public.t_expect(public.t_try($q$select is_admin, banned from public.profiles where banned or is_admin$q$), 'blocked', 'guest cannot see who is banned or a moderator');
commit;

-- ------------------------------------------------------------------ pilot B and pilot A's data
begin;
 set local role authenticated; set local request.jwt.claim.sub = '22222222-2222-2222-2222-222222222222';
 select public.t_expect((select count(*)::text from public.places where name='A hidden'), '0', 'pilot cannot see another pilot''s hidden spot');
 select public.t_expect(public.t_try($q$update public.profiles set name='Hacked' where id='11111111-1111-1111-1111-111111111111'$q$), 'blocked', 'pilot cannot rename another pilot');
 select public.t_expect(public.t_try($q$update public.profiles set banned=true where id='11111111-1111-1111-1111-111111111111'$q$), 'blocked', 'pilot cannot ban another pilot');
 select public.t_expect(public.t_try($q$insert into public.places(user_id,lat,lon,name) values('22222222-2222-2222-2222-222222222222',7.9,98.3,'B spot')$q$), 'changed', 'pilot can add their own spot (control)');
 insert into public.places(user_id,lat,lon,name) values('22222222-2222-2222-2222-222222222222',7.9,98.3,'B spot');
 select public.t_expect(public.t_try($q$update public.places set user_id='11111111-1111-1111-1111-111111111111' where name='B spot'$q$), 'blocked', 'pilot cannot put their spot in another pilot''s name');
 select public.t_expect(public.t_try($q$update public.places set status='hidden' where name='A spot'$q$), 'blocked', 'pilot cannot hide another pilot''s spot');
 select public.t_expect(public.t_try($q$insert into public.place_photos(place_id,user_id,path) select id,'11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-111111111111/fake.jpg' from public.places where name='A spot'$q$), 'blocked', 'pilot cannot add a photo in another pilot''s name');
 select public.t_expect(public.t_try($q$delete from public.place_photos where user_id='11111111-1111-1111-1111-111111111111'$q$), 'blocked', 'pilot cannot delete another pilot''s photo');
 select public.t_expect(public.t_try($q$update public.place_photos set path='x' where user_id='11111111-1111-1111-1111-111111111111'$q$), 'blocked', 'pilot cannot change another pilot''s photo');
 select public.t_expect(public.t_try($q$insert into storage.objects(bucket_id,name) values('place-photos','22222222-2222-2222-2222-222222222222/b.jpg')$q$), 'changed', 'pilot can upload into their own folder (control)');
 select public.t_expect(public.t_try($q$insert into storage.objects(bucket_id,name) values('place-photos','11111111-1111-1111-1111-111111111111/b.jpg')$q$), 'blocked', 'pilot cannot upload into another pilot''s folder');
 select public.t_expect(public.t_try($q$delete from storage.objects where name like '11111111-1111-1111-1111-111111111111/%'$q$), 'blocked', 'pilot cannot delete another pilot''s photo file');
 select public.t_expect(public.t_try($q$insert into public.reports(place_id,user_id,reason) select id,'11111111-1111-1111-1111-111111111111','spam' from public.places where name='B spot'$q$), 'blocked', 'pilot cannot report in another pilot''s name');
 select public.t_expect((select count(*)::text from public.reports), '0', 'pilot cannot read reports');
 select public.t_expect(public.t_try($q$update public.profiles set is_admin=true where id='22222222-2222-2222-2222-222222222222'$q$), 'blocked', 'pilot cannot make themselves moderator');
commit;

-- ------------------------------------------------------------------ banned pilot C
begin;
 set local role authenticated; set local request.jwt.claim.sub = '33333333-3333-3333-3333-333333333333';
 select public.t_expect(public.t_try($q$update public.places set name='Spam spot' where name='C spot'$q$), 'blocked', 'banned pilot cannot edit their spot');
 select public.t_expect(public.t_try($q$insert into public.place_photos(place_id,user_id,path) select id,'33333333-3333-3333-3333-333333333333','33333333-3333-3333-3333-333333333333/c.jpg' from public.places where name='C spot'$q$), 'blocked', 'banned pilot cannot add a photo');
 select public.t_expect(public.t_try($q$insert into storage.objects(bucket_id,name) values('place-photos','33333333-3333-3333-3333-333333333333/c.jpg')$q$), 'blocked', 'banned pilot cannot upload a photo file');
 select public.t_expect(public.t_try($q$insert into public.reports(place_id,user_id,reason) select id,'33333333-3333-3333-3333-333333333333','spam' from public.places where name='A spot'$q$), 'blocked', 'banned pilot cannot file reports');
 select public.t_expect(public.t_try($q$update public.profiles set banned=false where id='33333333-3333-3333-3333-333333333333'$q$), 'blocked', 'banned pilot cannot lift their own ban');
commit;

-- ------------------------------------------------------------------ the moderator fixes everything
begin;
 set local role authenticated; set local request.jwt.claim.sub = '44444444-4444-4444-4444-444444444444';
 select public.t_expect((select count(*)::text from public.reports), '1', 'moderator reads reports');
 select public.t_expect(public.t_try($q$update public.places set name='Fixed name' where name='A spot'$q$), 'changed', 'moderator can edit any spot');
 select public.t_expect(public.t_try($q$update public.places set status='ok' where name='A hidden'$q$), 'changed', 'moderator can put back a hidden spot');
 select public.t_expect(public.t_try($q$delete from public.place_photos where user_id='11111111-1111-1111-1111-111111111111'$q$), 'changed', 'moderator can delete any photo');
 select public.t_expect(public.t_try($q$delete from storage.objects where name like '11111111-1111-1111-1111-111111111111/%'$q$), 'changed', 'moderator can delete any photo file');
 select public.t_expect(public.t_try($q$update public.profiles set banned=true where id='22222222-2222-2222-2222-222222222222'$q$), 'changed', 'moderator can ban a pilot');
 select public.t_expect(public.t_try($q$update public.profiles set name='Pilot' where id='22222222-2222-2222-2222-222222222222'$q$), 'changed', 'moderator can fix a pilot''s name');
 select public.t_expect(public.t_try($q$delete from public.places where name='C spot'$q$), 'changed', 'moderator can delete any spot');
commit;

do $$ begin
  if coalesce(current_setting('fpvtest.failed', true), '') <> '' then
    raise exception 'FAIL %', current_setting('fpvtest.failed');
  end if;
end $$;
