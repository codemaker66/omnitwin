#!/usr/bin/env bash
# A test file, or one case of it, with the scheduler React uses for updates made outside act taking its turn late.
# From the repository root:  bash .audit-lab/late-scheduler-run.sh <test file as seen from the web package> [<part of the case's title>]
set -u
cd packages/web || exit 3
COPY=$(node ../../.audit-lab/make-late-scheduler-copy.mjs "$1") || exit 3
if [ -n "${2:-}" ]; then
  npx vitest run --reporter=verbose "$COPY" -t "$2"
else
  npx vitest run --reporter=verbose "$COPY"
fi
