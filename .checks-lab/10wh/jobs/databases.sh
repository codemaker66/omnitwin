#!/usr/bin/env bash
# The database gates of ci.yml, whole: the platform's three thirds, each on an empty database, then the two smaller gates.
source "$(dirname "$0")/../lab.sh"
timed suites_db || exit 1
failed=0
timed platform_gate || failed=1
for gate in event-access integration; do
  if (cd "$GITHUB_WORKSPACE" && timed env -u PGHOST -u PGPORT -u PGUSER -u PGPASSWORD pnpm --filter @omnitwin/api run "test:$gate-db"); then echo "GATE $gate passed"; else echo "GATE $gate NOT PASSED"; failed=1; fi
done
exit $failed
