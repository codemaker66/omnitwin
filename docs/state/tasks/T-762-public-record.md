# T-762: nothing about one person's computer, or a named member of staff, in the public record

- Status: in-progress. The CI check is in review; the rewording has not started.
- Impact: 2. Effort: 2 days estimated. Dependencies: none.
- Source: the audit lane's sweep of the default branch on 25 November 2026. The staff names were added by the release
  lead's review of #493, 27 November 2026. No history rewrite.

## Where it stands

Counted on 15 December 2026 by the check's own rule, on 27c17a0b: 1,163 lines in 267 files name a folder on someone's
own computer. About a quarter of those lines name a person's home folder. Most are in the reports, the session logs and
one strategy note. The rest are the tools' and scripts' default folders, the goals, a few source comments, one workflow,
and the two files that tell coding agents where things are (`AGENTS.md`, `GOAL.md`).

## Decisions

- 15 December 2026: the check comes before the rewording, so that a line reworded stays reworded.
- 15 December 2026: it runs in CI's Change scope job. A pull request of record files alone skips every other job, and the
  record files are where most of these lines were written.
- 15 December 2026: only what a change adds is refused. Nobody has to reword an old line to edit it, or to move a file,
  while the rewording is under way.

## What has changed

- `.github/scripts/public-lines.mjs` refuses an added line that names a person's home folder or a folder on a drive, in
  each form the repository has held. Placeholders (`C:/path/to/...`) and the system's own folders pass. It names the
  file and the line, and never prints the path.
- Tried on what people had already written: none of the last 60 changes to the default branch would have been refused.
  Of the 23 pull requests open that day one would have been, for five made-up paths in its tests. Two changes from
  September and October that did add such lines are refused at those lines.

## Open

- **Reword the lines that are there**, in changes small enough not to cross other work: first the reports, the closed
  session logs and the strategy note, then the tools' and scripts' default folders (read from an environment variable or
  an option, with no folder of one computer as the default), then the source comments. The shared task list goes last and
  row by row, because every open change edits it.
- **`AGENTS.md` and `GOAL.md`** name where private files are kept, so that agents can find them. Where that should be
  written instead is the founder's decision.
- **Evidence files**: a report kept as JSON may be checked by its hash or read by a test. Look before rewording one.
- **The names of venue staff in the docs.** CI cannot hold these: a list of the names would itself publish them.
- What the check cannot see: a path put together from parts, a folder named without its drive, a path in a commit message
  or a pull request's own text. The review still looks for those.
