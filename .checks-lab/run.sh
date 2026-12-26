#!/usr/bin/env bash
# The tests of .github as CI's job "Browser gate tooling" runs them, on the tree this branch carries, then that tree's own planted mistakes.
set -uo pipefail
OUT=$PWD/lab-out; LAB=$PWD/.checks-lab; mkdir -p "$OUT"; bad=0
# The workflow of the lab is no part of what is tried.
mv .github/workflows/whole-lab.yml "$OUT/"
echo "LAB on $(. /etc/os-release; echo "$VERSION_ID"), node $(node --version), $(git --version), $(pgrep --version 2>&1 | head -1)"
tests() { # <name> <files>...
  local name=$1; shift; local at=$SECONDS
  node --test --test-reporter=tap "$@" > "$OUT/$name.log" 2>&1; local code=$?; [ $code = 0 ] || bad=1
  echo "LAB $name: exit $code after $((SECONDS - at)) s: $(grep -E '^# (tests|pass|fail|cancelled|skipped|todo) ' "$OUT/$name.log" | tr '\n' ' ')"
  grep -E '^ *not ok' "$OUT/$name.log" | head -20 | sed 's/^/LAB   /'
  [ $code = 0 ] || grep -E -A 14 '^not ok' "$OUT/$name.log" | head -80 | sed 's/^/LAB   /'
  grep -E '# SKIP' "$OUT/$name.log" | head -8 | sed 's/^/LAB   skipped: /'
}
case $1 in
all)
  tests gpu .github/gpu/*.test.mjs
  tests scripts .github/scripts/*.test.mjs
  python3 -m unittest discover -s .github/gpu -p 'test_*.py' > "$OUT/python.log" 2>&1; code=$?; [ $code = 0 ] || bad=1; echo "LAB python: exit $code: $(grep -E '^(Ran|OK|FAILED)' "$OUT/python.log" | tr '\n' ' ')"
  # The same file again and again on a machine that is kept busy, three at a time: a test that races shows itself here.
  for _ in $(seq $((3 * $(nproc)))); do (while :; do :; done) & done; red=0
  for round in $(seq 10); do
    for n in 1 2 3; do node --test --test-reporter=tap .github/scripts/silent-downloads.test.mjs > "$OUT/often-$round-$n.log" 2>&1 & pids[$n]=$!; done
    for n in 1 2 3; do wait "${pids[$n]}" || { red=$((red + 1)); grep -E -A 12 '^not ok' "$OUT/often-$round-$n.log" | head -30 | sed "s/^/LAB   round $round: /"; }; done
  done
  kill $(jobs -p) 2>/dev/null; echo "LAB often: $red of 30 red on a machine with $((3 * $(nproc))) busy loops, after $SECONDS s"; [ $red = 0 ] || bad=1 ;;
plants-0) python3 "$LAB/plants.py" 0 2 2>&1 || bad=1 ;;
plants-1) python3 "$LAB/plants.py" 1 2 2>&1 || bad=1 ;;
esac
[ -z "$(git status --porcelain --untracked-files=no | grep -v whole-lab.yml)" ] || { echo "LAB something was left changed"; git status --porcelain --untracked-files=no; bad=1; }
echo "LAB done after $SECONDS s"; exit $bad
