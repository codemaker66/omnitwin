#!/usr/bin/env bash
# The project's own checks on this change.
export CHECK_SECONDS=1020
source "$(dirname "$0")/../lab.sh"
timed change_alone || exit 1
failed=0
timed env -u PGHOST -u PGPORT -u PGUSER -u PGPASSWORD bash scripts/check.sh || failed=1
[ $failed -eq 0 ] && echo "CHECKS all passed (read the notes of check.sh above: they say what it left to CI)" || echo "CHECKS FAILED"
exit $failed
