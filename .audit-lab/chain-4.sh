#!/usr/bin/env bash
# The tests that walk the source tree (web and API), the repository's tooling tests, the counting test again with
# its cases in another order, and six planted faults on news that comes while a read is out or waiting.
set -u
. .audit-lab/lib.sh
COUNT=src/lib/layout-live/__tests__/live-client-requests.test.ts
WALK='readdirSync|readdir\(|import\.meta\.glob|globSync|fast-glob|walkSync|listFiles'
WEB_WALKERS=$(git grep -l -E "$WALK" -- 'packages/web/src' | grep -E '\.test\.tsx?$' | sed 's|^packages/web/||' | tr '\n' ' ')
API_WALKERS=$(git grep -l -E "$WALK" -- 'packages/api/src' | grep -E '\.test\.ts$' | grep -v -- '-postgres\.test\.ts$' | sed 's|^packages/api/||' | tr '\n' ' ')
lab_note "the change: every step exits 0 (web tests that walk the source: $(echo $WEB_WALKERS | wc -w) files; API: $(echo $API_WALKERS | wc -w) files)"
if [ -n "$WEB_WALKERS" ]; then lab_step web-source-walkers - packages/web npx vitest run $WEB_WALKERS; else lab_note "no web test walks the source"; fi
if [ -n "$API_WALKERS" ]; then lab_step api-source-walkers - packages/api npx vitest run $API_WALKERS; else lab_note "no API test walks the source"; fi
lab_step tooling-tests - . node --test .github/scripts/*.test.mjs
lab_step requests-in-another-order - packages/web npx vitest run --reporter=verbose --sequence.shuffle --sequence.seed=20261215 "$COUNT"
lab_note "each fault must fail the case named for it"
lab_step fault-news-during-refused-read news-during-a-refused-read-forgotten packages/web npx vitest run --reporter=verbose "$COUNT" -t "while a read that is refused was out"
lab_step fault-join-waits-behind-read a-join-waits-behind-a-read-out packages/web npx vitest run --reporter=verbose "$COUNT" -t "though an older read is still out"
lab_step fault-join-keeps-failure-count a-join-keeps-the-count-of-failures packages/web npx vitest run --reporter=verbose "$COUNT" -t "on rejoining: one failure"
lab_step fault-clock-set-back a-clock-set-back-holds-reads packages/web npx vitest run --reporter=verbose "$COUNT" -t "clock set back"
lab_step fault-unreadable-answer an-unreadable-answer-asked-for-again packages/web npx vitest run --reporter=verbose "$COUNT" -t "cannot read; the next"
lab_step fault-news-ends-no-wait news-does-not-end-a-wait packages/web npx vitest run --reporter=verbose "$COUNT" -t "35-second bad patch"
lab_step fault-reads-pile-up reads-pile-up-in-a-room-that-keeps-dropping packages/web npx vitest run --reporter=verbose "$COUNT" -t "keeps dropping over a slow link"
