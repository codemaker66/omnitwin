#!/usr/bin/env bash
# The Pipeline desk's loading deal and the notices' people, chain 3: the web package's typecheck and its own lint
# command whole. Then each new case on the code as the default branch has it, with only the changed source files taken
# back: the cases that must fail do (exit 1, at their own expectation), and the cases that hold a rule the old code
# already kept pass (exit 0), as a control should.
set -u
. .audit-lab/lib.sh
BASE=3216a3f3f2b994e74bbdbc2c1a51180c0a1547f7
PIPE=src/components/dashboard/__tests__/PipelineDesk.test.tsx
REV=src/components/dashboard/__tests__/ReviewsView.test.tsx
ADMIN=src/components/dashboard/__tests__/AdminPanel.test.tsx
REPLY=src/components/dashboard/__tests__/EnquiriesReplyAlarm.test.tsx
UPLOAD=src/components/shared/__tests__/ActivityFlows.test.tsx
TOASTS=src/stores/__tests__/toast-store.test.ts
SIGNOUT=src/stores/__tests__/auth-store-notices.test.ts
DESK=packages/web/src/components/dashboard/PipelineDesk.tsx
STORE=packages/web/src/stores/toast-store.ts
REVIEWS=packages/web/src/components/dashboard/ReviewsView.tsx
UPLOADER=packages/web/src/components/shared/FileUploader.tsx
REPLYFORM=packages/web/src/components/dashboard/enquiries/EnquiryReply.tsx
ADMINPANEL=packages/web/src/components/dashboard/AdminPanel.tsx

lab_note "the change: both exit 0"
lab_step web-typecheck - . pnpm --filter @omnitwin/web typecheck
lab_step web-lint-whole - . pnpm --filter @omnitwin/web lint

lab_note "the desk as the default branch has it (${BASE:0:9}): the two cases of a deal opened anew must fail, at the wait for the could-not-be-opened words"
lab_old "$BASE" "$DESK"
lab_step base-reopened-after-a-refusal - packages/web npx vitest run --reporter=verbose "$PIPE" -t "offers Try again, when the quiet read after a refusal fails"
lab_old "$BASE" "$DESK"
lab_step base-reopened-after-a-save-that-answered - packages/web npx vitest run --reporter=verbose "$PIPE" -t "offers Try again, when the quiet read after a save that answered fails"

lab_note "the desk as the default branch has it: the two cases of a deal already shown pass, as the rule they hold was kept"
lab_old "$BASE" "$DESK"
lab_step base-shown-deal-after-a-refusal - packages/web npx vitest run --reporter=verbose "$PIPE" -t "keeps showing a reopened deal that is already shown"
lab_old "$BASE" "$DESK"
lab_step base-shown-deal-after-a-change - packages/web npx vitest run --reporter=verbose "$PIPE" -t "keeps showing a deal that is already shown when the quiet read after a change that saved fails"

lab_note "the notice store as the default branch has it: the cases of a notice with no person raised while nobody is signed in must fail, at the check that nothing is kept"
lab_old "$BASE" "$STORE"
lab_step base-notice-after-sign-out - packages/web npx vitest run --reporter=verbose "$SIGNOUT" -t "drops a notice that names no person and arrives after the person signed out"
lab_old "$BASE" "$STORE"
lab_step base-notice-before-anybody-signed-in - packages/web npx vitest run --reporter=verbose "$SIGNOUT" -t "drops a notice that names no person when nobody has signed in at all"
lab_old "$BASE" "$STORE"
lab_step base-store-keeps-no-notice-for-nobody - packages/web npx vitest run --reporter=verbose "$TOASTS" -t "keeps no notice that names no person while nobody is signed in"

lab_note "the notice store as the default branch has it: the cases of a notice shown to the person still signed in pass, as controls"
lab_old "$BASE" "$STORE"
lab_step base-notice-while-signed-in - packages/web npx vitest run --reporter=verbose "$SIGNOUT" -t "shows a notice that names no person to whoever is signed in when it is raised"
lab_old "$BASE" "$STORE"
lab_step base-reviews-failure-while-signed-in - packages/web npx vitest run --reporter=verbose "$REV" -t "says it to the person who is still signed in"

lab_note "the Reviews desk and the notice store as the default branch has them: a failure that answers after the person signed out must fail"
lab_old "$BASE" "$REVIEWS" "$STORE"
lab_step base-reviews-failure-after-sign-out - packages/web npx vitest run --reporter=verbose "$REV" -t "shows it to nobody once the person has signed out"

lab_note "each caller's file as the default branch has it, the notice store as changed: each case of a notice stamped with its person must fail"
lab_old "$BASE" "$REVIEWS"
lab_step base-reviews-failure-after-the-next-person-signed-in - packages/web npx vitest run --reporter=verbose "$REV" -t "shows it to nobody when the next person has already signed in"
lab_old "$BASE" "$REVIEWS"
lab_step base-reviews-failure-names-its-person - packages/web npx vitest run --reporter=verbose "$REV" -t "says it to the person who is still signed in"
lab_old "$BASE" "$UPLOADER"
lab_step base-upload-failure-stamped - packages/web npx vitest run --reporter=verbose "$UPLOAD" -t "shows it to the person still signed in, stamped with them"
lab_old "$BASE" "$UPLOADER"
lab_step base-upload-failure-after-the-next-person-signed-in - packages/web npx vitest run --reporter=verbose "$UPLOAD" -t "shows it to nobody once another person has signed in by the time it fails"
lab_old "$BASE" "$REPLYFORM"
lab_step base-reply-failure-stamped - packages/web npx vitest run --reporter=verbose "$REPLY" -t "says so when a reply on its way fails after the desk has moved on"
lab_old "$BASE" "$ADMINPANEL"
lab_step base-room-back-stamped - packages/web npx vitest run --reporter=verbose "$ADMIN" -t "offers a deleted space back, and Undo restores it"
lab_old "$BASE" "$ADMINPANEL"
lab_step base-rule-back-stamped - packages/web npx vitest run --reporter=verbose "$ADMIN" -t "offers a deleted pricing rule back, and Undo restores it"
