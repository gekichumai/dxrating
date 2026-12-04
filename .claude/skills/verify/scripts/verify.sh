#!/usr/bin/env bash
# Launch, check and tear down an isolated DXRating stack for verification.
#   verify.sh up [--backend]   start the web dev server (and, with --backend, a throwaway Postgres + the Hono backend)
#   verify.sh doctor           read-only: is the instance this run started healthy?
#   verify.sh env              print the state as `export` lines (eval it)
#   verify.sh open <path>      open <path> on the instance in the current agent-browser session and wait until React has hydrated
#                              (the e2e/hydration.ts criterion); reloads up to 3 times, because the first load after a cold
#                              start can fail to import the client entry while Vite optimizes dependencies
#   verify.sh poll <js> <expected> [seconds]
#                              re-run a JS expression in the current agent-browser session (AGENT_BROWSER_SESSION) until its
#                              printed value equals <expected>; exit 1 on timeout. Use instead of fixed sleeps.
#   verify.sh down             stop only what `up` started; keep evidence
#   verify.sh cache-check <path>
#                              the HTML cache check only production can run (AGENTS.md › Web SSR and Hydration): two anonymous GETs of
#                              https://dxrating.net<path>, no cookies; passes when the second answers X-DXRating-Cache: HIT
# Everything lives under $VERIFY_ROOT/$VERIFY_RUN_ID: state.env, logs/, evidence/. `doctor` prints both. The run id
# defaults to the checkout's directory name plus a hash of its path, so two worktrees with the same name never share one.
# Ports are picked free by the kernel.
set -euo pipefail

# The physical path, so one checkout reached through a symlink (/tmp vs /private/tmp) keeps one run id
REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../../.." && pwd -P)"
VERIFY_ROOT="${VERIFY_ROOT:-${XDG_CACHE_HOME:-$HOME/.cache}/dxrating-verify}"
if [ -z "${VERIFY_RUN_ID:-}" ]; then
  VERIFY_RUN_ID="$(basename "$REPO")-$(printf %s "$REPO" | cksum | cut -d' ' -f1)"
  # A run started while the default id was the bare directory name lives there; while it is up, it is this run, so
  # `down` and `doctor` still find it
  legacy="$VERIFY_ROOT/$(basename "$REPO")/state.env"
  if [ ! -f "$VERIFY_ROOT/$VERIFY_RUN_ID/state.env" ] && [ -f "$legacy" ] \
    && grep -qx -e "REPO=$REPO" -e "REPO=$(cd "$(dirname "${BASH_SOURCE[0]}")/../../../.." && pwd)" "$legacy"; then
    VERIFY_RUN_ID="$(basename "$REPO")"
  fi
fi
RUN_DIR="$VERIFY_ROOT/$VERIFY_RUN_ID"
STATE="$RUN_DIR/state.env"

free_port() { python3 -c 'import socket;s=socket.socket();s.bind(("127.0.0.1",0));print(s.getsockname()[1])'; }
http_code() { curl -s -o /dev/null -m 5 -w '%{http_code}' "$1" || true; }
# Wait until a command succeeds, up to $1 seconds.
wait_for() { local n=$1; shift; for _ in $(seq 1 "$n"); do "$@" >/dev/null 2>&1 && return 0; sleep 1; done; return 1; }
# PID that listens on a TCP port (empty when nobody does).
port_owner() { ss -Hltnp "sport = :$1" 2>/dev/null | sed -n 's/.*pid=\([0-9]*\).*/\1/p' | head -1; }
# spawn <dir> <log> <pidfile> <cmd...>: run in its own session, so its pid is also the session id of every descendant
# (pnpm puts its children in new process groups but not new sessions). `down` ends exactly that session.
spawn() { local dir=$1 log=$2 pidf=$3; shift 3; ( cd "$dir" && { setsid "$@" > "$log" 2>&1 & echo $! > "$pidf"; } ); }

cmd_up() {
  if [ -f "$STATE" ]; then
    echo "state already exists at $STATE; run '$0 doctor' or '$0 down' first" >&2; exit 1
  fi
  mkdir -p "$RUN_DIR/logs" "$RUN_DIR/evidence"
  local backend=0; [ "${1:-}" = "--backend" ] && backend=1
  local web_port; web_port=$(free_port)
  {
    echo "REPO=$REPO"
    echo "VERIFY_RUN_ID=$VERIFY_RUN_ID"
    echo "COMMIT=$(git -C "$REPO" rev-parse --short HEAD)"
    echo "WEB_PORT=$web_port"
    echo "WEB_URL=http://127.0.0.1:$web_port"
    echo "EVIDENCE_DIR=$RUN_DIR/evidence"
    echo "LOG_DIR=$RUN_DIR/logs"
  } > "$STATE"

  if [ "$backend" = 1 ]; then
    command -v docker >/dev/null || { echo "docker is required for --backend" >&2; cmd_down; exit 1; }
    local pg_port be_port container="dxrv-pg-$VERIFY_RUN_ID-$$"
    pg_port=$(free_port); be_port=$(free_port)
    # A tmpfs on /var/lib/postgresql (postgres:18's data root) leaves nothing behind.
    docker run -d --name "$container" -p "127.0.0.1:$pg_port:5432" -e POSTGRES_USER=postgres -e POSTGRES_PASSWORD=postgres \
      -e POSTGRES_DB=dxrating --tmpfs /var/lib/postgresql postgres:18-alpine >/dev/null
    echo "PG_CONTAINER=$container" >> "$STATE"
    echo "PG_PORT=$pg_port" >> "$STATE"
    # pg_isready passes while the image's init scripts still run on a temporary socket-only server; a TCP query does not.
    wait_for 60 docker exec "$container" psql -h 127.0.0.1 -U postgres dxrating -Atc 'select 1' \
      || { echo "postgres did not become ready" >&2; cmd_down; exit 1; }
    local db="postgres://postgres:postgres@127.0.0.1:$pg_port/dxrating"
    (cd "$REPO/apps/backend" && DATABASE_URL="$db" BETTER_AUTH_SECRET=verify-only-secret-0123456789abcdef pnpm exec tsx src/migrate.ts) \
      > "$RUN_DIR/logs/migrate.log" 2>&1 || { echo "migrations failed, see $RUN_DIR/logs/migrate.log" >&2; cmd_down; exit 1; }
    # The backend imports the built oneshot-renderer package (pnpm dev builds it first).
    (cd "$REPO" && pnpm --filter @gekichumai/oneshot-renderer build) > "$RUN_DIR/logs/oneshot-build.log" 2>&1 \
      || { echo "oneshot-renderer build failed" >&2; cmd_down; exit 1; }
    spawn "$REPO/apps/backend" "$RUN_DIR/logs/backend.log" "$RUN_DIR/be.pid" env DATABASE_URL="$db" \
      BETTER_AUTH_SECRET=verify-only-secret-0123456789abcdef PORT="$be_port" BETTER_AUTH_URL="http://127.0.0.1:$be_port" \
      FRONTEND_URL="http://127.0.0.1:$web_port" pnpm exec tsx src/index.ts
    {
      echo "BACKEND_PORT=$be_port"
      echo "BACKEND_URL=http://127.0.0.1:$be_port"
      echo "BACKEND_SID=$(cat "$RUN_DIR/be.pid")"
    } >> "$STATE"
    wait_for 60 curl -sf -m 3 "http://127.0.0.1:$be_port/health" \
      || { echo "backend not healthy, see $RUN_DIR/logs/backend.log" >&2; cmd_down; exit 1; }
  fi

  # Vite reads process env before apps/web/.env, so these override the tracked localhost:3000 defaults. Without a backend
  # the site renders from its built-in catalog (and shows a "Song data may be out of date" notice).
  local be_url; be_url=$(sed -n 's/^BACKEND_URL=//p' "$STATE")
  local web_env=(env); [ -n "$be_url" ] && web_env+=(VITE_BACKEND_URL="$be_url" VITE_BETTER_AUTH_URL="$be_url")
  spawn "$REPO/apps/web" "$RUN_DIR/logs/web.log" "$RUN_DIR/web.pid" "${web_env[@]}" \
    pnpm exec vite dev --port "$web_port" --strictPort --host 127.0.0.1
  echo "WEB_SID=$(cat "$RUN_DIR/web.pid")" >> "$STATE"
  # Ready means a server-rendered page with the app's content, not just an open port.
  wait_for 120 sh -c "curl -sf -m 10 http://127.0.0.1:$web_port/ | grep -q 'Search charts'" \
    || { echo "web not ready, see $RUN_DIR/logs/web.log" >&2; cmd_down; exit 1; }
  # Compile the client entry now, so the first browser load does not race Vite's on-demand transform (the machine is often
  # loaded by other checkouts; a cold load then fails to import src/client.tsx and the page stays inert).
  curl -s -m 120 -o /dev/null "http://127.0.0.1:$web_port/src/client.tsx" || true
  echo "ready: web http://127.0.0.1:$web_port${be_url:+  backend $be_url}  (state $STATE)"
}

cmd_doctor() {
  echo "run: $VERIFY_RUN_ID  (state $RUN_DIR, evidence $RUN_DIR/evidence)"
  [ -f "$STATE" ] || { echo "NOT OK: no state at $STATE (nothing launched by this run)"; exit 1; }
  # shellcheck disable=SC1090
  . "$STATE"
  local bad=0 owner
  owner=$(port_owner "$WEB_PORT")
  if [ -z "$owner" ]; then echo "NOT OK: nothing listens on web port $WEB_PORT"; bad=1
  else
    local sid; sid=$(ps -o sid= -p "$owner" | tr -d ' ')
    [ "$sid" = "$WEB_SID" ] && echo "ok: port $WEB_PORT is owned by the vite session we started ($WEB_SID)" \
      || { echo "NOT OK: port $WEB_PORT owner pid $owner is in session $sid, not ours ($WEB_SID)"; bad=1; }
    [ "$(readlink "/proc/$owner/cwd")" = "$REPO/apps/web" ] && echo "ok: serving this checkout ($REPO, commit $COMMIT)" \
      || { echo "NOT OK: owner cwd is $(readlink "/proc/$owner/cwd"), expected $REPO/apps/web"; bad=1; }
  fi
  [ "$(http_code "$WEB_URL/")" = 200 ] && echo "ok: GET / is 200" || { echo "NOT OK: GET / is not 200"; bad=1; }
  curl -s -m 10 "$WEB_URL/" | grep -q 'Search charts' && echo "ok: home page renders the chart search" || { echo "NOT OK: home page lacks 'Search charts'"; bad=1; }
  if [ -n "${BACKEND_URL:-}" ]; then
    [ "$(http_code "$BACKEND_URL/health")" = 200 ] && echo "ok: backend /health is 200 ($BACKEND_URL)" || { echo "NOT OK: backend /health"; bad=1; }
    docker exec "$PG_CONTAINER" psql -U postgres dxrating -Atc 'select count(*) from drizzle.__drizzle_migrations' >/dev/null 2>&1 \
      && echo "ok: database $PG_CONTAINER is migrated" || { echo "NOT OK: database not migrated"; bad=1; }
  else
    echo "note: no backend; the site uses its built-in catalog (expected)"
  fi
  [ "$bad" = 0 ] && echo "DOCTOR: OK" || { echo "DOCTOR: NOT OK"; exit 1; }
}

cmd_poll() {
  local js=${1:?js expression} want=${2:?expected value} secs=${3:-30} got=""
  for _ in $(seq 1 "$secs"); do
    got=$(agent-browser eval "$js" 2>/dev/null | tail -1 | sed 's/^"//; s/"$//')
    [ "$got" = "$want" ] && { echo "poll ok: $got"; return 0; }
    sleep 1
  done
  echo "poll timeout: wanted '$want', last saw '$got'" >&2; return 1
}

HYDRATED='Object.keys(document.querySelector("main")||document.body).some(k=>k.startsWith("__reactFiber$"))&&!document.querySelector("[role=progressbar]")'
cmd_open() {
  [ -f "$STATE" ] || { echo "no state; run up first" >&2; exit 1; }
  # shellcheck disable=SC1090
  . "$STATE"
  agent-browser open "$WEB_URL${1:-/}" >/dev/null
  for attempt in 1 2 3; do
    cmd_poll "$HYDRATED" true 60 2>/dev/null && { echo "hydrated: $WEB_URL${1:-/} (attempt $attempt)"; return 0; }
    agent-browser eval 'location.reload()' >/dev/null 2>&1 || agent-browser open "$WEB_URL${1:-/}" >/dev/null
  done
  echo "page did not hydrate after 3 loads; read $RUN_DIR/logs/web.log" >&2; return 1
}

# A miss renders and stores the page; only a HIT on the second GET proves it is cached. The first may already be a HIT
# when visitors warmed the page in that data center. GET, never HEAD: the cache skips HEAD.
cmd_cache_check() {
  local url="https://dxrating.net${1:?path, such as /ja/songs}" first second
  cache_state() { curl -s -o /dev/null -D - -m 30 "$url" | tr -d '\r' | awk -F': *' 'tolower($1) == "x-dxrating-cache" { print $2 }'; }
  first=$(cache_state); second=$(cache_state)
  echo "first GET: ${first:-no X-DXRating-Cache}, second GET: ${second:-no X-DXRating-Cache}  ($url)"
  [ "$second" = HIT ] || { echo "NOT OK: the second GET was not served from the HTML cache" >&2; exit 1; }
}

cmd_env() { [ -f "$STATE" ] || { echo "no state" >&2; exit 1; }; sed 's/^/export /' "$STATE"; }

cmd_down() {
  [ -f "$STATE" ] || { echo "nothing to stop"; return 0; }
  # shellcheck disable=SC1090
  . "$STATE"
  # Each service was started in its own session: end the processes of that session (the pnpm wrapper, node, workerd) and
  # nothing else. Never match by name.
  for sid in "${WEB_SID:-}" "${BACKEND_SID:-}"; do [ -n "$sid" ] && pkill -TERM -s "$sid" 2>/dev/null || true; done
  sleep 2
  for sid in "${WEB_SID:-}" "${BACKEND_SID:-}"; do [ -n "$sid" ] && pkill -KILL -s "$sid" 2>/dev/null || true; done
  [ -n "${PG_CONTAINER:-}" ] && docker rm -f "$PG_CONTAINER" >/dev/null 2>&1 || true
  mkdir -p "$EVIDENCE_DIR/logs"; cp "$RUN_DIR"/logs/* "$EVIDENCE_DIR/logs/" 2>/dev/null || true
  rm -rf "$STATE" "$RUN_DIR"/*.pid "$RUN_DIR/logs"
  echo "stopped; evidence kept in $EVIDENCE_DIR"
}

case "${1:-}" in
  up) shift; cmd_up "$@" ;;
  doctor) cmd_doctor ;;
  env) cmd_env ;;
  open) shift; cmd_open "$@" ;;
  poll) shift; cmd_poll "$@" ;;
  down) cmd_down ;;
  cache-check) shift; cmd_cache_check "$@" ;;
  *) sed -n '2,18p' "$0"; exit 2 ;;
esac
