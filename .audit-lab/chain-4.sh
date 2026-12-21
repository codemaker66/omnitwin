#!/usr/bin/env bash
# The setup sheet's link back, chain 4: the new cases on the default branch's page, then each rule taken out alone.
# On the default branch's page the three cases that look for the link fail, and the five that look for no link pass,
# as they should (no link was ever offered there). Each rule taken out alone must fail the case named for it.
set -u
. .audit-lab/lib.sh
MASTER=780be7e16c1148ef5dcd233080673c3c5f7fa0b4
PAGE=packages/web/src/pages/HallkeeperPage.tsx
CASES=src/pages/__tests__/HallkeeperPage.scope-moved.test.tsx
LINKS="links from its alert to the sheet of the event its checks counted on"
OPENS="opens the sheet of that event, showing its checks"
LAST="links to the event it counted on last, not to one it counted on before"
FROMNONE="offers no link when the sheet's checks counted on no event before the move"
TOEVENT="offers no link when the sheet goes to the event it was opened for"
CANCELLED="offers no link when the event it counted on is cancelled"
LEFT="offers no link when the event it counted on left the layout's events"
SILENT="offers no link when the server cannot say whether"

lab_note "the default branch's page (${MASTER:0:9}) with the new cases: the three that look for the link must fail at the wait for the link"
lab_old "$MASTER" "$PAGE"
lab_step master-link-offered - packages/web npx vitest run --reporter=verbose "$CASES" -t "$LINKS"
lab_old "$MASTER" "$PAGE"
lab_step master-link-followed - packages/web npx vitest run --reporter=verbose "$CASES" -t "$OPENS"
lab_old "$MASTER" "$PAGE"
lab_step master-link-names-the-last-event - packages/web npx vitest run --reporter=verbose "$CASES" -t "$LAST"

lab_note "the default branch's page with the cases that look for no link: these pass there, as they should"
lab_old "$MASTER" "$PAGE"
lab_step master-no-link-from-no-event - packages/web npx vitest run --reporter=verbose "$CASES" -t "$FROMNONE"
lab_old "$MASTER" "$PAGE"
lab_step master-no-link-to-an-event - packages/web npx vitest run --reporter=verbose "$CASES" -t "$TOEVENT"
lab_old "$MASTER" "$PAGE"
lab_step master-no-link-event-cancelled - packages/web npx vitest run --reporter=verbose "$CASES" -t "$CANCELLED"
lab_old "$MASTER" "$PAGE"
lab_step master-no-link-event-left-the-layout - packages/web npx vitest run --reporter=verbose "$CASES" -t "$LEFT"
lab_old "$MASTER" "$PAGE"
lab_step master-no-link-server-silent - packages/web npx vitest run --reporter=verbose "$CASES" -t "$SILENT"

lab_note "each rule taken out alone: each step must fail, at the case named"
lab_step fault-alert-carries-no-link alert-carries-no-link packages/web npx vitest run --reporter=verbose "$CASES" -t "$LINKS"
lab_step fault-link-leaves-out-the-event link-leaves-out-the-event packages/web npx vitest run --reporter=verbose "$CASES" -t "$LINKS"
lab_step fault-link-has-no-plain-name link-has-no-plain-name packages/web npx vitest run --reporter=verbose "$CASES" -t "$LINKS"
lab_step fault-alert-no-longer-a-live-region alert-no-longer-a-live-region packages/web npx vitest run --reporter=verbose "$CASES" -t "$LINKS"
lab_step fault-link-leads-to-an-earlier-event link-leads-to-an-earlier-event packages/web npx vitest run --reporter=verbose "$CASES" -t "$LAST"
lab_step fault-link-offered-on-a-move-from-no-event link-offered-on-a-move-from-no-event packages/web npx vitest run --reporter=verbose "$CASES" -t "$FROMNONE"
lab_step fault-link-offered-on-a-move-to-an-event link-offered-on-a-move-to-an-event packages/web npx vitest run --reporter=verbose "$CASES" -t "$TOEVENT"
lab_step fault-link-offered-whatever-the-server-says link-offered-whatever-the-server-says packages/web npx vitest run --reporter=verbose "$CASES" -t "$CANCELLED"
lab_step fault-link-offered-whatever-the-server-says-left link-offered-whatever-the-server-says packages/web npx vitest run --reporter=verbose "$CASES" -t "$LEFT"
lab_step fault-link-offered-when-the-server-cannot-answer link-offered-when-the-server-cannot-answer packages/web npx vitest run --reporter=verbose "$CASES" -t "$SILENT"
