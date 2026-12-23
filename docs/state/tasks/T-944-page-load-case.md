# T-944: the page-load case has room inside its 10 s

- Status: done. [#691](https://github.com/codemaker66/omnitwin/pull/691) merged on 21 December 2026 (master e814e62ba); its own run passed every browser shard with no retry, the page-load case on its first try.
- Impact: 2. Effort: 1 day. Dependencies: none.
- Source: `packages/web/e2e/performance.spec.ts:38`, "page loads within 10 seconds", went over its 10 s three times on 16 December 2026, each time on shard 5 (10,241, 10,058 and 10,262 ms), and passed on its retry. The browser release gate refuses a retried case. Its times before were 7.2 to 8.8 s.
- Terms: the 10 s stays. The measure may be steadier or the load faster, never the number looser. Say whether it times what a visitor loads.

## Cause

- On hosted runners, sixteen loads each on six machines: the built site, as a visitor loads it (a preview of `pnpm build`), showed the canvas in 0.50 to 1.30 s in 96 loads of 96, with no task of 150 ms or more before it. The development server, as CI's browser shards serve the app, fell into two clusters on the same machine, about 1.7 to 3.6 s or 5.5 to 9.1 s.
- The page's own record, taken every 100 ms, shows the canvas laid out and shown at 1.8 to 3.6 s in every one of the 46 slow loads. What the slow loads add is the runner's view of it. In 43 of them the planner's first render-pipeline compile, 2.2 to 3.5 s in CI's software drawing, began within 0.6 s of the canvas appearing. The runner's check that the canvas is visible needs a turn on the page's main thread, so it waited for the compile and for a gap between the frames drawn after it.
- So the case measured when the runner could look, not when the page showed the canvas. The compile's own cost in software belongs to the planner's first compile, not to this case.

## What has changed

- #691: the page records when it first shows a canvas, on its own clock from the tab's first navigation, and the case checks that time against the same 10 s. It still waits for the canvas as before. A comment in the case says that it times the development server, and gives the built site's figures.

## Open

- None. T-965 moved the case to the built site, in a job of its own on the Build job's dist, against a budget set from the built site's measured loads.
