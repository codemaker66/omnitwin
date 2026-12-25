#!/usr/bin/env bash
# The suites that hold this change; then the new tests on the code before it, on the change with one thing wrong at a time, and on the migration with one part taken out: each must be noticed.
source "$(dirname "$0")/../lab.sh"
failed=0; T=src/__tests__
# The three tests that read the journal as a file: no gap in it, and the last entry's place.
J="$T/migration-tail-readiness.test.ts $T/foundry-execution-control-schema.test.ts $T/runtime-package-revisions-schema.test.ts"
timed suites_db || exit 1
timed suites $T/lists-together.test.ts $T/client-search-postgres.test.ts $T/client-search-indexes-postgres.test.ts $T/people-book-migration-postgres.test.ts $T/client-file-postgres.test.ts $J 2>&1 | tee "$LAB/logs/right.log"; [ "${PIPESTATUS[0]}" -eq 0 ] || failed=1
# A fault proves something only where its suite is green without it.
green() { local s; for s in "$@"; do grep -qF "SUITE passed $s:" "$LAB/logs/right.log" || return 1; done; }
cd "$GITHUB_WORKSPACE/packages/api" || exit 1
S=src/services; keep="$RUNNER_TEMP/kept"; mkdir -p "$keep"; cp $S/client-search.ts $S/client-file.ts src/utils/lists-together.ts "$keep/"; whole() { cp "$keep"/client-*.ts $S/; cp "$keep/lists-together.ts" src/utils/; }
read_it() { grep -E "^ *(×|✗)|AssertionError|^error:|^Error:" "$1" | sort -u | cut -c1-230 | head -7; }
wrong() { # wrong <name in faults.mjs> <suites>
  local name=$1; shift; whole; green "$@" || { echo "FAULT $name: NOT JUDGED, its suite is red without it"; failed=1; return; }
  node "$LAB/faults.mjs" "$name" || { echo "FAULT $name: could not be planted"; failed=1; return; }
  if suites "$@" > "$LAB/logs/fault.log" 2>&1; then echo "FAULT $name: NOT NOTICED"; failed=1; else echo "FAULT $name: noticed"; read_it "$LAB/logs/fault.log"; fi
}
for f in no-early-stop a-question-too-many before-this-change ties-as-they-come people-as-they-come; do timed wrong $f $T/client-search-postgres.test.ts; done
for f in told-as-the-readers-mistake a-bad-row-let-through; do timed wrong $f $T/lists-together.test.ts; done
for f in one-row-too-many account-of-another-venue shared-address-followed spaces-alone blanks-left-out key-not-compared; do timed wrong $f $T/client-file-postgres.test.ts; done
for f in leads-in-one-go accounts-in-one-go; do timed wrong $f $T/client-search-indexes-postgres.test.ts; done
# The new cases about a client's file hold what is true today: the code before this change passes them as well.
whole; node "$LAB/faults.mjs" before-this-change && if suites $T/client-file-postgres.test.ts > "$LAB/logs/today.log" 2>&1; then echo "TODAY'S CODE: passes every case about a client's file"; else echo "TODAY'S CODE: FAILS a case about a client's file"; failed=1; read_it "$LAB/logs/today.log"; fi
whole
F=$(ls drizzle/*_client_search_indexes.sql); cp "$F" "$RUNNER_TEMP/whole.sql"
without() { # without <what> <sed script>
  cp "$RUNNER_TEMP/whole.sql" "$F"; sed -i -E "$2" "$F"; cmp -s "$F" "$RUNNER_TEMP/whole.sql" && { echo "WITHOUT $1: the file did not change"; failed=1; }
  green $T/client-search-indexes-postgres.test.ts || { echo "WITHOUT $1: NOT JUDGED, its suite is red without it"; failed=1; return; }
  if suites $T/client-search-indexes-postgres.test.ts > "$LAB/logs/without.log" 2>&1; then echo "WITHOUT $1: NOT NOTICED"; failed=1; else echo "WITHOUT $1: noticed"; read_it "$LAB/logs/without.log"; fi
}
for i in configurations_user_idx enquiries_guest_email_idx opportunities_primary_contact_idx guest_leads_converted_user_idx; do timed without "$i" "s/^CREATE INDEX IF NOT EXISTS \"$i\".*$/SELECT 1;/"; done
timed without "the four locks" "s/^LOCK TABLE .*$/SELECT 1;/"
timed without "the limit on waiting" "s/^SET LOCAL lock_timeout = '5s';/SELECT 1;/"
cp "$RUNNER_TEMP/whole.sql" "$F"
[ $failed -eq 0 ] && echo "SUITES all as expected" || echo "SUITES FAILED"
# The whole platform PostgreSQL gate of ci.yml, a third at a time.
if timed platform_gate; then echo "GATE all three thirds passed"; else echo "GATE FAILED"; failed=1; fi
exit $failed
