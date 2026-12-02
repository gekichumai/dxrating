---
name: verify
description: Launch the DXRating web app (apps/web, TanStack Start SSR on Vite) on a free port, drive it like a user in a real browser, and capture proof. Use to confirm a change to apps/web (or to apps/backend as seen from the web) works in the running app, not just in tests. This is the project driver skill that replaces the bundled /verify. It is not one of the formal-model checkers (verify-cloud-sync, verify-import-ordering, verify-session-ownership), which run TLA+ specs and never start the app.
---

# Verify DXRating by driving it

Primary surface: the web app, `apps/web` (React 19, TanStack Start, Vite, Cloudflare Workers runtime through `@cloudflare/vite-plugin`). Secondary surface: the Hono backend in `apps/backend`, used only when a change needs it. The formal-model skills `verify-*` check protocols with TLC; use them when a change touches what they cover, and use this skill to see the real app work.

Read `features/README.md` first, then the feature file that matches your change. `scripts/verify.sh` does launch, doctor and cleanup.

## Rules that hold for every run

- Production is read-only. Everything below is local. The one exception is the check that only production can run: the HTML cache (AGENTS.md › Web SSR and Hydration) is a no-op on `workers.dev`, so it is verified on dxrating.net with anonymous `GET` requests to public pages, reading the `X-DXRating-Cache` header: `curl -s -o /dev/null -D - https://dxrating.net/<path>`, twice: the second must be `HIT`, and the first is `MISS` unless visitors have already warmed the page in that data center. Use `GET`, not `curl -I`: the cache skips `HEAD`. Send no cookies. Never sign up or sign in there, never send anything but `GET`, never call its API, and never use real data.
- Many worktrees run dev servers here. `verify.sh` asks the kernel for free ports and records them. Never use 5173 or 3000 (someone else probably owns them), and never kill a process you did not start. `apps/web/.env` is tracked and points at `localhost:3000`; the launch overrides it so the web app never talks to another checkout's backend.
- `pnpm` only, never `npm`, `yarn` or `npx`.

## Launch

From the repo root (or your worktree root):

```bash
S=.claude/skills/verify/scripts/verify.sh
$S up                # web only: Vite dev server, built-in song catalog
$S up --backend      # also a throwaway Postgres 18 (docker) + migrations + the Hono backend, all on free ports
eval "$($S env)"     # exports WEB_URL, WEB_PORT, BACKEND_URL, EVIDENCE_DIR, ...
```

- `up` returns only when `GET /` answers with the server-rendered "Search charts" page (usable, not just a bound port). First start takes 20 to 60 seconds while Vite and workerd warm up. On any failure it tears down what it started and prints which log to read.
- State and logs live in `~/.cache/dxrating-verify/<VERIFY_RUN_ID>/` (`VERIFY_RUN_ID` defaults to the checkout directory name; set it to run two stacks from one checkout). Override the root with `VERIFY_ROOT`.
- Run `up` once per checkout and run id. If state already exists it refuses; run `doctor`, then `down` if it is stale.
- Web only is enough for every feature in the map. The page then shows a "Song data may be out of date" notice because there is no backend to serve a fresher catalog; that is expected. With `--backend` the notice stays: the throwaway database holds no published catalog (the backend answers 503 for it), so the web still renders from its built-in copy. Use `--backend` for API contract, auth endpoints and cache headers, not for catalog data.
- Why not `pnpm --filter @gekichumai/backend db:up`: `apps/backend/docker-compose.yml` binds the fixed port 5432, which another checkout may hold, and keeps its data in a volume shared by every checkout. `verify.sh` runs `postgres:18-alpine` with a tmpfs on `/var/lib/postgresql` and a random port instead. Migrations are not automatic: the script runs `src/migrate.ts` itself. The backend also needs `@gekichumai/oneshot-renderer` built, which the script does.
- Auth against the local backend: sign-up goes through Turnstile, which a local run does not satisfy. Do not work around it in production; if a flow needs a signed-in user, report it as unreachable.

## Doctor

```bash
$S doctor
```

Read-only. It checks that the port is owned by the Vite session this run started, that the process serves this checkout (its cwd), that `/` returns 200 and renders the chart search, and, with a backend, that `/health` is 200 and the database is migrated. Run it first whenever something looks off, and before trusting any screenshot. Exit code 1 and `DOCTOR: NOT OK` means do not drive this instance.

## Drive

Use `agent-browser` (an isolated session per run) for interactive proof, and the repo's Playwright specs for regression sweeps.

```bash
export AGENT_BROWSER_SESSION="dxrv-$VERIFY_RUN_ID" AGENT_BROWSER_ARGS=--no-sandbox   # this machine's Chrome needs --no-sandbox
$S open /                          # open a path and wait until React has hydrated (reloads if the first load did not)
agent-browser snapshot -i          # accessibility tree with @refs; re-snapshot after every navigation
agent-browser fill @e23 "halloween"
agent-browser screenshot "$EVIDENCE_DIR/<feature>/after.png"
agent-browser close                # always, so the session does not outlive the run
```

Never sleep a fixed time, and never type before the page hydrated. On a cold start the first browser load can fail to import the client entry (`Failed to fetch dynamically imported module .../src/client.tsx` in `logs/web.log`) while Vite optimizes dependencies, which leaves inert server-rendered HTML: typing does nothing and the sign-in progressbar never goes away. `$S open <path>` opens the path and waits for hydration (React attached to `main`, no progressbar), reloading up to three times (60 seconds each; the machine is often loaded). Use it instead of `agent-browser open` for every first load of a route. For later waits, `$S poll '<js>' <expected> [seconds]` re-runs a JS expression in your `agent-browser` session until its printed value equals `<expected>` and fails on timeout.

Prefer roles and accessible names (`textbox "Search"`, `link "DX chart ..."`, `status`) over CSS. Refs change between snapshots, so read them from the latest snapshot. Per-feature recipes are in `features/`.

Existing harness, `apps/web/playwright.config.ts` and `apps/web/e2e/*` (browsing only, no sign-in, no writes). Point it at your instance instead of letting it start its own preview server:

```bash
cd apps/web && E2E_BASE_URL="$WEB_URL" E2E_CHROMIUM_PATH=/usr/bin/google-chrome \
  pnpm exec playwright test e2e/layout-overflow.spec.ts
```

The specs expect a production build (`pnpm --filter @gekichumai/dxrating-web build`, then `vite preview`; the config does this itself when `E2E_BASE_URL` is unset, on `E2E_PREVIEW_PORT`, default 4318, so set that to a free port if another checkout holds it). Against the dev server one spec that seeds a local save (`/songs/dsng_mrw93jj9sk`) timed out on a cold start; judge hydration specs (`hydration-matrix`) on a production build, as AGENTS.md requires after SSR-visible changes.

## Evidence

Write everything under `$EVIDENCE_DIR` (`~/.cache/dxrating-verify/<run id>/evidence/`), one folder per feature id: `snapshot-before.txt`, `snapshot-after.txt`, `after.png`, plus a `notes.md` with the commands you ran and what you observed. `down` also copies the service logs into `evidence/logs/`. Cleanup never deletes the evidence folder.

Proof standards:

- Exercise the real user path: type into the field, click the link. Do not set state through the console or call internal functions.
- Capture the action and the resulting state, not only the last screen: a snapshot or screenshot before, the command that acted, and one after. The screenshot must show the page identity (title or heading) and the changed content.
- Check a second view of the result: the URL, the document title, a count (`agent-browser eval 'document.querySelectorAll("a[href*=\"/songs/\"]").length'`), or the server log, next to what is visible.
- For SSR-visible changes also load the page in a non-English locale (path prefix `/ja/`, `/zh-Hans/`, `/zh-Hant/`) and check the console for React hydration errors (`agent-browser console`), per AGENTS.md.
- A passing run states the commit (`doctor` prints it), the feature ids driven and the entry point used. A feature the map lists but you did not drive is not verified.

## Cleanup

```bash
agent-browser close
$S down
```

`down` ends exactly the processes in the sessions `up` created (pnpm wrapper, Vite, workerd, tsx), removes the Docker container it started, deletes state and pid files, and keeps `evidence/`. It never matches by name. After a failed attempt, run `down` too, then check `ss -ltnp | grep <your WEB_PORT>` is empty.

## Isolation limits

Two runs can coexist (different free ports, different state dirs) as long as their run ids differ. The browser session name must also differ (`AGENT_BROWSER_SESSION`). Not isolated: the pnpm store, `node_modules` of the checkout, and `~/.cache/ms-playwright`. Do not run `pnpm install` in a checkout while another run uses it.
