#!/usr/bin/env bash
# One fault planted for each rule (every one of those steps must fail, on the case named for it); then the
# web package whole: its typecheck, its lint, the web tests that walk the source tree and the tooling tests
# (every one of those steps exits 0).
set -u
. .audit-lab/lib.sh
M=src/components/__tests__/MarkupPersistence.test.tsx
G=src/components/__tests__/CameraRig.glide-takeover.test.tsx
C=src/components/__tests__/CameraReferenceComposer.test.tsx

lab_note "one fault planted for each rule: every step must fail"
lab_step read-unguarded-fault markup-read-unguarded packages/web npx vitest run $M -t "site data is blocked|reading the storage is refused"
lab_step write-unguarded-fault markup-write-unguarded packages/web npx vitest run $M -t "storage is full"
lab_step written-over-fault unreadable-drawing-written-over packages/web npx vitest run $M -t "never writes over"
lab_step rendered-strokes-fault markup-writes-the-rendered-strokes packages/web npx vitest run $M -t "its own"
lab_step exit-not-followed-fault exit-pov-not-followed packages/web npx vitest run $G -t "Exit POV on the command deck, once arrived|deleting the viewpoint"
lab_step flight-left-running-fault leaving-keeps-the-flight-running packages/web npx vitest run $G -t "during the flight in"
lab_step preview-never-followed-fault suspended-rig-never-follows packages/web npx vitest run $G -t "while a preview holds the camera"
lab_step plain-view-cancelled-fault new-glide-from-a-viewpoint-cancelled packages/web npx vitest run $G -t "a plain view chosen while looking through"
lab_step present-orbit-fault present-from-a-viewpoint-hands-over-the-orbit packages/web npx vitest run $G -t "Present started from a viewpoint"
lab_step old-id-fault name-written-to-the-old-id packages/web npx vitest run $C -t "under the id the save gave|ties the view saved"
lab_step gone-piece-fault gone-piece-closes-the-form packages/web npx vitest run $C -t "piece has gone from the room"

lab_note "the web package whole: every step exits 0"
lab_step web-typecheck - . pnpm --filter @omnitwin/web typecheck
lab_step web-lint - . pnpm --filter @omnitwin/web lint
WALK='readdirSync|readdir\(|import\.meta\.glob|globSync|fast-glob|walkSync|listFiles'
WEB_WALKERS=$(git grep -l -E "$WALK" -- 'packages/web/src' | grep -E '\.test\.tsx?$' | sed 's|^packages/web/||' | tr '\n' ' ')
lab_note "web tests that walk the source: $(echo $WEB_WALKERS | wc -w) files"
if [ -n "$WEB_WALKERS" ]; then lab_step web-source-walkers - packages/web npx vitest run $WEB_WALKERS; else lab_note "no web test walks the source"; fi
lab_step tooling-tests - . node --test .github/scripts/*.test.mjs
