---
name: verify-page
description: How to check a change to a page of the web app in a real browser, on a computer and on a phone, with the API's answers made up so that a refusal, a lost answer or a slow one can be tried on purpose. Use for any change under packages/web before saying it works.
---

# Verify a page

For a job that goes through the real API and database, use [`verify`](../../../../../.claude/skills/verify/SKILL.md)
instead: its `whole-app.sh` starts everything. This is for what one page does, says and looks like.

The end-to-end specs in `packages/web/e2e` start the Vite dev server themselves, answer the API with mocked
routes (`page.route`) and sign in through the dev build's test bypass (`signInAs` in
`e2e/support/planner-save-server.ts`), so they need no API, database or sign-in key.

```bash
pnpm --filter @omnitwin/web exec playwright install chromium   # once per machine; on a Linux that lacks
                                         # Chromium's libraries or Xvfb, add --with-deps, as root
cd packages/web
port=$(node -e 'const s = require("net").createServer().listen(0, "127.0.0.1", () => { console.log(s.address().port); s.close(); })')
E2E_WARM_UP=1 E2E_PORT=$port pnpm exec playwright test e2e/<the spec for this area>.spec.ts --update-snapshots=none
```

Take a free port for every run, as above. Without `E2E_PORT` Playwright uses, outside CI, whatever server already
answers on the usual port, so a spec can pass against another worktree's code. On a port that you name it takes no
server that stands there: the run stops and says that the port is in use. `E2E_WEB_SERVER=preview` goes by no named
port: it is always 4176, and outside CI it takes a server that stands there.

`E2E_WARM_UP=1` loads the planner once before the first test, as CI does, so a freshly started dev server does
not spend the first test's time limit. On a slow disk the first start can outlast even that: start the server
yourself on a free port, with `pnpm dev --host 127.0.0.1 --port <port> --strictPort` (it stops if the port has been
taken meanwhile), open a page once, run the specs with that number as `E2E_PORT` and with `E2E_START_SERVER=false`,
and stop that server, and no other, when you are done. On Linux without a display, put `xvfb-run --auto-servernum` in front for specs that draw
the 3D planner. In PowerShell set each variable first, as in `$env:E2E_WARM_UP=1`.

If no spec covers the changed part, add one beside the others, built the same way, which:

- opens the changed page and does what a venue professional would do there;
- tries one thing that should fail: a refused save, an empty or invalid entry, or the mocked API answering 403 or
  500, and checks that the page says so plainly and nothing is lost;
- saves a screenshot with `await page.screenshot({ path: "test-results/verify-<name>.png", fullPage: true })`.

Do it at both sizes, 1440 by 900 and 390 by 844, and open the pictures: a page that is right on one is often wrong on the
other. Then go through [what done means](../../../../../AGENTS.md#what-done-means) for the person: the connection drops,
the sign-in has expired, the answer comes too late, they press twice.

## As CI runs it

CI's cases open the app built once, not the development server. A case that passes here and fails there is run the same way:

```bash
pnpm --filter @omnitwin/web exec vite build --config e2e/vite.built.config.ts --mode development
E2E_WEB_SERVER=built E2E_PORT=$port pnpm --filter @omnitwin/web e2e e2e/<spec>.spec.ts
```

## As the live site serves it

What the live site serves is a release build, not the development server. For its size, its first load or anything that
build changes, make it with `pnpm --filter @omnitwin/web build` and run the case with `E2E_WEB_SERVER=preview`.

## What to report

Report the spec's output and the screenshot's path. A spec that sets up a real save between two browsers can use
the in-memory layout server in `e2e/support/planner-save-server.ts`.
