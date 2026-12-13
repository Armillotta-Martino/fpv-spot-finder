-- Security tests for the holes the phase 3-6 code review found. Runs with Supabase's default
-- "all rights on new tables" (stubs.sql), like the live project.
\set QUIET on
\set ON_ERROR_STOP on
insert into auth.users(id,email,raw_user_meta_data) values
 ('11111111-1111-1111-1111-111111111111','a@x.com','{"full_name":"Ann Lee"}'),
 ('22222222-2222-2222-2222-222222222222','b@x.com','{"name":"Bo"}'),
 ('55555555-5555-5555-5555-555555555555','e@x.com','{"name":"Mod"}');
update public.profiles set is_admin = true where id = '55555555-5555-5555-5555-555555555555';

-- ------------------------------------------------------------------ a backdated row still counts today
begin;
 set local role authenticated; set local request.jwt.claim.sub='11111111-1111-1111-1111-111111111111';
 insert into public.reviews(spot_key,user_id,stars,created_at) values ('osm:way1',auth.uid(),4,'2000-01-01');
 insert into public.places(user_id,lat,lon,name,created_at) values (auth.uid(),7.9,98.3,'Backdated','2000-01-01');
 insert into public.reports(target,target_id,user_id,reason,created_at)
   select 'review', id, auth.uid(), 'spam', '2000-01-01' from public.reviews limit 1;
 -- meetups: the app may not even send created_at (column rights)
 insert into public.meetups(user_id,spot_key,lat,lon,spot_name,starts_at)
   values (auth.uid(),'osm:way1',7.9,98.3,'Field', now() + interval '1 day');
 do $$ begin
  if (select created_at from public.reviews where spot_key='osm:way1') < now() - interval '1 minute'
     or (select created_at from public.places where name='Backdated') < now() - interval '1 minute'
     or (select created_at from public.meetups where spot_name='Field') < now() - interval '1 minute' then
    raise exception 'FAIL a backdated row escapes the daily limits'; end if;
  if public.my_reports_today() <> 1 then raise exception 'FAIL a backdated report escapes the daily limit'; end if;
  raise notice 'PASS the server sets created_at, so daily limits cannot be dodged';
 end $$;
commit;

-- ------------------------------------------------------------------ Supabase's default rights are taken back
begin;
 set local role authenticated; set local request.jwt.claim.sub='11111111-1111-1111-1111-111111111111';
 do $$ begin
  begin update public.meetups set starts_at = now() + interval '3 years' where spot_name='Field';
    raise exception 'FAIL organiser moved the meetup past 90 days';
  exception when insufficient_privilege then raise notice 'PASS an organiser can only change the note'; end;
  begin update public.reviews set created_at = '2000-01-01' where user_id = auth.uid();
    raise exception 'FAIL changed review date';
  exception when insufficient_privilege then raise notice 'PASS a review date cannot be changed'; end;
  insert into public.scan_tiles(v,tx,ty,payload,written_by,written_at)
    values (2,1,1,'js:{}','22222222-2222-2222-2222-222222222222','2000-01-01');
  if (select written_by::text || (written_at > now() - interval '1 minute') from public.scan_tiles where tx=1 and ty=1)
     <> '11111111-1111-1111-1111-111111111111true' then raise exception 'FAIL tile writer or date faked'; end if;
  raise notice 'PASS a scan cache row always names its real writer and time';
 end $$;
commit;
begin;
 set local role anon; set local request.jwt.claim.sub='';
 do $$ begin
  begin insert into public.reviews(spot_key,user_id,stars) values ('osm:way2','11111111-1111-1111-1111-111111111111',5);
    raise exception 'FAIL guest reviewed';
  exception when insufficient_privilege then raise notice 'PASS a guest cannot write a review'; end;
  begin insert into public.meetup_comments(meetup_id,user_id,body) select id,'11111111-1111-1111-1111-111111111111','hi' from public.meetups limit 1;
    raise exception 'FAIL guest commented';
  exception when insufficient_privilege then raise notice 'PASS a guest cannot comment'; end;
 end $$;
commit;

-- ------------------------------------------------------------------ "going" again does not fill a meetup
begin;
 set local role authenticated; set local request.jwt.claim.sub='22222222-2222-2222-2222-222222222222';
 insert into public.meetup_attendees(meetup_id,user_id) select id, auth.uid() from public.meetups where spot_name='Field';
 do $$ declare i int; begin
  for i in 1..5 loop
    insert into public.meetup_attendees(meetup_id,user_id) select id, auth.uid() from public.meetups where spot_name='Field'
      on conflict do nothing;
  end loop;
  if (select going from public.meetups where spot_name='Field') <> 2 then
    raise exception 'FAIL repeated going raised the count to %', (select going from public.meetups where spot_name='Field'); end if;
  raise notice 'PASS saying "going" twice does not count twice';
 end $$;
commit;

-- ------------------------------------------------------------------ photo files
begin;
 set local role authenticated; set local request.jwt.claim.sub='22222222-2222-2222-2222-222222222222';
 do $$ begin
  begin insert into public.place_photos(spot_key,user_id,path) values ('osm:way1',auth.uid(),'11111111-1111-1111-1111-111111111111/x.jpg');
    raise exception 'FAIL photo row points at another pilot''s file';
  exception when insufficient_privilege then raise notice 'PASS a photo must be a file in your own folder'; end;
 end $$;
commit;
reset role;
insert into storage.objects(bucket_id,name) values ('place-photos','11111111-1111-1111-1111-111111111111/hidden.jpg');
begin;
 set local role authenticated; set local request.jwt.claim.sub='22222222-2222-2222-2222-222222222222';
 do $$ declare i int; begin
  if exists (select 1 from storage.objects where name like '11111111%') then raise exception 'FAIL listed another pilot''s files'; end if;
  raise notice 'PASS a pilot cannot list another pilot''s photo files';
  for i in 1..60 loop insert into storage.objects(bucket_id,name) values ('place-photos', auth.uid()::text || '/' || i || '.jpg'); end loop;
  begin insert into storage.objects(bucket_id,name) values ('place-photos', auth.uid()::text || '/61.jpg');
    raise exception 'FAIL no upload limit';
  exception when insufficient_privilege then raise notice 'PASS at most 60 photo uploads a day'; end;
 end $$;
rollback;
begin;
 set local role anon; set local request.jwt.claim.sub='';
 do $$ begin
  if exists (select 1 from storage.objects) then raise exception 'FAIL guest listed photo files'; end if;
  raise notice 'PASS a guest cannot list photo files';
 end $$;
commit;
do $$ begin
  if (select file_size_limit from storage.buckets where id='place-photos') > 700000 then raise exception 'FAIL photo size limit'; end if;
  raise notice 'PASS photo files are limited to 600 kB';
end $$;

-- ------------------------------------------------------------------ putting back keeps a cancelled meetup cancelled
reset role;
update public.meetups set status = 'cancelled', reports = 3 where spot_name = 'Field';
begin;
 set local role authenticated; set local request.jwt.claim.sub='55555555-5555-5555-5555-555555555555';
 do $$ begin
  perform public.mod_put_back('meetup', (select id from public.meetups where spot_name='Field'));
  if (select status || reports from public.meetups where spot_name='Field') <> 'cancelled0' then
    raise exception 'FAIL put back reopened a cancelled meetup'; end if;
  raise notice 'PASS putting back a cancelled meetup keeps it cancelled';
 end $$;
commit;
