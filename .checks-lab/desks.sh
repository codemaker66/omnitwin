#!/usr/bin/env bash
# bash .checks-lab/desks.sh <groups or names, by commas>   a throwaway database, the real API with a made-up venue, more of it filled in, and then the look itself
set -uo pipefail
for name in $(env | grep -oE '^VENVIEWER_[A-Z0-9_]+' || true); do unset "$name"; done
address=postgresql://postgres:postgres@127.0.0.1:55477/venviewer_journeys_test; box=desks-look
image=$(grep -m1 -oE 'mirror\.gcr\.io/library/postgres:16@sha256:[0-9a-f]{64}' .github/workflows/journeys.yml)
stack=; over() { local code=$?; [ -n "$stack" ] && kill "$stack" 2>/dev/null; docker rm -f "$box" >/dev/null 2>&1; exit "$code"; }; trap over EXIT
for site in before after; do [ -e "/tmp/site-$site/index.html" ] || { echo "the site $site was not built"; exit 1; }; done
docker run -d --name "$box" --init -e POSTGRES_PASSWORD=postgres -e POSTGRES_DB=venviewer_journeys_test -p 127.0.0.1:55477:5432 "$image" > /dev/null || exit 1
for ((i = 0; i < 90; i++)); do docker exec "$box" pg_isready -h 127.0.0.1 -U postgres -d venviewer_journeys_test > /dev/null 2>&1 && break; sleep 1; done
cp .checks-lab/look-fill.txt packages/api/src/scripts/look-fill.ts
( cd packages/api && VENVIEWER_JOURNEYS_DATABASE_URL=$address exec node --import tsx src/scripts/journeys-stack.ts ) > "$LAB_OUT/stack.log" 2>&1 &
stack=$!
for ((i = 0; i < 300; i++)); do curl --silent --fail --max-time 2 http://127.0.0.1:3184/journeys/ready > /dev/null 2>&1 && break; kill -0 "$stack" 2>/dev/null || { echo "the API stopped before it was ready"; tail -30 "$LAB_OUT/stack.log"; exit 1; }; sleep 1; done
echo "the API and its database are up after $SECONDS s"
( cd packages/api && node --import tsx src/scripts/look-fill.ts ) || { echo "the made-up venue could not be filled"; exit 1; }
rm packages/api/src/scripts/look-fill.ts
pnpm --filter @omnitwin/web exec playwright install chromium > /tmp/browser.log 2>&1 || { tail -5 /tmp/browser.log; exit 1; }
node .checks-lab/desks.mjs "${1:-}"; code=$?
echo "the look ended with $code after $SECONDS s; $(ls "$LAB_OUT/desks" | wc -l) files, $(du -sm "$LAB_OUT/desks" | cut -f1) MB"
exit "$code"
