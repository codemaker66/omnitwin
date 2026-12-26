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
tests gpu .github/gpu/*.test.mjs
tests scripts .github/scripts/*.test.mjs
python3 -m unittest discover -s .github/gpu -p 'test_*.py' > "$OUT/python.log" 2>&1; code=$?; [ $code = 0 ] || bad=1; echo "LAB python: exit $code: $(grep -E '^(Ran|OK|FAILED)' "$OUT/python.log" | tr '\n' ' ')"
[ ! -e "$LAB/plants.sh" ] || . "$LAB/plants.sh"
[ -z "$(git status --porcelain --untracked-files=no | grep -v whole-lab.yml)" ] || { echo "LAB something was left changed"; git status --porcelain --untracked-files=no; bad=1; }
echo "LAB done after $SECONDS s"; exit $bad
