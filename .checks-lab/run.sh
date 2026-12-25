#!/usr/bin/env bash
# T-1056, the last check only compares: all of .github's own tests on the very tree of the change, then one fault at a time.
set -uo pipefail
ROOT=$PWD; OUT=$ROOT/lab-out; STARTED=$(date +%s); mkdir -p "$OUT"
seconds() { echo $(( $(date +%s) - STARTED )); }
mv .checks-lab ../lab-files; rm .github/workflows/whole-lab.yml
git config user.name lab; git config user.email lab@example.invalid; git add -A -- .checks-lab .github; git commit -q -m "the tree of the change"
echo "LAB tree $(git rev-parse 'HEAD^{tree}'), left over: $(git status --porcelain | wc -l)"
bad=0
node --test --test-concurrency=4 --test-reporter=tap .github/gpu/*.test.mjs .github/scripts/*.test.mjs > "$OUT/all.tap" 2>&1; code=$?; [ $code = 0 ] || bad=1
echo "LAB all of .github's own tests: exit $code after $(seconds) s"; grep -E '^# (tests|pass|fail|skipped)' "$OUT/all.tap" | sed 's/^/LAB   /'
grep -B1 -A14 '^ *not ok' "$OUT/all.tap" | cut -c1-220 | head -60 | sed 's/^/LAB   /'
python3 -m unittest discover -s .github/gpu -p 'test_*.py' > "$OUT/python.log" 2>&1; echo "LAB the gate's Python tests: exit $? after $(seconds) s: $(tail -3 "$OUT/python.log" | tr '\n' ' ')"
python3 ../lab-files/plants.py "$ROOT" $(seq 1 30) > "$OUT/plants.txt" 2>&1; code=$?; [ $code = 0 ] || bad=1
sed 's/^/LAB plant /' "$OUT/plants.txt" | cut -c1-330; grep -q '^30 of 30 caught; files as before: True$' "$OUT/plants.txt" || bad=1
echo "LAB done after $(seconds) s"; exit $bad
