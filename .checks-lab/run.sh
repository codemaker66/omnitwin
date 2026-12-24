#!/usr/bin/env bash
# T-1061 on a hosted runner: the touched suites, the same cases on the code before, both database gates, the fast check.
set -uo pipefail
OUT="$PWD/lab-out"; LAB="$PWD/.checks-lab"; API="$PWD/packages/api"; S=src/__tests__; bad=0
IMAGE=mirror.gcr.io/library/postgres:16@sha256:a58e0deb74f7f4e9241cabc21dc18b9ba9d1e6d311fe099edbfd52fc8692c811
export PGPASSWORD=postgres
A=postgresql://postgres:postgres@127.0.0.1:55476; P=postgresql://postgres:postgres@127.0.0.1:55477

start() { # start <port> <database>...
  local port=$1; shift
  docker run -d --init --name "pg-$port" -e POSTGRES_PASSWORD=postgres -p "127.0.0.1:$port:5432" "$IMAGE" > /dev/null || exit 9
  timeout 120 bash -c 'until docker exec "$1" pg_isready -h 127.0.0.1 -U postgres > /dev/null 2>&1; do sleep 1; done' _ "pg-$port" || exit 9
  for name in "$@"; do psql -q --host=127.0.0.1 --port="$port" --username=postgres --dbname=postgres --set=ON_ERROR_STOP=1 -c "CREATE DATABASE $name" || exit 9; done
}
databases() {
  start 55476 venviewer_route_atomicity_test venviewer_forward_book_test venviewer_payments_test venviewer_ops_phase_test
  start 55477 venviewer_platform_test
  export VENVIEWER_ROUTE_TEST_DATABASE_URL=$A/venviewer_route_atomicity_test VENVIEWER_FORWARD_BOOK_TEST_DATABASE_URL=$A/venviewer_forward_book_test
  export VENVIEWER_PAYMENTS_TEST_DATABASE_URL=$A/venviewer_payments_test VENVIEWER_OPS_TEST_DATABASE_URL=$A/venviewer_ops_phase_test
  export VENVIEWER_PLATFORM_TEST_DATABASE_URL=$P/venviewer_platform_test
  cp "$LAB/migrate.mjs" "$API/lab-migrate.mjs"; (cd "$API" && node lab-migrate.mjs) || exit 9; rm "$API/lab-migrate.mjs"
}
tests() { # tests <name> <green|red|only> <case text|...> -- <vitest arguments>
  local name=$1 want=$2; shift 2; local texts=()
  while [ "$1" != -- ]; do texts+=("$1"); shift; done; shift
  (cd "$API" && timeout 600 pnpm exec vitest run --reporter=default --reporter=json --outputFile="$OUT/$name.json" "$@") > "$OUT/$name.log" 2>&1
  node "$LAB/read-report.mjs" "$OUT/$name.json" "$name" "$want" "${texts[@]}" || { bad=1; tail -30 "$OUT/$name.log" | sed "s/^/LAB   log: /"; }
}
command_ok() { local name=$1; shift; "$@" > "$OUT/$name.log" 2>&1; local code=$?; echo "LAB $name: exit $code"; [ $code -eq 0 ] || { bad=1; tail -40 "$OUT/$name.log" | sed 's/^/LAB   /'; }; }
# This branch's commits stand on one another, so the first of them would be compared with an older master. Here the tree
# is put as one commit on the master it was joined to.
BASE=3eb6af95ff
git config user.name lab; git config user.email lab@example.invalid
git switch -q -c lab-tree "$(git commit-tree 'HEAD^{tree}' -p "$BASE" -m 'the tree under test')" || exit 9
old() { git show "$BASE:packages/api/src/$1" > "$API/src/$1"; }
plant() { # plant <file> <from> <to>: one deliberate fault; the text must stand there once
  node -e 'const fs=require("fs");const [f,a,b]=process.argv.slice(1);const t=fs.readFileSync(f,"utf8");if(t.split(a).length!==2){console.log("LAB PLANT NOT PLACED: "+a);process.exit(1)}fs.writeFileSync(f,t.replace(a,()=>b));' "$API/src/$1" "$2" "$3" || bad=1
}
keep() { cp "$API/src/$1" "$OUT/kept"; }
back() { cp "$OUT/kept" "$API/src/$1"; rm "$OUT/kept"; }

SIGN="keeps the first signature when the same version is signed twice"
BOOK="lets exactly one of two simultaneous records for a room stand"
NAME="keeps one of two templates given the same name at the same moment"
RULE="allows one live rule per scope"
TEAM="links only an account of the venue's own team, once"
SNAP="tells the second of two callers that write one version"
RATE="shows each rate its own last five changes"
LOCK="for a deadlock is asked to try again"
ELSE="for any other reason is not told"

case "$1" in
  suites)
    command_ok typecheck pnpm --filter @omnitwin/api run typecheck
    changed=$(git diff --name-only --diff-filter=d "$BASE" -- packages/api/src | sed 's|^packages/api/||')
    echo "$changed" | sed 's/^/LAB changed: /'
    command_ok lint bash -c "cd packages/api && pnpm exec eslint $(echo $changed)"
    databases
    tests unit green -- $S/utils/sql-state.test.ts $S/services/sheet-snapshot.test.ts
    tests routes green -- $S/pricing-desk-postgres.test.ts $S/turnaround-rules-postgres.test.ts $S/proposal-templates-postgres.test.ts $S/forward-book-postgres.test.ts $S/contract-signatures-postgres.test.ts $S/rota-postgres.test.ts
    tests platform green -- $S/configuration-review-loop-postgres.test.ts $S/placed-object-batch-postgres.test.ts $S/guest-save-limits-postgres.test.ts $S/plan-save-races-postgres.test.ts
    # The new cases again and again beside processes that keep the machine busy: they wait for one another, so a slow one must not turn red.
    for i in 1 2 3; do (while :; do :; done) & busy+=($!); done
    for i in 1 2 3 4 5 6 7 8; do tests "busy-$i" only 3 -- $S/configuration-review-loop-postgres.test.ts $S/placed-object-batch-postgres.test.ts -t "PostgreSQL ends while it waits for a piece|write one version of a layout nobody holds"; done
    kill "${busy[@]}"
    ;;
  old)
    databases
    f=services/pricing-rule-audit.ts; keep $f; old $f
    tests old-pricing red "$RATE" -- $S/pricing-desk-postgres.test.ts; back $f
    f=routes/public-configs.ts; keep $f; old $f
    tests old-guest-save red "$LOCK" -- $S/placed-object-batch-postgres.test.ts; back $f
    f=services/sheet-snapshot.ts; keep $f; old $f
    tests old-snapshot red "$SNAP" -- $S/configuration-review-loop-postgres.test.ts; back $f

    # Planted faults, one at a time.
    f=utils/sql-state.ts; keep $f; plant $f 'return sqlStateOf(error) === "23505";' 'return codeOn(error) === "23505";'
    tests planted-check-reads-only-the-error red "$SIGN" "$BOOK" "$NAME" "$RULE" "$TEAM" -- $S/rota-postgres.test.ts $S/turnaround-rules-postgres.test.ts $S/proposal-templates-postgres.test.ts $S/forward-book-postgres.test.ts $S/contract-signatures-postgres.test.ts
    tests planted-check-snapshot red "$SNAP" -- $S/configuration-review-loop-postgres.test.ts; back $f
    f=services/pricing-rule-audit.ts
    keep $f; plant $f 'order by ${generalAuditLog.createdAt} desc, ${generalAuditLog.id} desc)' 'order by ${generalAuditLog.createdAt} desc, ${generalAuditLog.id} asc)'
    plant $f 'desc(ranked.createdAt), desc(ranked.id)' 'desc(ranked.createdAt), asc(ranked.id)'
    tests planted-ties-the-other-way red "$RATE" -- $S/pricing-desk-postgres.test.ts; back $f
    keep $f; plant $f 'inArray(generalAuditLog.action, [...KIND_BY_ACTION.keys()]),' ''
    tests planted-unknown-kind-takes-a-place red "$RATE" -- $S/pricing-desk-postgres.test.ts; back $f
    keep $f; plant $f 'partition by ${generalAuditLog.targetId} ' ''
    tests planted-one-numbering-for-all red "$RATE" -- $S/pricing-desk-postgres.test.ts; back $f
    f=routes/public-configs.ts
    keep $f; plant $f 'if (pgCode === null) throw error;' ''
    tests planted-every-failure-says-try-again red "$ELSE" -- $S/placed-object-batch-postgres.test.ts; back $f
    keep $f; plant $f 'return { status: "retry" };' 'emit(request.log, "layout.changed", { configId, revision: parsed.data.expectedRevision + 1, actorUserId: null, source: "public_batch", at: new Date().toISOString() }); return { status: "retry" };'
    tests planted-announces-what-was-rolled-back red "$LOCK" -- $S/placed-object-batch-postgres.test.ts; back $f
    git status --short -- packages/api/src | sed 's/^/LAB left changed: /'
    ;;
  gate-a)
    start 55477 venviewer_platform_test; export VENVIEWER_PLATFORM_TEST_DATABASE_URL=$P/venviewer_platform_test
    command_ok platform-1 pnpm --filter @omnitwin/api run test:platform-db --shard 1/2
    grep -aE "Tests |Test Files " "$OUT/platform-1.log" | tail -4 | sed 's/^/LAB /'
    ;;
  gate-b)
    start 55477 venviewer_platform_test venviewer_event_access_test venviewer_integration_test; export VENVIEWER_PLATFORM_TEST_DATABASE_URL=$P/venviewer_platform_test
    command_ok platform-2 pnpm --filter @omnitwin/api run test:platform-db --shard 2/2
    VENVIEWER_EVENT_ACCESS_TEST_DATABASE_URL=$P/venviewer_event_access_test command_ok event-access pnpm --filter @omnitwin/api test:event-access-db
    VENVIEWER_INTEGRATION_TEST_DATABASE_URL=$P/venviewer_integration_test command_ok integration pnpm --filter @omnitwin/api test:integration-db
    for n in platform-2 event-access integration; do grep -aE "Tests |Test Files " "$OUT/$n.log" | tail -4 | sed "s/^/LAB $n /"; done
    ;;
  check)
    CHECK_SECONDS=1200 bash scripts/check.sh > "$OUT/check.log" 2>&1; code=$?
    tail -40 "$OUT/check.log" | sed 's/^/LAB /'; bad=$code
    ;;
esac
echo "LAB PART $1: $([ "$bad" -eq 0 ] && echo GREEN || echo RED)"
exit "$bad"
