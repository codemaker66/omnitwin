# T-NNN: small things in the tools, second batch

- Status: In progress.
- Impact: 2. Effort: small. Dependencies: none. No migration and no new setting.
- Source: findings of the reviews of 2026.

## What changes

1. **A browser run on a port that was chosen takes no server that stands there.** With `E2E_PORT` Playwright used whatever answered on that port, so a case could pass against another
   checkout's pages. It stops now and says that the port is in use. Whoever starts a server of their own gives `E2E_START_SERVER=false` beside the port, and the guide says so
   (`packages/web/.claude/skills/verify-page/SKILL.md`). Without `E2E_PORT` nothing changes.
2. **Two checks that are run by hand end with an error when they found one.** `visual-check.mjs` and `arrival-budget.mjs` printed "fail" and ended as if all were well. A step that
   `visual-check.mjs` had to skip counts as not checked, and so does a load in which `arrival-budget.mjs` saw nothing drawn or the page threw. `visual-check.mjs` came to its end no more:
   it pressed a button that the lighting panel lost in October, and looked for a list that the guests panel shows another way now. A test holds what it presses there against those panels.
3. **`VITE_SENTRY_TRACES_SAMPLE_RATE` is gone.** The site sends errors and no traces: nothing in it ever started one, so the setting did nothing. The API's setting of a like name does
   what it did.
4. **What the list of assistants' sites is for** stands right beside it in `public-mcp.ts`: their servers may call with their site's name, and a page open there still cannot read an
   answer. Only the comment changes.

## When it goes wrong

- A script of somebody's own that started a server and gave only `E2E_PORT` stops at once with Playwright's sentence about the port. `E2E_START_SERVER=false` is what it needs.
- A site that is still built with the old setting ignores it.

## Checks

- `playwright-config.test.ts` (the real configuration, loaded once for each way of calling it), `hand-run-scripts.test.ts`, `sentry.test.ts`; types and lint of both packages.

## Going back

A plain revert. Nothing is stored in another way.
