#!/usr/bin/env bash
# Cases written by a reader of the never-discard change, on its head. Three are meant to fail there, each for the
# reason its title names: two tabs' copies forgotten when together they come back to the older copy's starting
# point; a change made while "Show the newer version" is still reading, let go with the rest; and a choice to go
# without the work that is held again when the next layout takes more than ten seconds to read. One control (the
# same choice after a quick read) must pass.
set -u
. .audit-lab/lib.sh
PROBE=src/stores/__tests__/zz-lab-never-discard-reader.test.ts
probe() { lab_probe never-discard-reader.test.ts "packages/web/$PROBE"; lab_step "$@"; }
probe copies-that-come-back-to-the-start - packages/web npx vitest run "$PROBE" -t "together come back to where the older one started"
probe change-while-the-newer-version-reads - packages/web npx vitest run "$PROBE" -t "while that version was still being read"
probe choice-to-go-after-a-quick-read - packages/web npx vitest run "$PROBE" -t "after a quick read"
probe choice-to-go-after-a-slow-read - packages/web npx vitest run "$PROBE" -t "after a slow read"
probe every-reader-case - packages/web npx vitest run "$PROBE"
