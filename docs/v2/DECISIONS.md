# Decisions

Choices the brief left to the builder ("your call"), and why. Newest at the bottom of each section.

## Setup

- **npm workspaces, not pnpm.** npm ships with Node, so the owner and CI need nothing extra, and
  one `npm ci` at the root installs everything into a single `node_modules`.
- **Vite 8 + React 19 + TypeScript + MapLibre GL 6.** Current stable versions in December 2026.
- **Vitest** for unit tests (same config style as Vite), **Playwright** for phone tests,
  **ESLint** (flat config, typescript-eslint) for lint, `tsc --noEmit` per workspace for types.
- **Fonts are self-hosted** (`@fontsource/barlow`, `@fontsource/barlow-condensed`, OFL licence)
  instead of loaded from Google Fonts: one less third-party request at start-up, nothing to
  declare in the privacy policy, and it works offline once installed.
- **Three pages from one Vite build:** the app (`/`), `/privacy/` and `/terms/`. The legal pages
  are plain HTML so they load without JavaScript (Google's consent screen fetches them).
- **Security tests run on stock `postgres:16-alpine`** with small stand-ins for Supabase's `auth`
  and `storage` schemas (`supabase/tests/stubs.sql`). Each test file gets a fresh database.
  The full Supabase local stack would be closer to production but needs several GB of images.
- **`supabase/migrations/0001_v1_baseline.sql` is v1's `supabase/schema.sql`, unchanged.** It is
  already applied on the live project and is safe to run again. v1's own `supabase/schema.sql`
  and test files stay where they are (v1 is left alone); the migrations folder is the source of
  truth for v2.
- **Preview deploys come from Cloudflare Pages' own Git integration**, not from a GitHub Action:
  Cloudflare builds every pushed branch and gives it its own address, with no token to store in
  GitHub. A manual GitHub Pages workflow (`.github/workflows/pages.yml`) is the fallback.
