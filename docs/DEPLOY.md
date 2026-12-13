# Putting the rebuilt app live

Everything here is done by the owner, by hand, in each service's website. Nothing in this repository
holds a secret: the Supabase URL and publishable key are public by design (they are in
`apps/web/.env.production`), and the Sentry DSN is public too. **Never** put the Supabase
`service_role` key or the database password in the repository, in Cloudflare, or in a chat.

The old app stays on GitHub Pages (`armillotta-martino.github.io/fpv-spot-finder`) until you
switch over (section 8). Until then the rebuilt app lives at `https://fpv-spot-finder-2jb.pages.dev`,
built from the `rebuild` branch.

**When to do what**

| When | Sections |
|---|---|
| Now, once | 1 Put it online, 2 Database, 3 Sign-in addresses, 4 Google, 5 Make yourself the moderator |
| When you want error reports | 6 Sentry |
| If you want your own address | 7 Custom domain |
| On launch day | 8 Switch over |

---

## 1. Put it online (Cloudflare Pages)

Free: unlimited visitors, 500 builds a month. Every time the `rebuild` branch is pushed to GitHub,
Cloudflare builds and publishes it by itself, in about two minutes.

1. Go to <https://dash.cloudflare.com/sign-up>, sign up with your email and a password, and confirm
   the email Cloudflare sends you. Choose the **Free** plan if asked. You don't need to add a
   website or domain.
2. In the left menu click **Workers & Pages** (under "Compute" on some screens) → **Create** (blue
   button) → the **Pages** tab → **Connect to Git** (or **Import an existing Git repository**).
3. Click **Connect GitHub**. GitHub opens: sign in, pick **Only select repositories**, choose
   `Armillotta-Martino/fpv-spot-finder`, click **Install & Authorize**. Back in Cloudflare, select
   `fpv-spot-finder` and click **Begin setup**.
4. Fill in the build settings exactly like this:
   - **Project name**: `fpv-spot-finder`. Someone else already owns `fpv-spot-finder.pages.dev`, so
     Cloudflare added letters: this project's address is `https://fpv-spot-finder-2jb.pages.dev`
     (done on 13 December 2026). If you ever make a new project, use its own address everywhere below.
   - **Production branch**: `rebuild`
   - **Framework preset**: `None`
   - **Build command**: `npm run build`
   - **Build output directory**: `apps/web/dist`
   - **Root directory**: leave empty
5. Open **Environment variables (advanced)** and add:
   - `NODE_VERSION` = `24` (the repository also has a `.node-version` file saying 24)
   - optional, see section 6: `VITE_SENTRY_DSN` = your Sentry DSN
   - optional: `VITE_OPENAIP_KEY` = a free openAIP API key, for official airspace zones
     (sign up at <https://www.openaip.net>, then your profile → API clients). This key ends up in
     the website's code, so use a key made only for this.

   The Supabase address and publishable key come from `apps/web/.env.production`; you don't need
   to add them.
6. Click **Save and Deploy**. Wait for "Success". Click the `*.pages.dev` link: the map opens.
7. Optional, for previews of other branches: the project → **Settings** → **Builds & deployments**
   → **Preview branches**: "None" keeps it to the `rebuild` branch only (saves builds).

If a build fails: the project → **Deployments** → the failed one → **View details** shows the log.
The usual cause is a wrong output directory (it must be `apps/web/dist`).

There is no "single-page app" setting to change: the app has one page plus the `/privacy/` and
`/terms/` pages, and every view is in the address's `?…` part, so no fallback rule is needed.
`apps/web/public/_headers` sets caching and a few safety headers.

## 2. Supabase: update the database

The old app keeps working after these steps: the new migrations only add tables and close holes
in the old rules. Do them before you open the new app signed in.

1. Open <https://supabase.com/dashboard>, sign in, and open the project
   `xwxcsehuypcuoypvbqzp` (the one the old app uses).
2. Left menu → **SQL Editor** → **New query**.
3. In this repository open `supabase/migrations/0002_accounts_and_community.sql`, copy all of it,
   paste it into the editor, press **Run**. It should end with "Success. No rows returned".
4. Do the same with `0003_meetups.sql`.
5. **Not yet** `0004_after_switchover.sql`: that one is for launch day (section 8). It would stop
   the old app from knowing who the moderator is.
6. Check: left menu → **Table Editor**. You should now see `reviews`, `saved_spots`, `flights`,
   `profile_settings`, `scan_tiles`, `meetups`, `meetup_attendees` and `meetup_comments` next to
   the old tables.

Every file is safe to run twice. If one stops with an error, copy the red message and stop there:
nothing after the error was applied. (`0001_v1_baseline.sql` is what is on the live project
already; if you ran the security fix of 12 December 2026, 0002 includes it and replaces it.)

## 3. Supabase: allow sign-in from the new address

Google sign-in only returns to addresses Supabase knows.

1. Supabase dashboard → your project → **Authentication** → **URL Configuration**.
2. Under **Redirect URLs** press **Add URL** and add each of these (one per line):
   - `https://fpv-spot-finder-2jb.pages.dev/**`
   - `https://*.fpv-spot-finder-2jb.pages.dev/**` (the preview address of every branch)
   - `http://localhost:5173/**` (only if you run the app on your own computer)
   - if you buy one (section 7): `https://fpvspotfinder.com/**`
3. Leave **Site URL** as it is (the old app's address) until you switch over, then change it
   (section 8).
4. **Authentication** → **Sign In / Providers** → **Google** must stay on (it is, for the old app).

## 4. Google: allow the new address and show the legal pages

1. Open <https://console.cloud.google.com>, pick the project that holds the Google sign-in for the
   old app (top bar, project picker).
2. Left menu → **APIs & Services** → **Credentials** → under "OAuth 2.0 Client IDs" click the web
   client Supabase uses.
3. Under **Authorised JavaScript origins** click **Add URI** and add
   `https://fpv-spot-finder-2jb.pages.dev` (and `https://fpvspotfinder.com` if you buy it). Leave
   **Authorised redirect URIs** as they are: the Supabase address there stays the same.
   Press **Save**.
4. Left menu → **OAuth consent screen** (or **Google Auth Platform** → **Branding**):
   - **Application home page**: `https://fpv-spot-finder-2jb.pages.dev/`
   - **Application privacy policy link**: `https://fpv-spot-finder-2jb.pages.dev/privacy/`
   - **Application terms of service link**: `https://fpv-spot-finder-2jb.pages.dev/terms/`
   - **Authorised domains**: add `pages.dev` (and `fpvspotfinder.com` if you buy it)
   Press **Save**. (Use your own domain instead of `pages.dev` once you have one.)
5. Read the two pages first (`apps/web/privacy/index.html`, `apps/web/terms/index.html`). They name
   GitHub issues as the way to reach you; if you'd rather give an email address, edit both pages.

## 5. Make yourself the moderator

1. Open the new app and sign in with Google once (so your profile exists).
2. Supabase dashboard → **Table Editor** → `profiles`. Find your row (your first name).
3. Click the `is_admin` cell, set it to `true`, press **Save**.
4. Reload the app: your profile now has a **Moderation** button.

Only the dashboard (or another admin) can change `is_admin` and `banned`; the app cannot.

## 6. Sentry: error reports (optional)

Free plan: 5,000 errors a month. The app only sends crash reports: no names, emails, IP-based
locations, cookies or page addresses with their `?…` part.

1. <https://sentry.io/signup/> → sign up → when asked for a platform pick **Browser JavaScript**
   (or **React**), project name `fpv-spot-finder`.
2. Copy the **DSN** it shows (a line starting with `https://` and ending in `ingest…sentry.io/…`).
   Later you find it under **Settings** → **Projects** → `fpv-spot-finder` → **Client Keys (DSN)**.
3. Cloudflare → **Workers & Pages** → `fpv-spot-finder` → **Settings** → **Variables and Secrets**
   (or **Environment variables**) → **Add** → `VITE_SENTRY_DSN` = the DSN, for **Production**.
   Save.
4. **Deployments** → the latest one → **⋯** → **Retry deployment**, so the DSN is built in.
5. Sentry → **Settings** → **Projects** → `fpv-spot-finder` → **Security & Privacy**: turn on
   **Prevent Storing of IP Addresses**.

## 7. Your own address (optional)

`fpvspotfinder.com` was free on 12 December 2026. Through Cloudflare it costs about 10 USD a year,
with no markup.

1. Cloudflare dashboard → **Domain Registration** → **Register Domains** → search
   `fpvspotfinder.com` → **Purchase**. Pay and fill in the contact details (they stay private).
2. **Workers & Pages** → `fpv-spot-finder` → **Custom domains** → **Set up a custom domain** →
   type `fpvspotfinder.com` → **Continue** → **Activate domain**. Do the same for
   `www.fpvspotfinder.com` if you like. It works within a few minutes.
3. Add `https://fpvspotfinder.com/**` to Supabase (section 3) and `https://fpvspotfinder.com` to
   Google (section 4, both steps 3 and 4).

## 8. Switch over (launch day)

1. Supabase → **Authentication** → **URL Configuration** → **Site URL**: set it to the new address
   (`https://fpvspotfinder.com` or `https://fpv-spot-finder-2jb.pages.dev`). Keep the old GitHub Pages
   address in **Redirect URLs** for a while.
2. Supabase → **SQL Editor** → run `supabase/migrations/0004_after_switchover.sql`. After this,
   nobody can see who is a moderator or banned, and the old app's moderator panel stops working.
3. Point the old address to the new app: in the `main` branch replace the old `index.html` with a
   short page that sends visitors on, for example:

   ```html
   <!doctype html><meta charset="utf-8"><title>FPV Spot Finder has moved</title>
   <meta http-equiv="refresh" content="0; url=https://fpv-spot-finder-2jb.pages.dev/">
   <p>FPV Spot Finder has moved to <a href="https://fpv-spot-finder-2jb.pages.dev/">fpv-spot-finder-2jb.pages.dev</a>.</p>
   ```

   (Ask Claude to do this when you are ready.)
4. When you are happy, merge `rebuild` into `main` and change the Cloudflare **Production branch**
   to `main` (project → **Settings** → **Builds & deployments**).

## Fallback: GitHub Pages

If you'd rather not use Cloudflare, the workflow `.github/workflows/pages.yml` builds the rebuilt app
for GitHub Pages. It replaces the old app at the same address, so only use it on launch day:

1. GitHub → the repository → **Settings** → **Pages** → **Source**: **GitHub Actions**.
2. Optional: **Settings** → **Secrets and variables** → **Actions** → **Variables** tab → add
   `SENTRY_DSN` and `OPENAIP_KEY`.
3. **Actions** → **Deploy to GitHub Pages** → **Run workflow** → pick the `rebuild` branch → **Run**.
4. Use `https://armillotta-martino.github.io/fpv-spot-finder/**` in Supabase's Redirect URLs and
   `https://armillotta-martino.github.io` in Google's Authorised JavaScript origins.
