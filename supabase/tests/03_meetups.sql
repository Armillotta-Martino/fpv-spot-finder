-- Security tests for migration 0003: meetups, who is going, comments, cancel, moderation.
\set QUIET on
\set ON_ERROR_STOP on
insert into auth.users(id,email,raw_user_meta_data) values
 ('11111111-1111-1111-1111-111111111111','a@x.com','{"full_name":"Ann Lee"}'),
 ('22222222-2222-2222-2222-222222222222','b@x.com','{"name":"Bo Chan Wu"}'),
 ('33333333-3333-3333-3333-333333333333','c@x.com','{"full_name":"Somchai"}'),
 ('44444444-4444-4444-4444-444444444444','d@x.com','{}'),
 ('55555555-5555-5555-5555-555555555555','e@x.com','{"name":"Mod Erator"}');
update public.profiles set is_admin = true where id = '55555555-5555-5555-5555-555555555555';
update public.profiles set banned = true where id = '44444444-4444-4444-4444-444444444444';

do $$ begin
 if (select string_agg(name || ' ' || initial, ',' order by id) from public.profiles) <> 'Ann L,Bo W,Somchai ,Pilot ,Mod E' then
   raise exception 'FAIL initials: %', (select string_agg(name || ' ' || initial, ',' order by id) from public.profiles); end if;
 raise notice 'PASS pilots show as first name and last initial';
end $$;

-- ------------------------------------------------------------------ create
begin;
 set local role authenticated; set local request.jwt.claim.sub='11111111-1111-1111-1111-111111111111';
 insert into public.meetups(user_id,spot_key,lat,lon,spot_name,starts_at,note,max_pilots)
  values (auth.uid(),'osm:way123',7.85,98.33,'Chalong field', now() + interval '2 days','Freestyle, bring props',3);
 do $$ begin
  if (select going from public.meetups) <> 1 then raise exception 'FAIL organiser not going'; end if;
  raise notice 'PASS the organiser is going to their own meetup';
  begin insert into public.meetups(user_id,spot_key,lat,lon,spot_name,starts_at)
         values (auth.uid(),'osm:way1',7,98,'Past', now() - interval '1 hour');
    raise exception 'FAIL meetup in the past';
  exception when invalid_parameter_value then raise notice 'PASS a meetup must be in the future'; end;
  begin insert into public.meetups(user_id,spot_key,lat,lon,spot_name,starts_at,going)
         values (auth.uid(),'osm:way1',7,98,'Fake crowd', now() + interval '1 day', 50);
    raise exception 'FAIL set going';
  exception when insufficient_privilege then raise notice 'PASS the app cannot set how many are going'; end;
  begin update public.meetups set going = 99;
    raise exception 'FAIL changed going';
  exception when insufficient_privilege then null; end;
  begin update public.meetups set status = 'hidden';
    raise exception 'FAIL changed status';
  exception when insufficient_privilege then null; end;
  raise notice 'PASS the organiser cannot change the count or the status directly';
 end $$;
commit;
begin;
 set local role authenticated; set local request.jwt.claim.sub='44444444-4444-4444-4444-444444444444';
 do $$ begin
  begin insert into public.meetups(user_id,spot_key,lat,lon,spot_name,starts_at)
         values (auth.uid(),'osm:way1',7,98,'Spam', now() + interval '1 day');
    raise exception 'FAIL banned pilot planned a meetup';
  exception when insufficient_privilege then raise notice 'PASS a banned pilot cannot plan a meetup'; end;
  begin insert into public.meetup_attendees(meetup_id,user_id) select id, auth.uid() from public.meetups;
    raise exception 'FAIL banned pilot joined';
  exception when insufficient_privilege then raise notice 'PASS a banned pilot cannot join'; end;
 end $$;
commit;

-- ------------------------------------------------------------------ going, full
begin;
 set local role authenticated; set local request.jwt.claim.sub='22222222-2222-2222-2222-222222222222';
 insert into public.meetup_attendees(meetup_id,user_id) select id, auth.uid() from public.meetups;
 do $$ begin
  begin insert into public.meetup_attendees(meetup_id,user_id) select id, '33333333-3333-3333-3333-333333333333' from public.meetups;
    raise exception 'FAIL joined for someone else';
  exception when insufficient_privilege then raise notice 'PASS cannot say someone else is going'; end;
 end $$;
commit;
begin;
 set local role authenticated; set local request.jwt.claim.sub='33333333-3333-3333-3333-333333333333';
 insert into public.meetup_attendees(meetup_id,user_id) select id, auth.uid() from public.meetups;
 do $$ begin
  if (select going from public.meetups) <> 3 then raise exception 'FAIL count'; end if;
  if (select string_agg(p.name || ' ' || p.initial, ',' order by a.created_at) from public.meetup_attendees a join public.profiles p on p.id = a.user_id) is null
    then raise exception 'FAIL signed-in pilot cannot see who is going'; end if;
  raise notice 'PASS the count follows who is going, and pilots see who';
 end $$;
commit;
begin;
 set local role authenticated; set local request.jwt.claim.sub='55555555-5555-5555-5555-555555555555';
 do $$ begin
  begin insert into public.meetup_attendees(meetup_id,user_id) select id, auth.uid() from public.meetups;
    raise exception 'FAIL joined a full meetup';
  exception when invalid_parameter_value then raise notice 'PASS a full meetup takes no one else'; end;
 end $$;
commit;
begin;
 set local role authenticated; set local request.jwt.claim.sub='33333333-3333-3333-3333-333333333333';
 delete from public.meetup_attendees where user_id = auth.uid();
 delete from public.meetup_attendees where user_id = '22222222-2222-2222-2222-222222222222';
 do $$ begin
  if (select going from public.meetups) <> 2 then raise exception 'FAIL count after leaving'; end if;
  raise notice 'PASS not going frees the place; nobody can remove someone else';
 end $$;
commit;
begin;
 set local role anon; set local request.jwt.claim.sub='';
 do $$ begin
  if (select going from public.meetups) <> 2 then raise exception 'FAIL guest cannot see count'; end if;
  begin perform 1 from public.meetup_attendees; raise exception 'FAIL guest saw who is going';
  exception when insufficient_privilege then null; end;
  raise notice 'PASS guests see how many are going, not who';
 end $$;
commit;

-- ------------------------------------------------------------------ comments
begin;
 set local role authenticated; set local request.jwt.claim.sub='22222222-2222-2222-2222-222222222222';
 insert into public.meetup_comments(meetup_id,user_id,body) select id, auth.uid(), 'Can I bring a friend?' from public.meetups;
 do $$ begin
  begin insert into public.meetup_comments(meetup_id,user_id,body) select id, '11111111-1111-1111-1111-111111111111', 'fake' from public.meetups;
    raise exception 'FAIL comment in another name';
  exception when insufficient_privilege then raise notice 'PASS comments only in your own name'; end;
  begin insert into public.meetup_comments(meetup_id,user_id,body,status) select id, auth.uid(), 'x', 'hidden' from public.meetups;
    raise exception 'FAIL set comment status';
  exception when insufficient_privilege then null; end;
 end $$;
commit;
begin;
 set local role authenticated; set local request.jwt.claim.sub='33333333-3333-3333-3333-333333333333';
 delete from public.meetup_comments;
 do $$ begin
  if (select count(*) from public.meetup_comments) <> 1 then raise exception 'FAIL deleted another comment'; end if;
  raise notice 'PASS cannot delete another pilot''s comment';
 end $$;
commit;

-- ------------------------------------------------------------------ cancel
begin;
 set local role authenticated; set local request.jwt.claim.sub='22222222-2222-2222-2222-222222222222';
 do $$ begin
  begin perform public.cancel_meetup((select id from public.meetups limit 1));
    raise exception 'FAIL cancelled someone else''s meetup';
  exception when insufficient_privilege then raise notice 'PASS only the organiser can cancel'; end;
 end $$;
commit;
begin;
 set local role authenticated; set local request.jwt.claim.sub='11111111-1111-1111-1111-111111111111';
 select public.cancel_meetup((select id from public.meetups limit 1));
commit;
begin;
 set local role authenticated; set local request.jwt.claim.sub='33333333-3333-3333-3333-333333333333';
 do $$ begin
  if (select status from public.meetups) <> 'cancelled' then raise exception 'FAIL not cancelled'; end if;
  begin insert into public.meetup_attendees(meetup_id,user_id) select id, auth.uid() from public.meetups;
    raise exception 'FAIL joined a cancelled meetup';
  exception when invalid_parameter_value then null; end;
  raise notice 'PASS a cancelled meetup still shows, marked cancelled, and takes no one';
 end $$;
commit;

-- ------------------------------------------------------------------ a day after, it is gone
do $$ begin
 alter table public.meetups disable trigger meetups_new;
 insert into public.meetups(user_id,spot_key,lat,lon,spot_name,starts_at)
   values ('11111111-1111-1111-1111-111111111111','osm:way9',7,98,'Last week', now() - interval '3 days');
 alter table public.meetups enable trigger meetups_new;
end $$;
begin;
 set local role anon; set local request.jwt.claim.sub='';
 do $$ begin
  if exists (select 1 from public.meetups where spot_name = 'Last week') then raise exception 'FAIL old meetup still shows'; end if;
  raise notice 'PASS meetups disappear a day after they start';
 end $$;
commit;

-- ------------------------------------------------------------------ reports and moderation
do $$ declare c bigint := (select id from public.meetup_comments limit 1); begin
 insert into public.reports(target,target_id,user_id,reason) values
  ('comment',c,'11111111-1111-1111-1111-111111111111','spam'),
  ('comment',c,'33333333-3333-3333-3333-333333333333','spam'),
  ('comment',c,'55555555-5555-5555-5555-555555555555','spam');
end $$;
begin;
 set local role anon; set local request.jwt.claim.sub='';
 do $$ begin
  if exists (select 1 from public.meetup_comments) then raise exception 'FAIL reported comment still public'; end if;
  raise notice 'PASS three reports hide a comment';
 end $$;
commit;
begin;
 set local role authenticated; set local request.jwt.claim.sub='55555555-5555-5555-5555-555555555555';
 do $$ begin
  if not exists (select 1 from public.reported_items() where target = 'comment') then raise exception 'FAIL comment not in moderation'; end if;
  perform public.mod_ban('22222222-2222-2222-2222-222222222222');
  raise notice 'PASS the moderator sees reported comments and can ban';
 end $$;
commit;

-- ------------------------------------------------------------------ delete my account
begin;
 set local role authenticated; set local request.jwt.claim.sub='11111111-1111-1111-1111-111111111111';
 select public.delete_my_account();
commit;
do $$ begin
 if exists (select 1 from public.meetups where user_id = '11111111-1111-1111-1111-111111111111') then raise exception 'FAIL meetups kept'; end if;
 raise notice 'PASS deleting an account removes their meetups';
end $$;
