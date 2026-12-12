# Putting the rebuilt app live

Everything here is done by the owner, by hand, in each service's website. Nothing in this repository
holds a secret: the Supabase URL and publishable key are public by design, and the Sentry DSN is
public too. **Never** put the Supabase `service_role` key or the database password in the
repository, in Cloudflare, or in a chat.

(Steps are added phase by phase while the app is built.)

## 1. Supabase: update the database

The old app keeps working after these steps: the new migrations only add tables and widen old
ones. Do them before you open the new app signed in.

1. Open <https://supabase.com/dashboard>, sign in, and open the project
   `xwxcsehuypcuoypvbqzp` (the one the old app uses).
2. Left menu → **SQL Editor** → **New query**.
3. In this repository open `supabase/migrations/0002_accounts_and_community.sql`, copy all of it,
   paste it into the editor, press **Run**. It should end with "Success. No rows returned".
4. Do the same with every later file in `supabase/migrations/` (`0003_…`, and so on), in order.
   (`0001_v1_baseline.sql` is already on the live project; running it again does no harm.)
5. Check: left menu → **Table Editor**. You should now see `reviews`, `saved_spots`, `flights`,
   `profile_settings` and `scan_tiles` next to the old tables.

Every file is safe to run twice. If one stops with an error, copy the red message and stop there:
nothing after the error was applied.

## 2. Supabase: allow sign-in from the new address

Google sign-in only returns to addresses Supabase knows.

1. Supabase dashboard → your project → **Authentication** → **URL Configuration**.
2. Under **Redirect URLs** press **Add URL** and add each of these (one per line):
   - `https://fpv-spot-finder.pages.dev/**`
   - `https://*.fpv-spot-finder.pages.dev/**` (the preview address of every branch)
   - `http://localhost:5173/**` (only if you run the app on your own computer)
   - later, if you buy it: `https://fpvspotfinder.com/**`
3. Leave **Site URL** as it is until you switch over (step "Switch over" below), then set it to
   the new address.
4. **Authentication** → **Sign In / Providers** → **Google** must stay on (it is, for the old app).

## 3. Make yourself the moderator

1. Open the new app and sign in with Google once (so your profile exists).
2. Supabase dashboard → **Table Editor** → `profiles`. Find your row (your first name).
3. Click the `is_admin` cell, set it to `true`, press **Save**.
4. Reload the app: your profile now has a **Moderation** button.

Only the dashboard (or another admin) can change `is_admin` and `banned`; the app cannot.
