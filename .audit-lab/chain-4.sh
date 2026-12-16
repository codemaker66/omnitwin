#!/usr/bin/env bash
# The repository's own browser cases beside the Draw tools and the deck: the phone planner and the desktop
# planner's interactions, as its CI shards run them. Every step exits 0.
set -u
. .audit-lab/lib.sh
export PWTEST_SHARD_WEIGHTS="117:20:37:67:31:49:97:27"
told() { while IFS= read -r line; do lab_note "$line"; done < <(head -n 14 "$LAB_OUT/browser/$1/outcomes.txt" | cut -c1-330); }
lab_step browser-setup - . bash .audit-lab/browser-setup.sh
lab_step planner-shell-specs - . bash .audit-lab/browser-run.sh planner-shell e2e/editor-mobile-shell.spec.ts e2e/editor-interactions.spec.ts
told planner-shell
