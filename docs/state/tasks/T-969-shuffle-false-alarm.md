# T-969: the shuffle test fails by chance no more than once in ten million runs, and still catches a biased shuffle

- Status: done. [#695](https://github.com/codemaker66/omnitwin/pull/695) merged on 21 December 2026 (master 275132518).
- Impact: 2. Effort: half a day. Dependencies: none.
- Source: `packages/api/src/__tests__/web-vitals-postgres.test.ts`, "leaves four given rows side by side among forty no more often than chance does", failed #686's run 50714574546 with "expected 150 to be less than 150". It held where one row landed, over 4,000 shuffles, strictly between 50 and 150 in each of 40 places.
- Terms: the bounds come from a stated family-wise false-alarm rate no worse than one in ten million, computed exactly; planted biased shuffles, among them the off-by-one that never leaves a row in place and the naive swap-with-any, each still fail it every time; a bound is never widened to the value seen.

## Cause

- By exact binomial sums (BigInt, over 40^4000), each place's count fell outside 51 to 149 by chance with probability 1.735205e-8 below and 1.358899e-6 above. Over 40 places that is a false alarm in at most 5.505006e-5 of runs, about one in 18,000. The failure seen, a count of 150, is one of those.
- The same test's side-by-side check, fewer than 12 of 4,000, failed by chance in 1.5e-7 of runs, not the "about once in ten million" its comment said.
- The check also had less power than it looked. It counted one row's place. The naive shuffle, which swaps each place with any place, leaves that row's place exactly even (its exact landing distribution is uniform), so no number of shuffles would have caught it.

## What has changed

- The test counts every row's place: 1,600 row-and-place counts over 60,000 shuffles, about 0.3 s here. It holds each count strictly between 1,252 and 1,762 (1,500 on average) and rows 0 to 3 side by side fewer than 56 times.
- The limits are computed in the test from two stated rates, by exact binomial sums in floating point: at most 0.5e-7 for the place counts (each count's two tails each at most 1.5625e-11, so 4.45e-8 for all 1,600 by the union bound) and at most 0.5e-7 for side by side (2.62e-8 for 56 or more). The test as a whole fails by chance at most 7.1e-8 of runs. The limits are the widest that meet those rates; a test pins them, checks that one place further in breaks the rate, and checks the floating-point sums against the exact rational figure for the check they replace.
- Four planted shuffles each fail it, in tests of their own:
  - drawing from one place too few, which never leaves a row in place: 40 counts at nothing;
  - stopping one draw short: row 0 never lands second;
  - swapping each place with any place: row 1 lands first 1.35 times as often as chance, and three other counts are as far out. Each alone fails the check all but less than 1e-9 of the time; in two runs here about 230 counts were outside;
  - keeping a report's four rows together: side by side in every shuffle.
- The file's other checks: the six-orders test (800 to 1,200 of 6,000 each) fails by chance in 4.9e-11 of runs, already within the rate. The written-batch test that follows holds its rate within 0.0045 of 1/13 over 156,000 neighbouring pairs, about 6.7 standard deviations if the pairs were independent; they are not quite, and that figure was not computed exactly here.

## Open

- None known.
