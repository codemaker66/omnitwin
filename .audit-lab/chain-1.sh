#!/usr/bin/env bash
# The change's checks: the API's typecheck and lint, the API tests that walk the source, the reading of pool work
# after a commit, the unit cases of the three routes, the suite of writes while every connection is in use (this
# change's five cases among them) on the migrated platform database, each rule taken out alone, the list's four lines
# put back one at a time, the new cases and the reading on master's code, and the platform gate.
# Clean: every step exits 0, except each step with a fault and each on master's code, which exit 1 (the notes say).
set -u
. .audit-lab/lib.sh
. .audit-lab/shared.sh
WALK='readdirSync|readdir\(|globSync|fast-glob|walkSync|listFiles'
API_WALKERS=$(git grep -l -E "$WALK" -- 'packages/api/src' | grep -E '\.test\.ts$' | grep -v -- '-postgres\.test\.ts$' | sed 's|^packages/api/||' | tr '\n' ' ')
lab_note "every step exits 0 but those with a fault and those on master's code (API tests that walk the source: $(echo $API_WALKERS | wc -w) files)"
lab_step api-typecheck - . pnpm --filter @omnitwin/api typecheck
lab_step api-lint-as-ci - . pnpm --filter @omnitwin/api lint
if [ -n "$API_WALKERS" ]; then lab_step api-source-walkers - packages/api npx vitest run $API_WALKERS; else lab_note "no API test walks the source"; fi
lab_step after-commit-reading - packages/api npx vitest run --reporter=verbose "$AFTER_COMMIT"
lab_step route-units - packages/api npx vitest run --reporter=verbose $ROUTE_UNITS
lab_note "the suite of writes while every connection is in use, every case: exits 0"
lab_step notices-suite - packages/api npx vitest run --reporter=verbose "$NOTICES"
lab_step new-cases - packages/api npx vitest run --reporter=verbose "$NOTICES" -t "$NEW_CASES"
lab_note "each rule taken out alone: exits 1, failing the case named for it"
lab_step pack-sent-bundle-read-after-its-commit pack-bundle-read-after-its-commit packages/api npx vitest run --reporter=verbose "$NOTICES" -t "$PACK_SENT"
lab_step pack-refused-bundle-read-after-its-commit pack-bundle-read-after-its-commit packages/api npx vitest run --reporter=verbose "$NOTICES" -t "$PACK_REFUSED"
lab_step after-commit-reading-bundle-read-after-its-commit pack-bundle-read-after-its-commit packages/api npx vitest run --reporter=verbose "$AFTER_COMMIT" -t "every place that waits"
lab_step pack-sent-bundle-reads-at-once pack-bundle-reads-at-once-on-its-transaction packages/api npx vitest run --reporter=verbose "$NOTICES" -t "$PACK_SENT"
lab_step project-audit-row-outside-its-transaction project-audit-row-outside-its-transaction packages/api npx vitest run --reporter=verbose "$NOTICES" -t "$PROJECT"
lab_step entitlement-audit-row-outside-its-transaction entitlement-audit-row-outside-its-transaction packages/api npx vitest run --reporter=verbose "$NOTICES" -t "$ENTITLEMENT"
lab_step gate-audit-row-outside-its-transaction gate-audit-row-outside-its-transaction packages/api npx vitest run --reporter=verbose "$NOTICES" -t "$GATE"
lab_note "the list of pool work after a commit with one of its four removed lines put back: exits 1"
lab_step after-commit-reading-list-keeps-the-pack-entry list-keeps-the-pack-entry packages/api npx vitest run --reporter=verbose "$AFTER_COMMIT" -t "every place that waits"
lab_step after-commit-reading-list-keeps-the-project-entry list-keeps-the-project-entry packages/api npx vitest run --reporter=verbose "$AFTER_COMMIT" -t "every place that waits"
lab_step after-commit-reading-list-keeps-the-entitlement-entry list-keeps-the-entitlement-entry packages/api npx vitest run --reporter=verbose "$AFTER_COMMIT" -t "every place that waits"
lab_step after-commit-reading-list-keeps-the-gate-entry list-keeps-the-gate-entry packages/api npx vitest run --reporter=verbose "$AFTER_COMMIT" -t "every place that waits"
lab_note "the new cases, and the reading with the list as it now stands, on master's code (the three files as #665 merged them): exit 1, all five cases failing"
lab_old "$MASTER" $MASTER_FILES
lab_step new-cases-on-master - packages/api npx vitest run --reporter=verbose "$NOTICES" -t "$NEW_CASES"
lab_old "$MASTER" $MASTER_FILES
lab_step after-commit-reading-on-master - packages/api npx vitest run --reporter=verbose "$AFTER_COMMIT" -t "every place that waits"
lab_note "the platform suites as CI's platform gate runs them, the suite of writes among them: exits 0"
lab_step platform-gate - . pnpm --filter @omnitwin/api test:platform-db
