#!/usr/bin/env bash
# The When ribbon, its questions on a line at the ribbon's free edge and its foot one row: chain 2, the whole cockpit
# folder, the web typecheck, the web package's own lint command, the API typecheck, the tooling tests, the
# repository's own check of added lines before a push (every one exits 0), the foot's style rules with two faults, and
# this push's new cases on the ribbon as pushed before it.
set -u
. .audit-lab/lib.sh
MASTER=a9e57be6ab295bfd9f9839c73ae9ea6850c752dc
lab_step cockpit-folder - packages/web timeout -k 15 1500 npx vitest run src/components/editor/cockpit
D=src/components/editor/cockpit/__tests__
CASES=$D/WhenRibbon.test.tsx
STYLE=$D/when-ribbon-foot-style.test.ts
COPY=$D/when-ribbon-copy.test.ts
BEFORE=d29a82bf3cd6ec9003556b0547203652708e8009
SRC=packages/web/src/components/editor/cockpit
# The foot's style rules and the ribbon's words: exits 0.
lab_step foot-style-and-copy - packages/web npx vitest run $STYLE $COPY
# Each exits 1: the style rules read without the working line's floor (1 failed, 3 passed), and as the head before
# this push's foot had them (3 failed, 1 passed).
lab_step fault-style-without-the-working-line-floor working-line-without-a-floor packages/web npx vitest run $STYLE
lab_step fault-style-as-the-head-before legend-gives-way-with-the-price packages/web npx vitest run $STYLE
# This push's new cases on the ribbon as pushed before it (its source and words taken as d29a82bf3 has them): exits 1.
lab_old $BEFORE $SRC/WhenRibbon.tsx $SRC/when-ribbon-copy.ts
lab_step before-keys-and-words - packages/web npx vitest run $CASES $COPY $D/WhenRibbon.client.test.tsx -t "bar.s question takes them|hands them to|one line says what is missing|said aloud with both its choices|leaves the planner its keys|question about a proposal takes them"
lab_step web-typecheck - . pnpm --filter @omnitwin/web typecheck
lab_step web-lint-whole - . pnpm --filter @omnitwin/web lint
lab_step api-typecheck - . pnpm --filter @omnitwin/api typecheck
lab_step tooling-tests - . node --test .github/scripts/*.test.mjs
# "No added line names a folder on someone's own computer.", against the default branch as it is now.
lab_step added-lines-before-push - . bash .audit-lab/before-push.sh $MASTER
