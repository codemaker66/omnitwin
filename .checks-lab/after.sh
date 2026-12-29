#!/usr/bin/env bash
# The same app with the change, built the same way.
set -u
# What only the version before the change has stays behind when its files are put back: out with it.
git ls-files --others --exclude-standard -z -- packages/web/src packages/types/src | tr '\0' '\n' | sort > "$LAB_OUT/only-before.txt"; wc -l < "$LAB_OUT/only-before.txt"
while read -r f; do rm -f "$f"; done < "$LAB_OUT/only-before.txt"
test -z "$(git status --porcelain -- packages/web/src packages/types/src)" || { echo "the tree is not the one with the change"; git status --porcelain -- packages/web/src packages/types/src | head; exit 1; }
pnpm --filter @omnitwin/types build || exit 1
(cd packages/web && pnpm exec vite build --config e2e/vite.built.config.ts --mode development) || exit 1
rm -rf /tmp/dev-after; cp -r packages/web/node_modules/.cache/built-for-cases /tmp/dev-after
for s in before after; do mkdir -p "$LAB_OUT/sheets-$s"; find /tmp/dev-$s -name '*.css' -exec cp {} "$LAB_OUT/sheets-$s/" \; ; done; ls "$LAB_OUT/sheets-after" | wc -l
