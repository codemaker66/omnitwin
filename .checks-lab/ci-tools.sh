#!/usr/bin/env bash
# The other suites of CI, as it starts them: every package but the API, the web app and the largest tool; the made-up rooms and the scan tools in Python;
# the workflows' own scripts; the review pages.
#   bash .checks-lab/ci-tools.sh packages|python|workflow-scripts|review-pages
set -uo pipefail
for name in $(env | grep -oE '^VENVIEWER_[A-Z0-9_]+' || true); do unset "$name"; done
python() { [ -x /tmp/py/bin/python ] || { python3 -m venv /tmp/py && /tmp/py/bin/pip install --quiet numpy scipy Pillow pye57; } || exit 1; export PATH="/tmp/py/bin:$PATH" PYTHON=/tmp/py/bin/python; }
code=0
does() { echo "== $*"; "$@"; local r=$?; echo "== ended with $r"; [ "$r" -eq 0 ] || code=1; }
case "$1" in
  packages) python; pnpm --filter @omnitwin/types build || exit 1
    does pnpm -r --no-sort --workspace-concurrency=2 --no-bail --filter '!@omnitwin/api' --filter '!@omnitwin/web' --filter '!@omnitwin/reconstruction-foundry' run test;;
  python) python; cd tools/surveyed-rooms/tests || exit 1; does python3 -X utf8 -m unittest test_static test_units test_gates; does python3 -X utf8 -m unittest test_small_room
    cd ../../xgrids-xbag/tests || exit 1; does python3 -B -X utf8 -m unittest test_xbag_colmap test_xbag_extract test_xbag_records;;
  workflow-scripts) does node --test .github/gpu/*.test.mjs; does node --test .github/scripts/*.test.mjs; does python3 -m unittest discover -s .github/gpu -p 'test_*.py';;
  review-pages) cd packages/web || exit 1; does node scripts/verify-card-review.mjs; does node scripts/verify-poster-review.mjs
    does node --test server/card-review.test.mjs server/card-review-results.test.mjs server/poster-review.test.mjs scripts/poster-sheets-check.test.mjs;;
  *) echo "packages, python, workflow-scripts or review-pages"; exit 2;;
esac
exit "$code"
