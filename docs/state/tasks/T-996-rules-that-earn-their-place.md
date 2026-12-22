# T-996: the agents' instructions, cut to the lines that earn their place

- Status: merged on 22 December 2026 (#720). T-1013 and T-1014 changed lines of it the same day, and the table below
  has them as they stand now. Instructions only: no code, no migration, nothing a venue sees.
- Impact: 3. Effort: a night. Dependencies: none.
- Source: Blake asked on 22 December 2026 whether the instruction files should be deleted for the newest Claude
  model, as people online advise, and for whatever gives the best results.

## The answer

Don't delete them, and don't keep them as they were. The advice comes from a talk by the maker of Claude Code, who
goes on to say: bring the lines back one at a time and see what each one does. So the lines were tested on this
project's own past work.

## The test

Past jobs were built again from the commit before their real fix, each asked for in the words a venue owner would use.
The same model did each job at the same effort with different instructions: none, the files as they were, and shorter
versions. The concert page is a made-up brief, for looks. Reviewers scored the results out of 100 without knowing which
instructions had made them. 37 builds in all: the table leaves out four that also had the start-up text of three
plugins, and two at another effort level.

| Job | No instructions | As they were | First / second shorter draft | New |
|---|---|---|---|---|
| **Round 1** | | | | |
| Margin sums in the costs panel | 90 | 89 | 86 / – | |
| Allergy notes page | 70 | 87 | 77 / – | |
| A tap that answers the seats question | 52 | 86 | 79 / – | |
| A page for a concert (a made-up brief, for looks) | 72.5 | 75.5 | 82 / – | |
| **Round 2** | | | | |
| Allergy notes page | 71.5 | 59 | – / 81 | |
| A tap that answers the seats question | | 87 | 68.5 / 57.5 | |
| Typing lost when leaving a table | 67 | 89 | – / 84.5 | |
| A page for a concert | | 80.5 | 85 / 76 | |
| **Round 3** | | | | |
| Enquiry emails that fail (picked after the text was written) | 58 | 68 | | 74 |
| A tap that answers the seats question | 68 | 66.5 | | 83.5 |
| A page for a concert | 75.5 | 88 | | 74 |
| A page for a concert, after the fact line was corrected | | 70 | | 78 |

"New" is the draft just before this text, and in the last row the same draft with its fact line corrected. Each figure
is the average of two reviewers, except the three code jobs of round 1, which had one. Built twice with the same
instructions and averaged: the enquiry emails with the old files and with the new, the allergy page of round 2 with
the old files and with the second draft, and the last page with both.

Read the table by row, not by column: reviewers mark harder or softer from round to round, and the same two patches of
the tap job scored 86 against 52 in one round and 66.5 against 68 in another, and the same concert page 88 and 64.5.
A gap of less than about 15 points on one job means nothing. What the reviewers pointed at says more than the numbers:

- With no instructions the good days are as good, but the floor drops: 52 on a tap that answers a question nobody has
  seen yet, 67 on lost typing against 89, and 58 on the enquiry emails.
- The files as they were asked for failure paths and for proof in a real browser, and won on lost typing. But neither
  of their two allergy pages gave the client an answer when the server never replies, and both showed the failure away
  from where the client was looking. The new file names those moments.
- The second draft lost on the tap. It had shortened "the files that decide what passes" so far that its author took
  the browser tests for a closed door and left the test out. The three files are named in full again.
- The draft after it lost the concert page, 74 against 88. Under a plain "never invent a fact" it had no date and no
  programme on it, and nor had the three pages before it. The line now says where it holds, and that a mock-up is
  different. Two pages built with the corrected line were compared with two built with the old files: 78 against 70, and
  both reviewers put the same new page first. (A first comparison, 84 against 58, was set aside: one of the old pages had
  been filmed in software, where it lowers its own picture quality.)
- On the enquiry emails, picked after the text was written, all five runs saw that a dropped connection can make a
  second enquiry. Only the two with the new text did anything about it: one keeps a repeat send once, the other
  stopped telling the customer that nothing was sent.

## Why each line is there

A line may go when its reason has gone. A new line needs a reason of the same kind: something that went wrong without
it, or a decision of Blake's.

| Line in AGENTS.md | Why |
|---|---|
| Read only what the task touches; the two long histories | The old file sent every task to `GOAL.md` (33 KB) and `docs/state/tasks.md` (930 KB) before its own code. |
| Check that nobody already has the work; leave every change you didn't make | The same hand-over went to two chats on 11 July and on 9 October. They share one checkout with uncommitted work in it. |
| What Blake says now comes first; old plans are evidence | Accepted decisions and old plans stay on file after newer direction replaces them. |
| The project's rules win over a skill's | Borrowed skills and plugins carry general advice that contradicts this project's rules. The last borrowed skills left the repository with T-1014. |
| This repository is public | It is, and the check in CI looks only for folder names; the rest is on the author. |
| Make everyone's life easier | The founder's first principle, 26 September. |
| Activity.tsx for anything that loads | One indicator that names the real action, 5 September. |
| Nothing in the product invents a fact; a mock-up may | A made-up date on a live page sends someone to the wrong evening. The second half came from the test, above. |
| One venue never sees another's data | The boundary every other promise rests on. |
| `packages/api/.env` names the live database | The API and its scripts take from it whatever isn't set. A try-out by hand can write to the live desk, and with a live mail key in the file it can write to a real person, even with another database address. The lead's review showed that. |
| Ask before money, and before reading or changing the live database by hand | The founder's decision of 22 October on paid training, and of 3 September on the production database, which holds people's names and contact details. A Neon branch is named because Neon's own guide tells an agent to start one for each task, and because on 18 October the live site had no database for almost four hours when it reached its compute limit (T-1013). |
| Read the splat note first | The renderer is a pinned and patched add-on, 18 September. |
| Never change an original scan | The hall can't be scanned again as it was. |
| Nothing that pretends to work | 7 September. Lint refuses `any`; only a reader refuses a screen that merely looks finished. |
| See the fault happen, and leave a test of the same kind | The tap job. The run with the old files also left its browser test out of the four files that count them, so CI would have failed. |
| Walk through how it goes wrong | The allergy page, lost typing and the enquiry emails, above. |
| Look at a visible change on a phone and a desktop | 7 September. The verify skill shows how to run it. |
| Read your own diff as the reviewer | Most of what the reviewers found was in plain sight in the diff. |
| The note is still true | Agents work from these notes, and an audit the night before had 33 findings in files like these. The test showed no difference: a note was updated in 3 of 7 code runs with the old files, 3 of 7 with the new text and 2 of 6 with none. |
| `scripts/check.sh` before a pull request, in your own worktree | T-990, and 7 September. A quick local change runs only the tests its files call for. |
| Product changes ship; someone else reviews, the release owner puts it live | The founder's delivery instruction, 7 September. Once the required checks are green, nothing but this text stops an agent from merging its own work. |
| The report, by name any check you couldn't run | One of the two enquiry runs with the new text would have broken a suite CI requires, and its report didn't say that the suite hadn't been run. |
| The record in its own file | Tasks used to edit one shared list and one shared diary at the same moment (T-868). |
| Deeper before bigger, and no other features | Blake's rule of 16 October. |
| Closed doors | T-990's deny rules, and T-1014's for copies and backups of the database. The three things are named in full because of the tap job, above. A log or a chat keeps a secret that was shown in it (7 September). |
| CMS credentials | Unchanged, 30 September. |

`CLAUDE.md` keeps what the other agents don't need: Blake answers by clicking, the roadmap's open questions have a
default, and which model and effort to work at.

## What else reads AGENTS.md

`tools/credit-runner` turns this file into the brief for unattended cloud runs (`src/project-rules.ts`). Two of its
tests read the real file:

- they look for the words "Inspect git status", "regression coverage" and "TypeScript stays strict";
- a list item is left out of that brief whole when any sentence in it mentions deploying, the shipping contract, a
  live site or `docs/state/tasks.md`. So those sentences have list items of their own.

## Every standing rule that is no longer in the file

Still in force, because the file points to the place that says it:

- Older freezes, "local only" and owner-only releases are out of date, a later hold of Blake's counts, check who owns
  a release, never force-push, work apart from other people's changes: `.claude/conventions/shipping-changes.md`.
- The task that wrote a change stays responsible until it is live: the same file.
- How a task's record opens and what follows: the protocol in `docs/state/tasks.md`.
- Access, transactions and simultaneous changes are tested against a real PostgreSQL: `.claude/skills/verify/SKILL.md`.
- Ask only for what is missing, and carry on with the rest meanwhile: `CLAUDE.md`, for Claude only.
- An accepted decision is never rewritten, a revision gets a new record: `docs/architecture/adr/README.md`.
- Splats are trained on rented GPUs only, and with which versions: the engineering map, and D-016a.
- The native canvas lifecycle, decoder cancellation and global sorting: `docs/engineering/native-splats.md`.
- Accessible status, cancelling, errors and reduced motion while something loads:
  `.claude/conventions/loading-and-working-motion.md`.
- Beauty, the sublime and clear agency, in Blake's own words: `.claude/conventions/product-experience.md`.
- Packages that depend on a changed one are type-checked too, a documentation change needs no build, and packages are
  installed only in a cloud session: `scripts/check.sh`.

Dropped, because the runs with no instructions at all did it anyway:

- Investigate, implement, review and verify to the end; choose routine details yourself; read the source, the package
  scripts and the tests before editing; use the existing tests.

Dropped as general advice that today's models follow, which was a judgement and not a test:

- Use small experiments; challenge a flawed premise; weigh altitude, depth and range; replace old code only for an
  evidenced problem; use subagents for bounded work and check their results; don't invent an API, a path or what a
  plugin can do; read manifests for versions; clear types and cohesive functions; the list of the stack; keep updates
  short; finish once the checks pass; no prompt quotas, hand-over templates or asking to be prompted again.
- Keep transactions whole; preserve behaviour, data and useful tests; keep to the device-quality and reconstruction
  targets. The file now says it once: keep what already works, and never weaken a check or lower a target.
- Keep failed evidence; don't silently reduce a requirement; host instructions come first; the source, and not a plan,
  says what exists; a design that was generated or turned down is not one Blake accepted.
- In `CLAUDE.md`: lower effort for mechanical steps, that ultracode runs at `xhigh`, and saying in a report which steps
  ran at `max`.

Dropped, because its reason has gone:

- "Use your full expertise; there are no personas or council authorities": the files it argued with were deleted in
  September.
- The order to read `GOAL.md` and the task protocol before every task.
- "Newer than", "supersedes" and dates in the rules themselves. History is in git.
- Which words to use for inspected, inferred, tested, measured, committed, merged, deployed and accepted. The report
  line asks for the same thing in plain words.

## The three small corrections

T-1013 took the Neon skill out, so only the first still applies.

- `.claude/agents/deep-reviewer.md`: a reviewer may not run the git commands that change a working tree, because the
  tree is shared. Review helpers have reverted someone's work that way.
- `.claude/skills/neon/SKILL.md`: the section that updated the skills in every session, and the one that sent problem
  reports to the vendor without telling anyone, are gone. A report goes only when Blake asks. The file says that it was
  changed, as its licence wants.
- `.claude/skills/README.md`: says that those two were changed here, so that an update doesn't bring them back, and that
  `skills-lock.json` holds the hashes of the originals.

## To test a change to these files

Take a past fix of the kind the line is about, start from the commit before it, ask for it in plain words, and run it
with and without the line, twice each. Have someone who doesn't know which is which compare them. If nobody can tell,
the line can go. Do the same when a new model arrives. Then run the two test files named above.

## Limits

- One kind of machine, one model and 37 builds: enough to see a missing safeguard, too few to rank close scores.
- Each version was tested together with a matching version of the founder's personal instruction file, which is not in
  this repository. The scores belong to the pair.
- The code runs were told not to commit, push or deploy. The lines on shipping, on the shared checkout and on the
  closed doors were read by a reviewer and not tested.
- The scores of round 3 belong to the draft just before this text. After it the fact line was corrected and tested on
  the concert page. The lines on money, on the live database and its settings file, on who reviews and merges, on
  showing a secret, on old plans and on the register of browser tests came from the two reviews of this change, and
  were not run again.
- The documents these files point to were not tested.
