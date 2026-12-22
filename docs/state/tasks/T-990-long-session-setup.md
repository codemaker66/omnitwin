# T-990: long sessions check their own work, and agents stay out of what cannot be undone

- Status: in review, as a pull request from `claude/t990-long-session-setup`, opened on 21 December 2026 on Blake's
  go-ahead. Not merged. It changes the release tooling's rules, so it takes the full review path.
- Impact: 3. Effort: half a day. Dependencies: none.
- Source: Blake asked on 19 December 2026 to apply the claude.dev article "Rethinking Claude Code best practices"
  (16 December 2026) to this repository: steering by setup rather than by prompt, deny rules for what cannot be
  undone, checks a session has to pass before it stops, and a review guide.

## What has changed

- `.claude/settings.json`
  - Removed the allow rules for a direct push to master (the master ruleset refuses one: it requires a pull
    request), for `mcp__railway__deploy` (an allow rule skips auto mode's check) and for seven Railway tool names
    that no longer exist. Removed the `autoMode` block: Claude Code reads `autoMode` only from a person's own
    settings, never from a repository's, and its text described direct pushes that the ruleset now refuses.
  - Added deny rules, which Claude Code applies before auto mode's check sees a call: reading the secret files
    (`.env` and its local and environment variants at any depth, `*.key`, the saved production sign-in in
    `.smoke/`, the customer list); commands that throw away uncommitted work (`git reset --hard`,
    `git checkout -- …` with or without a commit, `git checkout .`, `git checkout -f`, `git switch -f` and
    `--discard-changes`, `git restore`, `git clean`, dropping or clearing stashes, removing a worktree with
    `--force`), also when written as `git -C <folder> …`; migrations, seeds and data deletion run from a laptop
    (`drizzle-kit migrate` and `push`, the API's `db:migrate`, `db:seed` and retention `cleanup`, also through
    `pnpm --dir` or `-C`, and the scripts behind them run straight with `tsx`: `apply-migration-*`, any `apply-*`
    with `--apply`, `run-cleanup`, `seed` and `seed-customers`), because `packages/api/.env` names the production
    database and `deploy.yml` owns migrations; deploys from a laptop (`vercel --prod`, `railway up`, `redeploy`,
    `down`, `delete`) and `gh repo delete`. Every shell rule is written for the Bash tool and again for the PowerShell
    tool, because a rule matches only its own tool. These MCP tools are denied by name on any server: `deploy`,
    `remove_service`, `remove_volume`, `delete_project`, `delete_postgres_database`, `reset_from_parent` and
    `delete_repository`.
  - Agents may not edit the files that decide what passes: `.claude/settings.json`, `.claude/settings.local.json`,
    `.claude/hooks/` and `scripts/check.sh`.
  - A Stop hook runs `.claude/hooks/on-stop.sh` in cloud sessions, with a 15-minute limit.
- `.claude/hooks/on-stop.sh`: the article's hook, with one message added. In a cloud session it runs
  `scripts/check.sh`; while that fails it sends Claude back with the last 80 lines, and after three failed tries it
  lets Claude stop with a notice. When a check was stopped at the time limit, or had no time to start, it lets
  Claude stop and names that check to the person. In a local session it does nothing, because hooks run outside any
  sandbox.
- `scripts/check.sh`: the fast checks before a pull request, for what differs from origin/master (committed or
  not): ESLint on the changed source files, tsc on the changed packages and those that depend on them, the Vitest
  tests related to the changed files, and the public-lines check on commits not yet pushed. It works out what
  changed first: a change that needs no installed packages, such as documentation, ends after the public-lines
  check. Only a cloud session installs packages, and only when they are missing or pnpm's own copy of the lockfile
  differs from the repository's. Elsewhere missing packages are a failure that says so, and a `node_modules` that is
  a link to another worktree's is used as it is, everywhere. It rebuilds the shared types when their build is older
  than their source, and stops any step that would run past 13 minutes and reports it as left to CI, which does not
  count as a failure. It says when no test ran for a package that changed. It ends with the last lines of each
  failed check and their list, so that the hook's last 80 lines name what failed. The public-lines check runs first
  and outside the limit. It calls each package's own ESLint and Vitest directly: through `pnpm exec`, a failing
  command can be reported on Windows as "command not found".
- `.claude/skills/verify/SKILL.md`: how to check a change by running it, from a fresh clone, without a screen and
  with test data only: the end-to-end specs with mocked routes and the dev build's sign-in bypass for the web app,
  `app.inject` suites and disposable PostgreSQL for the API. Each run takes a free port for the web app, and a
  container named after its worktree, which is the only one it removes. The PostgreSQL suites accept two fixed ports
  only, so one session at a time can run them; another is told to wait. With a skill named `verify`, Claude Code
  tells Claude to follow it before each commit.
- `REVIEW.md`: what failure means here (tenancy, personal data, bookings and money, stored data), evidence as a
  file and a line, where to look harder, and at most five Nits. Code Review and `/code-review` read it from the
  default branch, so it counts once merged.
- `AGENTS.md`: one paragraph naming `scripts/check.sh`, the verify skill and what the deny rules close, so that
  Codex, auto mode and cloud project threads, which do not all load the rules, read it too.
- `.gitattributes`: LF line ends for the two bash scripts, which a CRLF checkout would break in Git Bash.
- `.github/scripts/record-only-scope.known-mentions.json`: the line of `check.sh` that leaves changed markdown files
  out, with the reason that it reads none. The record-only scan asks for that of any new line that names them.

## Decisions

- Agents keep merging. The article denies `gh pr merge`, but the shipping contract has the release owner merge a
  green pull request; the master ruleset's six required checks, with no bypass, stay the gate.
- No CODEOWNERS: every pull request is opened by the account that would have to approve it, so a code-owner review
  cannot be required.
- No sandbox settings: Claude Code's sandbox runs on macOS, Linux and WSL2, not on native Windows.
- `.github/workflows/` is not locked: agents maintain CI (T-920, T-921). GitHub runs a pull request's own copy of
  the workflow, so a weakened one can still pass the required checks, which are known by name only: review has to
  catch it in the diff.
- The hook is written as a shell command with `"shell": "bash"` and the cloud test in the command itself, not the
  article's `"command": "bash"` with `args`. On Windows the first `bash` on the PATH can be WSL's, which cannot
  open a Windows path, so every local stop would have shown a hook error. Git Bash runs the shell form.
- `check.sh` checks what changed, not the whole repository: the full suites take most of an hour in CI, and the
  hook runs every time a cloud session ends a turn.
- Vercel's MCP tools are left to auto mode's check: `create_deployment` also makes harmless preview deployments,
  and `request_rollback` is how an incident is undone. Neon's `delete_branch` is left too: the Neon skill's
  branch-first workflow makes and deletes test branches.
- `git restore` is denied whole, so it also refuses `git restore --staged`; `git reset -- <path>` unstages
  without touching the working tree. A rule names the subcommand, so `git commit -m "... reset --hard ..."` is
  allowed; only a `git -C <folder>` command whose message holds one of these words is refused with it.
- Limits that stay: a shell rule matches only the text of a command, so `sh -c '…'`, a script, or a spelling
  the list does not name can still run the same thing; a Read rule does not stop `grep -r` or a program reading a
  file. Cloud threads in a Claude Code project load neither the deny rules nor the hook, so CI and review carry
  the weight there.

## Checks

20 December 2026, in a clean worktree of origin/master e8c6dd003 (no ignored files), on Windows with Git Bash:

- The hook command as a local session runs it (`CLAUDE_CODE_REMOTE` unset): exit 0, no output.
- The hook against a stand-in `check.sh`: exit 0 when it passes; exit 2 with its output on stderr for three
  failures; exit 0 with the "still failing after three tries" notice on the fourth; exit 2 when `check.sh` is
  missing; a pass clears the count.
- The hook with `CLAUDE_CODE_REMOTE=true` and the final `check.sh`, after a harmless comment in
  `tools/xgrids-lcc2/src/align.ts`: lint, typecheck, 17 related tests and the public-lines check passed, exit 0,
  215 s on a slow disk. With one assertion in `align.test.ts` broken and an unused constant added, on purpose:
  exit 2, and stderr ends with the failed test, its file and line, and the list of the three failed checks (lint,
  typecheck, tests), with no false "command not found". All the edits were undone.
- `CHECK_SECONDS=45`: every step was reported as left to CI, the run listed them in notes and exited 0.
- The verify skill: three venue-scoped specs of `e2e/navigation.spec.ts` (the new layout, not found, forbidden)
  passed headless through mocked routes. On this slow disk they first timed out while the dev server's first
  start was still pre-bundling; the skill now uses CI's `E2E_WARM_UP=1` and says how to start the server first.
  An ordinary API suite ran (4 passed) and a PostgreSQL suite skipped without its database (17 skipped).
- Not run here: the PostgreSQL steps (Docker was not running on this machine; the ports, user and databases were
  read from the gate scripts and the suites' guards), a live session's `/permissions` listing of the deny rules
  (the command line was signed out), and anything in a cloud session.
- An independent review found six faults and five Nits, and its second pass over the fixes two more (the time
  limit covered only the tests; `git -C` and `pnpm --dir` slipped past the rules) and five Nits. All are fixed
  above, except that the PowerShell `Get-Content` rules also refuse the committed `.env.example` files, which the
  Read tool still opens. Its third pass found that a deny rule cannot name a leading `SEED_ALLOW_REMOTE=1`
  (Claude Code matches past leading assignments), so seeding is denied whole: seeding the local database needs
  Blake. That last fix, moving the public-lines check first and the Docker wait's `-h 127.0.0.1` were not
  reviewed again.
- 21 December 2026: rebased onto master 59ab5b599, which changes none of these files, and renumbered from T-950,
  which another task had taken meanwhile.
- 21 December 2026, the release lead's first review (61f33dfb7): two items owed, both from running this where many
  sessions share a PC. `check.sh` started a full install in worktrees without packages, and through the link in
  worktrees that share them; the verify skill gave every session one port and one container name. Both are changed
  as described above, with the smaller points of the same review. Checked on the result:
  - `check.sh` in a small throwaway repository with stand-in tools, thirteen cases: documentation only; code with
    packages missing, linked, current and older than the lockfile, local and cloud, once with `CI=true`; no remote
    branch known; a private folder in a commit while packages are missing; only a `.json` file; no related test; a
    failed install. Each gave the exit code and the calls it should: an install only in a cloud session, and none
    through a link.
  - The hook there: silent when all passes; with a hanging test, stopped by the time limit after 131 s, and with no
    time at all, it exits 0 and its message names the checks left to CI.
  - `check.sh` here with the real tools, after a harmless comment in `tools/xgrids-lcc2`: lint, types and 17 tests
    passed, exit 0. On this change itself it ends after the public-lines check.
  - The skill's browser command as written, on a free port: the three venue-scoped specs passed. With the processor
    at full load two of them had first shown the right page after their five-second limit.
  - The skill's database commands for two worktrees, against a stand-in `docker`: the second is refused the port, and
    its clean-up leaves the first one's container alone. No real PostgreSQL ran.
  - The rules against sample commands, with the matching the documentation describes: the rollout, migration, cleanup
    and seed scripts are refused however `tsx` is started; a rollout's dry run and its tests are not.
