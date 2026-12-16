#!/usr/bin/env bash
# Audit lab: the pages measured twice on the one live stack, first on the default branch's web sources, then on
# the candidate's, and the two compared. From the repository root, after .audit-lab/stack.sh up:
#   bash .audit-lab/measure-run.sh <sizes, comma list>
# The development server serves whatever the checkout holds, so the default branch's packages/web/src is put in
# place for the first pass and the candidate's put back for the second; the database and its data are the same.
# The rule engine is the one the pages were first measured with on 9 December: axe-core 4.14.1, the exact
# version, its registry integrity printed in the log. Results: $LAB_OUT/measure/ (results.jsonl a pass, screenshots,
# compare.md, names-before.md, names-after.md, pixels.md).
set -u
: "${LAB_OUT:?LAB_OUT is not set}"
sizes="${1:?a comma list of sizes}"
BEFORE=93151911cb8e55b55fedfabf9fc38066d575a279
ENGINE_VERSION=4.14.1
ready="$LAB_OUT/stack/ready.env"
[ -f "$ready" ] || { echo "measure-run: the stack is not up ($ready is missing): nothing ran"; exit 3; }
bash .audit-lab/stack.sh check || { echo "measure-run: the stack no longer answers: nothing ran"; exit 3; }
. "$ready"
out="$LAB_OUT/measure"
mkdir -p "$out"
ROOT="$(pwd)"

engine_dir="${RUNNER_TEMP:-/tmp}/page-check-rule-engine"
integrity=$(npm view "axe-core@$ENGINE_VERSION" dist.integrity 2>/dev/null)
npm install --no-save --no-audit --no-fund --ignore-scripts --prefix "$engine_dir" "axe-core@$ENGINE_VERSION" > "$out/engine-install.log" 2>&1 \
  || { tail -n 20 "$out/engine-install.log"; echo "measure-run: the rule engine did not install"; exit 4; }
export LAB_RULE_ENGINE="$engine_dir/node_modules/axe-core/axe.min.js"
[ -f "$LAB_RULE_ENGINE" ] || { echo "measure-run: no axe.min.js at $LAB_RULE_ENGINE"; exit 4; }
echo "measure-run: axe-core $ENGINE_VERSION ($integrity)"

if [ ! -f "$out/fixtures.json" ]; then
  (cd packages/web && node "$ROOT/.audit-lab/measure.mjs" setup "$out") || { echo "measure-run: the made-up data could not be made"; exit 5; }
fi

restore() { git -C "$ROOT" checkout --quiet HEAD -- packages/web/src; }
trap restore EXIT
git fetch --quiet --depth=1 origin "$BEFORE" || { echo "measure-run: the default branch's commit ${BEFORE:0:9} could not be fetched"; exit 6; }
git checkout --quiet FETCH_HEAD -- packages/web/src || { echo "measure-run: the default branch's web sources could not be taken"; exit 6; }
echo "measure-run: before = packages/web/src as at ${BEFORE:0:9}; $(git diff --stat HEAD -- packages/web/src | tail -n 1)"
sleep 5
rc=0
(cd packages/web && timeout --kill-after=30 1200 node "$ROOT/.audit-lab/measure.mjs" pages before "$sizes" "$out") || rc=$?
restore
echo "measure-run: after = the candidate's packages/web/src; $(git diff --stat HEAD -- packages/web/src | tail -n 1 || true)"
sleep 5
(cd packages/web && timeout --kill-after=30 1200 node "$ROOT/.audit-lab/measure.mjs" pages after "$sizes" "$out") || rc=$?
(cd packages/web && node "$ROOT/.audit-lab/compare.mjs" "$out") | tee "$LAB_OUT/notes/measure-$LAB_CHAIN.txt" || rc=$?
exit "$rc"
