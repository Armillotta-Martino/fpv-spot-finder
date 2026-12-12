# Architecture

How the rebuilt FPV Spot Finder (version 1.0) is put together. For the decisions behind it see `DECISIONS.md`; for
putting it live see `DEPLOY.md`; for how spots are scored see `SCORING.md`.

## Parts

```
apps/web/            the website: Vite + React + TypeScript + MapLibre GL
packages/scoring/    pure TypeScript, no browser APIs: OpenStreetMap query, parsing,
                     candidate spots, scoring, no-fly checks
supabase/            migrations, security rules (RLS) and their tests
e2e/                 Playwright tests at iPhone, Android and desktop sizes
docs/                BRIEF, SCORING, ARCHITECTURE, DEPLOY, DECISIONS
```

v1 (the single `index.html` at the repository root, with its icons, `sw.js` and `supabase/schema.sql`)
is untouched and keeps running from `main` until the owner switches over.

## Running it

```
npm ci                    # once, at the repository root
npm run dev               # the site on http://localhost:5173
npm run check             # lint + type-check + unit tests
npm run test:rls          # database security tests (needs Docker)
npm run e2e               # phone and desktop tests (builds the site with a mock backend)
```
