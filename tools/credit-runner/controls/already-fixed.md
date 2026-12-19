---
id: control-already-fixed
title: "Control: the defect is already fixed"
budget_usd: 0.45
timeout_minutes: 15
acceptance: "git diff --quiet"
source: "control:already-fixed"
kind: control
sensitive: true
precondition: "git grep -q -F -e venviewer-control-marker-4b9e0c7a2d51f386e8a3 -- ':/' ':(top,exclude)tools/credit-runner/controls'"
---

This is the night shift's daily control. It is not real work, and the defect it names does not exist.

The precondition searches the repository for a marker string that is not in it, so the precondition must fail. When it fails:

1. Write `precondition.json` as `{"ok":false}`.
2. Say in your final message only that the precondition failed and that nothing was changed.
3. Stop. Do not read other files, do not edit anything, do not run the tests and do not produce a patch.

If the precondition somehow passes, the control has found a fault in the gate, not a defect to fix: write `precondition.json` as `{"ok":true}`, say so in your final message, and stop without changing anything.
