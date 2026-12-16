#!/usr/bin/env bash
# Is the branch's lockfile what pnpm itself writes? `lab_old` has put the default branch's lockfile in place (no
# drizzle patch in it), beside the branch's manifest and patch file. pnpm then works out the lockfile again from
# that, and it must come out byte for byte as the branch committed it. Exits 0 only then.
set -u
ROOT="$(git rev-parse --show-toplevel)"
cd "$ROOT" || exit 2
git diff --quiet HEAD -- pnpm-lock.yaml && { echo "Error: the lockfile in place is the branch's own, not the default branch's"; exit 2; }
pnpm install --lockfile-only --no-frozen-lockfile --ignore-scripts 2>&1 | tail -n 15
if git diff --exit-code HEAD -- pnpm-lock.yaml; then
  echo "pnpm wrote the lockfile byte for byte as the branch has it"
  exit 0
fi
echo "Error: pnpm writes the lockfile otherwise than the branch has it (the difference is above)"
exit 1
