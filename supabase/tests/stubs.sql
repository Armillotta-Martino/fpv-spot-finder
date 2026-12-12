-- Stand-ins for the parts of Supabase the migrations use (auth.users, auth.uid(), storage, roles),
-- so the security tests run on plain Postgres in Docker. Not applied to the live project.
create schema if not exists auth;
create schema if not exists storage;
create table auth.users(id uuid primary key default gen_random_uuid(), email text, raw_user_meta_data jsonb default '{}'::jsonb);
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true),'')::uuid $$;
create table storage.buckets(id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
create table storage.objects(id uuid primary key default gen_random_uuid(), bucket_id text, name text, owner uuid);
alter table storage.objects enable row level security;
create function storage.foldername(p text) returns text[] language sql immutable as $$ select string_to_array(p,'/') $$;
do $$ begin create role anon; exception when duplicate_object then null; end $$;
do $$ begin create role authenticated; exception when duplicate_object then null; end $$;
do $$ begin create role service_role bypassrls; exception when duplicate_object then null; end $$;
-- as on Supabase: signed-in and anonymous callers may use auth.uid()
grant usage on schema auth to anon, authenticated;
grant execute on function auth.uid() to anon, authenticated;
