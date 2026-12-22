// On a hosted runner only: slows React's scheduler in every web test, so that work split over two of its turns really is split, as on a busy machine.
// Written into the checkout's own test set-up, which this run throws away afterwards.
import { appendFileSync } from "node:fs";
if (process.env.GITHUB_ACTIONS !== "true") { console.log("this runs only on a hosted runner"); process.exit(4); }
appendFileSync("packages/web/src/test/vitest-setup.ts", `
import { beforeEach as beforeEachSlow, vi as slowVi } from "vitest";
beforeEachSlow(() => { let extra = 0; const real = performance.now.bind(performance); slowVi.spyOn(performance, "now").mockImplementation(() => { extra += 6; return real() + extra; }); });
`);
