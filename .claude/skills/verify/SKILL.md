---
name: verify
description: How to check a change in this repository by really running it the way someone would use it, from a fresh clone, without a screen and with test data only. Use before committing a change to packages/web, packages/api, packages/types or a tool, and before saying a change works. It starts the whole product (web app, API and database) with one command and looks at any page as a named member of staff, on a computer and on a phone.
---

# Verify a change by running it

Tests that pass do not show that the change works. Go through the part that changed as a user would, try one
thing that should fail, and show the output or a screenshot. Everything here runs on Ubuntu from a fresh clone
(a cloud session or CI) and in Git Bash on Windows. It needs no real credentials, no API keys and no production
data; never point a test at `DATABASE_URL` from a `.env` file.

| What changed | How to check it |
| --- | --- |
| Something a person does from start to end: a booking, a quote, a day's sheet | [The whole product, nothing pretended](#2-the-whole-product-nothing-pretended) |
| A page, how it looks, or what it says when something fails | [`verify-page`](../../../packages/web/.claude/skills/verify-page/SKILL.md): the browser cases, with any answer of the API made up on purpose |
| A route, a query, an access rule or a migration | [`verify-route`](../../../packages/api/.claude/skills/verify-route/SKILL.md): the API's suites, against a throwaway PostgreSQL |
| Shared types | [Shared types](#3-shared-types), then the two above for the code that reads them |

Most changes need two of these: a refusal or a lost connection is easiest to make up on a page, and only the whole
product shows that the page and the API agree.

## 1. Have the packages installed

On a PC that several sessions share, work in a worktree that already has its packages: a full install can take
half an hour. If `node_modules` is a link to another worktree's, never install through it. In a cloud session or a
clone of your own:

```bash
corepack enable                          # gives pnpm 9.15.4, the version package.json pins
pnpm install --frozen-lockfile
```

Then, anywhere:

```bash
pnpm --filter @omnitwin/types build      # the API, the web app and their tests import its build
git diff --name-only origin/master...HEAD   # what changed, to pick the steps below
```

Run `bash scripts/check.sh` first: lint, types and the tests related to the changed files. The steps below are
what it cannot do.

## 2. The whole product, nothing pretended

One command starts the web app, the real API and a throwaway PostgreSQL, with a made-up venue, its staff and its
bookings, and clears all of it away afterwards. It needs Docker, or PostgreSQL installed (the script says where it
looks), and takes a minute or two. Where other programs keep the disk busy the first start can take ten: begin with
`--hold` there, and look at pages once it is up.

```bash
bash .claude/skills/verify/whole-app.sh            # does the office's everyday jobs in a browser, counts every click
bash .claude/skills/verify/whole-app.sh job-16     # one of them (packages/web/e2e/journeys holds them)
bash .claude/skills/verify/whole-app.sh --hold     # starts it and leaves it up, for you to use
```

While `--hold` runs, look at any page as any of the made-up people, on a computer and on a phone. It saves both
pictures, and says every error on the page, every refused request and whether the page is wider than the screen. The
app takes 200 requests a minute from somebody who works at a venue and 100 from anybody else: when several looks have
used them up, the tool says so, waits and looks once more.

```bash
node .claude/skills/verify/look.mjs manager /dashboard
node .claude/skills/verify/look.mjs guest /plan
```

Then use the change, not only look at it. Put what the person would do in a small file outside the repository and pass
it with `--do`; read back what was stored by opening the page again as somebody else:

```js
// steps.mjs: node .claude/skills/verify/look.mjs manager /dashboard --do steps.mjs
export default async function ({ page, size }) {
  await page.getByRole('button', { name: 'Find' }).click();
  await page.keyboard.type('Drummond');
  // ... then one thing that should fail: press twice, leave halfway, or lose the connection
  await page.context().setOffline(true);
}
```

Open the pictures and look at them as the person who will use the page. One stack runs at a time on a machine: if the
port is taken, another session is testing, so wait for it and never stop a container that you did not start. An
everyday job that has no journey yet, and that your change makes possible, gets one
([how](../../../packages/web/e2e/journeys/README.md)).

## 3. Shared types

Rebuild it, then typecheck and test both sides that use it:

```bash
pnpm --filter @omnitwin/types build
pnpm --filter @omnitwin/api --filter @omnitwin/web typecheck
```

Then check the web and API code that reads the changed contract, with `verify-page` and `verify-route`.

## 4. What to report

The commands you ran with their results, the screenshot paths, and what you could not check here: the real
sign-in, GPU performance, the production build and the live site. CI checks the build and the GPU gates, and the
live check follows the deploy ([the shipping contract](../../conventions/shipping-changes.md)). If a step above no
longer works, fix this file in the same change and say what was wrong.
