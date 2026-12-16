#!/usr/bin/env bash
# The production API image, built here from the tracked files as CI builds it from a fresh checkout, and the
# checkout's own image check run inside it: first as the branch has it, then with the default branch's manifests,
# which name no drizzle patch. Clean: the first exits 0 with every case passed; the second exits 1 on the drizzle
# case alone.
set -u
. .audit-lab/lib.sh
BEFORE=7d0cc735da6fdb73ce3ba4aab83ee1f87d592300
lab_step image-with-the-patch - . bash .audit-lab/image-check.sh
lab_note "the image built from the default branch's manifests (no drizzle patch): exits 1 on the drizzle case alone"
lab_old "$BEFORE" package.json pnpm-lock.yaml
lab_step image-without-the-patch - . bash .audit-lab/image-check.sh
