#!/usr/bin/env bash
# The editor store's suites (the older one whose refusal is read once among them), the bridge's and the live room's,
# then the first half of the whole web suite.
set -u
. .audit-lab/lib.sh
lab_step editor-store-suites - packages/web npx vitest run src/stores/__tests__/editor-store src/__tests__/editor-store.test.ts
lab_step bridge-suites - packages/web npx vitest run src/components/editor/__tests__/editor-bridge-autosave.test.ts src/components/editor/__tests__/editor-bridge-leave.test.tsx src/components/editor/__tests__/restored-work-autosave.test.tsx src/components/editor/__tests__/ObjectNotePanel.test.tsx
lab_step live-room-suites - packages/web npx vitest run src/lib/layout-live/__tests__/live-client.test.ts src/lib/layout-live/__tests__/live-document.test.ts src/stores/__tests__/editor-store-live.test.ts
lab_note "the whole web suite, first half"
lab_step web-suite-first-half - packages/web npx vitest run --shard=1/2
