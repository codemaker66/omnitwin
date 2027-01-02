#!/usr/bin/env bash
# The reviewer's own planted mistakes in the repository's own tools: copies of this checkout side by side, each with groups of its own.
# Needs node 22, python3, git and jq, as the job "Browser gate tooling" has them; no install and no database.
set -uo pipefail
PART=${1:-all}; export LAB_HERE=$PWD/.checks-lab; OUT=$PWD/lab-out; STARTED=$(date +%s); mkdir -p "$OUT"
COPIES=${RUNNER_TEMP:-/tmp}/copies; mkdir -p "$COPIES"
minutes() { echo $(( ($(date +%s) - STARTED) / 60 )); }
ask() { node -p "const lanes = JSON.parse(require('fs').readFileSync('.checks-lab/shares.json', 'utf8')); $1"; }
lanes=$(ask 'lanes.length'); wanted=$(cat .checks-lab/tree.txt)
for n in $(seq 1 "$lanes"); do
  copy=$COPIES/$n
  git worktree add --detach "$copy" HEAD > "$OUT/copy-$n.log" 2>&1 || { sed 's/^/LAB /' "$OUT/copy-$n.log"; exit 1; }
  # What the lab itself brought is no part of the state that is asked: it goes, and the copy's tree must be the very one named.
  git -C "$copy" rm -rq .checks-lab
  for file in $(git -C "$copy" ls-files .github/workflows); do grep -qxF "$(basename "$file")" "$LAB_HERE/workflows.txt" || git -C "$copy" rm -q "$file"; done
  git -C "$copy" -c user.name=lab -c user.email=lab@example.invalid commit -q -m 'the state that is asked'
  tree=$(git -C "$copy" rev-parse 'HEAD^{tree}')
  if [ "$tree" != "$wanted" ]; then echo "LAB copy $n is tree $tree, not $wanted: nothing is played"; exit 1; fi
done
echo "LAB $PART: $lanes copies of tree $wanted after $(minutes) min"
LAB_COPY=$COPIES/1 node "$LAB_HERE/plant.mjs" dry 2>&1 | sed 's/^/LAB /'
code=0
for n in $(seq 1 "$lanes"); do
  # shellcheck disable=SC2046
  LAB_COPY=$COPIES/$n node "$LAB_HERE/plant.mjs" $(ask "lanes[$n - 1].join(' ')") > "$OUT/lane-$n.log" 2>&1 &
done
for job in $(jobs -p); do wait "$job" || code=1; done
for n in $(seq 1 "$lanes"); do echo "LAB == lane $n"; grep -v '^$' "$OUT/lane-$n.log" | cut -c1-330 | sed 's/^/LAB /'; done
echo "LAB $PART ended with $code after $(minutes) min"; exit $code
