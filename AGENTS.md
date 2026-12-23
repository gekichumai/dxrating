# AGENTS.md

Agent guidance for the DXRating monorepo. Read this before making changes.

## Project

DXRating is a pnpm monorepo, built with Vite+ (`vp`), for a maimai DX rating calculator and community platform (rating calculators, song data, tags, comments, aliases).

- `apps/web/` — React 19 app server-rendered with TanStack Start on a Cloudflare Worker (UnoCSS, MUI, TanStack Router and Query)
- `apps/backend/` — Hono API server (oRPC, Effect, Drizzle ORM, PostgreSQL, Better Auth); see `apps/backend/CLAUDE.md`
- `apps/admin/`, `apps/admin-api/` — Admin console and its API
- `apps/shishenmege/` — The 是什么歌.com redirect Worker
- `packages/api-contract/` — oRPC contracts shared by the backend and the web app
- `packages/maimai-domain/` — Song catalog, sheet identity, Best 50 and import rules shared by the web app and backend
- `packages/dxdata/` — Pre-annotated maimai DX song/sheet metadata
- `packages/oneshot-renderer/` — Best 50 share image renderer
- `packages/tsconfig/` — Shared TypeScript base config
- `scripts/annotator/` — Generates `packages/dxdata/dxdata.json` from upstream sources

## Package Manager

**Always use `pnpm`. Never use `npm`, `yarn`, or `npx`.**

## Commands

### Root
```bash
pnpm install              # Install dependencies
pnpm build                # Build all apps/packages (via `vp run`)
pnpm dev                  # Start all dev servers
pnpm lint                 # Lint with oxlint (vp lint)
pnpm lint:fix             # Auto-fix lint issues
pnpm format               # Format with oxfmt (vp fmt)
pnpm format:check         # Check formatting
```

### Backend (`apps/backend`)
```bash
pnpm --filter @gekichumai/backend dev          # Hono dev server — port 3000
pnpm --filter @gekichumai/backend test         # Integration tests (requires PostgreSQL — run db:up first)
pnpm --filter @gekichumai/backend test:watch   # Watch mode
pnpm --filter @gekichumai/backend db:up        # Start PostgreSQL via Docker
pnpm --filter @gekichumai/backend db:down      # Stop PostgreSQL
```

### Web (`apps/web`)
```bash
pnpm --filter @gekichumai/dxrating-web dev     # Vite dev server — port 5173
pnpm --filter @gekichumai/dxrating-web build   # TypeScript + Vite build
pnpm --filter @gekichumai/dxrating-web test    # Vitest
```

### Single test file
```bash
cd apps/backend && pnpm exec vp test run src/test/auth.test.ts
cd apps/web && pnpm exec vp test run path/to/test.ts
```

## Environment Setup

Backend requires `apps/backend/.env.local` (copy from `apps/backend/.env.example`; the schema and the load order are in `apps/backend/src/config.ts`: a variable set on the command line beats `.env.local`, and backend code reads settings through `config` or `currentEnvironment()`, never `process.env`). OAuth and Turnstile keys are optional for local dev.

The web app reads the committed `apps/web/.env`, which points at a backend on `localhost:3000`.

## Architecture

### Backend Key Paths
- `apps/backend/src/index.ts` — Entry point (Sentry init, server start)
- `apps/backend/src/app.ts` — Hono app setup (direct routes, CORS, error handling)
- `apps/backend/src/contract.ts` — Backend-only oRPC contracts on top of `packages/api-contract/`
- `apps/backend/src/router.ts`, `apps/backend/src/cloud-save-router.ts` — oRPC route handler implementations
- `apps/backend/src/auth.ts` — Better Auth config
- `apps/backend/src/db/schema.ts` — Drizzle app tables
- `apps/backend/src/db/auth-schema.ts` — Better Auth tables
- `apps/backend/src/services/functions/` — Oneshot renderer, chart OG images, MaimaiNET record fetching

### Web Key Patterns
- **Design**: `docs/design.md` is the guide to colour, surfaces, type, layout, motion and accessibility
- **Styling**: UnoCSS (Tailwind-compatible utility classes) + MUI 5 + shadcn/ui via Radix primitives
- **i18n**: Paraglide JS (inlang); locales in `apps/web/project.inlang/settings.json`, messages in `apps/web/messages/`
- **Local DB**: sql.js (SQLite in browser) for offline song data
- **Analytics**: PostHog + Sentry

### Web SSR and Hydration
- The web app is server-rendered. SSR-visible markup must be deterministic between the server render and the first client render; do not suppress hydration warnings as a substitute for fixing the mismatch.
- Request-scoped render inputs such as locale and render time belong in TanStack Start middleware/root route context, then in shared providers such as `RenderEnvironmentProvider`. Do not call `Date.now()`, depend on the browser time zone, or read browser-only state for text that appears in the first hydrated render unless the value is seeded from the server.
- The locale is the URL path prefix (`/ja/…`, `/zh-hans/…`; English has none), read in `apps/web/src/setup/locale.ts`, and reaches React through the root route context and `LocaleProvider`. The router's `rewrite` (`apps/web/src/router.tsx`) strips the prefix before matching and adds it to every href it builds, so `<Link>`, `navigate()` and `redirect()` never pass a locale, and `InternalLink` prefixes plain hrefs. `apps/web/src/setup/locale-redirect.ts` runs before rendering: `?locale=xx` gets a 301 to the prefixed URL (other params kept), and an unprefixed URL gets a 302 to the visitor's language (picker cookie, then Accept-Language). Components read it with `useLocale()` and pass it to every message call: `m.key(inputs, { locale })`. Never call a message without `{ locale }` in code that can run during SSR: a Worker isolate renders requests in different locales at once, and the implicit locale is isolate-wide state. The only exceptions are effect callbacks (they never run on the server and should read the locale when they fire) and browser-only modules listed in `apps/web/src/i18n/__tests__/locale-args.test.ts`, which enforces this.
- Language switches happen in place (`useSetLocale()`, no reload), and the picker then pushes the same page under the new prefix. Don't add `locale` to effect dependencies just to refresh text; that makes a language switch re-run the effect.
- For sheet release dates and other date-only values rendered in SSR, use the date helpers in `apps/web/src/utils/dateFormatting.ts`. Avoid ad hoc `new Date(...)` plus `toLocaleString()` in components, especially without an explicit `timeZone`.
- For relative times, use the rendered-at timestamp from `apps/web/src/utils/renderEnvironment.tsx` for the first render and update after mount. This preserves SSR/client parity while keeping the live UI behavior. Pick the unit from the elapsed time (`formatRelativeTime` in `apps/web/src/utils/useTime.tsx`), never from calendar days or weeks: those count in the time zone of whoever renders, so a Worker in UTC and a browser past its local midnight disagree ("3 hr. ago" against "yesterday").
- Anonymous page HTML is cached per data center for 7 days (`apps/web/src/setup/html-cache.ts`, wired in `apps/web/src/server.ts`), keyed by build commit, path (which carries the locale prefix) and query; a copy older than 30 minutes is still served and rendered again in the background. A page on its allowlist must render from those inputs alone: no cookies, no user data, and no loader that fetches remote data. Otherwise, take the page off the list. Cache hits get a fresh CSP nonce; every other per-request value, such as the render time, is served as cached, so the first render's relative times can be days old and must update after mount. The Cache API is a no-op on `workers.dev`, so PR previews never hit the cache; verify it on dxrating.net, as Production below allows.

### API Layer
- Contracts are defined with Zod in `packages/api-contract/`, which the backend and the web app both import.
- The web and the backend deploy and roll back separately. The web reads responses with the open types of `apps/web/src/lib/serverTypes.ts` and looks server enums up with `knownServerValue`. A new request header ships in a backend PR first.

### Auth
- In oRPC handlers, the current user is `context.user`, undefined without a session. The `requireSession` middleware (`apps/backend/src/orpc-middleware.ts`) answers 401 without one and narrows `context.user`.

### Database
- Schema: `apps/backend/src/db/schema.ts` (app tables), `apps/backend/src/db/auth-schema.ts` (Better Auth tables).
- Migrations live in `apps/backend/drizzle/`. Generate with `drizzle-kit generate`, apply with `drizzle-kit migrate`.

## Code Conventions

- **ESM throughout** — use extensionless relative imports in bundled TypeScript code (e.g., `import { foo } from './foo'`). Backend and renderer use TypeScript's `bundler` module resolution and esbuild for Node-compatible output. Keep extensions for assets and actual emitted file paths.
- **Toolchain**: `vite-plus` bundles Vite, Vitest, oxlint and oxfmt at matching versions; do not add them as separate dependencies, except where a package has `vitest` or `vite` as a required peer. Import from `vite-plus` and `vite-plus/test` (lint enforces it). Run a TypeScript file with `pnpm exec vpx <file>`; `vp` and `vpx` are project binaries, so outside package.json scripts they need `pnpm exec`.
- **Linter**: oxlint, configured in `lint.config.mts` — do not add ESLint.
- **Formatter**: oxfmt, configured in `vite.config.ts` — do not add Prettier.
- Node.js is pinned in `.node-version`, pnpm in `packageManager` of `package.json`.
- TypeScript strict mode is enabled across all packages.

## Testing

- Backend tests are integration tests. Run `pnpm --filter @gekichumai/backend db:up` **before** running tests locally. CI provides a PostgreSQL service container automatically.
- Web tests use Vitest and do not require external services.
- Test files: `apps/backend/src/test/`, alongside source files in `apps/web/src/`.
- The `CI gate` workflow (`.github/workflows/ci.yml`) runs on every PR: lint, format, every package's tests, a check that every repo path, code name and `pnpm` command named in `AGENTS.md`, `CLAUDE.md`, `.agents/playbooks/` and `.claude/skills/` exists and that playbooks and skills cite the AGENTS.md section of each owner rule, the completeness tests (`pnpm test:completeness`: a down.sql for each migration, every page route in the hydration matrix, no hand copy of a table the assembly line publishes) and the guard replays.
- Before you push, run `pnpm check:changed`: for the files that differ from main it runs most of the CI gate's checks (format, both oxlint passes, `tsc`, agent docs, completeness, `vitest related`, the backend's tests outside `apps/backend/src/test/`, Sentry `Fixes` lines, the guard replays the change touches) and names the Postgres tests to run. The prek pre-push hook runs it; `pnpm install` installs the hooks when `prek` is on the PATH. The backend's `lint:effect` runs only in `pnpm lint`, and the web is typechecked only while the route tree of its last build matches the route files.
- A new guard (lint rule, type, test, model) ships with a replay in `scripts/guard-replays/` that reintroduces the past mistake it stops. See its README.

### Rules and their guards

Each rule names what fails when it is broken; the replays in `scripts/guard-replays/replays/` prove it. Rules marked "review only" have no mechanical guard.

| Rule | Enforced by | Replays |
| --- | --- | --- |
| Chart levels come from `sheetLevelOn` only | no-restricted-properties (`serverOverrides`, `multiverInternalLevelValue`) in apps | levels-single-owner-* |
| Rating inputs are minted by maimai-domain: `RatingEntry` by `toRatingEntries` and the import normalizers, `CollapsedPlay` by `collapsePlays`; the hint is read by `best50HintOf` | branded types; no-restricted-properties (`ratingEligibility`); `packages/maimai-domain/src/__tests__/collapse-plays.test.ts` | rating-inputs-branded-* |
| Browser storage goes through `apps/web/src/utils/persisted.ts` | no-restricted-globals; `persisted.test.ts` | persisted-storage-owner-* |
| The web calls the API through `apps/web/src/lib/orpc.ts`, never raw `fetch` | no-restricted-globals / no-restricted-properties for apps/web/src | raw-fetch-web-lxns-status |
| Sentry capture and classification go through `apps/backend/src/lib/functions/sentry.ts` (`reportFailure`); a message about content nobody published goes through `captureWithoutRequest` | no-restricted-imports (`@sentry/node`), no-restricted-properties (`captureException`); `orpc-error-reporting.test.ts`; `sentry-without-request.test.ts` | sentry-capture-owner-* |
| Backend Effects run only through the request runner | no-restricted-imports / no-restricted-properties on `run*` in apps/backend/src | effect-run-owner-* |
| React hook rules; no component defined inside a component | react/rules-of-hooks, react/exhaustive-deps, dxrating/no-nested-component | react-hooks-lint-* |
| Rejectable promises are handled | typescript/no-floating-promises (type-aware `pnpm lint`), dxrating/no-void | promise-lint-* |
| Private contract inputs are storable by Postgres | no-restricted-properties (bare z primitives) in `packages/api-contract/src/private/`; `storable-inputs.test.ts` | storable-contract-inputs-* |
| An applied migration never changes; every migration from the feature flags on ships a down.sql | `apps/backend/src/test/migration-lock.test.ts` (`apps/backend/drizzle/migrations.lock.json`); `apps/backend/src/test/migration-folders.test.mts`; migration round trip in backend CI | migration-immutability-if-exists, migration-down-sql-derived |
| Dockerfiles, .dockerignore and the Node pin follow the workspace; the pnpm version is written only in `packageManager`; a lockfile or toolchain change runs every app's CI | `infra/build-manifests.test.mts` | build-manifests-* |
| A production image starts before the change that alters it merges | `.github/workflows/images.yml` | |
| A signed-out caller is refused by `requireSession` or `requireViewer`, never by a handler's own error, which answers 500 | `apps/backend/src/test/lxns-viewer.test.ts` and the "requires authentication" tests | |
| A dependency hold or version cap is a rule in `renovate.json`, not a PR comment | review only | |
| admin-api imports only `db-schema`, `edge-cache` and `http-client` from the backend | no-restricted-imports in apps/admin-api | admin-api-backend-surface |
| Workspace imports are declared | workspace/declared-dependency; `oxlint-plugins/workspace-deps.mts` | workspace-deps-declared-* |
| Every translation keeps the English placeholders and tags | `apps/web/src/i18n/__tests__/messages.test.ts` | i18n-placeholder-equality-clear-count |
| CORS and trace propagation come from one HTTP surface; only exact local dev origins | `hono/cors` only in `apps/backend/src/cors.ts`; `http-surface.test.ts`; `apps/web/src/setup/trace-propagation.test.ts` | http-surface-*, cors-local-origin |
| The web sends only headers the backend on main allows | `apps/web/src/lib/__tests__/request-headers.test.ts` (merge-base `CORS_POLICIES`) | web-request-headers-locale |
| The web reads server enums as open values | `OpenServerValues` (`packages/api-contract/src/open-server-values.ts`); no-restricted-imports of closed DTOs in apps/web/src | open-server-values-* |
| Releases never deploy an older tag | `infra/release/release-workflow.test.ts` | release-ordering-* |
| A Sentry issue is named after Fix/Close/Resolve only on a lone `Fixes <SHORT-ID>` line (commits, PR titles and bodies) | `scripts/sentry-fixes/check.ts`: prek commit-msg hook, `pnpm pr:check-body <file>`, `.github/workflows/sentry-fixes.yml` | sentry-fixes-* |
| maimai NET responses are classified exhaustively; every page parser is registered in `NET_PAGES` with a recorded real page and read through `readNetPage` | `NetPage` type; `client-errors.test.ts`; `apps/backend/src/lib/functions/net-pages.ts` recordings type and `net-pages.test.ts` | net-response-classifier-*, net-page-recordings-* |
| Every maimai NET import route runs `runNetImport` and only renders its answer | no-restricted-imports outside `apps/backend/src/services/functions/fetch-net-records/run.ts`; the `answer.ts` table; `apps/backend/src/test/net-import-entry-points.test.ts` | net-import-owner-lint, net-import-entry-points-orpc-500 |
| Cache keys are derived, never handwritten | dxrating/derived-query-keys; no-restricted-imports (`swr`); Drizzle `.$withCache()` | cache-keys-derived-* |
| A private request names its account; every private route refuses another account's header | `privateApiClientFor` is the only export of `apps/web/src/lib/privateApi.ts`; `apps/backend/src/test/private-route-binding.test.ts` | private-client-bound-*, private-route-binding-features-read, active-save-*, model-session-ownership-unbound-write |
| Cloud sync, import ordering and session ownership races | `formal/` models (`formal/check-all.sh`, Formal models workflow) | model-* |
| The import short-circuit is keyed on the records it merges; a skipped check reports why | `mergeOrShortCircuit` (`apps/backend/src/services/cloud-save/merge.ts`); `NormalizedImport` checks | short-circuit-owner-payload-key, dx-rules-reason-ambiguous-id |
| Must-run cleanup belongs to the acquire's finalizer, not a continuation | `acquireServerImport`, the claim in `apps/backend/src/services/net-assets/vocabulary.ts` (`apps/backend/src/test/interrupt-each-step.ts`); dxrating/cleanup-in-finalizer; dxrating/webauthn-request-owner (`useConditionalPasskey`) | interruption-cleanup-*, web-passkey-autofill-abort |
| Every Better Auth endpoint has a decided protection | `apps/backend/src/lib/auth-endpoint-policy.ts` and its test | auth-endpoint-policy-passkey-lookup-first |
| Mailed links act only for their account's session; a reset never hands over an unverified account | `auth-mail.test.ts` | email-link-needs-session, reset-claims-unverified-account |
| Credential routes and secret URL parts are listed once and every sink reads the list | `credentialRoutesOf` in `apps/backend/src/lib/credential-hygiene.ts`; `SECRET_URL_PATHS` in `packages/api-contract/src/credentials.ts`; `apps/backend/src/test/credential-routes.test.ts` | credential-routes-derived-*, secret-url-paths-*, backend-reset-*, web-reset-token-scrub |
| A database error never carries the driver error or query parameters | `DatabaseError.fromFailure` in `apps/backend/src/db/errors.ts` (private constructor) | database-error-raw-cause |
| Backend settings load only in `apps/backend/src/config.ts`; the command line beats `.env.local` | dxrating/single-env-loader, dxrating/settings-from-config; `config.test.ts` | env-precedence-*, replace-pinned-tests-config |
| Internal links keep the language prefix: `InternalLink` or the router | dxrating/internal-href | internal-href-* |
| Tests assert behaviour: no mock of this repo's modules, one shared Turnstile double, no `expect` behind a branch, throwaway databases only through `withScratchDatabases()` | test-boundaries/no-own-module-mock, test-boundaries/shared-test-double, test-boundaries/no-conditional-expect, test-boundaries/scratch-database (`scripts/lint/test-boundaries.mjs`) | replace-pinned-tests-*, test-timing-* |
| No horizontal overflow at 320 to 1024 px; SSR matches the first client render on every page | `apps/web/e2e/layout-overflow.spec.ts`; `apps/web/e2e/hydration-matrix.spec.ts` with pages from `apps/web/e2e/hydration-pages.ts`; relative times hydrate in other zones (`apps/web/src/utils/__tests__/useTime.test.tsx`) | e2e-*, hydration-matrix-route-list, hydration-relative-time-calendar-days |
| Agent docs name only paths, code names and `pnpm` commands that exist; a playbook or skill cites the AGENTS.md section of an owner rule | `scripts/agent-docs.test.mts` (`pnpm test:docs`) | docs-*, agent-rules-*, verify-run-id-shared-worktree-name |
| Tables the assembly line publishes (`packages/dxdata/dxdata.field-rules.json`) are read from `packages/dxdata/`, never hand-copied | `packages/dxdata/published-tables.test.mts` (`pnpm test:completeness`) | producer-table-hand-copy-field-rules |
| Runner labels are GitHub-hosted; postgres 18 mounts `/var/lib/postgresql`; a Coolify deploy waits for the deployed commit | `infra/runtime-targets.test.mts` | runner-label-boat, compose-postgres18-pgdata-mount, deploy-waits-for-commit |
| The CI gate runs format and every package's tests; replays survive edits near their hunk and match their guard's message, never a `file:line` | `.github/workflows/ci.yml`; `scripts/guard-replays/run.ts` | format-gate, package-tests-gate |
| Run the checks that cover a change before pushing it | `pnpm check:changed` (prek pre-push hook) | check-changed-* |
| Never push to the branch of a merged or closed PR | `scripts/check-push-target.mts` (prek pre-push) | push-target-merged-pr |
| Search merged and open PRs before starting a fix | review only | |
| A claim in an agent doc about how a tool behaves cites the command or file line that showed it | review only | |
| A deploy is done when production reports the new commit; for a service without a deploy check, say who deploys it | review only (the backend deploy job polls `/version`) | |
| A test's name claims only what it checks, and its fixtures look like real data | review only | |

## Before Committing

Run `pnpm check:changed` (see Testing) before you push, then `pnpm lint` (for the backend's `lint:effect`, which `check:changed` does not run) and `pnpm build`.

## Fixing Sentry Issues

When asked to fix a Sentry issue, mark it resolved via the commit message ([docs](https://docs.sentry.io/product/releases/?platform=browser#resolving-issues-via-commits)). Put `Fixes <SHORT-ID>` in the commit message (or PR description), using the issue's short ID as shown in Sentry (e.g. `Fixes DXRATING-1A`). The prek commit-msg hook checks commit messages; check a PR body with `pnpm pr:check-body <file>` before `gh pr create`.

Sentry then resolves the issue once the release containing the commit ships, and flags it as a regression if it reappears in a later release, so devs get notified.

## Adding a New API Endpoint

1. Add the contract (input/output Zod schemas + route definition) to `packages/api-contract/src/contract.ts`, or to `packages/api-contract/src/private/` for session-only routes.
2. Implement the handler in `apps/backend/src/router.ts`.
3. In the web app, call it through `apps/web/src/lib/orpc.ts` (`orpc.<route>.queryOptions()` with TanStack Query, `apiClient.<route>()` otherwise).
4. Add an integration test in `apps/backend/src/test/`.

## Adding a Database Table

1. Add the table definition to `apps/backend/src/db/schema.ts`.
2. Run `cd apps/backend && pnpm drizzle-kit generate` to create a migration file.
3. Apply with `pnpm drizzle-kit migrate`.

## Adding UI Text (i18n)

All user-visible strings are Paraglide JS messages. Add each message to every file in `apps/web/messages/`; `apps/web/src/i18n/__tests__/messages.test.ts` fails on a missing or blank translation. The Vite plugin compiles them to the `outdir` of `apps/web/paraglide.options.ts` (generated, not committed).

- **Ids** are identifiers in `namespace_camelCaseKey` form, e.g. `sheet_details_title`, `ratingCalculator_io_import_lxns_success`.
- **Use**: `import { m } from '@/paraglide/messages'` and `const locale = useLocale()` (`@/i18n/LocaleProvider`), then `m.sheet_details_title({}, { locale })`. Server helpers (SEO, route `head`) take the locale they resolve.
- **Interpolation** is `{name}`. Inputs must be non-nullable: pass `value ?? ''` where a value can be missing.
- **Plurals** are variants on `count` (`"declarations": ["input count", "local countPlural = count: plural"]`, `"match": { "countPlural=one": …, "countPlural=*": … }`).
- **Rich text** uses markup (`{#link}text{/link}`), rendered with `<ParaglideMessage message={m.id} inputs={…} options={{ locale }} markup={{ link: ({ children }) => <a …>{children}</a> }} />` from `@inlang/paraglide-js-react`.
- **Never build a message id at runtime.** Map each value to its message function explicitly, so unused messages stay out of the bundle: `const LABELS = { dx: m.song_type_dx, std: m.song_type_std } satisfies Record<SheetType, PlainMessage>`, then `LABELS[type]({}, { locale })`.

## Updating Song Data

`packages/dxdata/dxdata.json` is generated — do not edit it directly. Run `scripts/annotator` to regenerate it from upstream sources.

## Deployment

- **Web** → Cloudflare Workers, deployed by `.github/workflows/release.yml` from the version tag that `.github/workflows/release-dispatcher.yml` adds on pushes to `main`.
- **Backend** → Docker container via Coolify, deployed on push to `main` (`.github/workflows/backend.yml`).

## Collaboration Rules (owner-set)

These apply to every agent and contributor. This section is where the owner's rules live. gekichumai/meta#16 is the log of the owner's decisions; a decision takes effect when it is written here. Each workstream has its own issue linked from meta#10. Read the relevant issue before you start, link your PRs to it, and keep its checklist current.

Agents that run pstack get these rules, and the repo's verification tools, inside its playbooks through `.agents/playbooks/`: one file per bundled playbook it changes. A playbook or skill cites the section it follows (`AGENTS.md › Merging`) and adds only repo mechanics such as commands and paths; to change or tighten an owner rule, edit it here. After a pstack upgrade, check that every quoted In/Before/After step in `.agents/playbooks/` still appears verbatim in pstack's bundled playbook.

The pstack model roles and routing hook for this repo are set in `.claude/pstack-models.md`, so cloud sessions, which start with an empty home directory, get the same setup. Re-run pstack's `setup-pstack` (project sheet) to change it.

@.claude/pstack-models.md

### Merging
- **Merge, deploy, watch, then roll back or hotfix if something breaks.** No PR waits for the owner's go: fixes, small changes, SEO, docs and convention updates, new features and redesigns, and the large workstreams (bot feature parity meta#18, photo score entry meta#19, the iPad redesign meta#20, competitive research meta#22) all merge once CI is green, the review approved the exact head commit and the change is verified on its surface (owner decision 2026-12-18, meta#16). The author merges its own PR without asking the owner. The review and merge steps are the ship loop in meta's AGENTS.md. The Production rules below, the one-way doors (DB schema, public API contracts, credential storage) and the cloud save flag stages in the next bullets, which gate exposure to real users rather than merging, still apply.
- **Growth loop.** The growth executor scheduled task applies every recommendation of the daily growth review on meta#99 and merges its own PRs by this rule (the growth daily review playbook in gekichumai/meta).
- **Cloud save (meta#17)** is approved by the owner (2026-11-03, meta#16) to merge and deploy in its planned stages behind the feature flag, which stays off (`CLOUD_SAVE_MODE=off`, a dark launch). Moving to the allowlist and every later stage still needs the owner, and so does the backup check before its first migration reaches production.
- For dependent PRs, use `gh stack` where it makes sense. Check it's installed first (`gh stack --help`). If it isn't, chain base branches by hand and put the order (n/N) plus prev/next links in each PR body.
- Every workstream needs an issue in gekichumai/meta. If you start something that has none, create it.

### Visuals in PRs
- Any PR that changes something visual **must embed** at least one image or video **inline in the PR body**. Use a BEFORE | AFTER table covering the relevant devices, light and dark, and locales. A link to a sheet somewhere else isn't enough.
- Host the assets on the `pr-assets` branch of gekichumai/meta (never on main) at `<repo>/<pr-number>/<file>`. meta is private, so embed `https://github.com/gekichumai/meta/blob/pr-assets/<path>?raw=true`, because `raw.githubusercontent.com` returns 404. For video, link an MP4 and also embed a GIF or a poster frame.
- Use demo or synthetic data only. Never show real user data or anyone's personal photos.

### Design
- Keep corner radii modest and consistent. Never use large ones.
- Don't use large flat solid-colour backgrounds. Use translucent material surfaces like the existing tab bar.

### Production
- Production is read-only for agents: no sign-ups and no writes to real users' data. Test with fixtures, local databases or demo accounts.
- The one check only production can run is the HTML cache (Web SSR and Hydration): anonymous `GET` requests to public pages on dxrating.net, with no cookies, reading `X-DXRating-Cache`. `.claude/skills/verify/scripts/verify.sh cache-check <path>` does it. Never sign in there, never send anything but `GET`, and never call its API.
- The web CSP is enforced with per-request nonces. Don't loosen it or add third-party origins without a stated reason.
- Imported scores need provenance. Data the server fetches from the source (maimai NET, LXNS, Diving-Fish) goes straight into server storage with a provenance record, never server → client → server. A manual edit by the user strips the verified provenance. See meta#17.
