# GammaLedger — AI Agent Code Context

Privacy-first, local-first options trading journal and analytics dashboard. Single-page
TypeScript + Vite app (~180 ES modules → one bundle in `dist/`), no backend. Live: https://gammaledger.com. AGPLv3.

## Commands
```bash
npm install
npm run dev          # http://localhost:5173
npm run build        # typecheck + production bundle
npm run typecheck    # tsc --noEmit, strict for all of src/
npm test             # Vitest unit tests (tests/unit)
npm run test:coverage    # fails below 90% of lines or branches in any covered file
npm run test:browser     # Playwright, needs Chrome installed; builds the app itself
npm run check:all    # script-based checks (scripts/check-*.mjs)
```
File System Access API (save/load `.json` db files) requires Chrome/Edge.

## Structure
`src/{core,utils,trades,calculations,community,ai,ui,imports,database,integrations,settings,types}`.
`mcp/` — Python MCP server (uv-managed; part of this repo, published to PyPI as `gammaledger-mcp` by `.github/workflows/mcp-release.yml`).
`.agents/superpowers/{plans,specs}` — feature plans/specs (see Superpowers below).

## Architecture
- **Delegation pattern**: feature modules export plain functions typed `this: SomeContext`
  (structural — only the `GammaLedger` fields they need). `GammaLedger` (`src/index.ts`)
  imports each module and wires its functions as thin delegators via `.call(this, …)`.
  No module-level mutable state — everything lives on the class instance.
- Path aliases: `@core`, `@trades`, `@calculations`, `@ui`, `@utils`, `@types-gl` (barrel
  + subpaths) — see `tsconfig.json`/`vite.config.ts`.
- One `tsconfig.json`, `strict: true`. No `any` in `src/` (`npm run check:no-any` fails on
  it): use a real type, or `unknown` plus a check.
- One job per file, at most 900 lines (`npm run check:file-size` fails above that). Long functions
  are lists of named steps. `src/index.ts` holds only fields and delegators; startup is in
  `src/startup.ts`, page events in `src/ui/bind-events.ts`.
- Styles: `src/styles/app.css` loads the other files. Their order matters.

## Data model
- `Trade` (persisted, `src/types/trade.ts`) → `EnrichedTrade` (runtime) via
  `enrichTradeData()` — computes every `RUNTIME_TRADE_FIELDS` entry; never read those
  fields back from raw storage.
- `RiskValue` tagged union replaces `Infinity` sentinels for `maxRisk`/`capitalAtRisk` —
  use `isFiniteRisk()` / `toRiskValue()` from `@trades/risk`.
- `trade.dividends` is a list of its own, never a leg. `trade.pl` and `realizedTotal` include it, `cashFlow` and
  `realizedCashFlow` (premium) do not. Read it with `dividendsOf()` (`@trades/dividends`).
- Storage: `localStorage["GammaLedgerLocalDatabase"]` = `{ version, trades, exportDate,
  mcpContext? }`, guarded by `parseStorageSchema()` (`@core/migration`, Zod schemas in
  `@core/schema.ts`). Always go through `safeLocalStorage` (`@core/storage`), never raw
  `localStorage`.
- All tabs share that one stored journal and follow each other (`src/database/other-tabs.ts`).
  `storedDatabaseText` is what this tab last read or wrote; `saveToStorage()` refuses to overwrite
  anything else. It is `undefined` in a tab that started blank, which asks before replacing changes
  that are in no file.
- `GammaLedgerUnsavedChanges` marks changes that are in no file yet. Call `saveToStorage()` before
  `markUnsavedChanges()`.
- Sharing (`src/community/`): a trade or watchlist entry becomes a `SharedItem` with only the chosen fields; text, image and
  link are made from that item and never from the trade. Nothing is sent. `#/idea?d=…` is the only address that holds content;
  it comes from strangers, so read it with `readIdea()` and show it as plain text.
- The open file is remembered in IndexedDB (`GammaLedgerFiles`, `src/database/file-memory.ts`), its
  last known change time in the browser copy (`fileLastModified`).

## Non-Negotiable Rules
No React/Vue (until the documented Vue3 migration plan) · no undocumented CDN scripts ·
no `Infinity` as a financial sentinel · no direct `localStorage` · never skip
`enrichTradeData()` · never read `RUNTIME_TRADE_FIELDS` from raw storage · no `as` casts
on external JSON (use Zod) · no module-level mutable state · new
`localStorage` keys go in `APP_CONFIG.STORAGE` + `parseStorageSchema()`.

## Gotchas
- `this.currentDate` is a getter — always live, never a stored value.
- `trade.status` can be `'Rolling'`; use `hasAssignedInventory()`, not
  `status === 'Assigned'`, to check for held shares.
- Realized P&L is leg-level (`calculateRealizedPL`) — an open short call's credit isn't
  realized until the leg terminates, even inside an assigned wheel.
- AI goes through OpenRouter only. Every call needs `AI_COACH_CONSENT_STORAGE_KEY` consent.
- ECharts: update via `renderEChart()`, never new instances for existing roots. AG Grid
  uses `theme: 'legacy'` — don't change.
- Redraws and reports run inside `reusingResults()` (`@calculations/reuse`): each trade is worked out
  once and forgotten afterwards. The work inside must be synchronous and must not change trades.

## Tests
Write the failing test first, in `tests/unit/`. Expected values are worked out by hand or by
`helpers/oracle.ts`, never copied from app output. `helpers/context.ts` wires the calculation
modules exactly as `src/index.ts` does; `helpers/app.ts` adds real saving and notes every message.
Tests that need a page start with `// @vitest-environment jsdom`. The coverage gate covers
calculations, community, imports, database, core, utils and the trade math (`vitest.config.ts`).
`tests/browser/` runs the main flows in Chrome against the production build. A console error or a
request to another computer on the first visit fails it. The rest of `tests/` is ignored by git:
it can hold personal trading data, so never commit it. Use made-up data in tests.

## Workflow
New feature: extend a module in the right `src/` subdir → export `this`-typed functions →
add a thin delegator in `GammaLedger` → `npm run typecheck`. Write a plan/spec in
`.agents/superpowers/{plans,specs}/YYYY-MM-DD-{slug}.md` before any new feature or major
refactor.

## Knowledge Graph
`graphify-out/` holds a persistent knowledge graph of the repo. Query with
`graphify query "<question>"`, `graphify path A B`, `graphify explain X`. Rebuild with
`/graphify . --update`.
