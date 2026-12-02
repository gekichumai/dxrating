# DXRating verification map

This directory is the maintained source for verifying the user-facing behavior of the DXRating web app. Read the index, then use the matching feature file as the recipe. Surface: `apps/web` in a real browser. Harness: `agent-browser` driven through `.claude/skills/verify/scripts/verify.sh` (see `../SKILL.md`), with the Playwright specs in `apps/web/e2e/` for sweeps.

## Baseline preconditions

- Launch with `.claude/skills/verify/scripts/verify.sh up`, then `eval "$(.claude/skills/verify/scripts/verify.sh env)"`. This sets `WEB_URL` (`http://127.0.0.1:<free port>`) and `EVIDENCE_DIR`.
- `verify.sh doctor` prints `DOCTOR: OK`. Never drive an instance this run did not start.
- No backend is needed. The "Song data may be out of date" notice is expected without one and is not a failure.
- The browser has no saved scores and is not signed in. Default region and version: Japan, MAGiCAL.
- `export AGENT_BROWSER_SESSION="dxrv-$VERIFY_RUN_ID" AGENT_BROWSER_ARGS=--no-sandbox` before the first `agent-browser` command.

## Driving conventions

- Start every recipe from a fresh `$S open <entry path>`.
- Take `agent-browser snapshot -i` after every navigation and read refs from it; they change.
- Prefer ARIA roles and accessible names over CSS selectors.
- Open every route with `S=.claude/skills/verify/scripts/verify.sh; $S open <path>` (it waits for React to hydrate and reloads if the cold-start client import failed). Wait for results with `$S poll '<js>' <expected> [seconds]`, never a fixed sleep.
- The dev build shows a "React Hook Form" debug panel on the home page. It is dev-only and not part of the product.
- Close the browser with `agent-browser close` at the end of each recipe.

## Proof and skip reporting

- Save a snapshot and a screenshot per feature under `$EVIDENCE_DIR/<feature id>/`, and the commit printed by `doctor`.
- Record the feature id and entry point used with every artifact.
- Report an unreachable path with the attempted command and the unmet precondition. Do not report a skipped entry point as verified through a different one.
- Signed-in features (cloud save, comments, tags, account) are out of this map until a local sign-in path exists; sign-up needs Turnstile.

## Feature entry contract

Each feature file starts with an H1 title and one paragraph describing the user-visible behavior. It then uses exactly four H2 sections in this order: `Sub-features`, `How to get to it (user POV)`, `Driving it with agent-browser`, `Gotchas`.

## Features

- [Chart search](./chart-search.md) covers searching charts on the home page: matches, empty state, clearing, and opening a chart.
- [Song and chart pages](./song-page.md) covers the song page with all its charts and the single chart page.
- [Single-chart rating calculator](./rating-calculator.md) covers rating for an achievement, achievement for a rating, and the rating table.
- [Internal level tables](./internal-levels.md) covers `/constants` and a level page with its internal-level sections.
- [Backend API (secondary)](./backend-api.md) covers the Hono backend started with `up --backend`: health, public routes, OpenAPI.
