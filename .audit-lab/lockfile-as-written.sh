#!/usr/bin/env bash
# Is the branch's lockfile what pnpm itself writes? `lab_old` has put the default branch's lockfile in place (no
# drizzle patch in it), beside the branch's manifest and patch file. pnpm then works out the lockfile again from
# that, and it must come out as the branch committed it, apart from the `deprecated:` notes the registry has
# changed since the lockfile was written: those are left out of both sides, and every line left out is printed.
# Exits 0 only then.
set -u
ROOT="$(git rev-parse --show-toplevel)"
cd "$ROOT" || exit 2
git diff --quiet HEAD -- pnpm-lock.yaml && { echo "Error: the lockfile in place is the branch's own, not the default branch's"; exit 2; }
pnpm install --lockfile-only --no-frozen-lockfile --ignore-scripts 2>&1 | tail -n 15
T="${RUNNER_TEMP:-/tmp}/lockfile-$$"
mkdir -p "$T"
git show HEAD:pnpm-lock.yaml > "$T/committed.yaml"
node .audit-lab/without-deprecated.mjs "$T/committed.yaml" "as committed" > "$T/committed-kept.yaml"
node .audit-lab/without-deprecated.mjs pnpm-lock.yaml "as pnpm wrote it" > "$T/written-kept.yaml"
if diff -u "$T/committed-kept.yaml" "$T/written-kept.yaml"; then
  echo "pnpm wrote the lockfile as the branch has it, every deprecated note aside"
  grep -n "drizzle-orm" pnpm-lock.yaml | head -n 8
  exit 0
fi
echo "Error: pnpm writes the lockfile otherwise than the branch has it (the difference is above)"
exit 1
