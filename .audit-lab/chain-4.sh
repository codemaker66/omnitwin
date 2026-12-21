#!/usr/bin/env bash
# The Pipeline desk's loading deal and the notices' people, chain 4: the two sign-in cases of the test files that stood
# in for the notice store, passing on the change; then each rule taken out alone, each step failing the case named for
# it (exit 1).
set -u
. .audit-lab/lib.sh
PIPE=src/components/dashboard/__tests__/PipelineDesk.test.tsx
REV=src/components/dashboard/__tests__/ReviewsView.test.tsx
ADMIN=src/components/dashboard/__tests__/AdminPanel.test.tsx
ONB=src/components/dashboard/__tests__/OnboardingView.test.tsx
REPLY=src/components/dashboard/__tests__/EnquiriesReplyAlarm.test.tsx
UPLOAD=src/components/shared/__tests__/ActivityFlows.test.tsx
TOASTS=src/stores/__tests__/toast-store.test.ts
SIGNOUT=src/stores/__tests__/auth-store-notices.test.ts

lab_note "the change: the two sign-in cases exit 0"
lab_step sign-in-case-admin-panel - packages/web npx vitest run --reporter=verbose "$ADMIN" -t "lets a person sign in and out while it is open"
lab_step sign-in-case-onboarding-view - packages/web npx vitest run --reporter=verbose "$ONB" -t "lets a person sign in and out while it is open"

lab_note "each rule taken out alone: each step must fail, at the case named"
lab_step fault-quiet-failure-ignored-after-a-refusal quiet-read-failure-ignored-when-nothing-is-shown packages/web npx vitest run --reporter=verbose "$PIPE" -t "offers Try again, when the quiet read after a refusal fails"
lab_step fault-quiet-failure-ignored-after-a-save quiet-read-failure-ignored-when-nothing-is-shown packages/web npx vitest run --reporter=verbose "$PIPE" -t "offers Try again, when the quiet read after a save that answered fails"
lab_step fault-shown-deal-replaced-after-a-refusal quiet-read-failure-replaces-a-deal-already-shown packages/web npx vitest run --reporter=verbose "$PIPE" -t "keeps showing a reopened deal that is already shown"
lab_step fault-shown-deal-replaced-after-a-change quiet-read-failure-replaces-a-deal-already-shown packages/web npx vitest run --reporter=verbose "$PIPE" -t "keeps showing a deal that is already shown when the quiet read after a change that saved fails"
lab_step fault-notice-kept-after-sign-out notice-for-no-person-kept-while-nobody-is-signed-in packages/web npx vitest run --reporter=verbose "$SIGNOUT" -t "drops a notice that names no person and arrives after the person signed out"
lab_step fault-notice-kept-before-anybody-signed-in notice-for-no-person-kept-while-nobody-is-signed-in packages/web npx vitest run --reporter=verbose "$SIGNOUT" -t "drops a notice that names no person when nobody has signed in at all"
lab_step fault-store-keeps-notice-for-nobody notice-for-no-person-kept-while-nobody-is-signed-in packages/web npx vitest run --reporter=verbose "$TOASTS" -t "keeps no notice that names no person while nobody is signed in"
lab_step fault-notice-dropped-while-signed-in notice-for-no-person-dropped-while-somebody-is-signed-in packages/web npx vitest run --reporter=verbose "$SIGNOUT" -t "shows a notice that names no person to whoever is signed in when it is raised"
lab_step fault-reviews-failure-dropped-while-signed-in notice-for-no-person-dropped-while-somebody-is-signed-in packages/web npx vitest run --reporter=verbose "$REV" -t "says it to the person who is still signed in"
lab_step fault-reviews-failure-unstamped-after-the-next-person-signed-in reviews-failure-notice-raised-unstamped packages/web npx vitest run --reporter=verbose "$REV" -t "shows it to nobody when the next person has already signed in"
lab_step fault-reviews-failure-unstamped-after-sign-out reviews-failure-notice-raised-unstamped packages/web npx vitest run --reporter=verbose "$REV" -t "shows it to nobody once the person has signed out"
lab_step fault-reviews-failure-unstamped-while-signed-in reviews-failure-notice-raised-unstamped packages/web npx vitest run --reporter=verbose "$REV" -t "says it to the person who is still signed in"
lab_step fault-upload-failure-unstamped-while-signed-in upload-failure-notice-raised-unstamped packages/web npx vitest run --reporter=verbose "$UPLOAD" -t "shows it to the person still signed in, stamped with them"
lab_step fault-upload-failure-unstamped-after-the-next-person-signed-in upload-failure-notice-raised-unstamped packages/web npx vitest run --reporter=verbose "$UPLOAD" -t "shows it to nobody once another person has signed in by the time it fails"
lab_step fault-reply-failure-unstamped reply-failure-notice-raised-unstamped packages/web npx vitest run --reporter=verbose "$REPLY" -t "says so when a reply on its way fails after the desk has moved on"
lab_step fault-room-back-unstamped restored-room-notice-raised-unstamped packages/web npx vitest run --reporter=verbose "$ADMIN" -t "offers a deleted space back, and Undo restores it"
lab_step fault-rule-back-unstamped restored-rule-notice-raised-unstamped packages/web npx vitest run --reporter=verbose "$ADMIN" -t "offers a deleted pricing rule back, and Undo restores it"
lab_step fault-admin-stand-in-misses-the-sign-in admin-test-stand-in-leaves-out-the-sign-in-call packages/web npx vitest run --reporter=verbose "$ADMIN" -t "lets a person sign in and out while it is open"
lab_step fault-onboarding-stand-in-misses-the-sign-in onboarding-test-stand-in-leaves-out-the-sign-in-call packages/web npx vitest run --reporter=verbose "$ONB" -t "lets a person sign in and out while it is open"
