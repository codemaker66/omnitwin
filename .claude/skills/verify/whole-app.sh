#!/usr/bin/env bash
# The whole product on this machine, with nothing pretended: the web app, the real API and a throwaway PostgreSQL, with
# made-up staff, rooms and bookings. It starts all three, does a job in a real browser, and clears up after itself.
#
#   bash .claude/skills/verify/whole-app.sh                      the office jobs (packages/web/e2e/journeys), then the report
#   bash .claude/skills/verify/whole-app.sh job-16               only the journeys whose file name holds "job-16"
#   bash .claude/skills/verify/whole-app.sh --hold               starts it and leaves it up until Ctrl-C, for clicking around
#
# It reads no .env file and can reach no real database: the stack accepts one address, on this machine, and empties it.
# The database is PostgreSQL in Docker, or, where Docker is not running, PostgreSQL 15 or later installed here: the newest
# under /usr/lib/postgresql, the main checkout's .dev-db/pgsql, or the folder of its programs in PG_BIN.
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"
mode=run
[ "${1:-}" = "--hold" ] && { mode=hold; shift; }
address=postgresql://postgres:postgres@127.0.0.1:55477/venviewer_journeys_test
# PostgreSQL as CI runs it: the same image, by the same digest.
image=$(grep -m1 -oE 'mirror\.gcr\.io/library/postgres:16@sha256:[0-9a-f]{64}' .github/workflows/journeys.yml)
box=venviewer-app-$(pwd | cksum | cut -d' ' -f1)
logs=$(mktemp -d)
made_box=no; own=; stack=; web=

finish() {
  local code=$?
  trap - EXIT INT TERM
  for one in $web $stack; do kill "$one" 2>/dev/null || true; done
  for one in $web $stack; do wait "$one" 2>/dev/null || true; done
  if [ "$made_box" = yes ]; then docker rm -f "$box" >/dev/null 2>&1 || true; fi
  if [ -n "$own" ]; then "$own/pg_ctl" -D "$logs/data" -m immediate -w stop >/dev/null 2>&1 || true; rm -rf "$logs/data"; fi
  if [ "$code" -ne 0 ]; then echo "The logs of this run are in $logs"; else rm -rf "$logs"; fi
  exit "$code"
}
trap finish EXIT
trap 'exit 130' INT TERM

# waits <seconds> <what> <process> <log> <command...>: until the command succeeds, or its process has gone.
waits() {
  local limit=$1 what=$2 process=$3 log=$4; shift 4
  for ((i = 0; i < limit; i++)); do
    if "$@" >/dev/null 2>&1; then return 0; fi
    if [ -n "$process" ] && ! kill -0 "$process" 2>/dev/null; then echo "$what stopped before it was ready:"; tail -n 30 "$log"; return 1; fi
    sleep 1
  done
  echo "$what was not ready after $limit seconds"; [ -f "$log" ] && tail -n 30 "$log"; return 1
}

# Where the programs of an installed PostgreSQL are, if there is one.
installed() {
  local main place
  main=$(dirname "$(git rev-parse --path-format=absolute --git-common-dir)")
  for place in ${PG_BIN:+"$PG_BIN"} $(ls -d /usr/lib/postgresql/*/bin 2>/dev/null | sort -rV) "$main/.dev-db/pgsql/bin"; do
    if [ -e "$place/initdb" ] || [ -e "$place/initdb.exe" ]; then echo "$place"; return 0; fi
  done
  return 1
}

# The ports are fixed, so one stack runs at a time on a machine.
if curl --silent --max-time 2 http://127.0.0.1:3184/journeys/ready >/dev/null 2>&1; then
  echo "Another run is up on this machine (port 3184 answers): wait for it to end, and leave its servers alone."; exit 3
fi
taken="If port 55477 is taken, another session is testing: wait for it, and leave its server alone."
if [ -n "${VENVIEWER_JOURNEYS_DATABASE_URL:-}" ]; then
  address=$VENVIEWER_JOURNEYS_DATABASE_URL
elif docker info >/dev/null 2>&1; then
  # A container of this name is this worktree's own: of a run that is still starting, or of one that was killed.
  if [ -n "$(docker ps --quiet --filter "name=^${box}\$")" ]; then
    echo "This worktree has a database up already. If no other whole-app.sh is running here, one was killed: take it away with 'docker rm -f $box' and start again."; exit 3
  fi
  docker rm "$box" >/dev/null 2>&1 || true
  docker run -d --name "$box" --init -e POSTGRES_PASSWORD=postgres -e POSTGRES_DB=venviewer_journeys_test -p 127.0.0.1:55477:5432 "$image" > "$logs/postgres.log" 2>&1 \
    || { cat "$logs/postgres.log"; docker rm -f "$box" >/dev/null 2>&1 || true; echo "PostgreSQL did not start. $taken"; exit 3; }
  made_box=yes
  waits 90 PostgreSQL "" "$logs/postgres.log" docker exec "$box" pg_isready -h 127.0.0.1 -U postgres -d venviewer_journeys_test
elif programs=$(installed); then
  # A server of this run's own, in its own folder, with nothing kept: it goes when the run ends.
  printf 'postgres\n' > "$logs/password"
  "$programs/initdb" -D "$logs/data" -U postgres -A scram-sha-256 --pwfile="$logs/password" -E UTF8 --no-locale > "$logs/postgres.log" 2>&1 \
    || { tail -n 20 "$logs/postgres.log"; echo "PostgreSQL could not make its folder (it refuses to run as root)."; exit 3; }
  "$programs/pg_ctl" -D "$logs/data" -l "$logs/postgres.log" -w -t 60 -o "-p 55477 -c listen_addresses=127.0.0.1 -c unix_socket_directories= -c fsync=off" start > /dev/null \
    || { tail -n 20 "$logs/postgres.log"; rm -rf "$logs/data"; echo "PostgreSQL did not start. $taken"; exit 3; }
  own=$programs
  PGPASSWORD=postgres "$programs/createdb" -h 127.0.0.1 -p 55477 -U postgres venviewer_journeys_test
else
  echo "There is no database to use: start Docker, or install PostgreSQL 15 or later and name the folder of its programs in PG_BIN."; exit 2
fi

pnpm --filter @omnitwin/types build
(cd packages/api && VENVIEWER_JOURNEYS_DATABASE_URL=$address exec node --import tsx src/scripts/journeys-stack.ts) > "$logs/stack.log" 2>&1 &
stack=$!
# Loading everything from a slow disk takes minutes; a server that stops is noticed at once.
waits 600 "The API" "$stack" "$logs/stack.log" curl --silent --fail --max-time 2 http://127.0.0.1:3184/journeys/ready
echo "The API and its database are up, with the made-up venue in them."

if [ "$mode" = run ]; then
  pnpm --filter @omnitwin/web exec playwright test -c playwright.journeys.config.ts "$@"
  if [ $# -eq 0 ]; then (cd packages/web && node --experimental-strip-types scripts/journeys-report.mjs); fi
  exit 0
fi

(cd packages/web && VITE_API_URL=http://127.0.0.1:3183 exec node node_modules/vite/bin/vite.js --host 127.0.0.1 --port 5183 --strictPort) > "$logs/web.log" 2>&1 &
web=$!
waits 600 "The web app" "$web" "$logs/web.log" curl --silent --fail --max-time 2 http://127.0.0.1:5183/
echo
echo "The app is at http://127.0.0.1:5183 (its API at http://127.0.0.1:3183)."
echo "To look at a page as a member of staff, on a computer and on a phone, from another terminal:"
echo "  node .claude/skills/verify/look.mjs manager /dashboard"
echo "Stop it with Ctrl-C: everything it started goes with it."
wait "$stack" "$web"
