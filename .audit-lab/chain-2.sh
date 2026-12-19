#!/usr/bin/env bash
# The When ribbon, its questions on a line at the ribbon's free edge and its foot one row: chain 2, the whole cockpit
# folder, the web typecheck, the web package's own lint command, the API typecheck, the tooling tests, and the
# repository's own check of added lines before a push. Every step exits 0.
set -u
. .audit-lab/lib.sh
MASTER=a9e57be6ab295bfd9f9839c73ae9ea6850c752dc
lab_step cockpit-folder - packages/web timeout -k 15 1500 npx vitest run src/components/editor/cockpit
lab_step web-typecheck - . pnpm --filter @omnitwin/web typecheck
lab_step web-lint-whole - . pnpm --filter @omnitwin/web lint
lab_step api-typecheck - . pnpm --filter @omnitwin/api typecheck
lab_step tooling-tests - . node --test .github/scripts/*.test.mjs
# "No added line names a folder on someone's own computer.", against the default branch as it is now.
lab_step added-lines-before-push - . bash .audit-lab/before-push.sh $MASTER
