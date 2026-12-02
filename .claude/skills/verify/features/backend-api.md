# Backend API (secondary surface)

`apps/backend` is a Hono server with oRPC contracts under `/api/v1`, documented at `/docs` and `/spec.json`. Only start it (`verify.sh up --backend`) when a change touches the API, auth endpoints or response headers; the web app does not need it for any other feature in this map.

## Sub-features

- `api-health` `GET /health` answers `{"status":"ok"}`.
- `api-public-read` public reads answer without a session, for example `GET /api/v1/tags`.
- `api-openapi` `GET /spec.json` serves the OpenAPI document.
- `api-web-wiring` the web app started by the same `up --backend` calls this backend (and no other).

## How to get to it (user POV)

- A script or app calls `$BACKEND_URL/api/v1/...` over HTTP; the web app calls it for the catalog, tags, aliases and sign-in.

## Driving it with curl

Preconditions: `verify.sh up --backend` printed a backend URL; `doctor` is OK and reports the database migrated. The database is empty: no catalog is published, no users exist. Use plain HTTP, no browser.

- **Health.** `curl -s "$BACKEND_URL/health"` prints `{"status":"ok"}`.
- **Public read.** `curl -s "$BACKEND_URL/api/v1/tags"` prints `{"tags":[],"tagGroups":[],"tagSongs":[]}` on a fresh database.
- **OpenAPI.** `curl -s -o /dev/null -w '%{http_code}' "$BACKEND_URL/spec.json"` prints `200`.
- **Web wiring.** Open `$WEB_URL/` with `$S open /`, then `grep "GET /api/v1/tags" "$HOME/.cache/dxrating-verify/$VERIFY_RUN_ID/logs/backend.log"` shows a request after the page loaded.
- **Proof.** Save the curl outputs and the matching backend log lines in `$EVIDENCE_DIR/backend-api/notes.md`.

## Gotchas

- Do not use `pnpm --filter @gekichumai/backend db:up`: its compose file mounts `/var/lib/postgresql/data`, which `postgres:18` rejects, and it binds port 5432. `verify.sh` uses a tmpfs and a random port.
- Migrations are not run at startup; `verify.sh` runs `src/migrate.ts`.
- `GET /api/v2/dxdata/community` answers 503 on the empty database, and the web shows "Song data may be out of date". Publishing a catalog is a write path outside this map.
- Sign-up requires Turnstile and email; do not create accounts in production to get around this. Signed-in flows are unreachable here.
- The integration tests (`pnpm --filter @gekichumai/backend test`) need their own PostgreSQL on 5432 and `.env.test`; they are not part of this skill.
