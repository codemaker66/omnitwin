#!/usr/bin/env bash
# Shared by this lane's chains; source it after lib.sh. It takes the two note passes as two earlier commits have
# them, beside the ones on this tree: "before" is the code the change starts from, "reviewed" the change as it was
# before this one. They are named zz-lab-..., so a probe can run all three in one process.
BEFORE=27c17a0b291e02cb71f9b199e312bbb680500f93
REVIEWED=56b8a3d7db0b6b9c8960b878c9fe6723692d8230
SRC=packages/api/src
TAKEN=.audit-lab/probes
take() {
  local commit="$1" name="$2"
  git fetch --quiet --depth=1 origin "$commit" || { echo "could not fetch $name"; exit 2; }
  git show "$commit:$SRC/services/piece-note-retention.ts" > "$TAKEN/zz-lab-pass-$name.ts"
  git show "$commit:$SRC/services/dietary-retention.ts" \
    | sed "s#\"\\./piece-note-retention\\.js\"#\"./zz-lab-pass-$name.js\"#" > "$TAKEN/zz-lab-dietary-$name.ts"
  grep -q "zz-lab-pass-$name" "$TAKEN/zz-lab-dietary-$name.ts" && grep -q 'removeLapsedPieceNotes' "$TAKEN/zz-lab-pass-$name.ts" \
    || { echo "a file of $name was not taken as expected"; exit 2; }
}
take "$BEFORE" before
take "$REVIEWED" reviewed

# probe_step <label> <fault name or -> <probe test file> [vitest arguments...]      its notes go to notes/
probe_step() {
  local label="$1" fault="$2" file="$3"; shift 3
  lab_probe zz-lab-kit.ts "$SRC/__tests__/zz-lab-kit.ts"
  lab_probe zz-lab-slow-link.ts "$SRC/__tests__/zz-lab-slow-link.ts"
  for name in before reviewed; do
    lab_probe "zz-lab-pass-$name.ts" "$SRC/services/zz-lab-pass-$name.ts"
    lab_probe "zz-lab-dietary-$name.ts" "$SRC/services/zz-lab-dietary-$name.ts"
  done
  lab_probe "$file" "$SRC/__tests__/$file"
  lab_step "$label" "$fault" packages/api env LAB_NOTES="$label" npx vitest run "src/__tests__/$file" "$@"
}
