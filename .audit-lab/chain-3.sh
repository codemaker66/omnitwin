#!/usr/bin/env bash
# A deal moved to another stage, the second push, chain 3: the Pipeline desk's cases, the move bridge's cases and the
# pages that hold the desk, alone and in another order; the new cases three times more; each rule taken out alone,
# failing the case named for it; and the new cases with the desk's three changed files as at the head pushed before,
# each failing at its own expectation.
# Clean means: the first three steps exit 0 and every step after them exits 1, with one test failed.
set -u
. .audit-lab/lib.sh
PUSHED=78585230bd1d598f640667fd460cfd69d25fe394
PIPE=src/components/dashboard/__tests__/PipelineDesk.test.tsx
BRIDGE=src/api/__tests__/crm-move-as-seen.test.ts
ASYNC=src/components/dashboard/__tests__/DashboardAsyncAccessibility.test.tsx
PAGES=src/pages/__tests__
D=packages/web/src/components/dashboard
# The cases this push adds or changes.
CLOSE_NEGOTIATION="when the refused deal now stands at Negotiation, and closes it"
CLOSE_WON="when the refused deal now stands at Won and a platform administrator"
OVERTAKEN="keeps the closing form when the deal moves on as the press lands"
STILL_OUT="waits for the answer of a closing that is out"
REREAD_REASON="keeps a closing form holding a reason typed"
REREAD_VENUE="keeps a closing form holding only the venue they chose"
GONE_REREAD="to close a deal lost when a re-read finds it won, and offers"
GONE_PRESS="to close a deal lost when the press finds it won"
GONE_AFTER="to close a deal lost when a re-read finds it won after a refusal kept the form"
KEEP_OPEN="takes the refusal away with the form when Keep it open"
EDITOR_WORDS="beside an open editor with words typed when a move is refused"
EDITOR_NOTHING="beside an open editor with nothing typed when a move is refused"
EDITOR_DATE="beside an open editor with only its date changed when a move is refused"
EDITOR_CLOSING="beside the open editor when closing is refused"
IN_FLIGHT="keeps words typed in the editor while a move was out"
BEHIND="refuses a move first when a quiet re-read brought"
OWN_MOVE="says the next step that was typed and not saved"
DRAFT_REFUSED="says the proposal draft is made and the deal was not moved when drafting one meets"
ONE_DRAFT_REFUSED="is pressed again once a colleague's step refused the move"
ONE_DRAFT_FAILED="is pressed again once the move failed"
EARLIER_READ="offers the move alone after a refused draft though a re-read begun before"
AWAY_DRAFT="says drafting a proposal refused after the person moved to another deal"
NEW="$CLOSE_NEGOTIATION|$CLOSE_WON|$OVERTAKEN|$STILL_OUT|$REREAD_REASON|$REREAD_VENUE|$GONE_REREAD|$GONE_PRESS|$GONE_AFTER|$KEEP_OPEN"
NEW="$NEW|$EDITOR_WORDS|$EDITOR_NOTHING|$EDITOR_DATE|$EDITOR_CLOSING|$IN_FLIGHT|$BEHIND|$OWN_MOVE"
NEW="$NEW|$DRAFT_REFUSED|$ONE_DRAFT_REFUSED|$ONE_DRAFT_FAILED|$EARLIER_READ|$AWAY_DRAFT"
# The first push's cases, which this one leaves as they were.
STEP_REFUSED="refuses a step on, says so, shows the colleague's step and date"
CLOSING_REFUSED="keeps the reason and who won that were typed when closing is refused"
AWAY_STEP="says a step on refused after the person moved to another deal"
AWAY_CLOSING="says closing a deal refused after the person moved to another deal"
OLDER_API="moves the deal when an API from before refuses what a move says it saw"
SENT_TWICE="is sent with what was seen of the step and its date, and once more without it"
SENT_ONCE="is not sent again for any other refusal"

desk_fault() { # <fault> <the case that must fail> [a word for the step, when a fault has two]
  lab_step "fault-$1${3:+-$3}" "$1" packages/web npx vitest run --reporter=verbose "$PIPE" -t "$2"
}
as_pushed() { # <step> <the case that must fail>
  lab_old "$PUSHED" "$D/PipelineDesk.tsx" "$D/pipeline/DealPanel.tsx" "$D/changed-elsewhere.ts"
  lab_step "pushed-$1" - packages/web npx vitest run --reporter=verbose "$PIPE" -t "$2"
}

lab_note "the change: these three steps exit 0"
lab_step desk-cases - packages/web npx vitest run --reporter=verbose "$PIPE" "$BRIDGE" "$ASYNC" "$PAGES/DashboardPage.clients-link.test.tsx" "$PAGES/DashboardPage.clients-search.test.tsx" "$PAGES/DashboardPage.venue.test.tsx"
lab_step desk-cases-shuffled - packages/web npx vitest run --reporter=verbose --sequence.shuffle --sequence.seed=9662 "$PAGES/DashboardPage.venue.test.tsx" "$ASYNC" "$BRIDGE" "$PIPE"
lab_step new-cases-three-times-more - packages/web bash -c 'for n in 1 2 3; do npx vitest run --reporter=verbose "$0" -t "$1" || exit 1; done' "$PIPE" "$NEW"

lab_note "closing a deal that has moved on, each rule taken out alone: each step must fail, at the case named"
desk_fault closing-form-goes-when-the-refused-deal-moved-on "$CLOSE_NEGOTIATION"
desk_fault refused-closing-kept-only-where-the-desk-offers-it "$CLOSE_WON"
desk_fault closing-still-out-settled-by-a-re-read "$STILL_OUT"
desk_fault re-read-puts-a-typed-closing-away "$REREAD_REASON"
desk_fault a-venue-alone-counts-as-nothing-given "$REREAD_VENUE"
desk_fault closing-offered-though-the-deal-cannot-take-it "$GONE_REREAD"
desk_fault words-given-go-unsaid "$GONE_PRESS"
desk_fault older-refusal-left-beside-the-words-put-away "$GONE_AFTER"
desk_fault overtaken-closing-said-as-not-open "$OVERTAKEN"

lab_note "the next step's editor, each rule taken out alone: each step must fail, at the case named"
desk_fault move-says-a-step-the-open-editor-hides "$BEHIND"
desk_fault refused-move-puts-nothing-beside-the-editor "$EDITOR_WORDS"
desk_fault refused-move-puts-nothing-beside-the-editor "$EDITOR_CLOSING" when-closing
desk_fault editor-still-says-what-it-was-opened-on "$EDITOR_WORDS"
desk_fault words-left-alone-stay-as-they-were "$EDITOR_NOTHING"
desk_fault date-left-alone-stays-as-it-was "$EDITOR_WORDS"
desk_fault typed-date-replaced-by-the-saved-one "$EDITOR_DATE"
desk_fault answer-weighed-against-the-editor-as-it-was-pressed "$IN_FLIGHT"
desk_fault typed-step-goes-unsaid "$OWN_MOVE"

lab_note "Keep it open, one draft, and the refused draft's words, each rule taken out alone: each step must fail, at the case named"
desk_fault refusal-stays-after-keep-it-open "$KEEP_OPEN"
desk_fault draft-not-listed-until-read-again "$ONE_DRAFT_REFUSED"
desk_fault draft-not-listed-until-read-again "$ONE_DRAFT_FAILED" when-the-move-failed
desk_fault draft-lost-under-an-earlier-re-read "$EARLIER_READ"
desk_fault failed-draft-move-puts-the-editor-away "$ONE_DRAFT_FAILED"
desk_fault draft-sentence-speaks-of-the-draft "$DRAFT_REFUSED"
desk_fault draft-notice-does-not-say-it-is-made "$AWAY_DRAFT"
desk_fault draft-notice-says-the-draft-was-changed "$AWAY_DRAFT"

lab_note "the first push's rules, each taken out alone: each step must fail, at the case named"
desk_fault move-says-nothing-of-what-it-saw "$STEP_REFUSED"
desk_fault draft-move-says-nothing-of-what-it-saw "$DRAFT_REFUSED"
desk_fault refused-move-takes-the-form-away "$CLOSING_REFUSED"
desk_fault refused-move-does-not-show-the-deal "$STEP_REFUSED"
desk_fault refused-draft-not-said "$DRAFT_REFUSED"
desk_fault refused-draft-puts-the-editor-away "$DRAFT_REFUSED"
desk_fault closing-refusal-does-not-say-words-are-kept "$CLOSING_REFUSED"
desk_fault refused-move-said-on-the-deal-now-open "$AWAY_STEP"
desk_fault refused-move-said-on-the-deal-now-open "$AWAY_CLOSING" when-closing
desk_fault refused-move-notice-not-stamped "$AWAY_STEP"
desk_fault older-api-refusal-not-bridged "$OLDER_API" on-the-desk
lab_step fault-older-api-refusal-not-bridged older-api-refusal-not-bridged packages/web npx vitest run --reporter=verbose "$BRIDGE" -t "$SENT_TWICE"
lab_step fault-any-validation-refusal-bridged any-validation-refusal-bridged packages/web npx vitest run --reporter=verbose "$BRIDGE" -t "$SENT_ONCE"

lab_note "the desk's three files as at the head pushed before (${PUSHED:0:9}) with the new cases: each must fail, at the case's own expectation"
as_pushed closing-refused-by-a-deal-in-negotiation "$CLOSE_NEGOTIATION"
as_pushed closing-refused-by-a-deal-won "$CLOSE_WON"
as_pushed closing-overtaken "$OVERTAKEN"
as_pushed closing-still-out "$STILL_OUT"
as_pushed re-read-with-a-reason-typed "$REREAD_REASON"
as_pushed re-read-with-only-a-venue "$REREAD_VENUE"
as_pushed won-found-by-a-re-read "$GONE_REREAD"
as_pushed won-found-by-the-press "$GONE_PRESS"
as_pushed won-found-after-a-refusal "$GONE_AFTER"
as_pushed keep-it-open "$KEEP_OPEN"
as_pushed editor-with-words "$EDITOR_WORDS"
as_pushed editor-with-nothing-typed "$EDITOR_NOTHING"
as_pushed editor-with-only-a-date "$EDITOR_DATE"
as_pushed editor-open-while-closing "$EDITOR_CLOSING"
as_pushed editor-typed-in-while-the-move-was-out "$IN_FLIGHT"
as_pushed editor-over-a-quiet-re-read "$BEHIND"
as_pushed typed-step-put-away-by-the-own-move "$OWN_MOVE"
as_pushed draft-refused "$DRAFT_REFUSED"
as_pushed one-draft-after-a-refusal "$ONE_DRAFT_REFUSED"
as_pushed one-draft-after-a-failure "$ONE_DRAFT_FAILED"
as_pushed draft-under-an-earlier-re-read "$EARLIER_READ"
as_pushed draft-refused-after-the-person-went "$AWAY_DRAFT"
