#!/usr/bin/env bash
# Six thousand generated sessions of one person's tabs (the summary tells how often a question splits the work, how
# often copies from two versions come back together, and how often a row a tab took away is held as changed since,
# each with its first seeds); the web typecheck, the web lint whole, the tooling tests and the web tests that walk the
# source tree.
set -u
. .audit-lab/lib.sh
lab_step tabs-wide - packages/web env LAB_VARIANT=tabs-wide-last LAB_SESSIONS=3000 timeout 2000 npx vitest run src/lib/layout-live/__tests__/kept-copies-sessions.test.ts
lab_note "the held sessions with the forgetting of a person's own stored removal planted: the step must fail"
lab_step held-sessions-own-removal-forgotten an-own-removal-forgotten-when-a-copy-is-taken-in packages/web env LAB_VARIANT=own-removal-forgotten LAB_SESSIONS=1 LAB_HELD_SESSIONS=2000 timeout 1200 npx vitest run src/lib/layout-live/__tests__/piece-identity-sessions.test.ts -t "holding a table"
lab_step web-typecheck - . pnpm --filter @omnitwin/web typecheck
lab_step web-lint-whole - . pnpm --filter @omnitwin/web lint
lab_step tooling-tests - . node --test .github/scripts/*.test.mjs
WALK='readdirSync|readdir\(|import\.meta\.glob|globSync|fast-glob|walkSync|listFiles'
WEB_WALKERS=$(git grep -l -E "$WALK" -- 'packages/web/src' | grep -E '\.test\.tsx?$' | sed 's|^packages/web/||' | tr '\n' ' ')
if [ -n "$WEB_WALKERS" ]; then lab_step web-source-walkers - packages/web npx vitest run $WEB_WALKERS; else lab_note "no web test walks the source"; fi
