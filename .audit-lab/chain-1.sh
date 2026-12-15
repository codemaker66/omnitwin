#!/usr/bin/env bash
# A save stored while its answer was lost: the named cases, the rules and the generated sessions of three kinds, on
# this head, on the earlier head's sources and on the default branch's; what remains, measured; the earlier head's
# generated session 493 of two planners told in plain words, on that head's files and on this head's; and six
# hundred generated sessions of each kind on this head and on the default branch's.
set -u
. .audit-lab/lib.sh
MASTER=27c17a0b291e02cb71f9b199e312bbb680500f93
EARLIER=0a2b3b51fd0a23f22c696c7ab74fa8b3c4df9c5a
ON_MASTER="packages/web/src/stores/editor-store.ts packages/web/src/lib/saved-layout-content.ts"
EARLIER_SOURCES="packages/web/src/stores/editor-store.ts packages/web/src/lib/unheard-save.ts packages/web/src/lib/saved-layout-content.ts"
NAMED=src/lib/layout-live/__tests__/live-unheard-save.test.ts
SESSIONS=src/lib/layout-live/__tests__/live-unheard-save-sessions.test.ts
RULES=src/lib/__tests__/unheard-save.test.ts
REPLAY=src/lib/layout-live/__tests__/zz-lab-replay-session-493.test.ts
lab_note "this head"
lab_step named-cases - packages/web npx vitest run --reporter=verbose "$NAMED"
lab_step rules-of-an-unanswered-save - packages/web npx vitest run --reporter=verbose "$RULES"
lab_step generated-sessions - packages/web npx vitest run --reporter=verbose "$SESSIONS"
lab_probe remaining-cases.test.ts packages/web/src/lib/layout-live/__tests__/zz-lab-remaining-cases.test.ts
lab_step what-remains - packages/web npx vitest run --reporter=verbose src/lib/layout-live/__tests__/zz-lab-remaining-cases.test.ts
lab_note "the earlier head's session 493 of two planners, told: on that head's files (it must double a piece at 101), then on this head's"
lab_old "$EARLIER" $EARLIER_SOURCES packages/web/src/lib/layout-live/__tests__/stand-in-layout.ts
lab_probe replay-session-493.test.ts "packages/web/$REPLAY"
lab_step session-493-on-the-earlier-head - packages/web env LAB_REPLAY=earlier-head npx vitest run --reporter=verbose "$REPLAY"
lab_probe replay-session-493.test.ts "packages/web/$REPLAY"
lab_step session-493-on-this-head - packages/web env LAB_REPLAY=this-head npx vitest run --reporter=verbose "$REPLAY"
lab_note "the earlier head's sources under this head's cases"
lab_old "$EARLIER" $EARLIER_SOURCES
lab_step named-cases-on-the-earlier-head - packages/web npx vitest run --reporter=verbose "$NAMED"
lab_old "$EARLIER" $EARLIER_SOURCES
lab_step generated-sessions-on-the-earlier-head - packages/web npx vitest run --reporter=verbose "$SESSIONS"
lab_note "the default branch's store under this head's cases"
lab_old "$MASTER" $ON_MASTER
lab_step named-cases-on-the-default-branch - packages/web npx vitest run --reporter=verbose "$NAMED"
lab_old "$MASTER" $ON_MASTER
lab_step generated-sessions-on-the-default-branch - packages/web npx vitest run --reporter=verbose "$SESSIONS"
lab_note "six hundred sessions of each kind"
lab_step many-sessions ten-times-the-generated-sessions packages/web npx vitest run --reporter=verbose "$SESSIONS"
lab_old "$MASTER" $ON_MASTER
lab_step many-sessions-on-the-default-branch ten-times-the-generated-sessions packages/web npx vitest run --reporter=verbose "$SESSIONS"
