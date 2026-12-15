#!/usr/bin/env bash
# The branch merged with the default branch: the web tests that walk the source tree, and the shared types package.
set -u
. .audit-lab/lib.sh
FILES=$(git grep -l -E "readdirSync|readdir\(|import\.meta\.glob|globSync|fast-glob|walkSync|listFiles" HEAD -- packages/web/src \
  | grep -E "\.test\.tsx?$" | sed 's|^HEAD:packages/web/||' | tr '\n' ' ')
lab_note "web tests that walk the source tree: $(printf '%s' "$FILES" | wc -w) files"
lab_step web-source-walkers - packages/web npx vitest run $FILES
lab_step types-package - . pnpm --filter @omnitwin/types test
