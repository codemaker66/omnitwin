#!/usr/bin/env bash
# T-1056, the same files are not tested twice: all of .github's own tests on the very tree of the change, one fault at a time in the rule and
# in the workflow, and the question itself, put to GitHub for the last landings on master.
set -uo pipefail
ROOT=$PWD; OUT=$ROOT/lab-out; STARTED=$(date +%s); mkdir -p "$OUT"; TOKEN=$GH_TOKEN; unset GH_TOKEN
seconds() { echo $(( $(date +%s) - STARTED )); }
mv .checks-lab ../lab-files; rm .github/workflows/whole-lab.yml
git config user.name lab; git config user.email lab@example.invalid; git add -A -- .checks-lab .github; git commit -q -m "the tree of the change"
echo "LAB tree $(git rev-parse 'HEAD^{tree}'), left over: $(git status --porcelain | wc -l)"
bad=0
node --test --test-concurrency=4 --test-reporter=tap .github/gpu/*.test.mjs .github/scripts/*.test.mjs > "$OUT/all.tap" 2>&1; code=$?; [ $code = 0 ] || bad=1
echo "LAB all of .github's own tests: exit $code after $(seconds) s"; grep -E '^# (tests|pass|fail|skipped)' "$OUT/all.tap" | sed 's/^/LAB   /'
grep -B1 -A14 '^ *not ok' "$OUT/all.tap" | cut -c1-220 | head -60 | sed 's/^/LAB   /'
python3 -m unittest discover -s .github/gpu -p 'test_*.py' > "$OUT/python.log" 2>&1; code=$?; [ $code = 0 ] || bad=1
echo "LAB the gate's Python tests: exit $code after $(seconds) s: $(tail -3 "$OUT/python.log" | tr '\n' ' ')"
node ../lab-files/plant-rule.mjs "$ROOT" "$RUNNER_TEMP/plants" > "$OUT/plants-rule.txt" 2>&1; code=$?; [ $code = 0 ] || bad=1
echo "LAB faults in the rule: exit $code after $(seconds) s: $(tail -1 "$OUT/plants-rule.txt")"; grep -aE '^(NOT CAUGHT|BAD PLANT)|Error' "$OUT/plants-rule.txt" | sed 's/^/LAB   /'
python3 ../lab-files/plant-flow.py "$ROOT" > "$OUT/plants-flow.txt" 2>&1; code=$?; [ $code = 0 ] || bad=1
echo "LAB faults in the workflow: exit $code after $(seconds) s"; sed 's/^/LAB   /' "$OUT/plants-flow.txt" | cut -c1-300
mkdir -p "$RUNNER_TEMP/asker/.github"; cp -r .github/scripts .github/gpu "$RUNNER_TEMP/asker/.github/"
mkdir -p "$RUNNER_TEMP/asker/lab"; cp ../lab-files/ask.mjs "$RUNNER_TEMP/asker/lab/"
git clone -q --depth=1 "https://github.com/$GITHUB_REPOSITORY.git" "$RUNNER_TEMP/deep-one" || bad=1
GH_TOKEN=$TOKEN node "$RUNNER_TEMP/asker/lab/ask.mjs" "$RUNNER_TEMP/deep-one" > "$OUT/ask.log" 2>&1; code=$?; [ $code = 0 ] || bad=1
echo "LAB the question, put to GitHub for the last landings: exit $code after $(seconds) s"; sed 's/^/LAB   /' "$OUT/ask.log" | cut -c1-330
echo "LAB done after $(seconds) s"; exit $bad
