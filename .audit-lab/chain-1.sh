#!/usr/bin/env bash
# How the planner sends its change history: the sender's, the store's, the hook's and the contract suites; the new and
# changed cases on the sender as the pull request had it before, and on the default branch's sender and store; then
# one planted fault for each rule, run against the case that holds it.
set -u
. .audit-lab/lib.sh
BEFORE=8c5fe16e39f43d31d483e858e249f00106e47d34
MASTER=50c6dac62d1cea72399dfdb0f87e3ea405bd2d03
SENDING=src/stores/__tests__/action-log-sync-sending.test.ts
REOPENED=src/stores/__tests__/action-log-sync-reopened.test.ts
SERVER=src/stores/__tests__/action-log-sync-server.test.ts
lab_step sending - packages/web npx vitest run "$SENDING"
lab_step reopened - packages/web npx vitest run "$REOPENED"
lab_step sender-and-store - packages/web npx vitest run "$SERVER" src/stores/__tests__/action-log-sync.test.ts src/stores/__tests__/action-log-store.test.ts
lab_step hook-and-contract - packages/web npx vitest run src/hooks/__tests__/use-change-history.test.tsx src/__tests__/action-log-contract.test.tsx src/api/__tests__/action-log-api.test.ts

lab_note "the new and changed cases on the sender as the pull request had it before: failures are expected, each where named"
for file in "$SENDING" "$REOPENED" "$SERVER"; do
  lab_old "$BEFORE" packages/web/src/stores/action-log-sync.ts
  lab_step "before-$(basename "$file" .test.ts)" - packages/web npx vitest run "$file"
done
lab_note "the same on the default branch's sender and store, which have none of this: every case is expected to fail"
lab_old "$MASTER" packages/web/src/stores/action-log-sync.ts packages/web/src/stores/action-log-store.ts
lab_step default-branch-sending - packages/web npx vitest run "$SENDING"

lab_note "planted faults: each step must fail, and its name matches one case of the suite"
caught() { lab_step "fault-$1" "$1" packages/web npx vitest run "${3:-$SENDING}" -t "$2"; }
caught at-once-beside-anything "one byte more"
caught at-once-leaves-out-the-tail "one byte more"
caught at-once-under-not-up-to "exactly half of what may go up at once"
caught at-once-up-to-a-whole-request "starts the larger upload with a tail too large"
caught going-up-until-the-answer "once they have had time to go up"
caught going-up-after-the-answer "going up no longer once it has been answered"
caught wait-of-yesterday "gives 0 bytes 25000 ms"
caught wait-without-a-ceiling "gives 2000000 bytes"
caught one-wait-for-every-size "gives up and aborts 'a small request'"
caught no-smaller-after-a-give-up "halves what one request carries"
caught smaller-without-a-floor "halves what one request carries"
caught pack-ignores-the-smaller-size "halves what one request carries"
caught identity-not-compared "once someone else's sign-in is being checked"
caught a-check-under-way-is-someone-else "when the same person signs in again"
caught an-earlier-refusal-ends-the-tries "still tries a later save's request"
caught waits-for-the-first-earlier-only "not only the first to end" "$REOPENED"
caught follow-up-of-two-logs-counts-as-one "carries both logs back" "$REOPENED"
caught follow-up-sends-what-the-cursor-passed "what a request at once has recorded since"

lab_note "the earlier rules' planted faults, against the cases that held them: each must still fail"
caught small-tail-waits-for-the-larger-upload "goes beside a larger upload once the larger entry"
caught tail-fits-by-its-first-request "takes the stated batch limit into what fits"
caught absorbed-save-dropped-when-the-upload-fails "makes that attempt at once when the upload 'gets no answer'"
caught no-try-without-a-save "after 5, 10, 20, 40, 60 and 60 seconds"
caught tries-without-end "after 5, 10, 20, 40, 60 and 60 seconds"
caught save-leaves-the-waiting-try "a save sends at once in place of the waiting try"
caught save-keeps-the-old-count "a save sends at once in place of the waiting try"
caught several-tries-waiting "keeps one try waiting for the layout"
caught rate-limit-tried-again "never after 'the rate limit'"
caught every-other-failure-tried-again "never after 'an ended session'"
caught server-failure-not-tried-again "without a save after 'a gateway"
caught waiting-try-kept-after-the-rate-limit "drops the waiting try when a later request"
caught try-outlives-its-log "when another layout opens, and leaves"
caught try-outlives-its-entries "when another request has recorded everything"
caught try-takes-what-came-after-its-save "leaves a change recorded between a failed upload and its try"
caught absorbed-attempt-takes-what-came-after-its-save "attempt when the upload before it 'lands'"
caught try-after-a-fold-sends-the-whole-log "sends nothing once a fold has taken the save"
caught absorbed-attempt-lost-to-a-fold "gives an absorbed save its attempt with its own copy"
caught layout-opened-again-goes-at-once "makes what a layout opened again records wait"
caught folded-log-does-not-wait "holds the first landing after a fold of the log"
caught entry-set-aside-is-said-twice "sets an entry refused 'by name' aside once"
caught entry-set-aside-is-sent-again "does not send again an entry another request"
caught kept-copy-crosses-people "drops what was kept for the person before"
caught absorbed-save-crosses-people "gives an absorbed save no attempt once someone else"
caught nobody-signed-in-sends-nothing "still makes the attempt with nobody signed in"
caught a-fault-reaches-the-save "throws as an entry 'is refused for good'"
caught whole-tail-measured-at-every-save "measures no more than one request"
lab_note "three of the same faults against the generated runs, which must catch them too"
lab_step generated-with-a-fold-that-does-not-wait folded-log-does-not-wait packages/web npx vitest run "$SENDING" -t "folds beside a request in the air"
lab_step generated-with-a-try-that-takes-more try-takes-what-came-after-its-save packages/web npx vitest run "$SENDING" -t "ends with every change on the server"
lab_step generated-with-an-absorbed-save-dropped absorbed-save-dropped-when-the-upload-fails packages/web npx vitest run "$SENDING" -t "closes right after a last save"
