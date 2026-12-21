#!/usr/bin/env bash
# The web package whole: its typecheck, its lint whole (src and e2e), the web tests that walk the source tree and the
# repository's tooling tests; then the repository's own browser cases of the opening show, a finger on the room and
# the planner's arrival, the lab's own browser probe of a show file that cannot be had, and the lab's stills of the moments
# by the hall's walls worth a look. Every step exits 0.
set -u
. .audit-lab/lib.sh
S=packages/web/src
lab_step web-typecheck - . pnpm --filter @omnitwin/web typecheck
lab_step web-lint-whole - . pnpm --filter @omnitwin/web lint
WALK='readdirSync|readdir\(|import\.meta\.glob|globSync|fast-glob|walkSync|listFiles'
WEB_WALKERS=$(git grep -l -E "$WALK" -- 'packages/web/src' | grep -E '\.test\.tsx?$' | sed 's|^packages/web/||' | tr '\n' ' ')
lab_note "web tests that walk the source: $(echo $WEB_WALKERS | wc -w) files"
if [ -n "$WEB_WALKERS" ]; then lab_step web-source-walkers - packages/web npx vitest run $WEB_WALKERS; else lab_note "no web test walks the source"; fi
lab_step tooling-tests - . node --test .github/scripts/*.test.mjs
lab_note "the browser cases of the opening show, of a finger on the room, of the planner's arrival and its chrome: every step exits 0"
export PWTEST_SHARD_WEIGHTS="117:20:37:67:31:49:97:27"
lab_step browser-setup - . bash .audit-lab/browser-setup.sh
lab_step browser-show-and-touch - . bash .audit-lab/browser-run.sh show-and-touch e2e/grand-assembly.spec.ts e2e/planner-touch-arbiter.spec.ts e2e/planner-arrival-curtain.spec.ts e2e/planner-chrome-v2-clear.spec.ts
while IFS= read -r line; do lab_note "$line"; done < <(head -n 14 "$LAB_OUT/browser/show-and-touch/outcomes.txt" | cut -c1-330)
lab_note "the lab's browser probe: the real planner in the Grand Hall with every request for the show's file aborted; the hall stands furnished, with no failure card and no Skip, and Present does what it does without the show; notes/show-file-fails.json and .png say what a person sees"
lab_probe show-file-fails.spec.ts packages/web/e2e/zz-lab-show-file-fails.spec.ts
lab_step browser-show-file-fails - . bash .audit-lab/browser-run.sh show-file-fails e2e/zz-lab-show-file-fails.spec.ts
while IFS= read -r line; do lab_note "$line"; done < <(head -n 6 "$LAB_OUT/browser/show-file-fails/outcomes.txt" | cut -c1-330)
lab_note "pictures for the owner's eye, not a check: the lab's unit probe finds the moments (the last trestle of a buffet line by the window wall as it comes down beside its standing neighbour; the projector screen let out of the limit at its sharpest change of speed; the projector screen and the mic stand where a corner of their boxes goes deepest into a wall in the show as it plays today), its log gives each place and moment, and notes/wall-frames/frames.json; the browser probe draws four of them in the real planner with the catalogue's own models, from the show's own camera and from close by, the one most worth a look first, and stops drawing after seven minutes: notes/wall-stills/*.png, with notes/wall-stills/stills.json, which names what was not drawn"
lab_probe wall-frames.test.ts $S/floor/assembly/__tests__/zz-lab-wall-frames.test.ts
lab_step wall-frames - packages/web env LAB_OUT="$LAB_OUT" npx vitest run src/floor/assembly/__tests__/zz-lab-wall-frames.test.ts
lab_probe wall-stills.spec.ts packages/web/e2e/zz-lab-wall-stills.spec.ts
lab_step browser-wall-stills - . bash .audit-lab/browser-run.sh wall-stills e2e/zz-lab-wall-stills.spec.ts --retries=0
while IFS= read -r line; do lab_note "$line"; done < <(head -n 6 "$LAB_OUT/browser/wall-stills/outcomes.txt" | cut -c1-330)
