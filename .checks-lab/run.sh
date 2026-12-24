#!/usr/bin/env bash
# A landing is not tested twice: all of the checks' own tests, here and on the commit before; the fast check; the question itself.
set -uo pipefail
OUT="$PWD/lab-out"; LAB="$PWD/.checks-lab"; bad=0
tooling() { # tooling <name>: all of the checks' own tests of the tree that is checked out
  node --test --test-concurrency=4 .github/scripts/*.test.mjs .github/gpu/*.test.mjs > "$OUT/$1.log" 2>&1; local code=$?
  echo "LAB $1: exit $code"; grep -E '^# (tests|pass|fail|cancelled|skipped) ' "$OUT/$1.log" | sed 's/^/LAB   /'
  [ $code -eq 0 ] || { bad=1; grep -nE '^not ok|^    not ok' "$OUT/$1.log" | head -20 | sed 's/^/LAB   /'; }
}
clean_lab() { git rm -rq --cached .checks-lab .github/workflows/whole-lab.yml && mv .github/workflows/whole-lab.yml "$RUNNER_TEMP/" && git config user.name lab && git config user.email lab@example.invalid; }
case "$1" in
  # The lab's own workflow is not the repository's: its files are taken out first, and the tests read what is tracked.
  tooling) clean_lab; git commit -qm 'the tree under test'; tooling tooling ;;
  tooling-parent) P=$(git log --format=%H --grep='Whole-project lab' --invert-grep -1); echo "LAB parent $P"; cp -r "$LAB" "$RUNNER_TEMP/lab"; git switch -q --detach "$P" && tooling tooling-parent || bad=1 ;;
  check)
    clean_lab; git commit -qm 'the tree under test'
    CHECK_SECONDS=1200 bash scripts/check.sh > "$OUT/check.log" 2>&1; bad=$?; tail -40 "$OUT/check.log" | sed 's/^/LAB /' ;;
  ask)
    # As the job stands on a push to master: one commit deep, with the run's own read-only token.
    git clone -q --depth=1 "https://github.com/$GITHUB_REPOSITORY.git" "$RUNNER_TEMP/deep-one" || exit 9
    node "$LAB/ask.mjs" "$RUNNER_TEMP/deep-one" 2>&1 | tee "$OUT/ask.log" | sed 's/^/LAB /'; bad=${PIPESTATUS[0]} ;;
esac
echo "LAB PART $1: $([ "$bad" -eq 0 ] && echo GREEN || echo RED)"
exit "$bad"
