#!/usr/bin/env bash
# The web tests of this branch: with the fixes, twenty times on a busy machine, with a translation that comes too early for any browser, and
# with the product's files as master has them. Everything they say is sealed; what they counted is not, and a red one with the fixes is a red job.
set -uo pipefail
base=$(git merge-base HEAD origin/master); echo "master as this branch knows it: $base"
mkdir -p out; bad=0
pnpm --filter @omnitwin/types build > out/build.txt 2>&1; echo "types build: exit $?"
page=src/lib/__tests__/translated-page.test.tsx
web() {
  (cd packages/web && pnpm exec vitest run "${@:2}" --reporter=verbose) > "out/web-$1.txt" 2>&1; local e=$?; echo "$1: exit $e"
  grep -hE "Tests  |Test Files " "out/web-$1.txt" | sed -E 's/\x1b\[[0-9;]*m//g'; return $e
}
web with "$page" src/lib/guest-list/__tests__/export.test.ts src/pages/diary/lib/__tests__/board-time.test.ts || bad=1
for _ in $(seq "$(nproc)"); do (while :; do :; done) & done
again=0; for n in $(seq 20); do web "busy-$n" "$page" > /dev/null && again=$((again + 1)); done; echo "on a busy machine: $again of 20 whole"; [ "$again" -eq 20 ] || bad=1
kill $(jobs -p) 2>/dev/null
cp "packages/web/$page" out/kept.tsx
sed -i '/^async function natively(/{n;d}' "packages/web/$page"; git diff --stat -- "packages/web/$page" | cat
web too-early "$page" && { echo 'a translation that comes too early went unnoticed'; bad=1; }
cp out/kept.tsx "packages/web/$page"
(cd packages/web && pnpm exec tsc --noEmit && pnpm exec tsc -p e2e --noEmit) > out/types.txt 2>&1; e=$?; echo "web types: exit $e"; [ $e -eq 0 ] || bad=1
(cd packages/web && node --max-old-space-size=6144 ./node_modules/eslint/bin/eslint.js src/test src/lib src/main.tsx src/pages/diary/lib e2e/fuzz e2e/day-board.spec.ts e2e/support e2e/public-config-flow.spec.ts e2e/editor-mobile-shell.spec.ts e2e/planner-work-survives.spec.ts) > out/lint.txt 2>&1; e=$?; echo "web lint: exit $e"; [ $e -eq 0 ] || bad=1
(cd packages/web && node ../../.github/fuzz-lab/plants.mjs) || bad=1
for file in $(git diff --name-only --diff-filter=M "$base" HEAD -- packages/web/src/lib/guest-list packages/web/src/pages/diary | grep -v __tests__); do
  git show "$base:$file" > "$file.was" && [ -s "$file.was" ] || { echo "no older $file"; exit 1; }
  mv "$file.was" "$file"; echo "as it was: $file"
done
echo 'export function keepGoingWhenTranslated(): void { return; }' > packages/web/src/lib/translated-page.ts
web without "$page" src/lib/guest-list/__tests__/export.test.ts src/pages/diary/lib/__tests__/board-time.test.ts
bash .github/fuzz-lab/seal.sh suites out
exit $bad
