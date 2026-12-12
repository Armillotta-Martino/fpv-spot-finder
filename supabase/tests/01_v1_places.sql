\set QUIET on
\set ON_ERROR_STOP on
insert into auth.users(id,email,raw_user_meta_data) values
 ('11111111-1111-1111-1111-111111111111','a@x.com','{"full_name":"Somchai Dee"}'),
 ('22222222-2222-2222-2222-222222222222','b@x.com','{"name":"Mario Rossi"}'),
 ('33333333-3333-3333-3333-333333333333','c@x.com','{}'),
 ('44444444-4444-4444-4444-444444444444','d@x.com','{}');
do $$ begin
 if (select count(*) from public.profiles)<>4 then raise exception 'FAIL profiles not created'; end if;
 if (select name from public.profiles where id='11111111-1111-1111-1111-111111111111')<>'Somchai'
  then raise exception 'FAIL name from Google'; end if;
 raise notice 'PASS profiles created from sign-in';
end $$;

-- A adds a spot
begin;
 set local role authenticated;
 set local request.jwt.claim.sub='11111111-1111-1111-1111-111111111111';
 insert into public.places(user_id,lat,lon,kind,name,notes,rating)
  values('11111111-1111-1111-1111-111111111111',7.85364,98.33024,'bando','Chalong bando','Empty hotel',4);
commit;
do $$ begin raise notice 'PASS own insert'; end $$;

-- B cannot write a row in A's name, nor change or delete A's spot
begin;
 set local role authenticated;
 set local request.jwt.claim.sub='22222222-2222-2222-2222-222222222222';
 do $$ begin
   begin insert into public.places(user_id,lat,lon,name) values('11111111-1111-1111-1111-111111111111',8,98,'Faked');
     raise exception 'FAIL could write as another user';
   exception when insufficient_privilege then raise notice 'PASS cannot write as another user'; end;
   update public.places set name='Hacked' where name='Chalong bando';
   if found then raise exception 'FAIL could edit another user spot'; end if;
   raise notice 'PASS cannot edit another user spot';
   delete from public.places where name='Chalong bando';
   if found then raise exception 'FAIL could delete another user spot'; end if;
   raise notice 'PASS cannot delete another user spot';
   if (select count(*) from public.places)<>1 then raise exception 'FAIL cannot see a shared spot'; end if;
   raise notice 'PASS sees the shared spot';
 end $$;
commit;

-- three reports hide it; B stops seeing it, A still sees their own
begin;
 set local role authenticated;
 set local request.jwt.claim.sub='22222222-2222-2222-2222-222222222222';
 insert into public.reports(place_id,user_id,reason) select id,'22222222-2222-2222-2222-222222222222','gone' from public.places;
commit;
begin;
 set local role authenticated; set local request.jwt.claim.sub='33333333-3333-3333-3333-333333333333';
 insert into public.reports(place_id,user_id,reason) select id,'33333333-3333-3333-3333-333333333333','private' from public.places;
commit;
begin;
 set local role authenticated; set local request.jwt.claim.sub='44444444-4444-4444-4444-444444444444';
 insert into public.reports(place_id,user_id,reason) select id,'44444444-4444-4444-4444-444444444444','spam' from public.places;
 do $$ begin
  if (select count(*) from public.places)<>0 then raise exception 'FAIL reported spot still public'; end if;
  raise notice 'PASS three reports hide the spot';
 end $$;
commit;
begin;
 set local role authenticated; set local request.jwt.claim.sub='11111111-1111-1111-1111-111111111111';
 do $$ begin
  if (select count(*) from public.places)<>1 then raise exception 'FAIL owner lost their own hidden spot'; end if;
  raise notice 'PASS owner still sees their hidden spot';
 end $$;
commit;

-- the day limit
begin;
 set local role authenticated; set local request.jwt.claim.sub='22222222-2222-2222-2222-222222222222';
 do $$ declare i int; begin
  for i in 1..30 loop
   insert into public.places(user_id,lat,lon,name) values('22222222-2222-2222-2222-222222222222',7+i/1000.0,98,'Spot '||i);
  end loop;
  begin insert into public.places(user_id,lat,lon,name) values('22222222-2222-2222-2222-222222222222',7.5,98,'Spot 31');
    raise exception 'FAIL no daily limit';
  exception when insufficient_privilege then raise notice 'PASS daily limit after 30 spots'; end;
 end $$;
commit;

-- the admin sees and fixes everything
update public.profiles set is_admin=true where id='11111111-1111-1111-1111-111111111111';
begin;
 set local role authenticated; set local request.jwt.claim.sub='11111111-1111-1111-1111-111111111111';
 do $$ begin
  if (select count(*) from public.places where status='hidden')<>1 then raise exception 'FAIL admin cannot see hidden'; end if;
  update public.places set status='ok' where status='hidden';
  if not found then raise exception 'FAIL admin cannot restore'; end if;
  delete from public.places where name='Spot 1';
  if not found then raise exception 'FAIL admin cannot delete'; end if;
  raise notice 'PASS admin can see, restore and delete';
 end $$;
commit;

-- a banned pilot cannot add
update public.profiles set banned=true where id='33333333-3333-3333-3333-333333333333';
begin;
 set local role authenticated; set local request.jwt.claim.sub='33333333-3333-3333-3333-333333333333';
 do $$ begin
  begin insert into public.places(user_id,lat,lon,name) values('33333333-3333-3333-3333-333333333333',7,98,'Spam');
    raise exception 'FAIL banned user could add';
  exception when insufficient_privilege then raise notice 'PASS banned user cannot add'; end;
 end $$;
commit;
