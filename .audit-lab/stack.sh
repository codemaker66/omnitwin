#!/usr/bin/env bash
# Audit lab: the whole live stack for the two-browser cases, on the job's own runner and nowhere else.
#   bash .audit-lab/stack.sh up      a database of its own in the job's PostgreSQL service, migrated and seeded with
#                                    the repository's own commands; the API in test mode on 127.0.0.1:3027; the web
#                                    app's development server on 127.0.0.1:5175; Chromium; the ids the cases need,
#                                    read from the seeded database; one planner opened end to end as a warm-up.
#   bash .audit-lab/stack.sh web-again   the development server stopped and started over the sources as they now stand,
#                                    and the warm-up again
#   bash .audit-lab/stack.sh check   whether the API and the web server still answer
#   bash .audit-lab/stack.sh down    stop both; their logs stay in $LAB_OUT/stack
# Run from the repository root. Every step checks itself and prints what it found ("stack | <step> | ok | ...").
# The first step that fails prints "stack | <step> | FAILED | <why>" and then one line
# "the stack did not start: <step>: <why>", and up exits 1. Every wait has an end and says what it waited for.
# The variables the API and the web app read are taken from their own code (packages/api/src/env.ts,
# packages/web/src/config/env.ts, packages/web/src/lib/e2e-auth-bypass.ts); no env file is read: dotenv is pointed
# at a path that never exists.
set -u
: "${LAB_OUT:?LAB_OUT is not set}"
ROOT="$(pwd)"
[ -f "$ROOT/.audit-lab/stack.sh" ] || { echo "stack.sh runs from the repository root"; exit 2; }
S="$LAB_OUT/stack"
mkdir -p "$S"
API_PORT=3027
WEB_PORT=5175
API_URL="http://127.0.0.1:$API_PORT"
WEB_URL="http://127.0.0.1:$WEB_PORT"
DB_NAME=venviewer_two_browsers
ADMIN_URL="${VENVIEWER_PLATFORM_TEST_DATABASE_URL:-}"
DB_URL="${ADMIN_URL%/*}/$DB_NAME"
NO_ENV_FILE="$S/no-env-file-is-ever-written-here"

say() { echo "stack | $*"; }
fail() {
  echo "stack | $1 | FAILED | $2"
  echo "the stack did not start: $1: $2"
  exit 1
}
alive() { [ -f "$S/$1.pid" ] && kill -0 "$(cat "$S/$1.pid")" 2>/dev/null; }
port_answers() { (exec 3<>"/dev/tcp/127.0.0.1/$1") 2>/dev/null; }
http_code() { curl -s -o "${2:-/dev/null}" -w '%{http_code}' --max-time 5 "$1" 2>/dev/null || true; }
# A log's last lines, indented, for a failure's context.
tail_of() { [ -f "$1" ] && sed 's/\x1b\[[0-9;]*m//g' "$1" | tail -n "${2:-40}" | sed 's/^/    /'; }

stop_one() {
  local name="$1" pid i
  [ -f "$S/$name.pid" ] || { say "down | $name was never started"; return 0; }
  pid=$(cat "$S/$name.pid")
  if ! kill -0 "$pid" 2>/dev/null; then say "down | $name had already stopped"; rm -f "$S/$name.pid"; return 0; fi
  kill -TERM -- "-$pid" 2>/dev/null || kill -TERM "$pid" 2>/dev/null
  for i in $(seq 1 15); do kill -0 "$pid" 2>/dev/null || break; sleep 1; done
  if kill -0 "$pid" 2>/dev/null; then
    kill -KILL -- "-$pid" 2>/dev/null || kill -KILL "$pid" 2>/dev/null
    say "down | $name did not stop within 15 s of TERM: killed"
  else
    say "down | $name stopped"
  fi
  rm -f "$S/$name.pid"
}

start_web() {
  # --- the web app: the development server (the sign-in bypass exists only there), asking the API above ---
  (
    cd packages/web || exit 1
    exec env VITE_API_URL="$API_URL" setsid ./node_modules/.bin/vite --host 127.0.0.1 --port "$WEB_PORT" --strictPort
  ) > "$S/web.log" 2>&1 < /dev/null &
  echo $! > "$S/web.pid"
  local started=$SECONDS code=""
  while [ $((SECONDS - started)) -lt 120 ]; do
    alive web || { tail_of "$S/web.log"; fail web "the development server ended after $((SECONDS - started)) s, before answering $WEB_URL/ (its log is above and in stack/web.log)"; }
    code=$(http_code "$WEB_URL/")
    [ "$code" = 200 ] && break
    sleep 1
  done
  [ "$code" = 200 ] || { tail_of "$S/web.log"; fail web "waited 120 s for $WEB_URL/ to answer 200; last answer: ${code:-none}"; }
  code=$(http_code "$WEB_URL/src/config/env.ts" "$S/web-env.js")
  grep -q "127.0.0.1:$API_PORT" "$S/web-env.js" 2>/dev/null \
    || fail web "the page's API address is not $API_URL (the served src/config/env.ts answered $code and does not name it)"
  say "web | ok | $WEB_URL/ answered 200 in $((SECONDS - started)) s; the page asks the API at $API_URL"
}

warm_up() {
  # --- one planner opened end to end: a layout made and saved through the API, opened in Chromium, joined to its
  # room. Also has the development server prepare the planner's modules before any measured case. ---
  local started=$SECONDS rc=0
  (cd packages/web && . "$S/stack.env" && timeout --kill-after=10 420 node "$ROOT/.audit-lab/warm.mjs") > "$S/warm.log" 2>&1 || rc=$?
  sed 's/^/    /' "$S/warm.log"
  [ "$rc" = 0 ] || fail warm "$(grep -a 'FAILED' "$S/warm.log" | tail -n 1 | sed 's/^warm | //') (exit $rc; 124 = its 420 s limit)"
  say "warm | ok | a planner opened a layout and joined its room in $((SECONDS - started)) s"
}

up() {
  rm -f "$S/ready.env"
  # --- tools and ports ---
  command -v node >/dev/null || fail tools "node is not on the PATH"
  command -v pnpm >/dev/null || fail tools "pnpm is not on the PATH"
  command -v curl >/dev/null || fail tools "curl is not on the PATH"
  [ -n "$ADMIN_URL" ] || fail tools "VENVIEWER_PLATFORM_TEST_DATABASE_URL is not set (the job's PostgreSQL service)"
  port_answers "$API_PORT" && fail tools "something already answers on port $API_PORT"
  port_answers "$WEB_PORT" && fail tools "something already answers on port $WEB_PORT"
  [ -x packages/api/node_modules/.bin/tsx ] || fail tools "packages/api has no tsx (was pnpm install run?)"
  [ -x packages/web/node_modules/.bin/vite ] || fail tools "packages/web has no vite (was pnpm install run?)"
  [ -x packages/web/node_modules/.bin/playwright ] || fail tools "packages/web has no playwright (was pnpm install run?)"
  [ -f packages/types/dist/index.js ] || fail tools "@omnitwin/types is not built (packages/types/dist/index.js is missing)"
  say "tools | ok | node $(node -v), pnpm $(pnpm -v), ports $API_PORT and $WEB_PORT free"

  # --- the database: a database of its own in the job's service ---
  local out
  out=$(cd packages/api && node "$ROOT/.audit-lab/stack-db.mjs" create 2>&1) || fail database "$(printf '%s' "$out" | tail -n 1)"
  say "database | ok | $out"

  # --- migrated with the repository's own command (drizzle-kit migrate, packages/api/drizzle) ---
  local started=$SECONDS rc=0
  (cd packages/api && DATABASE_URL="$DB_URL" DOTENV_CONFIG_PATH="$NO_ENV_FILE" timeout --kill-after=10 300 pnpm run db:migrate) > "$S/migrate.log" 2>&1 || rc=$?
  [ "$rc" = 0 ] || { tail_of "$S/migrate.log"; fail migrate "pnpm run db:migrate exited $rc after $((SECONDS - started)) s (124 = its 300 s limit); its output is in stack/migrate.log"; }
  out=$(cd packages/api && DATABASE_URL="$DB_URL" node "$ROOT/.audit-lab/stack-db.mjs" migrations 2>&1) || fail migrate "$(printf '%s' "$out" | tail -n 1)"
  say "migrate | ok | $out, in $((SECONDS - started)) s"

  # --- seeded with the repository's own command (packages/api/src/db/seed.ts) ---
  started=$SECONDS; rc=0
  (cd packages/api && DATABASE_URL="$DB_URL" NODE_ENV=test DOTENV_CONFIG_PATH="$NO_ENV_FILE" timeout --kill-after=10 300 pnpm run db:seed) > "$S/seed.log" 2>&1 || rc=$?
  [ "$rc" = 0 ] || { tail_of "$S/seed.log"; fail seed "pnpm run db:seed exited $rc after $((SECONDS - started)) s (124 = its 300 s limit); its output is in stack/seed.log"; }
  out=$(cd packages/api && DATABASE_URL="$DB_URL" node "$ROOT/.audit-lab/stack-db.mjs" seeded 2>&1) || fail seed "$(printf '%s' "$out" | tail -n 1)"
  say "seed | ok | $out, in $((SECONDS - started)) s"

  # --- the ids the spec wants, from the seeded database (never an address) ---
  rc=0
  (cd packages/api && DATABASE_URL="$DB_URL" node "$ROOT/.audit-lab/stack-db.mjs" ids) > "$S/ids.env" 2> "$S/ids.txt" || rc=$?
  [ "$rc" = 0 ] || fail ids "$(tail -n 1 "$S/ids.txt")"
  say "ids | ok | $(paste -sd ';' "$S/ids.txt" | sed 's/;/; /g')"

  # --- Chromium, as the repository's CI installs it ---
  started=$SECONDS; rc=0
  (cd packages/web && timeout --kill-after=10 180 ./node_modules/.bin/playwright install --with-deps chromium) > "$S/browser-install.log" 2>&1 || rc=$?
  if [ "$rc" != 0 ]; then
    say "browser | install with system packages exited $rc (124 = its 180 s limit); installing the browser alone, as CI does then"
    sudo pkill -TERM -x apt-get 2>/dev/null || true
    sudo pkill -TERM -x dpkg 2>/dev/null || true
    rc=0
    (cd packages/web && timeout --kill-after=10 180 ./node_modules/.bin/playwright install chromium) >> "$S/browser-install.log" 2>&1 || rc=$?
    [ "$rc" = 0 ] || { tail_of "$S/browser-install.log"; fail browser "playwright install chromium exited $rc"; }
  fi
  out=$(cd packages/web && node -e '
const fs = require("fs");
const { chromium } = require("@playwright/test");
const path = chromium.executablePath();
if (!fs.existsSync(path)) { console.log("Chromium is not where Playwright looks for it: " + path); process.exit(1); }
console.log("Chromium at " + path);' 2>&1) || fail browser "$(printf '%s' "$out" | tail -n 1)"
  say "browser | ok | $out, in $((SECONDS - started)) s; xvfb-run $(command -v xvfb-run >/dev/null && echo present || echo absent)"

  # --- the API: test mode (it accepts the seeded identity as a token), the real limiter left on ---
  # NODE_ENV=test also turns its request log off (observability/health-redaction.ts apiLoggerOptions): api.log holds
  # only what it prints itself. The cases record every answer the browsers get.
  (
    cd packages/api || exit 1
    exec env NODE_ENV=test DATABASE_URL="$DB_URL" PORT="$API_PORT" \
      CORS_ORIGINS="$WEB_URL,http://localhost:$WEB_PORT" DOTENV_CONFIG_PATH="$NO_ENV_FILE" JOBS_WORKER=off \
      setsid ./node_modules/.bin/tsx src/index.ts
  ) > "$S/api.log" 2>&1 < /dev/null &
  echo $! > "$S/api.pid"
  started=$SECONDS
  local code=""
  while [ $((SECONDS - started)) -lt 120 ]; do
    alive api || { tail_of "$S/api.log"; fail api "the API process ended after $((SECONDS - started)) s, before answering $API_URL/health/ready (its log is above and in stack/api.log)"; }
    code=$(http_code "$API_URL/health/ready" "$S/api-ready.json")
    [ "$code" = 200 ] && break
    sleep 1
  done
  [ "$code" = 200 ] || { tail_of "$S/api.log"; fail api "waited 120 s for $API_URL/health/ready to answer 200; last answer: ${code:-none} $(head -c 300 "$S/api-ready.json" 2>/dev/null)"; }
  say "api | ok | $API_URL/health/ready answered 200 in $((SECONDS - started)) s: $(head -c 200 "$S/api-ready.json")"

  start_web

  # --- what the cases read ---
  {
    echo "export E2E_LAYOUT_LIVE=1"
    echo "export E2E_START_SERVER=false"
    echo "export E2E_BASE_URL=$WEB_URL"
    echo "export E2E_API_URL=$API_URL"
    cat "$S/ids.env"
    echo "export LAB_DATABASE_URL=$DB_URL"
    echo "export LAB_API_DIR=$ROOT/packages/api"
  } > "$S/stack.env"

  warm_up

  cp "$S/stack.env" "$S/ready.env"
  say "ready | ok | API $API_URL, web $WEB_URL, database $DB_NAME; logs in stack/api.log and stack/web.log"
}

# The development server again, from nothing, over the sources as they now stand, and one planner opened end to end.
# A running server that meets a changed file gives its module a new address for the app (its own with ?t= and a time),
# so the plain address the cases import it by becomes a second, empty copy: the page holds the table, the cases read none.
web_again() {
  [ -f "$S/stack.env" ] || fail web-again "the stack was never started"
  stop_one web
  local i
  for i in $(seq 1 30); do port_answers "$WEB_PORT" || break; sleep 1; done
  port_answers "$WEB_PORT" && fail web-again "port $WEB_PORT is still answered 30 s after the development server was stopped"
  [ -f "$S/web.log" ] && mv "$S/web.log" "$S/web-before.log"
  start_web
  warm_up
}

check() {
  local bad=""
  alive api || bad="the API process has ended"
  alive web || bad="${bad:+$bad; }the development server has ended"
  [ "$(http_code "$API_URL/health/ready")" = 200 ] || bad="${bad:+$bad; }$API_URL/health/ready does not answer 200"
  [ "$(http_code "$WEB_URL/")" = 200 ] || bad="${bad:+$bad; }$WEB_URL/ does not answer 200"
  if [ -n "$bad" ]; then
    say "check | FAILED | $bad"
    echo "  api.log, last lines:"; tail_of "$S/api.log" 20
    echo "  web.log, last lines:"; tail_of "$S/web.log" 20
    return 1
  fi
  say "check | ok | the API and the web server answer"
}

down() {
  stop_one web
  stop_one api
  local f
  for f in api web; do
    [ -f "$S/$f.log" ] && say "down | $f.log kept: $(wc -l < "$S/$f.log") lines, $(grep -a -c -i -E 'error|exception|unhandled' "$S/$f.log") naming an error"
  done
  return 0
}

case "${1:-}" in
  up) up ;;
  web-again) web_again ;;
  check) check ;;
  down) down ;;
  *) echo "usage: bash .audit-lab/stack.sh up|web-again|check|down"; exit 2 ;;
esac
