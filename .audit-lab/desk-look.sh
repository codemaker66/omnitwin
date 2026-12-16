#!/usr/bin/env bash
# Appends the owner's look to the proposals desk's own browser file for this step only (the step puts the file
# back), runs only those cases through the repository's browser command, and keeps the stills under the results.
set -u
mkdir -p "$LAB_OUT/stills"
cat .audit-lab/probes/desk-look-addition.ts >> packages/web/e2e/proposals-desk.spec.ts
bash .audit-lab/browser-run.sh desk-look e2e/proposals-desk.spec.ts --grep "a look for the owner"
rc=$?
ls -l "$LAB_OUT/stills"
exit "$rc"
