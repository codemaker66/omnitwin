#!/usr/bin/env bash
# Each cause and each rule put back alone: the named tests must fail. Then the checks of the change as code.
set -u
. .audit-lab/lib.sh
REPLAY=src/stores/__tests__/editor-store-history-replay.test.ts
lab_step with-a-dropped-step-frees-its-number a-dropped-step-frees-its-number packages/web npx vitest run src/stores/__tests__/editor-store-history-steps.test.ts src/lib/__tests__/editor-history.test.ts
lab_step with-forgetting-steps-frees-their-numbers forgetting-steps-frees-their-numbers packages/web npx vitest run src/stores/__tests__/editor-store-history-steps.test.ts src/lib/__tests__/editor-history.test.ts
lab_step with-undo-forgets-the-next-number undo-forgets-the-next-number packages/web npx vitest run src/lib/__tests__/editor-history.test.ts
lab_step with-a-save-sends-the-open-step a-save-sends-the-open-step packages/web npx vitest run src/stores/__tests__/editor-store-history-steps.test.ts
lab_step with-settle-sends-an-open-step settle-sends-an-open-step packages/web npx vitest run src/lib/__tests__/action-log.test.ts src/stores/__tests__/editor-store-history-steps.test.ts
lab_step with-no-send-without-a-save no-send-without-a-save packages/web npx vitest run src/stores/__tests__/editor-store-history-steps.test.ts
lab_step with-a-sent-step-still-takes-edits a-sent-step-still-takes-edits packages/web npx vitest run src/stores/__tests__/editor-store-history-steps.test.ts src/components/editor/__tests__/editor-bridge-leave.test.tsx
lab_step with-history-sent-before-the-save-that-holds-it history-sent-before-the-save-that-holds-it packages/web npx vitest run src/stores/__tests__/editor-store-history-steps.test.ts
lab_step with-a-step-dropped-for-someone-else-is-never-sent a-step-dropped-for-someone-else-is-never-sent packages/web npx vitest run src/stores/__tests__/editor-store-history-steps.test.ts
lab_step with-the-open-step-is-sent-before-a-piece-is-taken-out the-open-step-is-sent-before-a-piece-is-taken-out packages/web npx vitest run src/stores/__tests__/editor-store-history-steps.test.ts
lab_step with-a-save-closes-the-open-step a-save-closes-the-open-step packages/web npx vitest run src/stores/__tests__/editor-store-history-steps.test.ts
lab_step with-a-replaced-timeline-loses-its-open-step a-replaced-timeline-loses-its-open-step packages/web npx vitest run src/stores/__tests__/editor-store-history-steps.test.ts
lab_step with-a-page-going-sends-a-held-drag a-page-going-sends-a-held-drag packages/web npx vitest run src/stores/__tests__/editor-store-history-steps.test.ts
lab_step with-page-going-leaves-the-step-open page-going-leaves-the-step-open packages/web npx vitest run src/components/editor/__tests__/editor-bridge-leave.test.tsx
lab_step with-interaction-left-open-after-a-step-cancels-itself-out interaction-left-open-after-a-step-cancels-itself-out packages/web npx vitest run src/stores/__tests__/editor-store-history-steps.test.ts
lab_step with-interaction-left-open-after-someone-else-empties-a-step interaction-left-open-after-someone-else-empties-a-step packages/web npx vitest run src/stores/__tests__/editor-store-history-steps.test.ts
lab_step with-minus-zero-told-from-zero minus-zero-told-from-zero packages/web npx vitest run src/lib/__tests__/editor-history.test.ts
lab_step with-an-open-step-losing-a-piece-to-a-colleague-stays-open an-open-step-losing-a-piece-to-a-colleague-stays-open packages/web npx vitest run src/stores/__tests__/editor-store-history-steps.test.ts
lab_step with-hiding-the-page-leaves-the-step-open hiding-the-page-leaves-the-step-open packages/web npx vitest run src/stores/__tests__/editor-store-history-steps.test.ts
lab_step with-history-without-a-save-skips-a-guests-draft history-without-a-save-skips-a-guests-draft packages/web npx vitest run src/stores/__tests__/editor-store-history-steps.test.ts
lab_step with-taking-away-a-piece-leaves-it-yielded taking-away-a-piece-leaves-it-yielded packages/web npx vitest run src/stores/__tests__/editor-store-history-steps.test.ts
lab_step with-closing-a-guests-draft-sends-no-history closing-a-guests-draft-sends-no-history packages/web npx vitest run src/stores/__tests__/editor-store-history-steps.test.ts
lab_note "the generated tests with a cause put back"
lab_step generated-with-sent-open-steps a-save-sends-the-open-step packages/web npx vitest run "$REPLAY" -t "for seeded"
lab_step generated-with-dropped-steps-unsent a-step-dropped-for-someone-else-is-never-sent packages/web npx vitest run "$REPLAY" -t "for seeded"
lab_step undo-steps-with-saves-closing-them a-save-closes-the-open-step packages/web npx vitest run "$REPLAY" -t "same undo steps"
lab_step generated-with-the-interaction-left-open interaction-left-open-after-a-step-cancels-itself-out packages/web npx vitest run "$REPLAY" -t "for seeded"
lab_step undo-steps-with-minus-zero-told-from-zero minus-zero-told-from-zero packages/web npx vitest run "$REPLAY" -t "same undo steps"
lab_step generated-with-a-step-losing-a-piece-left-open an-open-step-losing-a-piece-to-a-colleague-stays-open packages/web npx vitest run "$REPLAY" -t "for seeded"
lab_step generated-with-a-piece-taken-away-left-yielded taking-away-a-piece-leaves-it-yielded packages/web npx vitest run "$REPLAY" -t "for seeded"
lab_note "the change as code"
lab_step web-typecheck - . pnpm --filter @omnitwin/web typecheck
lab_step eslint-changed - . npx eslint packages/web/src/lib/editor-history.ts packages/web/src/lib/action-log.ts packages/web/src/stores/editor-store.ts packages/web/src/components/editor/EditorBridge.tsx packages/web/src/lib/__tests__/editor-history.test.ts packages/web/src/lib/__tests__/action-log.test.ts packages/web/src/stores/__tests__/editor-store-action-log.test.ts packages/web/src/stores/__tests__/editor-store-history-replay.test.ts packages/web/src/stores/__tests__/editor-store-history-steps.test.ts packages/web/src/components/editor/__tests__/editor-bridge-leave.test.tsx
lab_step tooling - . bash -c 'node --test .github/scripts/*.test.mjs'
lab_note "the generated tests over 4,000 sequences of seeds no other run uses"
lab_step many-more-sequences-of-other-seeds many-more-sequences-of-other-seeds packages/web npx vitest run "$REPLAY"
