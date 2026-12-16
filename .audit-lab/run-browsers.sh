#!/usr/bin/env bash
# Audit lab: run one browser spec against the stack .audit-lab/stack.sh started. From the repository root:
#   bash .audit-lab/run-browsers.sh <name for its results> <spec, from packages/web> [more playwright arguments]
# One worker, no retries (a retry would hide what the first try met), the line reporter for the log and a JSON
# report, screenshots and failure evidence in $LAB_OUT/browsers/<name>/. As the repository's CI runs its browser
# cases: Chromium, under xvfb-run when the runner has it. The run has an end: LAB_SPEC_LIMIT seconds (default 1500).
set -u
: "${LAB_OUT:?LAB_OUT is not set}"
name="${1:?a name for the results}"
spec="${2:?a spec, from packages/web}"
shift 2
ready="$LAB_OUT/stack/ready.env"
if [ ! -f "$ready" ]; then
  echo "run-browsers: the stack is not up ($ready is missing): nothing ran"
  exit 3
fi
if ! bash .audit-lab/stack.sh check; then
  echo "run-browsers: the stack no longer answers (above): nothing ran"
  exit 3
fi
# shellcheck disable=SC1090
. "$ready"
out="$LAB_OUT/browsers/$name"
mkdir -p "$out"
export PLAYWRIGHT_JSON_OUTPUT_FILE="$out/results.json"
runner=()
command -v xvfb-run >/dev/null && runner=(xvfb-run --auto-servernum)
limit="${LAB_SPEC_LIMIT:-1500}"
echo "run-browsers: $spec against $E2E_BASE_URL and $E2E_API_URL, at most $limit s"
cd packages/web || exit 3
rc=0
timeout --kill-after=30 "$limit" "${runner[@]}" ./node_modules/.bin/playwright test "$spec" \
  --project=chromium --workers=1 --retries=0 --reporter=line,json --output="$out/test-results" "$@" || rc=$?
[ "$rc" = 124 ] && echo "run-browsers: stopped at its limit of $limit s"
cd ../.. || exit 3
bash .audit-lab/stack.sh check || echo "run-browsers: the stack stopped answering during the run (above)"
exit "$rc"
