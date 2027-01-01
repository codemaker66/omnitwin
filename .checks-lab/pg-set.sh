#!/usr/bin/env bash
# pg-set.sh <share> <of> <minutes> : what broken.sh does, for the suites that need a database. The groups of a share are shared out over four lanes, each with a PostgreSQL of its own that nothing outside can reach
# (.github/scripts/lanes.mjs, as CI's own database jobs). BY_NAME names the file with the groups; group 1 goes to lane 1, group 2 to lane 2, group 5 to lane 1 again.
set -uo pipefail
S=$1; N=$2; MIN=$3; T0=$(date +%s)
for name in $(env | grep -oE '^VENVIEWER_[A-Z0-9_]+' || true); do unset "$name"; done
HEADT=$PWD; HERE=$PWD/.checks-lab; W=$(dirname "$PWD")/broken-places; BEFORE=$W/before; mkdir -p "$W" "$LAB_OUT"
say() { echo "$*" | tee -a "$LAB_OUT/share-$S.txt"; }
left() { echo $(( MIN * 60 - ($(date +%s) - T0) )); }
git fetch --quiet --depth=1 origin "$(cat "$HERE/${BASE_FILE:-base.txt}")" || exit 1
git worktree add --quiet --detach "$BEFORE" FETCH_HEAD || exit 1
( cd "$BEFORE" && pnpm install --frozen-lockfile --prefer-offline > "$LAB_OUT/install-before.log" 2>&1 ) || { tail -5 "$LAB_OUT/install-before.log"; exit 1; }
# a suite that starts servers of its own, and the seed, read the shared types as they are built
for t in "$HEADT" "$BEFORE"; do ( cd "$t" && pnpm --filter @omnitwin/types build > "$LAB_OUT/types-$(basename "$t").log" 2>&1 ) || { say "THE SHARED TYPES DID NOT BUILD in $(basename "$t")"; tail -3 "$LAB_OUT/types-$(basename "$t").log"; exit 1; }; done
export BROKEN_DEPS=$HEADT BROKEN_WORKERS=1 BROKEN_PG=1 NODE_OPTIONS=--max-old-space-size=8192
node "$HERE/bp-named.mjs" "$HERE/$BY_NAME" "$S" "$W" > "$W/dealt.txt" || exit 1
say "$(cat "$W/dealt.txt")"; say "ready after $(( $(date +%s) - T0 )) s"
( node "$HERE/bp-mem.mjs" "$LAB_OUT/memory-$S.txt" < /dev/null > /dev/null 2>&1 & echo $! > "$W/memory.pid" )
for f in $(ls "$W"/group-*.json | sort -V); do
  grep -q '\.test\.' "$f" || continue # an empty place in the deal
  g=$(basename "$f" .json); g=${g#group-}; O=$W/g$g; mkdir -p "$O"; [ -f "$O/focus.json" ] || echo "${FOCUS:-{\}}" > "$O/focus.json"; cp "$f" "$LAB_OUT/group-$S-$g.json"; cp "$O/focus.json" "$LAB_OUT/focus-$S-$g.json"
  while [ "$(jobs -rp | wc -l)" -ge "${PLANS:-1}" ]; do sleep 1; done
  ( BROKEN_LIST=$f node "$HERE/bp-plan.mjs" "$BEFORE" "$HEADT" "$O" > "$LAB_OUT/plan-$S-$g.log" 2>&1 || { say "group $g: THE PLAN FAILED"; tail -3 "$LAB_OUT/plan-$S-$g.log"; rm "$f"; } ) &
done
wait
say "planned after $(( $(date +%s) - T0 )) s"
image=$(grep -m1 -oE 'mirror\.gcr\.io/library/postgres:16@sha256:[0-9a-f]{64}' .github/workflows/ci.yml)
grep -l 'integration\.test\.ts' "$W"/group-*.json > /dev/null 2>&1 && export BROKEN_SEED=1
while IFS= read -r line; do export "${line?}"; done < <(grep -oE 'VENVIEWER_[A-Z0-9_]+_TEST_DATABASE_URL: postgresql://postgres:postgres@127\.0\.0\.1:55477/[a-z0-9_]+' .github/workflows/ci.yml | sed 's/: /=/' | sort -u)
export BROKEN_W=$W BROKEN_S=$S BROKEN_T0=$T0 BROKEN_MIN=$MIN CONSTANTS=${CONSTANTS:-1000}
node .github/scripts/lanes.mjs --lanes 4 --job 1/1 --image "$image" --databases-from VENVIEWER_ --port 55477 --minutes $(( $(left) / 60 + 4 )) --logs "$LAB_OUT/lanes-$S" -- bash .checks-lab/pg-lane.sh '{lane}' | tee -a "$LAB_OUT/share-$S.txt"; code=${PIPESTATUS[0]}
rm -f "$LAB_OUT/lanes-$S"/environment-*.json
kill "$(cat "$W/memory.pid")" 2>/dev/null || true; sleep 1; say "memory: $(tail -1 "$LAB_OUT/memory-$S.txt" 2>/dev/null)"
for f in "$LAB_OUT"/work-"$S"-*.log; do say "$(basename "$f" .log): $(grep -h -E "places that only gone cases|answers asked once more|COUNT" "$f" | tail -1)"; done
say "ended after $(( $(date +%s) - T0 )) s"
exit "$code"
