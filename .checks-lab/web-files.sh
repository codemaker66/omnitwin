#!/usr/bin/env bash
# The page tests of the folders where the two rows of changes meet, and lint for the files joined by hand.
set -uo pipefail
for name in $(env | grep -oE '^VENVIEWER_[A-Z0-9_]+' || true); do unset "$name"; done
pnpm --filter @omnitwin/types build || exit 1
code=0
does() { echo "== $*"; "$@"; local r=$?; echo "== ended with $r"; [ "$r" -eq 0 ] || code=1; }
does pnpm --filter @omnitwin/web exec vitest run src/components/dashboard src/pages/diary src/lib/__tests__
does pnpm --filter @omnitwin/web exec eslint src/components/dashboard/enquiries src/lib/sound-registry.ts
does pnpm --filter @omnitwin/api exec eslint src/__tests__/proposal-message-draft-postgres.test.ts src/__tests__/enquiry-summary-draft-postgres.test.ts src/services/push-triggers.ts
exit "$code"
