#!/usr/bin/env bash
# The generated replay on the change, and what it counts that the history cannot follow.
set -u
. .audit-lab/lib.sh
REPLAY=src/stores/__tests__/editor-store-history-replay.test.ts
lab_step generated-replay - packages/web npx vitest run "$REPLAY"
lab_note "not faults: each counts the replays that a change of a piece's id breaks, whatever is sent"
lab_step count-server-given-ids count-replays-with-server-given-ids packages/web npx vitest run "$REPLAY" -t "for seeded"
lab_step count-saved-pieces-removed count-replays-with-saved-pieces-removed packages/web npx vitest run "$REPLAY" -t "for seeded"
lab_note "each cause put back alone: the generated replay must fail"
lab_step generated-with-numbers-freed a-dropped-step-frees-its-number packages/web npx vitest run "$REPLAY" -t "for seeded"
lab_note "the whole web suite on the change as it now stands, second half"
lab_step web-suite-second-half - packages/web npx vitest run --shard=2/2
