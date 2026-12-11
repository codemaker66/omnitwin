# T-868: faster CI and the rule edits that go with it

- Status: done; one follow-up is open (below)
- Impact: 4. Effort: 2 days. Dependencies: none.
- Source: the founder's request of 10 December 2026 to find why a requested change takes hours, and his choice of the CI and rule fixes from the measurement.

## What shipped

- #574, merged 11 December 2026 as ebf628e9e. The required Test check runs as four parallel jobs, and a job named Test passes only when all four did. A pull request that changes nothing but the record files skips every other job. Its own run took 17.4 minutes; the 166 pull-request runs of the week before took a median of 32.8.
- #577, merged 11 December 2026 as 6d823731c. A quick or local-only change stays local. Small changes take a short path. Each task keeps one record file. Routine work runs at high effort.

## Checked

- A failed scope job fails Test and the browser release gate: #576 (closed without merging), run 48643507232.
- The release review of #574 found no blocker. It tried 33 adversarial commits and 13 planted faults against the fast path, and each failed closed.
- #574's own run: 48642458705.

## Notes

- 11 December 2026: this file is the first pull request of records alone (#579).
- 11 December 2026, the fast path's first live run: run 48846922034 on that pull request finished in 35 seconds. The scope job found `.github` unchanged from its base, the rule found one changed file and called it records only, and the committed-source policy accepted the head. `Test` passed on that decision. Every other job was skipped, the GPU check among them, and all six required checks were satisfied.

## Open

- One follow-up pull request for the release review's two minor points and its comment wording: allow the fast path only when the base is the default branch, and add a tooling test that fails when code outside the docs starts reading the record files.
