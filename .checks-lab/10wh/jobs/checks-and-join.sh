#!/usr/bin/env bash
# The project's own checks on this change.
export CHECK_SECONDS=1020
source "$(dirname "$0")/../lab.sh"
timed change_alone || exit 1
failed=0
timed env -u PGHOST -u PGPORT -u PGUSER -u PGPASSWORD bash scripts/check.sh || failed=1
[ $failed -eq 0 ] && echo "CHECKS all passed (read the notes of check.sh above: they say what it left to CI)" || echo "CHECKS FAILED"

# This change together with another that opens the same two files (db/schema.ts and services/client-file.ts): the server's types, and the suites of both.
joined=0; T=src/__tests__
cd "$GITHUB_WORKSPACE" && git apply --whitespace=nowarn "$LAB/join.patch" && git status --short | wc -l && tail -20 packages/api/drizzle/meta/_journal.json || exit 1
timed pnpm --filter @omnitwin/types build > "$LAB/logs/types-join.log" 2>&1 || { tail -20 "$LAB/logs/types-join.log"; exit 1; }
timed pnpm --filter @omnitwin/api typecheck || joined=1
timed suites_db || exit 1
timed suites $T/client-file-postgres.test.ts $T/client-search-postgres.test.ts $T/client-search-statements-postgres.test.ts $T/client-search-indexes-postgres.test.ts $T/people-book-migration-postgres.test.ts \
  $T/people-erasure-postgres.test.ts $T/people-merge-postgres.test.ts $T/payments-table-postgres.test.ts $T/hand-payments-postgres.test.ts $T/proposals-desk-postgres.test.ts || joined=1
[ $joined -eq 0 ] && echo "JOIN all passed" || echo "JOIN FAILED"
exit $((failed + joined))
