#!/usr/bin/env bash
# The change's own suite, and again with each part of the migration taken out; the whole platform PostgreSQL gate; then what erasing a person reads.
# (The first form of this job, with the migration at two sizes, is in run 51706167061; the SQL has changed in its comments only since.)
source "$(dirname "$0")/../lab.sh"
failed=0
T=src/__tests__
timed suites_db || exit 1
timed suites $T/client-search-indexes-postgres.test.ts $T/people-book-migration-postgres.test.ts || failed=1
# Without its parts, one by one: each run must FAIL.
cd "$GITHUB_WORKSPACE/packages/api" || exit 1
F=$(ls drizzle/*_client_search_indexes.sql); cp "$F" "$RUNNER_TEMP/whole.sql"
without() { # without <what> <sed script>
  cp "$RUNNER_TEMP/whole.sql" "$F"; sed -i -E "$2" "$F"; cmp -s "$F" "$RUNNER_TEMP/whole.sql" && { echo "WITHOUT $1: the file did not change"; failed=1; }
  if suites $T/client-search-indexes-postgres.test.ts > "$LAB/logs/without.log" 2>&1; then echo "WITHOUT $1: NOT NOTICED"; failed=1; else echo "WITHOUT $1: noticed"; grep -E "AssertionError|^error:|^Error:" "$LAB/logs/without.log" | sort -u | cut -c1-230 | head -12; fi
}
for i in configurations_user_idx enquiries_guest_email_idx opportunities_primary_contact_idx guest_leads_converted_user_idx; do timed without "$i" "s/^CREATE INDEX IF NOT EXISTS \"$i\".*$/SELECT 1;/"; done
timed without "the same digits in both" "s/'\[\^0-9\]'/'[^0-9+]'/g"
timed without "the limit on waiting" "s/^SET LOCAL lock_timeout = '5s';/SELECT 1;/"
cp "$RUNNER_TEMP/whole.sql" "$F"
timed platform_gate || failed=1
cd "$GITHUB_WORKSPACE" || exit 1
timed db_up || exit 1; timed small || exit 1; timed fill tenx_busy 0.1 || exit 1
(cd packages/api && timed node --import tsx "$LAB/scans.mjs" --db=tenx_busy --stages=today,four,five --only=erase --show=300) || failed=1
[ $failed -eq 0 ] && echo "PROOF all as expected" || echo "PROOF FAILED"
exit $failed
