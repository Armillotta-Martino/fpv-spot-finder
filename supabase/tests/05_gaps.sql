-- Security checks that 02 and 03 do not make yet, for the rebuilt app's tables (0002, 0003):
-- a pilot cannot change another pilot's meetups, comments, reviews, photos, saved spots, flights
-- or settings; a banned pilot cannot post meetups, comments, photos or edit what they posted;
-- guests cannot write anything; the moderator can fix everything through the moderation tools.
-- Every check prints PASS or FAIL; a write that gets through is undone, so one failure does not
-- change the data the next checks use. The file fails at the end if any check failed.
\set QUIET on
\set ON_ERROR_STOP on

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
grant execute on function public.t_try(text), public.t_expect(text, text, text) to anon, authenticated;

-- people: A and B are pilots, C is banned, M is the moderator
insert into auth.users(id,email,raw_user_meta_data) values
 ('11111111-1111-1111-1111-111111111111','a@x.com','{"full_name":"Anna A"}'),
 ('22222222-2222-2222-2222-222222222222','b@x.com','{"full_name":"Bruno B"}'),
 ('33333333-3333-3333-3333-333333333333','c@x.com','{"full_name":"Carlo C"}'),
 ('44444444-4444-4444-4444-444444444444','m@x.com','{"full_name":"Mod M"}');
update public.profiles set is_admin = true where id = '44444444-4444-4444-4444-444444444444';

-- A's things (and one meetup and review C posted before the ban)
insert into public.meetups(user_id,spot_key,lat,lon,spot_name,starts_at,note) values
 ('11111111-1111-1111-1111-111111111111','osm:way1',7.85,98.33,'A meetup', now() + interval '2 days','A note'),
 ('22222222-2222-2222-2222-222222222222','osm:way2',7.86,98.33,'B meetup', now() + interval '3 days','B note'),
 ('33333333-3333-3333-3333-333333333333','osm:way3',7.87,98.33,'C meetup', now() + interval '4 days','C note');
insert into public.meetup_comments(meetup_id,user_id,body)
 select id,'11111111-1111-1111-1111-111111111111','A comment' from public.meetups where spot_name='A meetup';
insert into public.meetup_comments(meetup_id,user_id,body)
 select id,'33333333-3333-3333-3333-333333333333','C comment' from public.meetups where spot_name='A meetup';
insert into public.reviews(spot_key,user_id,stars,comment) values
 ('osm:way1','11111111-1111-1111-1111-111111111111',4,'A review'),
 ('osm:way1','33333333-3333-3333-3333-333333333333',2,'C review');
insert into public.place_photos(spot_key,user_id,path) values
 ('osm:way1','11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-111111111111/a.jpg');
insert into public.saved_spots(user_id,spot_key,lat,lon,name,note) values
 ('11111111-1111-1111-1111-111111111111','osm:way1',7.85,98.33,'Field','A note');
insert into public.flights(user_id,spot_key,lat,lon,name,flown_on) values
 ('11111111-1111-1111-1111-111111111111','osm:way1',7.85,98.33,'Field','2026-12-01');
insert into public.profile_settings(user_id,settings) values
 ('11111111-1111-1111-1111-111111111111','{"style":"freestyle"}');
insert into public.scan_tiles(v,tx,ty,payload) values (1,5,5,'js:{}');
update public.scan_tiles set written_at = now() - interval '40 days' where tx = 5;
update public.profiles set banned = true where id = '33333333-3333-3333-3333-333333333333';

-- ------------------------------------------------------------------ guests write nothing
begin;
 set local role anon; set local request.jwt.claim.sub = '';
 select public.t_expect(public.t_try($q$insert into public.meetups(user_id,spot_key,lat,lon,spot_name,starts_at) values('11111111-1111-1111-1111-111111111111','osm:way9',7,98,'Guest', now() + interval '1 day')$q$), 'blocked', 'guest cannot plan a meetup');
 select public.t_expect(public.t_try($q$update public.meetups set note='Guest edit'$q$), 'blocked', 'guest cannot edit a meetup');
 select public.t_expect(public.t_try($q$delete from public.meetups$q$), 'blocked', 'guest cannot delete a meetup');
 select public.t_expect(public.t_try($q$select public.cancel_meetup(id) from public.meetups where spot_name='A meetup'$q$), 'blocked', 'guest cannot cancel a meetup');
 select public.t_expect(public.t_try($q$insert into public.meetup_attendees(meetup_id,user_id) select id,'11111111-1111-1111-1111-111111111111' from public.meetups where spot_name='B meetup'$q$), 'blocked', 'guest cannot say someone is going');
 select public.t_expect(public.t_try($q$delete from public.meetup_attendees$q$), 'blocked', 'guest cannot remove someone from a meetup');
 select public.t_expect(public.t_try($q$insert into public.meetup_comments(meetup_id,user_id,body) select id,'11111111-1111-1111-1111-111111111111','guest' from public.meetups where spot_name='A meetup'$q$), 'blocked', 'guest cannot comment');
 select public.t_expect(public.t_try($q$update public.meetup_comments set body='guest'$q$), 'blocked', 'guest cannot edit a comment');
 select public.t_expect(public.t_try($q$delete from public.meetup_comments$q$), 'blocked', 'guest cannot delete a comment');
 select public.t_expect(public.t_try($q$update public.reviews set comment='guest'$q$), 'blocked', 'guest cannot edit a review');
 select public.t_expect(public.t_try($q$delete from public.reviews$q$), 'blocked', 'guest cannot delete a review');
 select public.t_expect(public.t_try($q$insert into public.place_photos(spot_key,user_id,path) values('osm:way1','11111111-1111-1111-1111-111111111111','x/g.jpg')$q$), 'blocked', 'guest cannot add a photo to any spot');
 select public.t_expect(public.t_try($q$update public.place_photos set spot_key='osm:way9'$q$), 'blocked', 'guest cannot change a photo');
 select public.t_expect(public.t_try($q$delete from public.place_photos$q$), 'blocked', 'guest cannot delete a photo');
 select public.t_expect(public.t_try($q$insert into public.saved_spots(user_id,spot_key,lat,lon,name) values('11111111-1111-1111-1111-111111111111','osm:way9',1,1,'x')$q$), 'blocked', 'guest cannot save a spot');
 select public.t_expect(public.t_try($q$insert into public.flights(user_id,spot_key,lat,lon,name,flown_on) values('11111111-1111-1111-1111-111111111111','osm:way9',1,1,'x','2026-12-01')$q$), 'blocked', 'guest cannot mark a flight');
 select public.t_expect(public.t_try($q$insert into public.profile_settings(user_id,settings) values('22222222-2222-2222-2222-222222222222','{}')$q$), 'blocked', 'guest cannot write settings');
 select public.t_expect(public.t_try($q$update public.scan_tiles set payload='js:[]'$q$), 'blocked', 'guest cannot replace a scan tile');
 select public.t_expect(public.t_try($q$insert into public.reports(target,target_id,user_id,reason) select 'meetup',id,'11111111-1111-1111-1111-111111111111','spam' from public.meetups limit 1$q$), 'blocked', 'guest cannot report a meetup');
 select public.t_expect(public.t_try($q$insert into public.profiles(id,name) values('99999999-9999-9999-9999-999999999999','Guest')$q$), 'blocked', 'guest cannot create a profile');
 select public.t_expect(public.t_try($q$select public.mod_remove('meetup', id) from public.meetups limit 1$q$), 'blocked', 'guest cannot use moderation');
commit;

-- ------------------------------------------------------------------ pilot B and pilot A's things
begin;
 set local role authenticated; set local request.jwt.claim.sub = '22222222-2222-2222-2222-222222222222';
 select public.t_expect(public.t_try($q$update public.meetups set note='Hacked' where spot_name='B meetup'$q$), 'changed', 'pilot can edit their own meetup note (control)');
 select public.t_expect(public.t_try($q$update public.meetups set note='Hacked' where spot_name='A meetup'$q$), 'blocked', 'pilot cannot edit another pilot''s meetup');
 select public.t_expect(public.t_try($q$update public.meetups set starts_at=now() + interval '5 days', spot_name='Moved' where spot_name='A meetup'$q$), 'blocked', 'pilot cannot move another pilot''s meetup');
 select public.t_expect(public.t_try($q$update public.meetups set user_id='22222222-2222-2222-2222-222222222222' where spot_name='A meetup'$q$), 'blocked', 'pilot cannot take over another pilot''s meetup');
 select public.t_expect(public.t_try($q$delete from public.meetups where spot_name='A meetup'$q$), 'blocked', 'pilot cannot delete another pilot''s meetup');
 select public.t_expect(public.t_try($q$insert into public.meetups(user_id,spot_key,lat,lon,spot_name,starts_at) values('11111111-1111-1111-1111-111111111111','osm:way9',7,98,'Fake', now() + interval '1 day')$q$), 'blocked', 'pilot cannot plan a meetup in another pilot''s name');
 select public.t_expect(public.t_try($q$update public.meetup_comments set body='Hacked' where body='A comment'$q$), 'blocked', 'pilot cannot edit another pilot''s comment');
 select public.t_expect(public.t_try($q$delete from public.meetup_comments where body='A comment'$q$), 'blocked', 'pilot cannot delete another pilot''s comment');
 select public.t_expect(public.t_try($q$delete from public.meetup_attendees where user_id='11111111-1111-1111-1111-111111111111'$q$), 'blocked', 'pilot cannot take another pilot off a meetup');
 select public.t_expect(public.t_try($q$update public.reviews set stars=1 where comment='A review'$q$), 'blocked', 'pilot cannot change another pilot''s stars');
 insert into public.reviews(spot_key,user_id,stars,comment) values ('osm:way2',auth.uid(),3,'B review');
 select public.t_expect(public.t_try($q$update public.reviews set user_id='11111111-1111-1111-1111-111111111111' where comment='B review'$q$), 'blocked', 'pilot cannot put their review in another pilot''s name');
 select public.t_expect(public.t_try($q$insert into public.place_photos(spot_key,user_id,path) values('osm:way1','11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-111111111111/fake.jpg')$q$), 'blocked', 'pilot cannot add a photo of any spot in another pilot''s name');
 select public.t_expect(public.t_try($q$update public.place_photos set spot_key='osm:way9' where user_id='11111111-1111-1111-1111-111111111111'$q$), 'blocked', 'pilot cannot move another pilot''s photo');
 select public.t_expect(public.t_try($q$delete from public.place_photos where spot_key='osm:way1'$q$), 'blocked', 'pilot cannot delete another pilot''s photo of any spot');
 select public.t_expect(public.t_try($q$update public.saved_spots set note='Hacked'$q$), 'blocked', 'pilot cannot edit another pilot''s saved spot');
 select public.t_expect(public.t_try($q$delete from public.saved_spots$q$), 'blocked', 'pilot cannot delete another pilot''s saved spot');
 select public.t_expect(public.t_try($q$update public.flights set flown_on='2020-01-01'$q$), 'blocked', 'pilot cannot edit another pilot''s flight');
 select public.t_expect(public.t_try($q$delete from public.flights$q$), 'blocked', 'pilot cannot delete another pilot''s flight');
 select public.t_expect(public.t_try($q$update public.profile_settings set settings='{}'$q$), 'blocked', 'pilot cannot change another pilot''s settings');
 select public.t_expect(public.t_try($q$insert into public.profile_settings(user_id,settings) values('11111111-1111-1111-1111-111111111111','{}') on conflict (user_id) do update set settings = excluded.settings$q$), 'blocked', 'pilot cannot overwrite another pilot''s settings');
commit;
begin;
 set local role authenticated; set local request.jwt.claim.sub = '11111111-1111-1111-1111-111111111111';
 select public.t_expect(public.t_try($q$delete from public.meetup_comments where body='A comment'$q$), 'changed', 'pilot can delete their own comment (control)');
commit;

-- ------------------------------------------------------------------ banned pilot C posts nothing
begin;
 set local role authenticated; set local request.jwt.claim.sub = '33333333-3333-3333-3333-333333333333';
 select public.t_expect(public.t_try($q$insert into public.meetups(user_id,spot_key,lat,lon,spot_name,starts_at) values(auth.uid(),'osm:way9',7,98,'Spam', now() + interval '1 day')$q$), 'blocked', 'banned pilot cannot plan a meetup');
 select public.t_expect(public.t_try($q$insert into public.meetup_comments(meetup_id,user_id,body) select id,auth.uid(),'spam' from public.meetups where spot_name='A meetup'$q$), 'blocked', 'banned pilot cannot comment');
 select public.t_expect(public.t_try($q$insert into public.place_photos(spot_key,user_id,path) values('osm:way1',auth.uid(),auth.uid()||'/c.jpg')$q$), 'blocked', 'banned pilot cannot add a photo of any spot');
 select public.t_expect(public.t_try($q$update public.meetups set note='Buy my props' where spot_name='C meetup'$q$), 'blocked', 'banned pilot cannot edit their meetup');
 select public.t_expect(public.t_try($q$update public.reviews set comment='Buy my props' where comment='C review'$q$), 'blocked', 'banned pilot cannot edit their review');
 select public.t_expect(public.t_try($q$insert into public.meetup_attendees(meetup_id,user_id) select id,auth.uid() from public.meetups where spot_name='B meetup'$q$), 'blocked', 'banned pilot cannot join a meetup');
commit;

-- ------------------------------------------------------------------ the moderator fixes everything
-- three reports on A's meetup and photo put them in the moderation list, hidden
insert into public.reports(target,target_id,user_id,reason)
 select 'meetup', m.id, u.id, 'spam' from public.meetups m, auth.users u
  where m.spot_name='A meetup' and u.id <> '11111111-1111-1111-1111-111111111111';
insert into public.reports(target,target_id,user_id,reason)
 select 'photo', f.id, u.id, 'wrong' from public.place_photos f, auth.users u
  where f.spot_key='osm:way1' and u.id <> '11111111-1111-1111-1111-111111111111';
begin;
 set local role authenticated; set local request.jwt.claim.sub = '44444444-4444-4444-4444-444444444444';
 select public.t_expect((select count(*)::text from public.reported_items() where target in ('meetup','photo') and status='hidden'), '2', 'moderator sees a reported meetup and photo, hidden');
 select public.t_expect(public.t_try($q$select public.mod_put_back('meetup', id) from public.meetups where spot_name='A meetup'$q$), 'changed', 'moderator can put back a meetup');
 select public.mod_put_back('meetup', id) from public.meetups where spot_name='A meetup';
 select public.t_expect((select status || reports from public.meetups where spot_name='A meetup'), 'ok0', 'a put-back meetup shows again with no reports');
 select public.mod_remove('photo', id) from public.place_photos where spot_key='osm:way1';
 select public.t_expect((select count(*)::text from public.place_photos where spot_key='osm:way1'), '0', 'moderator can remove a photo of any spot');
 select public.mod_remove('comment', id) from public.meetup_comments where body='C comment';
 select public.t_expect((select count(*)::text from public.meetup_comments where body='C comment'), '0', 'moderator can remove a comment');
 select public.mod_remove('review', id) from public.reviews where comment='C review';
 select public.t_expect((select count(*)::text from public.reviews where comment='C review'), '0', 'moderator can remove a review');
 select public.t_expect(public.t_try($q$select public.cancel_meetup(id) from public.meetups where spot_name='B meetup'$q$), 'changed', 'moderator can cancel any meetup');
 select public.t_expect(public.t_try($q$delete from public.meetups where spot_name='C meetup'$q$), 'changed', 'moderator can delete any meetup');
 select public.t_expect(public.t_try($q$delete from public.reviews where comment='B review'$q$), 'changed', 'moderator can delete any review');
 select public.mod_ban('11111111-1111-1111-1111-111111111111');
commit;
do $$ begin
 perform public.t_expect((select status from public.meetups where spot_name='A meetup'), 'hidden', 'a ban hides the pilot''s meetups');
 perform public.t_expect((select string_agg(status, ',') from public.reviews where user_id='11111111-1111-1111-1111-111111111111'), 'hidden', 'a ban hides the pilot''s reviews');
end $$;
begin;
 set local role anon; set local request.jwt.claim.sub = '';
 select public.t_expect((select count(*)::text from public.meetups where spot_name='A meetup'), '0', 'guests no longer see a banned pilot''s meetup');
commit;

do $$ begin
  if coalesce(current_setting('fpvtest.failed', true), '') <> '' then
    raise exception 'FAIL %', current_setting('fpvtest.failed');
  end if;
end $$;
