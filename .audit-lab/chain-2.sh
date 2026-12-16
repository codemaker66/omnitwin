#!/usr/bin/env bash
# eslint on every web file the change touches, the web package's lint whole, and the web tests that walk the
# source tree. Every step exits 0.
set -u
. .audit-lab/lib.sh
BASE=e2ff4b4a68cc3e7fe152ffec45f3ed8a40b5d942
CHANGED=""
if git fetch --quiet --depth=1 origin "$BASE"; then
  CHANGED=$(git diff --name-only FETCH_HEAD HEAD -- packages/web | grep -E '\.(ts|tsx)$' | sed 's|^packages/web/||' | tr '\n' ' ')
fi
lab_note "web files the change touches: $(echo $CHANGED | wc -w)"
if [ -n "$CHANGED" ]; then
  lab_step web-eslint-changed - packages/web node --max-old-space-size=6144 ./node_modules/eslint/bin/eslint.js $CHANGED
else
  lab_note "the changed files could not be listed against ${BASE:0:9}: eslint did not run"
fi
lab_step web-lint-whole - . pnpm --filter @omnitwin/web lint
WALK='readdirSync|readdir\(|import\.meta\.glob|globSync|fast-glob|walkSync|listFiles'
WEB_WALKERS=$(git grep -l -E "$WALK" -- 'packages/web/src' | grep -E '\.test\.tsx?$' | sed 's|^packages/web/||' | tr '\n' ' ')
lab_note "web tests that walk the source: $(echo $WEB_WALKERS | wc -w) files"
if [ -n "$WEB_WALKERS" ]; then lab_step web-source-walkers - packages/web npx vitest run $WEB_WALKERS; else lab_note "no web test walks the source"; fi
