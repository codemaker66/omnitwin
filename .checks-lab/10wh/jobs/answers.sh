#!/usr/bin/env bash
# The same whole answers before and after, awkward names included; what each index costs a save; the project's own tests on the change; and today's code with the query compiler on and off.
source "$(dirname "$0")/../lab.sh"; source "$LAB/patchlab.sh"
timed db_up || exit 1; timed small || exit 1
timed second_tree after after.patch || exit 1; timed second_tree tied tied.patch || exit 1
AFTER="$TREES/after"; TIED="$TREES/tied"
timed fill tenx_busy 0.1 || exit 1
createdb -T tenx_busy tenx_clean; sq -1 -d tenx_busy -f "$LAB/odd.sql" || exit 1; timed variants tenx_busy || exit 1
TENX_TREE="$TIED" stack tenx_busy 3620 && TENX_TREE="$AFTER" stack tenx_busy_ix 4620 && TENX_TREE="$AFTER" stack tenx_busy_one 5620 && TENX_TREE="$AFTER" stack tenx_busy_set 6620 || exit 1
for who in admin floor sales platform; do timed node "$LAB/equal.mjs" --a=3620 --b=4620 --db=tenx_busy --who=$who --label=busy --limit=100; done
timed node "$LAB/equal.mjs" --a=3620 --b=5620 --db=tenx_busy --who=admin --label=busy-no-trigram --limit=100
for who in admin floor; do timed node "$LAB/equal.mjs" --a=3620 --b=6620 --db=tenx_busy --who=$who --label=busy-setting --limit=100; done
for who in admin platform; do timed node "$LAB/equal.mjs" --a=3620 --b=4620 --db=tenx_busy --who=$who --what=people --label=busy --limit=60; done
timed node "$LAB/equal-files.mjs" --a=3620 --b=4620 --db=tenx_busy --label=busy --limit=100
for p in 3620 4620 5620 6620; do stack_down $p; done
timed variants tenx_clean || exit 1
timed node "$LAB/writes.mjs" --databases=tenx_clean,tenx_clean_one,tenx_clean_ix --n=400
# The compiler, on and off, for today's code alone.
createdb -T tenx_clean tenx_clean_jit && sq -d tenx_clean_jit -c "ALTER DATABASE tenx_clean_jit SET jit = on"
stack tenx_clean 3620 && stack tenx_clean_jit 4620 && timed node "$LAB/clocks.mjs" --variants="off:3620:tenx_clean,on:4620:tenx_clean_jit" --what=few --rounds=3 --label=compiler
stack_down 3620; stack_down 4620
# The project's own tests that touch what changed.
timed suites_db > /dev/null
(cd "$AFTER/packages/api" && files=$(grep -rlE "client-search|client-file|people-search|clients\.js|people-records" src/__tests__ --include=*.test.ts) && echo "test files: $(wc -w <<< "$files")" && timeout 420 pnpm exec vitest run $files --reporter=dot 2>&1 | sed "s#$AFTER##g" | tail -60)
