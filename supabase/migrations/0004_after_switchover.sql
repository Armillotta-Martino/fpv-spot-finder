-- Migration 0004: run this ONLY after the old app is switched off (see docs/DEPLOY.md, "Switch over").
-- The old app reads its own admin and ban flags straight from the profiles table, so it would break.
-- After this, anyone can still read a pilot's id, name and join date, but not who is a moderator or
-- banned. A pilot reads their own flags through my_profile() (added in 0002).
revoke select on public.profiles from anon, authenticated;
grant select (id, name, created_at) on public.profiles to anon, authenticated;
