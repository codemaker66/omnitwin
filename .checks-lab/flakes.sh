#!/usr/bin/env bash
# flakes.sh <part>: each fault red with its old text put back, then today's text green beside a busy machine.
# Every result is one line that begins with LAB. A red that stays green fails the part as a green that goes red does.
set -uo pipefail
export NO_COLOR=1 FORCE_COLOR=0
PART="$1"; ROOT="$PWD"; BAD=0; BUSY=()
IMAGE="mirror.gcr.io/library/postgres:16@sha256:a58e0deb74f7f4e9241cabc21dc18b9ba9d1e6d311fe099edbfd52fc8692c811"
busy() { local n="${1:-$(( $(nproc) * 2 ))}"; for _ in $(seq "$n"); do yes > /dev/null & BUSY+=("$!"); done; echo "LAB $PART busy: $n processes beside the tests on $(nproc) cores"; }
calm() { [ "${#BUSY[@]}" -gt 0 ] && kill "${BUSY[@]}" 2> /dev/null; BUSY=(); wait 2> /dev/null; }
trap calm EXIT
# repeats <expected red|green> <times> <words> <command...>: runs it, and says how many runs went as expected.
repeats() {
  local want="$1" times="$2" words="$3" hit=0 n; shift 3; local from=$SECONDS
  for n in $(seq "$times"); do
    if "$@" > "/tmp/run.log" 2>&1; then got=green; else got=red; fi
    if grep -qE "No test files found|No test found in suite|Tests +[0-9]+ skipped \(" /tmp/run.log; then got="nothing ran"; fi
    if [ "$got" = "$want" ]; then hit=$((hit + 1)); else echo "--- $words: run $n was $got"; tail -60 /tmp/run.log; fi
    [ "$n" = 1 ] && [ "$want" = red ] && { echo "--- $words: the first red"; grep -aE "AssertionError|Error:|expected|FAIL|❯ src" /tmp/run.log | head -12; }
    [ "$n" = 1 ] && [ "$want" = green ] && grep -aE "Tests |Test Files |passed" /tmp/run.log | head -3
  done
  echo "LAB $PART $words: $hit of $times $want ($((SECONDS - from)) s)"
  [ "$hit" = "$times" ] || BAD=1
}
api() { pnpm --filter @omnitwin/api exec vitest run --no-file-parallelism "$@"; }
web() { pnpm --filter @omnitwin/web exec vitest run "$@"; }

case "$PART" in
  emails)
    docker run -d --init --name lab-postgres -e POSTGRES_PASSWORD=postgres -e POSTGRES_DB=venviewer_route_atomicity_test -p 127.0.0.1:55476:5432 "$IMAGE" > /dev/null
    for _ in $(seq 60); do docker exec lab-postgres pg_isready -U postgres -d venviewer_route_atomicity_test > /dev/null 2>&1 && break; sleep 1; done; sleep 2
    export VENVIEWER_ROUTE_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:55476/venviewer_route_atomicity_test
    SUITE=src/__tests__/enquiries-acknowledgement-postgres.test.ts
    repeats green 1 "the API's typecheck" pnpm --filter @omnitwin/api typecheck
    repeats green 1 "lint of the four files" pnpm --filter @omnitwin/api exec eslint src/db/connection-wait.ts src/__tests__/db-connection-wait.test.ts "$SUITE" src/__tests__/helpers/nothing-left-running.ts
    node .checks-lab/plant.mjs emails-no-wait
    repeats red 5 "without the wait, an email lands among the next case's rows" api "$SUITE" -t "waits for an email of one case before the next"
    node .checks-lab/plant.mjs emails-back
    git diff --quiet -- packages/api || { echo "LAB emails the planted fault was not taken out"; BAD=1; }
    repeats green 3 "the two files, quiet" api "$SUITE" src/__tests__/db-connection-wait.test.ts
    busy; repeats green 25 "the two files, busy" api "$SUITE" src/__tests__/db-connection-wait.test.ts; calm ;;
  pages)
    node .checks-lab/plant.mjs day-board
    DAY=src/pages/hallkeeper/__tests__; CASE="keeps a supplier marked gone from the building's list"
    repeats red 5 "Day Board: the stand-in as it was before #723, a read held out at the tap" web "$DAY/DayBoardPage.lab-before.test.tsx" -t "$CASE"
    repeats green 5 "Day Board: the stand-in as it is, the same read held" web "$DAY/DayBoardPage.lab-today.test.tsx" -t "$CASE"
    busy
    repeats green 4 "Day Board: the case as committed, 25 times over, busy" web "$DAY/DayBoardPage.lab-many.test.tsx" -t "$CASE"
    repeats green 4 "Diary: the two drawer cases of #696, 25 times over, busy" web src/pages/diary/__tests__/DiaryBoardPage.lab-many.test.tsx -t "holds a booking saved from the drawer"
    calm ;;
  foundry)
    node .checks-lab/plant.mjs foundry
    F=tools/reconstruction-foundry/src/__tests__; CASE="sends only strict evidence and a dedicated transferable byte buffer to the helper"
    foundry() { pnpm --filter @omnitwin/reconstruction-foundry-cli exec vitest run "$@"; }
    repeats red 3 "a signature that holds url, the check as it was before #715" foundry src/__tests__/local-offline-normalization-preview.lab-before.test.ts -t "$CASE"
    repeats green 3 "an ordinary signature, the check as it was: the word alone is the cause" foundry src/__tests__/local-offline-normalization-preview.lab-control.test.ts -t "$CASE"
    repeats green 3 "the same signature, the check as it is" foundry src/__tests__/local-offline-normalization-preview.lab-today.test.ts -t "$CASE"
    ls "$F"/*.lab-*.ts; busy; repeats green 20 "the case as committed, busy" foundry src/__tests__/local-offline-normalization-preview.test.ts -t "$CASE"; calm ;;
  camera)
    timeout 240 pnpm --filter @omnitwin/web exec playwright install --with-deps chromium > /tmp/install.log 2>&1 || pnpm --filter @omnitwin/web exec playwright install chromium
    export E2E_WARM_UP=1; busy 2
    xvfb-run --auto-servernum pnpm --filter @omnitwin/web exec playwright test e2e/editor.spec.ts -g "right-clicking the planner creates a camera POV reference" --retries=0 --repeat-each=15 --update-snapshots=none 2>&1 | tee /tmp/camera.log | tail -40
    P=$(grep -aoE "[0-9]+ passed" /tmp/camera.log | tail -1); X=$(grep -aoE "[0-9]+ failed" /tmp/camera.log | tail -1)
    echo "LAB camera the right-click case, busy, no second tries: ${P:-0 passed}, ${X:-0 failed} of 15"; [ "$P" = "15 passed" ] || BAD=1; calm ;;
  database)
    # A process whose parent has gone ends with code 2 inside the container, as a health probe stopped halfway does.
    for init in "" "--init"; do
      for n in 1 2 3 4 5; do
        docker run -d $init --name lab-postgres -e POSTGRES_PASSWORD=postgres "$IMAGE" > /dev/null
        for _ in $(seq 60); do docker logs lab-postgres 2>&1 | grep -q "PostgreSQL init process complete" && docker exec lab-postgres pg_isready -U postgres > /dev/null 2>&1 && break; sleep 1; done; sleep 2
        docker exec -d lab-postgres sh -c '(sleep 2; exit 2) & exit 0'; sleep 5
        R=$(docker logs lab-postgres 2>&1 | grep -c "terminating any other active server processes" || true); docker logs lab-postgres 2>&1 | grep -aE "exited with exit code|reinitializ" | head -2
        echo "LAB database ${init:-no --init} run $n: PostgreSQL restarted itself $R times"
        if [ -z "$init" ]; then [ "$R" -ge 1 ] || BAD=1; else [ "$R" = 0 ] || BAD=1; fi
        docker rm -f lab-postgres > /dev/null
      done
    done
    repeats green 1 "every workflow's PostgreSQL has --init" node --test .github/scripts/database-services.test.mjs
    node .checks-lab/plant.mjs journeys-no-init
    repeats red 1 "the check, with --init taken out of the journeys" node --test .github/scripts/database-services.test.mjs ;;
  *) echo "no such part"; exit 2 ;;
esac
echo "LAB $PART $([ "$BAD" = 0 ] && echo "ALL AS EXPECTED" || echo "NOT AS EXPECTED")"
cd "$ROOT"; exit "$BAD"
