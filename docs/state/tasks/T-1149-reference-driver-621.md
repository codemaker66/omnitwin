# T-1149: the graphics check accepts the reference workstation's new NVIDIA driver

- Status: In progress.
- Impact: 4. Effort: small. Dependencies: none. One value in the graphics check's profile, and its note. Nothing in the product changes.
- Source: the check's own refusal on 29 December 2026.

## What was wrong, and what changes

The required graphics check runs on one reference workstation, and `.github/gpu/worker-profile.json` names the exact runtime it may run on. An NVIDIA driver was
installed there on 29 December 2026: 621.47 in place of 616.92. Since then every result has been refused at publication ("Actual initial runtime differs"),
however good its numbers are, so no change that needs the check can land.

- The profile names 621.47. Every other value is as it was: Node 22.23.2, Playwright 1.59.1, Chromium 147.0.7727.15, the WSL kernel 6.18.58.1, the renderer.
- No limit, fixture, size, case or attachment changes, and the check still refuses any other driver.
- `.github/gpu/README.md` tells of it beside the re-pins of October and November.

## Notes

- 29 December 2026: the last check on 616.92 passed at 14:35 UTC. On 621.47 the five cases passed twice on master `ee40ebb7` (CI run 52589406819: the warm-up, and
  the first round in 42.0 s). A second round of the same run had four of five: orbiting the dollhouse showed two sustained stalls where one is allowed, while
  another test process was running on the workstation. That is a fault of the round's surroundings as far as can be told, not proof that the driver is as smooth.
- 30 December 2026: the owner approved the re-pin to 621.47. The approval is for this driver only: the next one is asked for again.

## Checks

- The runtimes that real runs wrote down, held against the profile of before and this one: both rounds on 621.47 were refused and are now accepted, and the last
  passed run on 616.92, accepted before, is now refused.
- The check's own suites, on Windows: 555 cases in the five JavaScript files (554 passed, one leaves itself out there) and 20 in `test_source_manifest.py`. The 11 in
  `test_run_worker.py` need Linux and passed on the workstation's own.
- This change's own required graphics check has to pass on 621.47, on a quiet workstation, before it lands. Its numbers go here.
- Not tried: the new driver in ordinary use of the planner, or any other graphics card.
