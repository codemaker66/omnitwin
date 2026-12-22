# T-1013: the guides and skills, brought up to date

- Status: in review, as a pull request from `claude/guides-and-skills-current`, opened on 22 December 2026. Instructions
  only: no code, no migration, nothing a venue sees.
- Impact: 2. Effort: a day. Dependencies: T-996, which wrote `AGENTS.md` as it stands.
- Source: on 22 December 2026 Blake asked for the guide files and the skills to match the best practice of the day, and
  said yes to one named change: Opus 5.6 at `xhigh` or `max` only.

## What changed

- **Model and effort** (`CLAUDE.md`, the shipping contract, the deep reviewer): Opus 5.6 at `xhigh` or `max`, for chats,
  helpers and reviewers alike. They said `high` for most work.
- **The four design skills are the maker's version of 17 December.** Ours were from July. The old main skill told an agent
  to answer with a greeting and nothing else; the new one starts on the request. Two changes are ours, listed in
  [the skills' README](../../../.claude/skills/README.md): the two easings have our token names, and pointers to two skills
  that we don't keep are out. It also says which libraries and names in the examples don't exist here.
- **The two borrowed Neon skills are gone.** They were two months behind their maker, who serves the current text at a
  public address, and their advice was wrong here: work with whichever database address turns up, and start a branch for
  each task. [Our own note](../../engineering/neon.md) links to the maker's documentation and says what comes first here.
  It doesn't link to the maker's guide for agents, which would install the skills again and write the database's address
  into a settings file. `AGENTS.md` names a Neon branch as a thing that costs money and links to the note.
- **The engineering map** gains three rows: the front door's weight, a client's access to their event, and Neon.
- **The setup guides** (`README.md`, `packages/api/README.md`) copy the example settings with `cp -n`, which leaves a
  settings file that is already there alone, and warn against starting the API on that one. The review of T-996 had asked
  for the first.
- **Four notes** lose folders on someone's computer, and one of them orders that no longer hold.

No rule left `AGENTS.md`, so every coding agent still reads the same ones.

## Every line that went, and where its content is

| Where | What went | Where it is now, or why it can go |
|---|---|---|
| `CLAUDE.md` | Work at `high`, and at `xhigh` for design, hard debugging and changes across many files | Replaced: `xhigh` or `max` for everything. |
| `CLAUDE.md` | A session at `max` for routine work says so in its report, so that the level can be lowered | `max` is allowed now. The sentence on what it is for stays. |
| Shipping contract | A small change's reviewer works at high effort; so does the task that wrote it, and not at max | Replaced: both at `xhigh`. |
| The four design skills | 100 of the maker's lines | The maker's own 123 newer ones. Nothing of ours was in them. |
| `neon`, `neon-postgres`, their licence, `skills-lock.json` | General advice on Neon, 1,959 lines | The maker's documentation, linked from `docs/engineering/neon.md`. |
| Skills' README, project database rules | Never point tests at a `DATABASE_URL` that happens to be there; a new branch or compute is a budget decision; sign-in stays on Clerk and data access on Drizzle (`pg` and `@neondatabase/serverless`) | `docs/engineering/neon.md`, all three. |
| Skills' README, changes to `neon/SKILL.md` | No updating itself in every session; problem reports to Neon only when Blake asks | `docs/engineering/neon.md`: don't set Neon up, and no report unless Blake asks. |
| Skills' README, Neon | Where the copies came from, how to install them again, and the newer Node that needs | They are not kept any more. |
| Skills' README, motion | The names of two notes kept outside the repository | What they say is in the same lines. |
| Loading note | The video's file and the folder with its frames | Private folders. The description of what it shows stays. |
| Loading note | Other running tasks must use the component and read `CLAUDE.md` again; evidence goes in the old task list and the session log | `AGENTS.md` has the first. Nothing new goes into the old list or log. |
| zod 4, pycolmap and room-camera notes | A folder of probes and two scripts | Private folders. What they showed, and what to do, is in the notes. |

## What it was compared with

The model maker's advice as it stood that day: the Claude Code documentation, "The new rules of context engineering for
Claude 5 generation models" (24 July), "Rethinking Claude Code best practices" (16 December), "Lessons from building
Claude Code: how we use skills" (3 June) and "Getting the most out of Opus 5.6" (21 December).

- Guide files should be short and say what the code can't. T-996 did that, and nothing in it had to be undone.
- Skills are worth having for a team's own know-how and for checking the work. `verify` is that kind and stays as it is:
  every command, file, port and script it names was checked against master.
- `REVIEW.md` already is what the advice asks for.
- It suggests starting at `medium` effort. The founder's rule is higher.

## What was tried

- **The maker's easing names in our styles.** In a browser, `transition: transform 160ms var(--ease-out)` gave a duration
  of 0 s and no movement, because nothing here defines that name. With `--house-ease-out` it ran for 0.16 s.
  `transform-origin: var(--transform-origin)` gave the centre.
- **The traps in the notes.** Three fresh copies each got two jobs with a known trap: a change form whose zod defaults
  overwrite what was saved, and two writes to the address in one press. All three opened both notes in their first minute
  and avoided both. Neither trap needs a line of its own in `AGENTS.md`.
- **Rules that load by themselves** (`.claude/rules/` with `paths:`), which would carry a note to whoever opens the file
  it is about. Tried in the real program (2.1.354), they load only for files inside the folder the chat was started in.
  For a file in another worktree nothing loads, neither the project's rule nor the worktree's own, and seven of eight file
  changes here are made in another worktree. So there is no rules folder. What has to reach everyone is a line in
  `AGENTS.md`, a comment in the code itself, or a test.
- **A fresh start** in this branch: both guide files load whole, `verify` and the three design skills that an
  agent may start by itself are listed with their full descriptions, and Neon's are gone.

## Limits

- Nothing here measures whether the new wording gives better work. T-996 did that for the guide files; this change keeps
  them and corrects what was behind.
- Whether the design skills should give way to a short text of our own is the founder's choice, and a change of its own.
- `tools/credit-runner` fixes its agent to Opus 5.5 at `high` in its code. Under the new paragraph it waits until the
  founder says whether to change it or to allow it.
- Nine links in five old goals lead to reports that were never put in the repository. They are history and stay.
