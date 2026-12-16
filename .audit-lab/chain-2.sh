#!/usr/bin/env bash
# The When ribbon, an answer to its Doors line from the keys: chain 2, the whole cockpit folder and the web typecheck.
# Every step exits 0.
set -u
. .audit-lab/lib.sh
lab_step cockpit-folder - packages/web timeout -k 15 1500 npx vitest run src/components/editor/cockpit
lab_step web-typecheck - . pnpm --filter @omnitwin/web typecheck
