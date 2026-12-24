#!/usr/bin/env bash
# The whole product on this machine, with nothing pretended: the web app, the real API and a throwaway PostgreSQL, with
# made-up staff, rooms and bookings. It starts all three, does a job in a real browser, and clears up after itself.
#
#   bash .claude/skills/verify/whole-app.sh                      the office jobs (packages/web/e2e/journeys), then the report
#   bash .claude/skills/verify/whole-app.sh job-16               only the journeys whose file name holds "job-16"
#   bash .claude/skills/verify/whole-app.sh --hold               starts it and leaves it up until Ctrl-C, for clicking around
#
# It reads no .env file and can reach no real database: the stack accepts one address, on this machine, and empties it.
# It needs Docker, or VENVIEWER_JOURNEYS_DATABASE_URL naming a server of your own at that address (the journeys' README).
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"
mode=run
[ "${1:-}" = "--hold" ] && { mode=hold; shift; }
address=postgresql://postgres:postgres@127.0.0.1:55477/venviewer_journeys_test
# PostgreSQL as CI runs it: the same image, by the same digest.
image=$(grep -m1 -oE 'mirror\.gcr\.io/library/postgres:16@sha256:[0-9a-f]{64}' .github/workflows/journeys.yml)
box=venviewer-app-$(pwd | cksum | cut -d' ' -f1)
logs=$(mktemp -d)
made_box=no; stack=; web=

finish() {
  local code=$?
  trap - EXIT INT TERM
  for one in $web $stack; do kill "$one" 2>/dev/null || true; done
  for one in $web $stack; do wait "$one" 2>/dev/null || true; done
  if [ "$made_box" = yes ]; then docker rm -f "$box" >/dev/null 2>&1 || true; fi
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

if [ -n "${VENVIEWER_JOURNEYS_DATABASE_URL:-}" ]; then
  address=$VENVIEWER_JOURNEYS_DATABASE_URL
else
  docker info >/dev/null 2>&1 || { echo "Docker is not running. Start it, or set VENVIEWER_JOURNEYS_DATABASE_URL to a disposable server (packages/web/e2e/journeys/README.md)."; exit 2; }
  # A container of this name is this worktree's own, left by a run that was killed.
  docker rm -f "$box" >/dev/null 2>&1 || true
  # If the port is taken, another session is testing: this one stops here, and theirs is left alone.
  docker run -d --name "$box" --init -e POSTGRES_PASSWORD=postgres -e POSTGRES_DB=venviewer_journeys_test -p 127.0.0.1:55477:5432 "$image" > "$logs/postgres.log" 2>&1 \
    || { cat "$logs/postgres.log"; docker rm -f "$box" >/dev/null 2>&1 || true; echo "PostgreSQL did not start. If port 55477 is taken, another session is using it: wait for it."; exit 3; }
  made_box=yes
  waits 90 PostgreSQL "" "$logs/postgres.log" docker exec "$box" pg_isready -h 127.0.0.1 -U postgres -d venviewer_journeys_test
fi

pnpm --filter @omnitwin/types build
(cd packages/api && VENVIEWER_JOURNEYS_DATABASE_URL=$address exec node --import tsx src/scripts/journeys-stack.ts) > "$logs/stack.log" 2>&1 &
stack=$!
waits 180 "The API" "$stack" "$logs/stack.log" curl --silent --fail --max-time 2 http://127.0.0.1:3184/journeys/ready
echo "The API and its database are up, with the made-up venue in them."

if [ "$mode" = run ]; then
  pnpm --filter @omnitwin/web exec playwright test -c playwright.journeys.config.ts "$@"
  if [ $# -eq 0 ]; then (cd packages/web && node --experimental-strip-types scripts/journeys-report.mjs); fi
  exit 0
fi

(cd packages/web && VITE_API_URL=http://127.0.0.1:3183 exec node node_modules/vite/bin/vite.js --host 127.0.0.1 --port 5183 --strictPort) > "$logs/web.log" 2>&1 &
web=$!
waits 120 "The web app" "$web" "$logs/web.log" curl --silent --fail --max-time 2 http://127.0.0.1:5183/
echo
echo "The app is at http://127.0.0.1:5183 (its API at http://127.0.0.1:3183)."
echo "To look at a page as a member of staff, on a computer and on a phone, from another terminal:"
echo "  node .claude/skills/verify/look.mjs manager /dashboard"
echo "Stop it with Ctrl-C: everything it started goes with it."
wait "$stack" "$web"
