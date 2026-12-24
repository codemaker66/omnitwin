#!/usr/bin/env bash
# suites.sh with|without: the regression tests on a real PostgreSQL, with the fixes, or with the product's files as they were
# before them (HEAD~1), to see each test fail for its own fault. Everything they say is sealed.
set -uo pipefail
mkdir -p out
if [ "$1" = without ]; then
  # sql-state.ts stays, so that the tests load: nothing calls what was added to it.
  for file in $(git diff --name-only --diff-filter=M HEAD~1 HEAD -- packages/api/src packages/types/src | grep -vE "__tests__|/scripts/|utils/sql-state.ts"); do git show "HEAD~1:$file" > "$file"; echo "as it was: $file"; done
fi
pnpm --filter @omnitwin/types build > out/build.txt 2>&1; echo "types build: exit $?"
cd packages/api
node --input-type=module -e '
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
const list = [...readFileSync("src/scripts/run-platform-postgres-tests.ts", "utf8").split("] as const;")[0].matchAll(/^ {2}"(src\/__tests__\/[^"]+)",/gm)].map((match) => match[1]);
for (const name of ["refused-input-postgres", "booking-mutations-postgres", "event-mutations-postgres", "event-day-task-replay-postgres", "people-routes-postgres", "event-architect-ops-review-postgres"]) {
  const at = list.indexOf(`src/__tests__/${name}.test.ts`);
  if (at === -1) { console.log(`not in the gate: ${name}`); continue; }
  const run = spawnSync("pnpm", ["run", "test:platform-db", "--shard", `${at + 1}/${list.length}`], { encoding: "utf8", maxBuffer: 1 << 28 });
  process.stderr.write(`\n===== ${name}\n${run.stdout}\n${run.stderr}`);
  console.log(`${name}: exit ${run.status}`);
}' 2> ../../out/platform.txt
pnpm exec vitest run src/__tests__/server-lets-connections-go.test.ts src/__tests__/value-refusal.test.ts src/__tests__/public-mcp.test.ts --reporter=verbose > ../../out/unit.txt 2>&1; echo "unit: exit $?"
cd ../..; grep -hE "Tests  |Test Files " out/platform.txt out/unit.txt | sed -E 's/\x1b\[[0-9;]*m//g'
bash .github/fuzz-lab/seal.sh "suites-$1" out
