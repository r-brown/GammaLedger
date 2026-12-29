# GammaLedger — Developer Guide

> **Stack:** Vite 8 · TypeScript 6 (incremental migration) · Vanilla JS/TS · ES Modules
> No framework. No backend. All data lives in `localStorage`.

---

## Table of Contents

- [Prerequisites](#prerequisites)
- [Getting Started](#getting-started)
- [Project Structure](#project-structure)
- [Development Workflow](#development-workflow)
- [TypeScript Setup](#typescript-setup)
- [Building for Production](#building-for-production)
- [Previewing the Production Build Locally](#previewing-the-production-build-locally)
- [Deploying to GitHub Pages](#deploying-to-github-pages)
- [Path Aliases](#path-aliases)
- [Key Conventions](#key-conventions)
- [Smoke Test Checklist](#smoke-test-checklist)

---

## Prerequisites

| Tool | Minimum version | Notes |
|------|----------------|-------|
| Node.js | 24 LTS | 26 LTS works too |
| npm | 11 | Comes with Node 24 |
| Git | any | Version control |

No global installs are required beyond Node/npm.

---

## Getting Started

```bash
# 1. Clone the repo
git clone https://github.com/r-brown/GammaLedger.git
cd GammaLedger

# 2. Install dependencies (devDependencies only — no runtime deps)
npm install

# 3. Start the dev server
npm run dev
```

Open **http://localhost:5173** in your browser.

The dev server:
- Serves `index.html` at the project root
- Hot-reloads edited ES modules automatically
- Shows TypeScript type errors as a browser overlay (via `vite-plugin-checker`)
- Does **not** require a build step before you can start working

---

## Project Structure

```
gammaledger/
├── index.html          ← App shell; loads src/index.ts
├── vite.config.ts      ← Vite config and path aliases
├── tsconfig.json       ← Root TypeScript config (strict)
├── src/
│   ├── index.ts        ← GammaLedger class; wires the modules below as thin delegators
│   ├── core/           ← Config, storage, schemas, migration, sample data
│   ├── utils/          ← Pure helpers (dates, formatting, DOM, crypto, CSV)
│   ├── calculations/   ← Financial math (no DOM, no storage)
│   ├── trades/         ← Legs, positions, risk, wheel, PMCC, spreads
│   ├── ui/             ← Views, charts (ECharts), tables (AG Grid), modals
│   ├── imports/        ← Broker imports (OFX, Robinhood, Schwab) and merging
│   ├── integrations/   ← Quotes, broker and AI provider clients, MCP context
│   ├── ai/             ← AI coach, prompts, watchlist scans
│   ├── database/       ← Loading and saving database files
│   ├── settings/       ← User settings
│   ├── startup.ts      ← Loads settings and data, prepares the page
│   ├── styles/         ← app.css loads the other files; their order matters
│   └── types/          ← Shared types (`@types-gl`)
├── public/             ← Static assets served as they are
├── scripts/            ← Checks and release helpers
├── tests/unit/         ← Vitest tests (the rest of tests/ is ignored by git)
├── website/            ← Jekyll site
└── mcp/                ← MCP server (Python 3.11+, separate from the browser app)
```

### Browser APIs

The PNG exports use browser-native Canvas APIs, not a CDN runtime:

| Library | Usage |
|---------|-------|
| Canvas API | PNG export of the portfolio snapshot and of shared trades and ideas |

---

## Development Workflow

### npm scripts

| Command | What it does |
|---------|--------------|
| `npm run dev` | Start Vite dev server with HMR at http://localhost:5173 |
| `npm run build` | Type-check (`tsc --noEmit`) then produce a `dist/` bundle |
| `npm run preview` | Serve the last `dist/` build locally at http://localhost:4173 |
| `npm run typecheck` | Type-check without building |
| `npm test` | Run the unit tests |
| `npm run test:coverage` | Run the unit tests with the coverage gate |
| `npm run check:all` | Run the script-based checks |

### Adding or changing a module

1. Extend a module in the matching `src/` folder, or add a `.ts` file there.
2. Export plain functions typed `this: SomeContext`, listing only the fields they need.
3. Add a one-line delegator in `GammaLedger` (`src/index.ts`).
4. Keep code outside `src/ui/` free of DOM references.
5. Give each file one job and at most 900 lines (`npm run check:file-size`).
6. Write the failing test first, in `tests/unit/`.

See [AGENTS.md](./AGENTS.md) for the rules that apply to all code.

---

## TypeScript Setup

One `tsconfig.json` covers all of `src/` with `strict: true`. The `any` type is not allowed:
`npm run check:no-any` (part of `npm run check:all`) fails on it. Use a real type, or
`unknown` plus a check.

Shared types come from `src/types/`:

```ts
import type { Trade, DollarAmount } from '@types-gl'
```

---

## Building for Production

```bash
npm run build
```

This runs two steps in sequence:

1. **`tsc --noEmit`** — type-checks all TS files, including the strict folders; fails on errors
2. **`vite build`** — bundles everything into `dist/`

The output in `dist/` is:
- `index.html` with hashed asset references
- `assets/` — hashed JS and CSS bundles
- `public/` static files copied verbatim

> **Note:** TypeScript adds **zero runtime overhead** — it is stripped at build time by Vite.

### Bundle size

The build is a single-page app with npm dependencies bundled by Vite.
Apache ECharts and AG Grid are bundled from npm; share-card PNG export uses the browser Canvas API.
Current production bundle size is roughly 2.6 MB JS (780 KB gzipped) and 470 KB CSS (77 KB gzipped).

---

## Previewing the Production Build Locally

```bash
# Build first (if not already done)
npm run build

# Serve dist/ at http://localhost:4173
npm run preview
```

This uses Vite's built-in static server. It faithfully mirrors what a web server
would serve — use this before any deployment to verify the production artefact works.

> **localStorage note:** data saved during `npm run dev` (port 5173) and
> `npm run preview` (port 4173) are in separate browser origins, so trade data
> will not carry over between the two.

---

## Deploying to GitHub Pages

GammaLedger is a fully static site. The app release workflow builds both the
downloadable local ZIP and the GitHub Pages deployment for `/app/`.

### Option A — Manual deploy (one-off or controlled)

```bash
# Build for the production /app/ path
npx vite build --base /app/

# Replace the app/ directory on gh-pages with dist/
# Prefer the automated workflow for normal releases.
```

The app will then be live at `https://gammaledger.com/app/`.

#### Base path

Production Pages deployment is intentionally served from `/app/`. Keep the
default Vite `base` in `vite.config.ts` aligned with that path:

```ts
// vite.config.ts
export default defineConfig({
  base: '/app/',
  // ...rest of config
})
```

Use `--base ./` only for local downloadable ZIP releases.

### Automated release and deploy

Run `.github/workflows/app-release.yml` manually from GitHub Actions on `main`.

The workflow:

1. Resolves the app version from the supplied input or semver bump.
2. Runs `npm ci` and `npm run typecheck`.
3. Builds a local ZIP package with `--base ./`.
4. Rebuilds the app with `--base /app/`.
5. Replaces only `app/` on the `gh-pages` branch and copies `404.html` to the
   Pages root for direct-link fallback.
6. Publishes the GitHub Release with the local ZIP and checksum.

There is no separate release-triggered Pages workflow. GitHub Pages should use the `gh-pages` branch as its source.

---

## Path Aliases

Defined in both `vite.config.ts` (for Vite) and `tsconfig.json` (for the TS language server):

| Alias | Resolves to |
|-------|-------------|
| `@core/*` | `src/core/*` |
| `@trades/*` | `src/trades/*` |
| `@calculations/*` | `src/calculations/*` |
| `@ui/*` | `src/ui/*` |
| `@utils/*` | `src/utils/*` |
| `@types-gl/*` | `src/types/*` |

Use these in import statements to avoid fragile relative paths:

```ts
// ✅ preferred
import { safeLocalStorage } from '@core/storage.js'
import { formatCurrency } from '@utils/formatting.js'

// ❌ avoid
import { safeLocalStorage } from '../../core/storage.js'
```

---

## Key Conventions

### File naming
- Source files: `kebab-case.ts`
- Type files: `kebab-case.ts` under `src/types/`

### TypeScript types
- Interfaces: `PascalCase` (e.g. `Trade`, `WheelCycle`)
- Type aliases: `PascalCase` (e.g. `DollarAmount`, `OptionType`)
- Never use `any` — use `unknown` for unvalidated external data
- Never use `object` — use a specific interface or `Record<string, unknown>`

### Financial values
- Dollar amounts are always `number` (never `string`) once past the input boundary
- The `parseDecimal` helper in `src/utils/formatting.ts` is the canonical way to
  coerce user input or stored strings to numbers
- Never use `Number(x) || 0` for financial values — `0` is a valid and distinct value

### Dates
- Persisted dates: ISO 8601 string `"YYYY-MM-DD"`
- Internal calculations: `Date` objects
- Convert at boundaries using `parseDateValue` (`src/utils/dates.ts`)

### localStorage
- All keys are listed in `APP_CONFIG.STORAGE` (`src/core/config.ts`)
- Use `safeLocalStorage` (`src/core/storage.ts`) for all reads and writes —
  it handles quota errors and private-mode gracefully
- Never mutate stored data structures in place; always write back the full object

### Commits
- `feat(module): description` — new feature
- `fix(module): description` — bug fix
- `types(module): description` — TypeScript conversion / type annotation
- `build: description` — tooling / config change
- `docs: description` — documentation only

---

## Smoke Test Checklist

Run after any non-trivial change and before every PR:

- [ ] `npm run typecheck` exits with **0 errors**
- [ ] `npm run dev` — app loads at http://localhost:5173 with no console errors
- [ ] Dashboard renders with existing `localStorage` data
- [ ] Add a new trade — it persists after a page reload
- [ ] Wheel/PMCC tracker shows open positions correctly
- [ ] P&L values are numerically correct (not NaN, not string-concatenated)
- [ ] Date fields display correctly (no epoch timestamps, no "Invalid Date")
- [ ] CSV export produces a valid file with correct column types
- [ ] CSV import reads back correctly and all fields are typed
- [ ] Charts render without errors
- [ ] All modals open and close correctly
- [ ] `npm run build` completes with no errors
- [ ] `npm run preview` — production build loads at http://localhost:4173
