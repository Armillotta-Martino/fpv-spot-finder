# Setting up the community map

The app itself is just a page on GitHub Pages. To let pilots share spots with each other it needs a
place to keep them: a Postgres database with sign-in and photo storage. This guide uses
**Supabase**, which gives all three on a free plan and talks straight to the page, so there is no
server for you to run.

You need about 20 minutes, a Google account and a GitHub account. No card.

---

## 1. Make the database (5 min)

1. Go to <https://supabase.com> and sign in with GitHub.
2. **New project**. Name: `fpv-spot-finder`. Region: **Southeast Asia (Singapore)** — the closest to
   Thailand, so the app feels fast. Set a database password and keep it in your password manager.
3. Wait for the project to finish building (about 2 minutes).
4. Open **SQL Editor → New query**, paste the whole of [`supabase/schema.sql`](supabase/schema.sql)
   and press **Run**. It should say "Success".

That creates the tables (`profiles`, `places`, `place_photos`, `reports`), the security rules, the
photo bucket, and the limits: 30 new spots a day per pilot, and a spot hides itself after 3 reports.

## 2. Turn on Google sign-in (10 min)

1. In Supabase: **Authentication → Sign In / Providers → Google → Enable**. Leave the page open: it
   shows a **Callback URL** like `https://xxxx.supabase.co/auth/v1/callback`. Copy it.
2. Go to <https://console.cloud.google.com> → create a project (any name).
3. **APIs & Services → OAuth consent screen**: External, app name `FPV Spot Finder`, your email,
   save. While it is in "Testing" only accounts you list can sign in, so press **Publish app** when
   you are ready for other pilots.
4. **APIs & Services → Credentials → Create credentials → OAuth client ID → Web application**.
   - *Authorised JavaScript origins*: `https://armillotta-martino.github.io`
   - *Authorised redirect URIs*: the Callback URL you copied from Supabase
5. Copy the **Client ID** and **Client secret** into the Google provider page in Supabase and save.
6. In Supabase: **Authentication → URL Configuration**
   - *Site URL*: `https://armillotta-martino.github.io/fpv-spot-finder/`
   - *Redirect URLs*: add `https://armillotta-martino.github.io/fpv-spot-finder/**`
     and `http://localhost:8765/**` so testing works too.

## 3. Connect the app (2 min)

In Supabase: **Project Settings → API**. You need two values:

- **Project URL** — looks like `https://abcdefgh.supabase.co`
- **anon public** key — a long string starting with `eyJ...`

Both are *meant* to be public: they go in the app's code, and the security rules in `schema.sql`
decide what anyone holding them can actually do.

> **Never** put the **service_role** key (or your database password) in the app, in the repository,
> or in a chat. That key ignores every security rule.

Paste the two values into `index.html`, near the top of the script:

```js
const SB_URL='https://abcdefgh.supabase.co', SB_KEY='eyJ...';
```

Until they are filled in, the app simply hides every community feature and works as before.

For testing before you publish, you can instead paste them into **My spots → Community map →
Connection**, which only affects your own browser.

## 4. Make yourself the moderator (1 min)

Sign in once in the app with Google, then run this in the Supabase SQL editor, with your own email:

```sql
update public.profiles set is_admin = true
 where id = (select id from auth.users where email = 'you@example.com');
```

You then see reported and hidden spots in the app, and can restore, delete, or ban a pilot
(`update public.profiles set banned = true where id = '...'`).

---

## What this costs

The free plan covers 500 MB of database, 1 GB of photos, 5 GB of traffic and 50,000 pilots a month.
A shared spot is well under 1 KB; a photo is about 300 KB. Thousands of spots and a few thousand
photos still fit. Supabase pauses a free project after a week with no activity — one visit wakes it.

## What you take on

You become the person responsible for what people post on your map.

- Check the reports now and then. Three reports hide a spot by itself, but only you can delete it.
- Remove anything that puts people in danger, names private property as "free to enter", or that an
  owner asks you to take down.
- Tell pilots the rules where they fly. In Thailand drones over 250 g must be registered with CAAT
  and the NBTC, and flying within 9 km of an airport needs permission.
- The app shows a short warning before anyone's first share, but the responsibility is yours.

## Testing it yourself

Run the database rules against a throwaway Postgres (needs Docker):

```sh
docker run --rm --name sbtest -d -e POSTGRES_PASSWORD=p postgres:16
docker cp supabase/test_stubs.sql sbtest:/stub.sql
docker cp supabase/schema.sql sbtest:/schema.sql
docker cp supabase/test_security.sql sbtest:/test.sql
docker exec sbtest psql -U postgres -q -f /stub.sql
docker exec sbtest psql -U postgres -q -f /schema.sql
docker exec sbtest psql -U postgres -q -f /test.sql
docker stop sbtest
```

Every line should say PASS: a pilot cannot write, edit or delete another pilot's spot, a banned
pilot cannot post, three reports hide a spot, and the moderator can see and fix everything.
