# Credit runner

Runs one coding spec per Claude Managed Agents session in Anthropic's cloud
sandbox, charges the session to a credit pot, and brings back a patch for review.
No agent code runs on this machine.

Some Claude plans include monthly API credit. It pays for the Claude API,
Message Batches and Managed Agents sessions; it does not pay for Claude Code
chats. Credit that is not spent by the end of its cycle is lost. This package is
the part that turns such a pot into reviewed patches.

## Status: run it by hand, attended

`sandbox run` is for a person at the keyboard, never a schedule. Unlike the
conveyor's `shift tick`, whose ledger reserves the budget before a session starts,
it writes a session's ledger line once it has stopped it and read its cost, and
nothing locks the check-then-spend step, so
two launchers started at once can both pass the spend check.

A graceful stop is booked before the launcher ends. Ctrl-C or Ctrl-Break (or a
SIGTERM on Linux and macOS) stops the run as its deadline does: it interrupts the
session and waits for it, books the platform's figure once it has stopped, or its
whole budget as unknown if it would not stop, and exits non-zero. One press that
reaches the launcher twice (on Linux and macOS the terminal and pnpm both pass
Ctrl-C on) counts once; a second Ctrl-C there makes pnpm send the launcher a
SIGTERM, so a quick double press books at once. A second press, or closing the
window, books the session at once at its whole budget as unknown, once, then
interrupts the session (the at-once interrupt, and the deadline path's) and exits
within 2 s (in a probe in a real console, the process was gone about 0.3 s after
a close, almost all of it the probe's fake platform holding each interrupt for
300 ms, so the launcher's own share was a few milliseconds; Windows allows about
5 s); a session the interrupts do not reach runs on until it stops or reaches
its budget. `sandbox run` runs the launcher in one node process, so nothing
between pnpm and the launcher can end it first, but on Windows pnpm may give the
prompt back before the launcher has finished: keep the window open until it says
the run has stopped, and do not press Ctrl-C at that prompt, which still reaches
the launcher. A launcher started from a process that has Ctrl-C turned off (one
started in a new process group, as some IDE terminals and schedulers do) never
sees Ctrl-C; Ctrl-Break and closing the window still work.

A hard kill (`taskkill /F`, SIGKILL, a crash, a power cut, or Windows shutting
down, restarting or signing out) reaches no handler and books nothing; Windows has
no kill a console program can catch, and `taskkill` without `/F` refuses the
launcher's process. The next start with the same key and ledger finds the
session. Before `run`
reads the sandbox or creates anything, it lists the sessions this lane made, from
a day before this lane's earliest ledger line, or from 24 November 2026 when the
lane has none (a missing or empty ledger included), and refuses while any of them
has no ledger line, matched by the session's id or the run id in its metadata.
`status` names the same sessions. For one the platform does not report stopped,
both say to let a launcher that is still following it finish first; otherwise
`collect <session-id> --book` books it: the platform's figure once it has stopped,
otherwise its whole budget as unknown, and nothing when a line exists (and a
launcher that books it afterwards adds nothing either).

The conveyor's ledger reserves the budget before the session starts and settles
it after. Do not schedule or loop `sandbox run`.

Three independent checks stand between a run and a merge:

1. **This machine's inspection of the returned patches.** git reads the
   format-patch files themselves, not a list the agent printed: every path they
   touch, file modes (no symlinks or submodule links), protected files, deleted
   or renamed tests, binary changes and secret-shaped text, and whether they
   apply to the base. A consistency check also requires each patch's `From` line
   to match the verifier's list of commits, in order. Both are written in the
   agent's container, so this catches a stale or partial patch set, not a
   forgery. `diff.patch` must come back and is scanned, but the launcher does not
   prove it equal to the patches, so `review.md` says to build the branch only
   with `git am` on the format-patch files and never to apply `diff.patch`; the
   conveyor's delivery rebuilds the branch from the patches and compares it
   before anything is pushed.
2. **A differently briefed reviewer** on another model. It is not built yet;
   until it is, a person reviews every patch.
3. **CI on the pull request, which is the acceptance authority.**

The in-sandbox verifier and `precondition.json` are advisory. Both come from a
container the agent controls (the agent runs the verifier, and runs the
precondition and writes its result), so they are evidence the agent produced: a
failing, unreadable or missing result rejects a run, a passing one proves
nothing and never clears it.

## What a run can and cannot do

| Guard | What it stops |
|---|---|
| The sandbox | A cloud container with limited egress (package registries, the public repository's host and the Node download host) and no credential in it. The agent's code never runs on this machine. Every `setup` and `run` reads the live environment and the agent version sessions are pinned to, and refuses to start if the networking, host list or MCP switch, or the agent's model, effort, speed, system prompt or tools (only bash and the file tools on, one config per tool, no web tool, no MCP server or toolset, no custom tool, no other agents, no skills) differ from what the code sets up, as after an edit in the Console. A change to the code's own settings updates the environment or makes a new agent version from the whole settings, so nothing set on a newer version carries over. |
| The key | Read from a file only this account can open, in a folder outside every git work tree: the CLI refuses a key folder inside the repository, or one with a `.git` file or folder in it or in any folder above it (checked where the folder really is, through junctions and links, and as written), and `setup-keys.ps1` refuses a `-KeyDir` spelled with a leading `\` or `/` (the long-path and network forms) and one whose real path reaches a `.git` (it asks node, so node must be on `PATH`); `*.key` is git-ignored. Only a workspace API key (`sk-ant-api`, two digits and a dash, then the key) is taken as the runner's key, by the CLI and the script: any other credential, such as an Admin key (`sk-ant-admin...`), an OAuth access or refresh token (`sk-ant-oat...`, `sk-ant-ort...`) or a session key (`sk-ant-sid...`), is refused without printing it, and the client refuses a key that is not one line of that shape before it is built, with a reason that names no part of it. The key goes to the SDK client in-process and is never printed, logged or put in an environment variable. A key file readable by any other account is refused. The client sends it only to `https://api.anthropic.com`, as the `X-Api-Key` header, with only headers whose names SDK 0.131 itself builds: an `Authorization`, `Proxy-Authorization` or `Cookie` header, or another `X-Api-Key`, refuses the request before anything is sent, and any other header is dropped. It follows redirects itself: one to another host is followed only for a file's content (a GET or HEAD of `/v1/files/<id>/content`, handed to storage), without the key, and every other endpoint refuses a redirect off `https://api.anthropic.com`, so no status, cost or event comes from another host; any other method is followed only through a same-origin 307 or 308. A refused request is not retried, whatever the redirect's target says, and the error says why without repeating the server's Location, host or path. An answer from that other host that is not a success reaches the client as its status alone, with no body. An error printed to the terminal has its control characters removed and each message cut at 2,000 characters. The launcher refuses to start while `ANTHROPIC_BASE_URL` names another host or `ANTHROPIC_AUTH_TOKEN` or `ANTHROPIC_CUSTOM_HEADERS` is set. |
| The session budget | A hard cap the platform checks before every model request; the launcher also refuses a job whose whole budget does not fit under the lane and pot caps in the ledger, or under `--job-cap` for its `--job` label. A session the launcher stops following without seeing it stop (the deadline plus the grace period passed, or its stream kept failing) is interrupted again and waited for; if it still runs, archiving it is tried, though the platform refuses to archive a running session (see Limits). Its ledger line is written as soon as the platform's final status and cost are read, before any output is downloaded, so a download that stalls or fails cannot hold it back, and a session gets one line. Whenever the platform cannot confirm a session has stopped, it is booked at its whole budget (or its last cost figure, if higher), marked `costKnown: false` in the ledger; one request already in flight can still take it past that figure. So is a session whose platform cost is not a whole number of cents in USD. The budget (one cent to 50 dollars), time limit, grace period and output caps are checked before the ledger is read or the sandbox set up. |
| The spec | Strict front matter: an unknown key is an error, `budget_usd` is at most 50 and `timeout_minutes` a whole number of at most 240. The command-line `--budget` and `--timeout` overrides obey the same limits. |
| The project rules | `src/project-rules.ts` filters AGENTS.md sentence by sentence before it reaches the agent: no deployment or live-check text, no pointer to a credentials folder, no instruction to update the task list or session logs. It refuses to continue if a secrets folder or a local path would still reach the agent. A test runs it on the real AGENTS.md. |
| The review | `review.md` is this machine's reading of the returned format-patch files (`src/sandbox/patches.ts`). git reads them in a throwaway repository that holds only the base commit's trees, and applies them only to that repository's index, never to a checkout: `mailsplit` and `mailinfo` split each file as `git am` would, `git apply --check` proves the series applies to the base, `--numstat` and `--summary` give every old and new path and file mode, `ls-tree` gives the base's own modes, and git's own diff of each commit against the one before it (the patches applied to that index one at a time), read with the base's `.gitattributes` rather than the patched ones (through `--attr-source`, so this machine's git must be 2.41 or newer), says which files each commit changes as binary, as `git log -p` shows them. The run is rejected if the patches do not apply, their `From` lines do not match the verifier's list of commits, they touch a protected path (deploy, environment and infrastructure config such as `.railway/` and `infra/`; install-time code and settings: `patches/`, `.pnpmfile.cjs`, `pnpm-workspace.yaml`, `.npmrc`, `binding.gyp`, `package.json5`, `package.yaml`, `.corepack.env` and anything under `node_modules/`; CI and hooks; agent instructions and goals: `AGENTS.md`, `AGENTS.override.md`, `CLAUDE.md` and `CLAUDE.local.md` in any folder, `GOAL.md`, `goals/` and anything under `.claude/`; editor and dev-container config under `.vscode/` and `.devcontainer/`; `.gitattributes`, the task ledger and session logs: the list in `src/git.ts`, from which the agent's brief and the grader's rubric are built; matched ignoring case, as a Windows checkout resolves names, and any path with an 8.3 short-name segment such as `CLAUDE~1`), hold a path with a control, format or default-ignorable character (one a file list shows as nothing, or that reorders the text around it), change a package.json's install scripts (`pnpm:devPreinstall`, `preinstall`, `install`, `postinstall`, `prepare`, `prepublish`, `prepublishOnly`) or its `pnpm`, `resolutions`, `packageManager` or `devEngines` field, or leave one that is not a JSON object (each package.json the patches change, in any folder, read at the base and after every patch of the series, each against the base, as JSON.parse reads it, as pnpm does, so an escaped or split key counts as the key it spells), delete or rename away a test, create or change a symlink or submodule link, change a binary file (a binary patch section, or a file whose content one commit changes and that git's diff of that commit calls binary: a path the base's `.gitattributes` marks `-diff` or `binary`, or a NUL byte in the first 8,000 bytes of either side unless the base's `.gitattributes` sets `diff` on the path, which makes git show it as text; a rename or mode change that keeps a binary file's content is not a change to it), or add a secret-shaped string in a message, an added line or a path; also if any other `.patch` output came back, or two format-patch files share a base name, `precondition.json` is missing for a task with a precondition, says the precondition failed, or cannot be read, the verifier failed or printed no readable result, or the session ended on exhausted retries, was terminated, or would not stop. It flags lockfile, manifest, migration, script and build-config changes, new source files, and each code file the patches only add lines to. In `review.md` each reason, flag and changed path is one inline code span on its own bullet, holding the launcher's words with whatever the agent or the session supplied (output names, paths), and the session's id, status and stop reason and the grader's verdict are code spans too, each fenced so nothing inside can close it, and the grader's explanation and the verifier's output are fenced blocks: none of it renders as a tag, link, image or heading in a Markdown preview or a pull-request body. |

### Limits

- A hard-killed launcher's session is found only at the next `run` or `status`
  with the same key and ledger, and booked by `collect --book`. Until then it is
  bounded only by its own budget on the platform, a hard cap in list cost: SDK
  0.131 has no platform-side time limit to send, and the launcher's own timeout
  dies with it. Before pointing the config at another pot's key, run `status`
  with the old one and book what it names.
- The platform refuses to archive a running session, so one that still runs after
  the interrupt and the wait is booked at its whole budget as unknown and can go
  on spending up to that budget.
- The startup check assumes a session that is not deleted stays listable, archived
  ones included, from 24 November 2026 on; that was read from the API's types and
  documentation, not checked against the live API. A session deleted in the
  Console is never listed, so never caught.
- A new dependency, or a lockfile entry, is only flagged: pnpm 9 runs its own
  install script when the branch is installed, and the repository sets no
  `onlyBuiltDependencies` allow list, so the person reviewing reads the lockfile
  change.
- The review checks that the whole series applies to the base with one
  `git apply --cached --check`, which is stricter than `git am` applying the
  commits one at a time: a series in which one commit renames a file and a later
  one renames it back is rejected as not applying ("does not exist in index"),
  though `git am` would apply it. The rejection is a false one, in the safe
  direction.
- Two launchers started at once can both pass the spend check.
- On the first run after this check lands, a session of this lane whose spend is
  already in the ledger without its session id (a hand-written line, or an
  unclear create's line from before lines carried the run id) is named as
  unbooked. Check each session `status` names against the ledger before booking
  it, or it is counted twice.
- Every `run` and `status` lists every session of the key's workspace created
  since a day before this lane's earliest ledger line, every lane and archived
  ones included, so the listing grows through the ledger's life. It costs API
  calls, not credit.
- The caps count every line in the ledger file, and the startup check lists from
  24 November 2026 when this lane has no line. Start a new credit cycle by
  raising the caps, not by emptying or replacing the ledger: `run` would then
  count the last cycle's sessions as unbooked and refuse, and booking them would
  charge the old spend to the new cycle.

Nothing here is pushed. The launcher never holds a GitHub credential; the patch
comes back as files and a person (or the conveyor's delivery step) opens the pull
request.

## One-time setup

1. In each Console organisation that holds a pot, create an API key for the runner.
2. In your own PowerShell window, from the repo root, run the setup script and paste each key at its hidden prompt:

   ```powershell
   .\tools\credit-runner\setup-keys.ps1 -Pot pot-1
   ```

   It writes `<keyDir>\pot-1.key` and makes the folder readable by your account only. `-KeyDir` picks another folder (a relative one is taken from your window's location; one inside any git work tree, or spelled with a leading `\` or `/`, is refused, and the check needs node on `PATH`); keep it equal to `keyDir` in your config. It takes only a workspace API key (`sk-ant-api`, two digits and a dash, then the key) at the prompt, and names an Admin key, an OAuth token or a session key when it refuses one. The runner refuses a key file that any account other than yours, SYSTEM or Administrators can open, including narrow grants such as a sandbox group.
3. Copy `sandbox.config.example.json` to `sandbox.config.json` (git-ignored) and fill in your own folders, key file and caps. Its `lane` may be any name but `shift`, the night shift's own, which the config refuses in any letter case: a launcher with it would count the shift's sessions as its own, and the shift's sweep would stop the launcher's.
4. Check it:

   ```powershell
   pnpm --filter @omnitwin/credit-runner sandbox status
   pnpm --filter @omnitwin/credit-runner sandbox setup
   ```

`status` shows whether the key file is present and private, the sandbox ids, the spend against the lane and pot caps and the git the review will use (it needs 2.41 or newer), names any session of this lane that has no ledger line, and warns first when the key folder is inside a git work tree. `setup` creates the environment and the agent from the project rules at master.

## Running

```powershell
pnpm --filter @omnitwin/credit-runner sandbox run <spec.md> --job <label> [--budget <usd>] [--timeout <min>] [--job-cap <usd>]
pnpm --filter @omnitwin/credit-runner sandbox collect <session-id> --book [--budget <usd>]
pnpm --filter @omnitwin/credit-runner sandbox collect <session-id> <spec.md> --run-dir <dir> --base <sha> [--budget <usd>] [--book]
```

`run` looks up master's commit with `git ls-remote` and fetches it, trees only, into a throwaway repository (the review reads the patches the same way), so it writes no `FETCH_HEAD`, ref or object into the checkout it is run from and downloads only the blobs it reads. It then checks the spend and starts a session with a single create call (no SDK retry, one minute for the whole call, response body included; after any failure other than a refusal by the server, such as a broken connection, a timeout, a server error or a success response whose body broke, it looks the session up by its metadata, follows it if found and otherwise books the whole budget as unknown, since a create still in flight may yet start it; the error then names the per-run id the session's metadata carries, which `kickoff.md` in the run folder also holds). It follows the session's events, reconnecting and dropping duplicates; it stops after thirty reconnects in a row that bring nothing new. It denies any tool call that asks for approval, and sends the deny again after a reconnect if it did not arrive; from the deadline's interrupt on, and while it stops a session, it answers no ask, since a confirmation would wake the agent. Once it has stopped following, it reads the platform's final status and cost and writes the ledger line, before any download. It downloads only what the review reads, the format-patch files (in the order of their base names), `diff.patch` and `precondition.json`, streamed to disk under names it chooses (`patch-0001.patch`, ..., `diff.patch`, `precondition.json`), never the agent's. A file listed over 16 MiB (or past 64 MiB for the run), or with an invalid size, is refused before it is downloaded; a download is cut off at the cap, and abandoned after 5 minutes, its partial file removed. Each of those rejects the run, as do any of these outputs that the API lists but will not serve, any other `.patch` output, more than 50 `.patch` outputs, and, among the outputs it would download, a name Windows opens as a device (`NUL`, `CON`, `COM1`, ...). Every other output (logs, the verifier's own JSON) stays in the sandbox. It writes `review.md` and `result.json` under `<workRoot>/runs/<task-id>/<stamp>/`. The exit code is 0 for ready-for-review, 2 for rejected, 1 for a job that did not start.

`collect` rebuilds a finished session's record and review from its history. It starts nothing, and says whether the ledger already holds a line for the session, by its id or its run id (a launcher that died may have left none). With `--book`, alone or with the rebuild, it books a session the ledger has no line for: the platform's figure once the session has stopped, otherwise its whole budget as unknown; when a line exists it adds nothing and says so. A session whose cost cannot be read is shown at the whole budget it was counted at, not as zero.

## The in-sandbox verifier

`sandbox/verify.mjs` is uploaded to the container and run by the agent on its final commit. It checks that the branch sits on the base commit, is clean and carries the task trailer; that the acceptance command passes; and that it fails when the fix is taken away (changed non-test files put back to the base, or, for a test-only change, the spec's `mutation` command breaking the code under test). Only a numeric, non-zero exit that did not time out counts as failing without the fix; a timeout, a signal or a command that never started proves nothing. It prints one `VERIFY_RESULT {json}` line, with the branch's commits oldest first, the end of the run without the fix (which `review.md` shows) and a flag when the change adds a non-test file or only adds lines to a code file. The agent must run it as a bash call of its own, exactly `node /mnt/session/uploads/verify.mjs` (only spaces, tabs and newlines around it are ignored); the launcher reads the line only from such a call, and only when it is the only `VERIFY_RESULT` line in that call's result. That rule rejects anything appended or wrapped around the command; it cannot rule out a function named `node` defined in an earlier call of a persistent shell, which is one reason the result is advisory (see the status section above). It is typed (`checkJs`) and linted with the package.

## Adding a spec

A spec is a markdown file: front matter that sets the run, and a body that is the brief the agent receives.

```markdown
---
id: t582-splat-poller-deadline
title: Stop the splat progress poller when a tile hangs
budget_usd: 5
acceptance: "pnpm --filter @omnitwin/web exec vitest run src/components/rooms/__tests__/RoomSplatScene.test.tsx"
---
What to build, where, the constraints, the tests to add, and what done looks like.
```

| Key | Default | Meaning |
|---|---|---|
| `id` | required | Lowercase letters, digits and dashes. It names the branch `credit/<id>`. |
| `title` | the id | Shown in the review. |
| `budget_usd` | `5` | The session's hard cap (at most 50). |
| `timeout_minutes` | `60` | Wall-clock limit before the agent is interrupted (whole minutes, at most 240). |
| `acceptance` | required | A shell command run at the repository root in the container. Quote it if it contains `#` or `:`. |
| `mutation` | none | For a test-only change: a command that breaks the code under test; the tests must then fail. |
| `precondition` | none | A cheap check, run right after checkout, that the code the brief cites has not moved. The agent runs it and records its result in `precondition.json`, in its own container, so the file is advisory like the verifier: a false, unreadable or missing one rejects the run, and a true one proves nothing. |
| `model` | `claude-opus-5-6` | Only that value: the sandbox agent runs one model, so `run` and `collect` refuse any other. |
| `effort` | `xhigh` | Only that value, for the same reason. |
| `enabled` | `true` | Only `true`: the lane runs every spec it is given, so `run` and `collect` refuse `false`. |
| `read_only` | `false` | Only `false`: the sandbox agent always has its full toolset, so `run` and `collect` refuse `true`. |
| `install` | `true` | Only `true`: the agent always installs, so `run` and `collect` refuse `false`. |
| `base` | master | Only master, spelled `master`, `origin/master`, `refs/heads/master` or `refs/remotes/origin/master`: every run starts from master, so `run` and `collect` refuse any other base. |
| `allowed_tools`, `extra_allowed_tools` | none | Not at all: the sandbox agent has one fixed toolset, so `run` and `collect` refuse a spec that has either key, even with an empty list. |

Every key above `model` takes effect; the rest are accepted only at the value the lane runs, and anything else is refused with the key named. The night shift's `add` refuses the same keys the same way. Unknown keys are rejected, so a typo cannot silently fall back to a default.

**Writing a spec the agent can finish on its own:**

- Name the files, the behaviour, the tests to add, and the definition of done.
- Pick an acceptance command that needs no network, GPU or browser. Unit tests, typecheck and lint work; the container has Postgres for the database suites.
- Leave out anything that needs a person's judgement (design, copy, look) and anything that changes deployment, environment or install-time config, a package.json's install scripts or its `pnpm`, `resolutions`, `packageManager` or `devEngines` field, agent instructions or editor config: the review rejects those.

## The night shift (`shift`)

The night shift is the conveyor that runs specs without a person at the
keyboard. It is meant to run as a scheduled task that starts `shift tick` every
two minutes in a fresh process; that scheduled task is not set up yet, so for
now a tick runs only when someone starts it. A tick takes the work root's lock (a second tick finds it held and
does nothing), reads every job folder, moves each job at most one step, writes
`board.json` for the owner's local dashboard, and exits. Within a tick the order
is: pull requests, collect, the control's judgement, publish, follow, start,
the sweep of sessions no job holds, the day's count of extra sessions, reserve,
so money is freed, and what the starts and the sweep book is counted, before
new money is committed.

```powershell
pnpm --filter @omnitwin/credit-runner shift tick --settings <file>
pnpm --filter @omnitwin/credit-runner shift status --settings <file>
pnpm --filter @omnitwin/credit-runner shift add <brief.md> --settings <file>
pnpm --filter @omnitwin/credit-runner shift trial-frames --pot <id> --settings <file>
pnpm --filter @omnitwin/credit-runner shift pause <reason> --settings <file>
pnpm --filter @omnitwin/credit-runner shift resume --settings <file>
```

- `tick`: one pass, as above. Its log lines are printed and appended to the work root's `logs` folder.
- `status`: the board in words, read from the work root's files. It calls no API and nothing on the network, and writes nothing.
- `add`: admits a brief into the queue, or prints why it is refused. A brief must name its `source`, `precondition` and `kind`. Its title, its source and its own text must hold no path on this machine (a drive path, a network share or a home folder), since the pull request publishes all three; the refusal names which of them holds one, and what kind, never the path.
- `trial-frames`: the one-off frames trial. It spends real credit in a confirmed pot, so it is for a person at the keyboard. It books the session first, then brings back only the six PNG frames its kickoff names, under its own output plan: each found by its exact name, at most 8 MiB, 48 MiB for the six, saved under that name in the trial's `frames` folder, and removed if it does not begin as a PNG does. Every other output stays in the sandbox, and the command names each frame it refused and each the sandbox did not leave.
- `pause` and `resume`: the pause switch, a `paused.json` file in the work root. While it stands nothing new is reserved or started, and collect, follow and delivery carry on. A `paused.json` that cannot be read counts as a pause. `pause` writes at once even while a tick runs; `resume` waits a few seconds for the tick lock and then refuses, so it cannot undo a pause a running tick is making. A person's pause keeps a control failure that is already in the file: its reason stays, with yours added. Only a pause written in the same moment as the failure, between the moment it reads the file and the moment it writes it, can replace it. The tick's own pause for extra sessions (see the sweep below) is lifted the same way, and a resume holds until three more extras are booked that local day.

A tick begins no job step after six minutes, leaving the rest for the next
tick. Its lock's time is refreshed between passes and on a one-minute timer,
so a working tick does not normally look stale; a PC that sleeps can still
stop the refreshes long enough for the lock to go stale, and then the next tick
takes over. The old tick finds its lock gone at its next refresh: it begins
nothing more, a start it had begun creates no session, and it writes no board.
A tick that fails anywhere outside a job's own
step still writes `board.json`, with the alarm "The tick could not finish" and
the reason, and the reason goes to the day's log.

`shift` runs in one node process, as `sandbox` does, and a tick has no stop
handler: Ctrl-C, Ctrl-Break, closing the window or a hard kill during a
`shift tick` ends it at once, wherever it is, and the next tick finds what it
left. Each state file (a job's state, `board.json`, `sweep.json`,
`heartbeat.json`) is replaced whole or not at all. What money and the stops
rest on is also flushed to the disk before the shift acts on it, so a power cut
leaves each written whole or not at all: every ledger line, a job's state (and
the brief and state `add` writes), `sweep.json`, `pots/<id>.json`, `paused.json`
and `extras-pause.json`. `board.json`, `heartbeat.json`, the lock and a run
folder's files are not flushed: none of them holds money the ledger does not. A
folder is not flushed after a rename, since node cannot open a folder to flush it on Windows. The tests
show the flush is asked for, in order; they prove nothing about a real power cut.
The lock stays until it is
ten minutes old, and the next tick then takes it over. A reserve written before
its job was saved is superseded when the job is reserved again: the job is
weighed without it, and until then it counts against its pot's cycle and the
day it was made on, not against a later day while its job waits. A start ended
between saving its time and saving the session's id is looked up by its run id,
and a session no job ever records is stopped and counted by the sweep. A settle
is written once per session, so a collect ended after it books nothing twice. A
delivery ended inside `git am` is aborted and rebuilt at the next try, and one
ended after its push opens no second pull request.

Every command needs the private settings file, named by `--settings <file>` or
the `NIGHT_SHIFT_SETTINGS` environment variable (a path, never a secret). There
is no default. Relative paths on the command line (the settings file, a brief)
are read from the folder you ran pnpm in (pnpm's `INIT_CWD`), not the package's
folder; paths inside the settings file should be absolute. The file lives
outside the repository. Its fields:

| Field | Meaning |
|---|---|
| `workRoot` | The shift's work root, where every state file lives. Required. It must lie outside every git work tree: the settings are refused when it is inside the repository or any other git work tree (a `.git` file or folder in it or in a folder above it), by the same rule as a key folder, since one careless `git add` would publish its ledger, runs and board. |
| `keyDir` | The folder holding the pots' key files and the GitHub token file. As with the launcher, the shift refuses a key folder inside the repository or any other git work tree (a `.git` file or folder in it or in a folder above it, checked where the folder really is, through junctions and links, and as written) and a key or token file anyone but its owner can read; `setup-keys.ps1` leaves them right. |
| `pots` | Each pot: `id` (neutral, used in logs and the ledger), `label` (shown on the board only), `keyFile` (a bare file name in `keyDir`), `grantUsd`, `cycleStart`, `cycleEnd`, `reserveUsd` (default 10), `confirmedNoCard` and `hold` (a reason, or null). A pot is used only when `confirmedNoCard` is true and `hold` is null. A pot's key serves one shift work root only: each tick's sweep stops every lane `shift` session in the pot that no job of this work root holds. |
| `githubTokenFile` | A bare file name in `keyDir`, or null until there is a token. |
| `publisherRepo` | The shift's own clone, inside the work root. No command makes it: a person clones `repoUrl` there once and puts an empty `.night-shift-publisher` file at its top. Before any git or gh call, delivery refuses, as this PC's set-up, a clone outside the work root, one without that file, and one whose `.git` is not a folder of its own (a worktree's `.git` file, a link or a junction); then one that is not its own top level. Then it reads the settings a push would read, as the push reads them (the clone's config and this PC's system config), twice: before the fetch, its first git network call, and again immediately before the push, after every other check, with the clone on `credit/<id>` and its working tree as the patches left it, so the push reads what delivery asked about. Each time it refuses, as this PC's set-up, a clone that pushes to anything but `repoUrl` alone, or whose push URL carries a credential (a user name or a secret before its host), which the push would send beside the token; one whose own config (its local or worktree file) includes another file (`include.path` or `includeIf.<condition>.path`, with any value), since what an included file holds can change after delivery has asked, once the clone is on `credit/<id>` or a patch has added a file (the shift's clone needs none); one whose git config, or this PC's system config, sets an extra header, a cookie file, or a client certificate or key (`http.extraHeader`, `http.cookieFile`, `http.sslCert`, `http.sslKey`, with any value, even an empty one) for the URL it pushes to or for `repoUrl`, or names a password program (`core.askPass`, which git would run for a user name and password if GitHub refused the token); one whose git config, or this PC's, turns certificate checks off for either URL (`http.sslVerify` false, as git reads it), so that anyone on the network path could read the token; and one whose own config names the certificates a push trusts for either URL (`http.sslCAInfo`, `http.sslCAPath`, `http.schannelUseSSLCAInfo`, with any value), so that whoever holds a certificate from that authority could. This PC's system config may name certificates (a Git for Windows install may name its own bundle there) or include other files, and that is left alone. Each refusal names the setting and never its value, nor an include's condition. It sets the clone's `core.autocrlf` to false itself the first time, and keeps the marker file through its cleans. Delivery runs no git command anywhere else. |
| `gitleaksPath` | The gitleaks program delivery runs over every commit it would push, by its absolute path; delivery refuses one inside the work root. |
| `repoUrl`, `baseBranch` | The repository and branch the work starts from and is delivered to (default: this repository's master). `repoUrl` takes only `https://github.com/<owner>/<repo>`, with or without `.git` or a trailing slash, and no credentials in it: the token is a header only an https push sends, and an SSH address would push with this PC's own SSH identity instead. Any other form is refused when the settings are read. |
| `dayCapUsd`, `maxRunningPerPot`, `maxOpenPrs` | The day's ceiling (default 40), sessions at once per pot (default 2), and the open night-shift pull requests at which new work waits (default 8). |
| `quietHours` | `{ "from": "HH:MM", "to": "HH:MM" }` in local time, or null. Nothing is started in them; collecting and delivery go on. |
| `privateNames` | Names that must never reach a pull request. |

New work is not reserved in quiet hours, at the day's ceiling (what today has
committed plus the next job's budget would pass it; today has committed every
settle written on this local day, every reservation still open that was made
today, and every reservation still open from an earlier day that may still pay
for a session: its job holds a place (reserved, building or collected), its
job's folder cannot be read, or its job is no longer in the queue, or was added
again after it was made (an earlier job's of the same id, whose folder was
removed while it held a place), and it is less than a day old; so a job
reserved before midnight and settled after it counts against the new day until
it settles, and a reservation no job holds never holds the ceiling past a day;
the job weighed is weighed without its own reservation still open, one made
since it was admitted, which its new one replaces), at `maxOpenPrs` open
night-shift pull requests, while every usable pot is at its running limit, or
while the ledger has a line it cannot read or a job folder cannot be read.
Quiet hours and the pause switch hold back only a start that would create a session; a job that
already has a session, or may have one, is always moved on, so a live session is never left unwatched.
A job whose own budget passes the day's ceiling is skipped, with an alarm, so it cannot hold up the others. The last two limits also stop starts; they, and every reason a person must act, are shown on the board.
The board also names a job in hand (starting, building, being checked or opening its pull request) that has held a reason for thirty minutes since it last moved, and, for a day, every session stopped and counted as an extra (read from the ledger, whether or not its job's folder is still there): one a start found naming its job that the start did not make, or one the tick's sweep found that no job held. Each is counted at the most it could have spent, never followed.

A start saves its time and a new run id together before it creates the session, whose metadata carries that run id.
A create that fails without saying whether a session was made (the launcher's rule: anything but a 4xx other than 408)
leaves the job reserved, and later ticks look for the session that carries the run id, from ten minutes before the
reservation or the start, whichever is earlier. Only that session is adopted, and only with the job's reservation open in
its pot and cycle: when a tick ended between giving the reservation back and saving the job, the look reserves the
job's budget again first, and a ledger read or write that fails leaves the job reserved for the next tick's look. Any
other session that names the job is stopped and booked as an extra at the largest of its listed figure, the job's
budget and the session's own budget where the platform reports one. A look that fails is tried again on the
next tick; only a look that answered and found nothing, ten minutes after the start, gives the reservation back and
spends an attempt. A create the server refused gives it back at once, and so does a start that failed on this machine
before its create went out (the run folder or `kickoff.md` could not be written), with that reason; both spend an attempt.
Once the time limit's interrupt has been sent, the follow step answers no ask, as the launcher does from its deadline:
a denial would wake the interrupted agent.

The ten-minute release is a bet that a start's session shows in the platform's list within ten minutes. Each tick's
sweep is its backstop: after the start pass and before reserve, in every pot that has a key file, each session of lane
`shift` that the ledger has not settled and that no job holds (as its session id, or by the run id of its job's
current start) is stopped and counted as an extra at the most it could have spent: its job's budget, or, when its job
is not in the queue, its own budget if the platform reports it, else the highest a brief may ask. It lists from a day
before the pot's last full sweep (`sweep.json`), so a shift that was off for longer reaches back to where it left off,
and that point never passes a session it left alone unsettled: such a session, held by a job or naming a job folder
that cannot be read, keeps the next sweep listing from early enough to find it again, so it is still booked once
nothing holds it. A session naming a job whose folder cannot be read is left alone, a sweep that fails is tried again next tick and
releases nothing, and it runs while paused. It also leaves alone, for the rest of the tick, the sessions this tick's own
starts sent creates for, even when a start's save after its create failed: the next tick's look adopts such a session
by its run id. Because the sweep stops every lane `shift` session it does not know,
**a pot's key must serve one shift work root only**. Three sessions counted as extras in one local day pause the shift,
and so does each three more: every tick, after its starts and its sweep, reads the ledger again and counts the local
day's extras, however they were booked (by a start's look or by the sweep), and its reserve pass weighs the limits
with that reading. `extras-pause.json` keeps the count the tick last paused at that day, so a person's `shift resume`
holds until three more are booked; a record that cannot be read counts as none, and the shift pauses again.

Once a local day, before the day's first reserve, the tick admits a control from
`controls/already-fixed.md`: a job whose defect is known not to exist, which must stop at its
precondition for at most 50 cents, return no patch file and have a final cost figure. The control is reserved
ahead of every other job, and until it is judged nothing else is reserved that day (room is shown as false, and once it
has gone 30 minutes unjudged the board raises the alarm "Today's control has not been judged",
naming the control and its last reason). A control that does anything else pauses the shift ("control failed: ...") and raises the
alarm "The daily control failed", because the gate cannot be trusted until a person looks and runs `shift resume`.

The work root holds:

| Path | What it is |
|---|---|
| `queue/<id>/brief.md`, `queue/<id>/state.json` | One folder per job: the brief as admitted, and its state, written to a temporary name and renamed into place. |
| `ledger.jsonl` | The money record: a reserve before a session starts, a settle at the platform's figure when it ends (written as soon as that figure is read, before any of the run's files is downloaded, once per session), a release when a reservation is given back. Every line names its pot and that pot's cycle, so a new cycle starts at zero with nothing to raise and no new file; never empty or replace it, since its old lines are what stop a session being settled or swept twice. It is the shift's own: the launcher's ledger is another file, and a launcher pointed at this one refuses to spend, reading the shift's lines as lines it cannot read. |
| `board.json` | The snapshot the dashboard reads; its shape is a contract with the dashboard's plan. |
| `heartbeat.json` | What the next tick needs: since when a start has been due. |
| `tick.lock` | Held by the running tick, its time refreshed while it works; a lock ten minutes old, or dated more than two minutes in the future (an allowance for clocks that drift), is taken over. |
| `pots/<id>.json` | A pot the platform said is out of credit, kept out until its cycle ends. |
| `sweep.json` | When each pot was last swept in full; the next sweep lists from a day before it. |
| `extras-pause.json` | The local day, and that day's count of extra sessions, at which the tick last paused the shift for them. |
| `state/<pot>.json` | Each pot's sandbox environment and agent. |
| `runs/<id>/<stamp>/` | Each run's events, outputs, `result.json` and `review.md`. |
| `publisher.gitconfig`, `publisher-hooks/` | An empty file every git call in the publisher's clone reads as its global config, and an empty folder it is given as its hooks folder, so no user's global config and no hook reaches a push. git's local calls there read no system config either; the fetch, the push, the question of where the clone pushes and the questions of what credential its config adds keep the system config (its network settings), as the push sees it. gh is not given these: it runs from the work root, outside every work tree, with the gh and git settings of the user the tick runs as, and pushes nothing. |
| `logs/`, `trials/` | The ticks' logs, and the frames trial's runs. |

Delivery is the only code that holds the GitHub token. The token is read from
its file at the moment of use and reaches `git` and `gh` only through that
child's own environment, never this process's environment, an argument, a URL,
a file or a log line. It must be a **fine-grained** token limited to **this
repository only**, with **contents** and **pull requests** permissions and
nothing else; never give it the **workflows** permission. Delivery pushes only
over https (see `repoUrl`), to a push URL with no credential in it, from a
clone whose config adds none (see `publisherRepo`), with no credential helper
(the empty one each git call is given clears every helper a config file names),
no password program and no prompt, so the token is the only credential a push
sends to GitHub. A proxy's own credential, should this PC's network settings
name one, goes to that proxy, not to GitHub.

Delivery starts git and gh at the absolute paths it finds for them, once a tick,
in PATH's own absolute folders, and any other program (gitleaks, node) only by
its absolute path. A program it cannot find there, one named by a relative path,
or one inside the work root, where the clone holds the agent's files, is refused
as this PC's set-up, so a `git.exe` in the clone's working tree is never the one
that runs (Windows looks in the current folder first when it starts a program by
name). Every child gets a PATH of the absolute folders outside the work root and
`NoDefaultCurrentDirectoryInExePath=1`, which tells Windows not to look in the
current folder first when the child starts programs of its own, and gh runs from
the work root, never inside the clone.

A brief whose title, source or own text holds a path on this machine is held for
a person before any call, should one reach delivery (one admitted before `add`
refused them, or a brief changed since). Each run is rebuilt
in the shift's own clone from its format-patch files with `git am`, as `review.md`
says it must be, and checked again (the returned diff.patch, which is only
compared with the rebuilt branch and never applied, protected paths, deleted tests, binary files, private text,
commit messages that would link or close an issue or mention someone on GitHub,
an issue or pull request URL on github.com among them, whether written in full, with `www.` or with no scheme, and with or without a closing keyword
(this repository's own scoped packages, such as `@omnitwin/web`, are names, not mentions),
gitleaks, a clean merge with master), pushed as `credit/<id>` and opened as a
draft pull request. A change that would need the hardware GPU run is never opened unattended, because that run executes the change on this PC; the shift asks the repository's own scope rule and holds such a job for a person.
The rule is `.github/gpu/gpu-scope.mjs` as the job's base commit holds it (never the branch's copy), run with node
in the shift's own clone, about the job's base to the rebuilt head. Once master has moved past the job's base, it is
asked again, as master holds it, about master to the merge of the branch into master, which is what CI asks on the
pull request; that merge is a commit in the clone that nothing names and nothing pushes. Either answer that needs the
GPU run holds the job, and so does a rule that cannot answer. A master that moves after delivery is not seen here; CI
asks again.

The pull request's title and description are made before the push and fitted to
GitHub's limits (256 characters for the title, 65,536 for the description,
counted in UTF-16 units, never fewer than GitHub counts): the title is cut at a
whole character and ends in `...`, the brief is cut to the lines that fit, with
a line inside its fence that says so, and a description that still does not fit
holds the job with nothing pushed. In the description every string from the run (the verifier's
result and problems, the review's flags and the file names in them)
is one code span, as in `review.md`, and so are the brief's title and source, so none renders as a link, an image, HTML or a
mention; the brief is fenced. Of the cost it says only whether the run stayed
within its budget: within it or over it by the platform's final figure, booked
at its whole budget because the figure was not final, or not known because no
cost was recorded. It never holds a dollar figure, since the drafts together
would publish the account's spend, nor the session id; the figure stays on the
board, and both stay in the run's `result.json`. That is the design's rule
(its Delivery section). To put the figure back, change `budgetLine` in
`src/shift/publish.ts`; to put the session id back, add it in `prBody` there as
one more code span; and change the two `prBody` tests in `shift-publish.test.ts`
that pin that neither appears, and this paragraph. A draft stays a draft: the
tick only reads what GitHub says of it and follows it to merged or closed. **CI
on the pull request is the acceptance authority**; the in-sandbox verifier is
advisory.

### Limits of the night shift

- A second session that carries a job's current run id (the platform making two
  sessions from one create) is held by that job whatever the job's status, as
  its own start's session is: it is neither stopped nor booked while the job is
  in the queue, and it holds the sweep's look-back at that job's start, so the
  listing grows until the job leaves the queue and the sweep books it.
- Two ticks around a lock takeover (a tick that stalled past the lock's stale
  age) can book one session twice, once as the job's own settle and once as an
  extra. That counts too much, never too little.
- A pot's cycle is known by its start date as written. Correcting a pot's
  `cycleStart` leaves the lines already booked under the old cycle, so the pot
  shows its whole grant again; and an end day earlier in the month than the
  start day books the days between to the cycle that has ended. The platform's
  prepaid limit is the backstop.
- A clock that goes backwards resets the day and the cycle, and takes over a
  lock written at the right time as one from the future. A reservation dated in
  the future still counts against today while it may pay for a session (its job
  holds a place, its folder cannot be read, or its job is not in the queue,
  since it is then less than a day old), so it is not lost, except an earlier
  job's when its brief was added again before the clock caught up: that one is
  taken for the new job's own, so the new job is weighed without it. One a job
  made after the clock went back can look older than the job's admission, and
  then counts as an earlier job's, against that job too, for a day. Settles and
  the cycle are reset.
- A reservation whose job left the queue counts against the day for 24 hours,
  and the pot's sum still counts it after that, until its cycle ends; one made
  before its job's brief was added again counts the same way until that job
  reserves, since its reserve supersedes the old one (the last item below). The
  24 hours cover the reservation's session only while the sweep lists that pot
  within the day: otherwise the session's spend reaches the day only when a
  later sweep books it. Once the sweep books the session as an extra, the extra
  and the reservation both count, against the day for the rest of the 24 hours
  and in the pot as above: too much, never too little.
- `taskkill` (to end a stuck child of delivery) and `icacls` (to read a key or
  token file's permissions) are started by bare name, not by absolute path. They
  start from the tick's own folder, never from an agent's working tree.
- A new dependency, or a lockfile entry, is only flagged, as in the launcher's
  own limits: pnpm runs a dependency's own install script when the branch is
  installed, so the person reviewing reads the lockfile change.
- `board.json`'s `today.spentCents` is the day's ceiling sum, so it can read
  higher than what has settled today: it includes the reservations made before
  today that a job still holds, or whose job folder cannot be read, and, for a
  day after it was made, one whose job is no longer in the queue or was added
  again after it. Each reservation it counts that no job holds (one made today
  whose job waits, one whose job is no longer in the queue, or one made before
  its job was added again) is named on the board, with the alarm "Today's spend
  counts a reservation no job holds", so a shift it stops from reserving says
  why. A reservation's own pot keeps its room for the rest of its cycle whether
  or not a job holds it, since a pot's sum guards its real credit.
- A job whose folder was removed while it ran, and whose brief was added again,
  is weighed with the old reservation; once the new job is reserved, its
  reserve supersedes the old one, so an old session the sweep has not yet
  booked as an extra counts in neither the day nor the pot until it does. The
  sweep runs before every reserve, so it normally books that session first.
- A certificate bundle named in this PC's system git config, or by
  `SSL_CERT_FILE` or `NODE_EXTRA_CA_CERTS` in the environment a tick runs in
  (both are passed to delivery's children), is this PC's own set-up, and
  delivery does not judge it. On this PC's git, `SSL_CERT_FILE` naming a file
  that holds no certificate did not stop git reaching GitHub under either of
  its TLS backends (schannel and OpenSSL), so git did not take its
  certificates from that file there; how other builds of git treat the
  variable was not established.
- Delivery's questions about the clone's git config are answered by git. When
  git cannot find the clone as a repository at that moment (its ownership
  check fails, or its HEAD cannot be read), git answers from this PC's system
  config alone, and a setting in the clone's own config goes unseen. The
  questions are asked again just before the push, after a `git remote get-url`
  that refuses when git finds no repository, so such a setting reaches a push
  only if the failure strikes one of the later questions and spares the push.
- When git cannot parse a config file that the clone's config includes, git's
  own message about it names that file. The first two git calls in the clone,
  the repository check and the push-URL lookup, run before delivery asks about
  includes, and a refusal from either carries git's last lines of output, so
  that message can reach a refusal's reason and the log on this PC. It goes no
  further: a reason is written to the job's state, the board's `needsYou` and
  the tick's log, and no pull request is opened until every refusal point has
  passed.

## Tests

```powershell
pnpm --filter @omnitwin/credit-runner test
pnpm --filter @omnitwin/credit-runner typecheck
pnpm --filter @omnitwin/credit-runner lint
```

`src/__tests__/sandbox.test.ts` drives the launcher against a fake API (`fake-api.ts`) and real format-patch files that `patch-fixture.ts` makes with git: the happy path; the review's rejections (a forged verifier line, a protected path, symlink, submodule link, binary change or secret that only the patches show, a deleted or renamed test, an incomplete or reordered patch set, patches that do not apply); `review.md`'s code spans, read as CommonMark reads them; reconnects; a session that never stops, a failing interrupt, create or deny; the ledger line written before any download, and once; stop signals (the first takes the deadline's path, a second books at once and only once, and no handler outlives the run); the startup check of unbooked lane sessions and `collect --book`, and a later booking that finds the line already written; the spend caps; collecting; agent versioning and the live boundary check (networking, model, effort, system prompt, tools); the output plan (names, sizes, caps, deadlines, outputs the API will not serve); and, through the real SDK client over a fake fetch, the create's one attempt and deadline, the lookup after an unclear create, and streamed downloads. `sandbox-keys.test.ts` covers the header allow-list, the redirect rule, refused requests not being retried, the refused key kinds, and the key-folder checks of the CLI and `setup-keys.ps1`. `units.test.ts` covers the front matter, the protected paths (every entry, letter case, short names, and nearby paths that pass), the ledger line's run id, git's limits and the key-file gate on a real file (its ACL on Windows, its mode elsewhere). `sandbox-gate.test.ts` holds the binary rule commit by commit (a NUL added then removed, a pure rename or mode change of a binary file) and runs every newly protected path, the install-time changes in any package.json, and nearby paths and changes that pass, through the real inspection. `sandbox-download.test.ts` covers the cap and the deadline on a body whose cancel never settles. `sandbox-verify.test.ts` runs the real verifier against temporary git repositories. `sandbox-cli.test.ts` covers, in real child processes, a launcher killed outright mid-session and caught at the next start (with a ledger, a missing one and an empty one) and, on Linux, one Ctrl-C delivered twice taken as one press; and the command-line limits, the CLI's own words, the key folder inside the repository, the example config and the master lookup. `project-rules.test.ts` covers the AGENTS.md filter, including on the real file, and that the brief names every protected path. The `shift-*.test.ts` files cover the night shift: its settings, ledger (with the launcher's lines and the shift's in one file), pots, job folders, steps and delivery, and, in `shift-tick.test.ts`, whole ticks against a fake API per pot and a fake `gh` and gitleaks, with git run for real on throwaway repositories (the lock, the order of the passes, the stops, the board and the requeue after master moves).
