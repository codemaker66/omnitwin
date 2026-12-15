#!/usr/bin/env bash
# Shared by this lane's chains; source it after lib.sh. It takes the pass, the allergy pass, the scheduled script
# and the admin routes as they were before the change and names them zz-lab-..., so a probe can run both codes in
# one process, and it says which files a probe needs beside it for its one step.
BEFORE=27c17a0b291e02cb71f9b199e312bbb680500f93
SRC=packages/api/src
TAKEN=.audit-lab/probes
git fetch --quiet --depth=1 origin "$BEFORE" || { echo "could not fetch the commit before the change"; exit 2; }
git show "$BEFORE:$SRC/services/piece-note-retention.ts" > "$TAKEN/zz-lab-pass-before.ts"
git show "$BEFORE:$SRC/services/dietary-retention.ts" \
  | sed 's#"\./piece-note-retention\.js"#"./zz-lab-pass-before.js"#' > "$TAKEN/zz-lab-dietary-before.ts"
git show "$BEFORE:$SRC/scripts/run-cleanup.ts" \
  | sed 's#"\.\./services/dietary-retention\.js"#"../services/zz-lab-dietary-before.js"#' > "$TAKEN/zz-lab-run-cleanup-before.ts"
git show "$BEFORE:$SRC/routes/admin.ts" \
  | sed 's#"\.\./services/dietary-retention\.js"#"../services/zz-lab-dietary-before.js"#' > "$TAKEN/zz-lab-admin-before.ts"
grep -q 'zz-lab-pass-before' "$TAKEN/zz-lab-dietary-before.ts" && grep -q 'zz-lab-dietary-before' "$TAKEN/zz-lab-run-cleanup-before.ts" \
  && grep -q 'zz-lab-dietary-before' "$TAKEN/zz-lab-admin-before.ts" && grep -q 'removeLapsedPieceNotes' "$TAKEN/zz-lab-pass-before.ts" \
  || { echo "a file from before the change was not taken as expected"; exit 2; }

# What every probe may import, for the NEXT lab_step only.
beside_it() {
  lab_probe zz-lab-kit.ts "$SRC/__tests__/zz-lab-kit.ts"
  lab_probe zz-lab-slow-link.ts "$SRC/__tests__/zz-lab-slow-link.ts"
  lab_probe zz-lab-other-forms.ts "$SRC/services/zz-lab-other-forms.ts"
  lab_probe zz-lab-pass-before.ts "$SRC/services/zz-lab-pass-before.ts"
  lab_probe zz-lab-dietary-before.ts "$SRC/services/zz-lab-dietary-before.ts"
  lab_probe zz-lab-run-cleanup-before.ts "$SRC/scripts/zz-lab-run-cleanup-before.ts"
  lab_probe zz-lab-admin-before.ts "$SRC/routes/zz-lab-admin-before.ts"
}

# probe_step <label> <fault name or -> <probe test file> [vitest arguments...]
probe_step() {
  local label="$1" fault="$2" file="$3"; shift 3
  beside_it
  lab_probe "$file" "$SRC/__tests__/$file"
  lab_step "$label" "$fault" packages/api npx vitest run "src/__tests__/$file" "$@"
}

# suite_step <label> <fault name or -> <committed test file> [vitest arguments...]
suite_step() {
  local label="$1" fault="$2" file="$3"; shift 3
  lab_step "$label" "$fault" packages/api npx vitest run "src/__tests__/$file" "$@"
}
