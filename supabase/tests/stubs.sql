-- Stand-ins for the parts of Supabase the migrations use (auth.users, auth.uid(), storage, roles),
-- so the security tests run on plain Postgres in Docker. Not applied to the live project.
create schema if not exists auth;
create schema if not exists storage;
create table auth.users(id uuid primary key default gen_random_uuid(), email text, raw_user_meta_data jsonb default '{}'::jsonb);
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true),'')::uuid $$;
create table storage.buckets(id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
create table storage.objects(id uuid primary key default gen_random_uuid(), bucket_id text, name text, owner uuid, created_at timestamptz default now());
alter table storage.objects enable row level security;
create function storage.foldername(p text) returns text[] language sql immutable as $$ select string_to_array(p,'/') $$;
do $$ begin create role anon; exception when duplicate_object then null; end $$;
do $$ begin create role authenticated; exception when duplicate_object then null; end $$;
do $$ begin create role service_role bypassrls; exception when duplicate_object then null; end $$;
-- as on Supabase: signed-in and anonymous callers may use auth.uid()
grant usage on schema auth to anon, authenticated;
grant execute on function auth.uid() to anon, authenticated;
-- as on Supabase: every new table, function and sequence in public is open to anon and
-- authenticated unless a migration takes the rights back
alter default privileges in schema public grant all on tables to anon, authenticated;
alter default privileges in schema public grant all on functions to anon, authenticated;
alter default privileges in schema public grant all on sequences to anon, authenticated;
grant usage on schema public to anon, authenticated;
-- as on Supabase: storage is reachable, and only its row rules decide
grant usage on schema storage to anon, authenticated;
grant select, insert, update, delete on storage.objects to anon, authenticated;
grant select on storage.buckets to anon, authenticated;
grant execute on function storage.foldername(text) to anon, authenticated;
