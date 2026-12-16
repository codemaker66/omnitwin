#!/usr/bin/env bash
# The site a visitor gets, byte for byte: the production build of the change, twice (it must repeat itself), of the
# change with the panel's five sources as before (the eleven pure removals alone), and of the default branch.
set -u
. .audit-lab/lib.sh
lab_note "builds: each must exit 0"
lab_step build-change-first - . bash .audit-lab/dist-build.sh change-first head keep
lab_step built-site-checks - packages/web env REQUIRE_WEB_DIST=1 npx vitest run src/__tests__/twin-chunk-budget.test.ts src/__tests__/public-copy-sweep.test.ts src/__tests__/hud-chunk-isolation.test.ts
lab_step build-change-again - . bash .audit-lab/dist-build.sh change-again head
lab_step build-before-panel - . bash .audit-lab/dist-build.sh before-panel before-panel
lab_step build-default-branch - . bash .audit-lab/dist-build.sh default-branch default-branch
lab_note "comparisons: the first two must exit 0 (identical); the third exits 1 and its log says what the panel change altered"
lab_step same-tree-built-twice - . node .audit-lab/dist-compare.mjs change-first change-again
lab_step retired-files-change-no-byte - . node .audit-lab/dist-compare.mjs default-branch before-panel
lab_step what-the-panel-change-alters - . node .audit-lab/dist-compare.mjs before-panel change-first
lab_note "planted: one word changed on a screen; the comparison must exit 1 and name the changed file"
lab_step one-word-changed-is-seen a-word-on-screen-changed . bash -c 'bash .audit-lab/dist-build.sh word-changed head && node .audit-lab/dist-compare.mjs change-first word-changed'
