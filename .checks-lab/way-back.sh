#!/usr/bin/env bash
# Bridge checks lab: this release taken back, as a revert that goes forward takes it back. The step that calls this has
# put every file under packages as master has it, but for the two that a revert keeps as this release has them. Here the
# files the release added go too, all but the migration, and the shared types are built again as they were. Nothing but
# the three things that stay may then differ from master.
#   bash ../../.checks-lab/way-back.sh tests | gate      inside packages/api
#   bash ../../.checks-lab/way-back.sh types             the shared types built again from the files as they stand
set -eu
if [ "${GITHUB_ACTIONS:-}" != "true" ]; then echo "only on a hosted runner"; exit 1; fi
build_types() { ( cd ../types && rm -rf dist ./*.tsbuildinfo && node ./node_modules/typescript/bin/tsc --project tsconfig.build.json && ls dist/index.js ); }
if [ "$1" = types ]; then build_types; exit 0; fi
root="$(git rev-parse --show-toplevel)"
git -C "$root" diff --name-only --diff-filter=A FETCH_HEAD HEAD -- packages | grep -vxF packages/api/drizzle/0115_plan_documents.sql > "$LAB_OUT/way-back-gone.txt"
xargs -a "$LAB_OUT/way-back-gone.txt" git -C "$root" rm --quiet --force --
echo "taken away: $(wc -l < "$LAB_OUT/way-back-gone.txt") files the release added"
left="$(git -C "$root" diff --cached --name-only FETCH_HEAD -- packages)"
echo "what still differs from master:"; echo "$left"
wanted="packages/api/drizzle/0115_plan_documents.sql
packages/api/drizzle/meta/_journal.json
packages/api/src/__tests__/preview-sweep-kept-postgres.test.ts"
[ "$left" = "$wanted" ] || { echo "NOT the three things"; exit 1; }
[ -z "$(git -C "$root" diff --name-only -- packages)" ] || { echo "the files are not as they were staged"; exit 1; }
build_types
if [ "$1" = gate ]; then node ../../.checks-lab/platform-gate.mjs; exit $?; fi
mapfile -t files < ../../.checks-lab/way-back.txt
node node_modules/vitest/vitest.mjs run "${files[@]}" --maxWorkers=2 --reporter=default --reporter=json --outputFile.json="$LAB_OUT/way-back-tests.json" || true
node ../../.checks-lab/report.mjs "$LAB_OUT/way-back-tests.json" "${#files[@]}" pass
