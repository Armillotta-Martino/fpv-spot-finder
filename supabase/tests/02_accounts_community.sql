-- Security tests for migration 0002: accounts, reviews, my spots, photos of any spot, the shared
-- scan cache, reports, moderation and "Delete my account". Every check prints PASS or stops.
\set QUIET on
\set ON_ERROR_STOP on
insert into auth.users(id,email,raw_user_meta_data) values
 ('11111111-1111-1111-1111-111111111111','a@x.com','{"full_name":"Ann Lee"}'),
 ('22222222-2222-2222-2222-222222222222','b@x.com','{"name":"Bo Chan"}'),
 ('33333333-3333-3333-3333-333333333333','c@x.com','{}'),
 ('44444444-4444-4444-4444-444444444444','d@x.com','{}'),
 ('55555555-5555-5555-5555-555555555555','e@x.com','{"name":"Mod Erator"}');
update public.profiles set is_admin = true where id = '55555555-5555-5555-5555-555555555555';

-- ------------------------------------------------------------------ profiles
begin;
 set local role authenticated; set local request.jwt.claim.sub='11111111-1111-1111-1111-111111111111';
 do $$ begin
  begin update public.profiles set is_admin = true where id = auth.uid();
    raise exception 'FAIL pilot made themselves admin';
  exception when insufficient_privilege then raise notice 'PASS a pilot cannot make themselves admin'; end;
  update public.profiles set name = 'Annie' where id = auth.uid();
  if not found then raise exception 'FAIL cannot rename self'; end if;
  raise notice 'PASS a pilot can change their own name';
 end $$;
commit;
update public.profiles set banned = true where id = '44444444-4444-4444-4444-444444444444';
begin;
 set local role authenticated; set local request.jwt.claim.sub='44444444-4444-4444-4444-444444444444';
 do $$ begin
  begin update public.profiles set banned = false where id = auth.uid();
    raise exception 'FAIL banned pilot unbanned themselves';
  exception when insufficient_privilege then raise notice 'PASS a banned pilot cannot unban themselves'; end;
 end $$;
commit;

-- ------------------------------------------------------------------ moderation columns
begin;
 set local role authenticated; set local request.jwt.claim.sub='11111111-1111-1111-1111-111111111111';
 insert into public.places(user_id,lat,lon,kind,name,status,reports)
  values (auth.uid(), 7.85, 98.33, 'bando', 'Sneaky start', 'hidden', -50);
 do $$ begin
  if (select status||reports from public.places where name='Sneaky start') <> 'ok0' then
    raise exception 'FAIL pilot set status or reports on insert'; end if;
  raise notice 'PASS new spots always start ok with no reports';
 end $$;
commit;
-- three reports hide it; the owner cannot un-hide it or reset the count
do $$ declare pid bigint := (select id from public.places where name='Sneaky start'); begin
  insert into public.reports(target,target_id,user_id,reason) values
   ('place',pid,'22222222-2222-2222-2222-222222222222','gone'),
   ('place',pid,'33333333-3333-3333-3333-333333333333','spam'),
   ('place',pid,'55555555-5555-5555-5555-555555555555','danger');
  if (select status from public.places where id=pid) <> 'hidden' then raise exception 'FAIL 3 reports did not hide'; end if;
  if (select place_id from public.reports where target_id=pid limit 1) <> pid then raise exception 'FAIL place_id not filled for the old app'; end if;
  raise notice 'PASS new-style reports hide a spot and stay readable by the old app';
end $$;
begin;
 set local role authenticated; set local request.jwt.claim.sub='11111111-1111-1111-1111-111111111111';
 do $$ begin
  begin update public.places set status='ok', reports=0 where name='Sneaky start';
    raise exception 'FAIL owner un-hid their reported spot';
  exception when insufficient_privilege then null; end;
  update public.places set name='Sneaky renamed' where name='Sneaky start';
  if (select status||reports from public.places where name='Sneaky renamed') <> 'hidden3' then
    raise exception 'FAIL owner un-hid their reported spot'; end if;
  raise notice 'PASS the owner can edit but not un-hide a reported spot';
 end $$;
commit;

-- ------------------------------------------------------------------ reviews
begin;
 set local role authenticated; set local request.jwt.claim.sub='11111111-1111-1111-1111-111111111111';
 insert into public.reviews(spot_key,user_id,stars,comment) values ('osm:way123',auth.uid(),4,'Good field');
 do $$ begin
  begin insert into public.reviews(spot_key,user_id,stars) values ('osm:way123',auth.uid(),5);
    raise exception 'FAIL two reviews of one spot';
  exception when unique_violation then raise notice 'PASS one review per pilot per spot'; end;
 end $$;
 -- the app's upsert edits it
 insert into public.reviews(spot_key,user_id,stars,comment) values ('osm:way123',auth.uid(),5,'Even better')
  on conflict (spot_key,user_id) do update set stars = excluded.stars, comment = excluded.comment;
 do $$ begin
  if (select stars from public.reviews where spot_key='osm:way123') <> 5 then raise exception 'FAIL upsert edit'; end if;
  raise notice 'PASS a pilot can edit their review';
  begin update public.reviews set status='hidden' where user_id=auth.uid();
    raise exception 'FAIL pilot changed review status';
  exception when insufficient_privilege then raise notice 'PASS a pilot cannot change review status'; end;
  begin insert into public.reviews(spot_key,user_id,stars) values ('osm:way124',auth.uid(),9);
    raise exception 'FAIL 9 stars';
  exception when check_violation then raise notice 'PASS stars must be 1 to 5'; end;
 end $$;
commit;
begin;
 set local role authenticated; set local request.jwt.claim.sub='22222222-2222-2222-2222-222222222222';
 do $$ begin
  begin insert into public.reviews(spot_key,user_id,stars) values ('osm:way123','11111111-1111-1111-1111-111111111111',1);
    raise exception 'FAIL review in another name';
  exception when insufficient_privilege then raise notice 'PASS cannot review in another pilot''s name'; end;
  update public.reviews set comment='hacked' where spot_key='osm:way123';
  delete from public.reviews where spot_key='osm:way123';
  if (select comment from public.reviews where spot_key='osm:way123') <> 'Even better' then raise exception 'FAIL edited another review'; end if;
  raise notice 'PASS cannot edit or delete another pilot''s review';
 end $$;
commit;
begin;
 set local role anon; set local request.jwt.claim.sub='';
 do $$ begin
  if (select count(*) from public.reviews) <> 1 then raise exception 'FAIL guests cannot read reviews'; end if;
  raise notice 'PASS guests read reviews';
  begin insert into public.reviews(spot_key,user_id,stars) values ('osm:way9','11111111-1111-1111-1111-111111111111',3);
    raise exception 'FAIL guest wrote a review';
  exception when insufficient_privilege then raise notice 'PASS guests cannot write reviews'; end;
 end $$;
commit;
begin;
 set local role authenticated; set local request.jwt.claim.sub='44444444-4444-4444-4444-444444444444';
 do $$ begin
  begin insert into public.reviews(spot_key,user_id,stars) values ('osm:way5',auth.uid(),1);
    raise exception 'FAIL banned pilot reviewed';
  exception when insufficient_privilege then raise notice 'PASS a banned pilot cannot review'; end;
 end $$;
commit;

-- ------------------------------------------------------------------ my spots stay private
begin;
 set local role authenticated; set local request.jwt.claim.sub='11111111-1111-1111-1111-111111111111';
 insert into public.saved_spots(user_id,spot_key,lat,lon,name,kind,note) values (auth.uid(),'osm:way123',7.8,98.3,'Field','field','windy');
 insert into public.flights(user_id,spot_key,lat,lon,name,flown_on) values (auth.uid(),'osm:way123',7.8,98.3,'Field','2026-12-01');
 insert into public.profile_settings(user_id,settings) values (auth.uid(),'{"style":"freestyle"}');
commit;
begin;
 set local role authenticated; set local request.jwt.claim.sub='22222222-2222-2222-2222-222222222222';
 do $$ begin
  if (select count(*) from public.saved_spots) + (select count(*) from public.flights) + (select count(*) from public.profile_settings) <> 0
    then raise exception 'FAIL saw another pilot''s private rows'; end if;
  begin insert into public.saved_spots(user_id,spot_key,lat,lon,name) values ('11111111-1111-1111-1111-111111111111','osm:way1',1,1,'x');
    raise exception 'FAIL saved into another account';
  exception when insufficient_privilege then null; end;
  raise notice 'PASS saved spots, flights and settings are private';
 end $$;
commit;
begin;
 set local role authenticated; set local request.jwt.claim.sub='55555555-5555-5555-5555-555555555555';
 do $$ begin
  if (select count(*) from public.saved_spots) <> 0 then raise exception 'FAIL admin saw private rows'; end if;
  raise notice 'PASS not even an admin sees them';
 end $$;
commit;
begin;
 set local role anon; set local request.jwt.claim.sub='';
 do $$ begin
  begin perform 1 from public.flights; raise exception 'FAIL guest read flights';
  exception when insufficient_privilege then raise notice 'PASS guests cannot read private tables'; end;
 end $$;
commit;

-- ------------------------------------------------------------------ photos of any spot
begin;
 set local role authenticated; set local request.jwt.claim.sub='22222222-2222-2222-2222-222222222222';
 do $$ declare i int; begin
  for i in 1..4 loop
   insert into public.place_photos(spot_key,user_id,path) values ('osm:way123',auth.uid(),auth.uid()||'/p'||i||'.jpg');
  end loop;
  begin insert into public.place_photos(spot_key,user_id,path) values ('osm:way123',auth.uid(),auth.uid()||'/p5.jpg');
    raise exception 'FAIL fifth photo';
  exception when insufficient_privilege then raise notice 'PASS at most 4 photos per pilot per spot'; end;
  insert into public.place_photos(spot_key,user_id,path) values ('place:1',auth.uid(),auth.uid()||'/q.jpg');
  if (select place_id from public.place_photos where path like '%/q.jpg') <> 1 then raise exception 'FAIL place_id from key'; end if;
  raise notice 'PASS photos of shared spots keep their place_id for the old app';
  begin insert into public.place_photos(spot_key,user_id,path) values ('javascript:alert(1)',auth.uid(),auth.uid()||'/r.jpg');
    raise exception 'FAIL bad key';
  exception when check_violation then raise notice 'PASS spot keys are checked'; end;
 end $$;
commit;

-- ------------------------------------------------------------------ shared scan cache
begin;
 set local role anon; set local request.jwt.claim.sub='';
 do $$ begin
  begin insert into public.scan_tiles(v,tx,ty,payload) values (1,2783,978,'gz:abc');
    raise exception 'FAIL guest wrote a tile';
  exception when insufficient_privilege then raise notice 'PASS guests cannot write the scan cache'; end;
 end $$;
commit;
begin;
 set local role authenticated; set local request.jwt.claim.sub='22222222-2222-2222-2222-222222222222';
 insert into public.scan_tiles(v,tx,ty,payload,written_by,written_at)
  values (1,2783,978,'gz:abc','11111111-1111-1111-1111-111111111111', now() - interval '90 days');
 do $$ begin
  if (select written_by::text || (written_at > now() - interval '1 minute') from public.scan_tiles where tx=2783)
     <> '22222222-2222-2222-2222-222222222222true' then raise exception 'FAIL writer or time not stamped'; end if;
  raise notice 'PASS the server records who wrote a tile and when';
  begin insert into public.scan_tiles(v,tx,ty,payload) values (1,2784,978,'<script>');
    raise exception 'FAIL junk payload';
  exception when check_violation then raise notice 'PASS tile payloads must be packed data'; end;
  begin insert into public.scan_tiles(v,tx,ty,payload) values (1,2785,978,'js:' || repeat('x', 400001));
    raise exception 'FAIL huge tile';
  exception when check_violation then raise notice 'PASS tiles are size limited'; end;
 end $$;
commit;
begin;
 set local role authenticated; set local request.jwt.claim.sub='33333333-3333-3333-3333-333333333333';
 do $$ begin
  begin
   insert into public.scan_tiles(v,tx,ty,payload) values (1,2783,978,'js:{}')
     on conflict (v,tx,ty) do update set payload = excluded.payload;
   raise exception 'FAIL overwrote a fresh tile';
  exception when insufficient_privilege then raise notice 'PASS a fresh tile cannot be overwritten'; end;
 end $$;
commit;
alter table public.scan_tiles disable trigger scan_tiles_stamp;
update public.scan_tiles set written_at = now() - interval '40 days' where tx = 2783;
alter table public.scan_tiles enable trigger scan_tiles_stamp;
begin;
 set local role authenticated; set local request.jwt.claim.sub='33333333-3333-3333-3333-333333333333';
 insert into public.scan_tiles(v,tx,ty,payload) values (1,2783,978,'js:{}')
   on conflict (v,tx,ty) do update set payload = excluded.payload;
 do $$ begin
  if (select written_by from public.scan_tiles where tx=2783) <> '33333333-3333-3333-3333-333333333333' then raise exception 'FAIL old tile not replaced'; end if;
  raise notice 'PASS an old tile can be replaced';
 end $$;
 do $$ declare i int; begin
  for i in 1..99 loop insert into public.scan_tiles(v,tx,ty,payload) values (1,i,1,'js:{}'); end loop;
  begin insert into public.scan_tiles(v,tx,ty,payload) values (1,100,1,'js:{}');
    raise exception 'FAIL no tile limit';
  exception when insufficient_privilege then raise notice 'PASS at most 100 tiles a day per pilot'; end;
 end $$;
commit;
begin;
 set local role authenticated; set local request.jwt.claim.sub='22222222-2222-2222-2222-222222222222';
 do $$ declare i int; begin
  -- 50 rows of 400,000 characters reach the 20 MB a day
  for i in 1..50 loop insert into public.scan_tiles(v,tx,ty,payload) values (1,i,2,'js:' || repeat('x', 399997)); end loop;
  begin insert into public.scan_tiles(v,tx,ty,payload) values (1,51,2,'js:{}');
    raise exception 'FAIL no byte limit';
  exception when insufficient_privilege then raise notice 'PASS at most 20 MB of tiles a day per pilot'; end;
 end $$;
rollback;
begin;
 set local role authenticated; set local request.jwt.claim.sub='44444444-4444-4444-4444-444444444444';
 do $$ begin
  begin insert into public.scan_tiles(v,tx,ty,payload) values (1,10,10,'js:{}');
    raise exception 'FAIL banned pilot wrote a tile';
  exception when insufficient_privilege then raise notice 'PASS a banned pilot cannot write tiles'; end;
 end $$;
commit;
begin;
 set local role anon; set local request.jwt.claim.sub='';
 do $$ begin
  if (select count(*) from public.scan_tiles) < 100 then raise exception 'FAIL guests cannot read tiles'; end if;
  raise notice 'PASS guests read the scan cache';
 end $$;
commit;

-- ------------------------------------------------------------------ reports
begin;
 set local role authenticated; set local request.jwt.claim.sub='33333333-3333-3333-3333-333333333333';
 insert into public.reports(target,target_id,user_id,reason)
   select 'review', id, auth.uid(), 'spam' from public.reviews where spot_key='osm:way123';
 do $$ begin
  begin insert into public.reports(target,target_id,user_id,reason)
         select 'review', id, auth.uid(), 'spam' from public.reviews where spot_key='osm:way123';
    raise exception 'FAIL reported twice';
  exception when unique_violation then raise notice 'PASS one report per pilot per thing'; end;
  if (select count(*) from public.reports) <> 0 then raise exception 'FAIL pilot read reports'; end if;
  raise notice 'PASS pilots cannot read reports';
 end $$;
 do $$ declare i int; begin
  for i in 1..(30 - public.my_reports_today()) loop insert into public.reports(target,target_id,user_id,reason) values ('photo',1000+i,auth.uid(),'other'); end loop;
  begin insert into public.reports(target,target_id,user_id,reason) values ('photo',2000,auth.uid(),'other');
    raise exception 'FAIL no report limit';
  exception when insufficient_privilege then raise notice 'PASS at most 30 reports a day per pilot'; end;
 end $$;
commit;
do $$ begin
 insert into public.reports(target,target_id,user_id,reason)
   select 'review', id, '22222222-2222-2222-2222-222222222222', 'spam' from public.reviews where spot_key='osm:way123';
 insert into public.reports(target,target_id,user_id,reason)
   select 'review', id, '55555555-5555-5555-5555-555555555555', 'spam' from public.reviews where spot_key='osm:way123';
end $$;
begin;
 set local role anon; set local request.jwt.claim.sub='';
 do $$ begin
  if (select count(*) from public.reviews) <> 0 then raise exception 'FAIL reported review still public'; end if;
  raise notice 'PASS three reports hide a review';
 end $$;
commit;

-- ------------------------------------------------------------------ moderation
begin;
 set local role authenticated; set local request.jwt.claim.sub='22222222-2222-2222-2222-222222222222';
 do $$ begin
  begin perform * from public.reported_items(); raise exception 'FAIL pilot opened moderation';
  exception when insufficient_privilege then null; end;
  begin perform public.mod_ban('11111111-1111-1111-1111-111111111111'); raise exception 'FAIL pilot banned someone';
  exception when insufficient_privilege then null; end;
  raise notice 'PASS only admins can moderate';
 end $$;
commit;
begin;
 set local role authenticated; set local request.jwt.claim.sub='55555555-5555-5555-5555-555555555555';
 do $$ declare rid bigint := (select id from public.reviews where spot_key='osm:way123'); begin
  if (select count(*) from public.reported_items() where target in ('place','review')) <> 2 then raise exception 'FAIL moderation list'; end if;
  if not exists (select 1 from public.reported_items() where target='review' and 'spam' = any(reasons)) then raise exception 'FAIL reasons'; end if;
  raise notice 'PASS the admin sees reported spots and reviews with reasons';
  perform public.mod_put_back('review', rid);
  if (select status||reports from public.reviews where id=rid) <> 'ok0' then raise exception 'FAIL put back'; end if;
  if exists (select 1 from public.reports where target='review' and target_id=rid) then raise exception 'FAIL reports kept'; end if;
  raise notice 'PASS put back shows it again and clears its reports';
  perform public.mod_remove('place', (select id from public.places where name='Sneaky renamed'));
  if exists (select 1 from public.places where name='Sneaky renamed') then raise exception 'FAIL remove'; end if;
  raise notice 'PASS delete removes it';
  perform public.mod_ban('22222222-2222-2222-2222-222222222222');
  if exists (select 1 from public.place_photos where user_id='22222222-2222-2222-2222-222222222222' and status='ok') then raise exception 'FAIL ban left content'; end if;
 end $$;
commit;
do $$ begin
  if not (select banned from public.profiles where id='22222222-2222-2222-2222-222222222222') then raise exception 'FAIL not banned'; end if;
  raise notice 'PASS ban stops the pilot and hides what they posted';
end $$;

-- ------------------------------------------------------------------ delete my account
begin;
 set local role authenticated; set local request.jwt.claim.sub='11111111-1111-1111-1111-111111111111';
 insert into public.scan_tiles(v,tx,ty,payload) values (1,3000,900,'js:{}');
 select public.delete_my_account();
commit;
do $$ declare a uuid := '11111111-1111-1111-1111-111111111111'; begin
 if exists (select 1 from auth.users where id=a) or exists (select 1 from public.profiles where id=a)
    or exists (select 1 from public.reviews where user_id=a) or exists (select 1 from public.saved_spots where user_id=a)
    or exists (select 1 from public.flights where user_id=a) or exists (select 1 from public.profile_settings where user_id=a)
    or exists (select 1 from public.places where user_id=a) then raise exception 'FAIL account data left'; end if;
 if (select written_by from public.scan_tiles where tx=3000) is not null then raise exception 'FAIL tile writer kept'; end if;
 raise notice 'PASS delete my account removes the pilot and all their data';
end $$;
begin;
 set local role anon; set local request.jwt.claim.sub='';
 do $$ begin
  begin perform public.delete_my_account(); raise exception 'FAIL guest called delete';
  exception when insufficient_privilege then raise notice 'PASS guests cannot call delete'; end;
 end $$;
commit;

-- ------------------------------------------------------------------ own flags through my_profile()
begin;
 set local role authenticated; set local request.jwt.claim.sub='55555555-5555-5555-5555-555555555555';
 do $$ begin
  if (select count(*) from public.my_profile()) <> 1 or not (select is_admin from public.my_profile()) then
    raise exception 'FAIL my_profile'; end if;
  raise notice 'PASS a pilot reads their own flags through my_profile()';
 end $$;
commit;
begin;
 set local role anon;
 do $$ begin
  begin perform public.my_profile(); raise exception 'FAIL guest called my_profile';
  exception when insufficient_privilege then raise notice 'PASS a guest cannot call my_profile()'; end;
 end $$;
commit;

-- ------------------------------------------------------------------ a new profile cannot start as moderator
begin;
 insert into auth.users(id,email,raw_user_meta_data) values ('77777777-7777-7777-7777-777777777777','s@x','{}');
 delete from public.profiles where id='77777777-7777-7777-7777-777777777777';
 set local role authenticated; set local request.jwt.claim.sub='77777777-7777-7777-7777-777777777777';
 do $$ begin
  insert into public.profiles(id, name, is_admin, banned) values (auth.uid(), 'Sly', true, false);
  if (select is_admin from public.my_profile()) then raise exception 'FAIL new profile started as moderator'; end if;
  raise notice 'PASS a new profile cannot start as moderator';
 end $$;
rollback;
