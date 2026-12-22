# Venviewer

<!-- Every line here has to earn its place: docs/state/tasks/T-996-rules-that-earn-their-place.md says why each one is here, what else reads this file, and how to test a change. -->

A planning platform for event venues. Trades Hall in Glasgow is the first customer and comes first. `omnitwin` and `@omnitwin/*` are old names that the packages keep. `CLAUDE.md` imports this file; other coding agents read it directly.

## Finding your way

- Read only what the task touches. [The engineering map](docs/engineering/README.md) leads from each area to its code, its note and its checks.
- `GOAL.md` and `docs/state/tasks.md` are long histories: open them to choose what to work on next, or when something points you there.
- Many chats share this PC and this checkout. Check that none of them already has the work (open pull requests, task records on `origin/master`). Inspect git status before you edit, leave every change you didn't make, commit only the paths you name, and don't edit code while a check is reading it.
- Accepted decisions are in [the decision records](docs/architecture/adr/README.md). What Blake says now comes before them, and before this file. Old plans, audits, memories and proposed decisions are evidence, not instructions.
- The project's rules win over a skill's, wherever the skill comes from.

## What the code can't tell you

- This repository is public. Nothing private goes into a file, a commit message or a pull request: no secrets, no personal or account details, no folders on someone's computer. Before a push, run `node .github/scripts/public-lines.mjs --before-push`.
- The principle above every other: make everyone's life easier. Venue staff should end an eight-hour day proud, calm and unburdened. Beauty, yes; praise in the copy, never. Before visible work, read [the product brief](.claude/conventions/product-experience.md). Blake judges the look.
- Anything that shows loading or working uses `packages/web/src/components/shared/Activity.tsx` and names the real action ([how](.claude/conventions/loading-and-working-motion.md)). No other spinner, skeleton or made-up percentage.
- Nothing in the product invents a fact about the venue, a price, a person or a result. What nobody has recorded is shown as not recorded, and what is recorded keeps its source. Only a mock-up has made-up details: your report lists them, and they never go live.
- One venue must never see or change another's data. Check access on the server and validate what comes in. What is kept about people, and for how long, is a promise: don't widen it.
- `packages/api/.env` names the live database and may hold the live keys for mail, storage and sign-in. The API, and many scripts beside it, take from it whatever you haven't set yourself, so another `DATABASE_URL` alone is not enough: start none of them unless `DOTENV_CONFIG_PATH` points at a settings file of your own. Test routes and queries with the suites and a throwaway database ([how](.claude/skills/verify/SKILL.md)): a mock doesn't prove a transaction, an access rule or a live service.
- Ask Blake before anything that costs money, such as a rented GPU or a new database branch on Neon ([the note](docs/engineering/neon.md)), and before you read or change the live database by hand.
- Splats are drawn by native Three.js through a pinned and patched add-on. Read [the note](docs/engineering/native-splats.md) before you touch it.
- The scans and photographs of the hall can't be taken again. Never change or delete an original.
- TypeScript stays strict: no `any`, and nothing that pretends to work.

## What done means

- You have seen a fault happen before you fix it, where it really happens: in a browser with real touches and clicks, or against a throwaway database. Where you couldn't, the report says so. The fix leaves regression coverage of that same kind, a test that fails without it, and new behaviour gets a test too. A new browser test is also added to the four files in `.github/gpu/` that count every case (`browser-baseline.json`, `reconcile-browser.mjs` and its test, `README.md`), as in the last commit that added one, or a required check fails.
- You have walked through how it goes wrong for the person using it: the connection drops, the sign-in has expired, the answer never comes or comes too late, they press twice, they leave halfway, someone else saves in between. Each time the screen says what happened and what they can do, where they are looking, and claims no more and no less than it knows: when nobody can tell whether something went through, it says that. It holds on a phone, on a slow one, with a keyboard and with a screen reader.
- You have looked at a visible change in a browser at phone and desktop size, with something going wrong as well as right ([how](.claude/skills/verify/SKILL.md)). A claim about speed names the scene, the device and what you measured.
- You have read your own diff as the reviewer who would send it back, and fixed what they would find. The note that describes what you changed is still true.
- Before a pull request, `bash scripts/check.sh` passes in your own worktree: lint, types and the tests your change touches. CI runs the rest. Fix the cause of a failure; never weaken the check or lower the target.
- Product changes ship: the request already covers the pull request, the release and a look at the live page. Read and follow [the contract](.claude/conventions/shipping-changes.md) first: someone else reviews the change, and the release owner puts it live. "Quick" or "local only" means it stays on this PC until Blake says to ship it.
- The report says what you tested, what is live, what you left out, and by name any check you couldn't run. It never claims a number, a result or an approval you don't have.
- The task's record is its own file, `docs/state/tasks/T-NNN-short-name.md`, opened as [the protocol](docs/state/tasks.md#shepherd-protocol) says, and nothing new goes into `docs/state/tasks.md` or `docs/sessions/`. The release owner gives out the number.
- Open-ended work goes deeper before it goes bigger: you have done what the best person in that field would do and the request didn't mention, started from the raw material and not a summary, and found proof that isn't your own opinion. Deeper is better work on the same task: add no other features, and keep what already works.

## Closed doors

These are closed, whether or not a command is refused, and so is any way round them. If one is in the way, stop and say so.

- Secret files, showing a secret in any output, commands that throw away uncommitted work, deleting a copy or a backup of the live database (a new one gets an expiry date instead: [the note](docs/engineering/neon.md)), and migrations, seeds or data deletions run from a laptop.
- Deploys from a laptop.
- The one secret file you may read is the CMS one in `deploy-secrets`, and only for CMS work that Blake asked for.
- Edits to the three things that decide what passes: `.claude/settings*.json`, `.claude/hooks/` and `scripts/check.sh`.

## Local CMS credentials

Trades Hall fuzzylime CMS credentials are stored outside Git at
`C:/Users/blake/deploy-secrets/trades-hall-fuzzylime.json`.
Local filesystem access is required. Read only for authorized CMS work; never
print or commit the contents.
