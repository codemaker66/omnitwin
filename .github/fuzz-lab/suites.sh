#!/usr/bin/env bash
# The new tests on a real PostgreSQL, with the fixes, and then with the product's files as master has them, to see each fail for its own fault.
# Everything they say is sealed.
set -uo pipefail
base=$(git merge-base HEAD origin/master); echo "master as this branch knows it: $base"
mkdir -p out
createdb -h 127.0.0.1 -p 55477 -U postgres venviewer_ops_phase_test
run() {
  pnpm --filter @omnitwin/types build > "out/build-$1.txt" 2>&1; echo "$1: types build exit $?"
  (cd packages/api && node --input-type=module -e '
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
const list = [...readFileSync("src/scripts/run-platform-postgres-tests.ts", "utf8").split("] as const;")[0].matchAll(/^ {2}"(src\/__tests__\/[^"]+)",/gm)].map((match) => match[1]);
for (const name of process.argv.slice(1)) {
  const at = list.indexOf(`src/__tests__/${name}.test.ts`);
  if (at === -1) { console.log(`not in the gate: ${name}`); continue; }
  const run = spawnSync("pnpm", ["run", "test:platform-db", "--shard", `${at + 1}/${list.length}`], { encoding: "utf8", maxBuffer: 1 << 28 });
  process.stderr.write(`\n===== ${name}\n${run.stdout}\n${run.stderr}`);
  console.log(`${name}: exit ${run.status}`);
}' refused-input-postgres event-day-task-replay-postgres) 2> "out/platform-$1.txt"
  (cd packages/api && pnpm exec vitest run src/__tests__/ops-phase-postgres.test.ts src/__tests__/server-lets-connections-go.test.ts src/__tests__/value-refusal.test.ts src/__tests__/public-mcp.test.ts src/__tests__/event-mission-control.test.ts --reporter=verbose) > "out/unit-$1.txt" 2>&1; echo "$1: API files exit $?"
  (cd packages/web && pnpm exec vitest run src/lib/guest-list/__tests__/export.test.ts src/pages/diary/lib/__tests__/board-time.test.ts src/lib/__tests__/translated-page.test.tsx --reporter=verbose) > "out/web-$1.txt" 2>&1; echo "$1: web files exit $?"
  for f in platform unit web; do grep -aE "^ +(×|✗|FAIL) |AssertionError" "out/$f-$1.txt" | sed -E 's/\x1b\[[0-9;]*m//g' | sort | uniq -c > "out/red-$f-$1.txt"; done
  grep -hE "Tests  |Test Files " "out/platform-$1.txt" "out/unit-$1.txt" "out/web-$1.txt" | sed -E 's/\x1b\[[0-9;]*m//g'
}
run with
# What a new test imports stays, so that it loads: nothing calls what was added to sql-state.ts.
for file in $(git diff --name-only --diff-filter=M "$base" HEAD -- packages/api/src packages/types/src packages/web/src/lib/guest-list packages/web/src/pages/diary | grep -vE "__tests__|/scripts/|utils/sql-state.ts"); do
  git show "$base:$file" > "$file.was" && [ -s "$file.was" ] || { echo "no older $file"; exit 1; }
  mv "$file.was" "$file"; echo "as it was: $file"
done
echo 'export function keepGoingWhenTranslated(): void { return; }' > packages/web/src/lib/translated-page.ts
run without
bash .github/fuzz-lab/seal.sh suites out
