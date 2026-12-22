# T-762: nothing personal in the public record

- Status: in-progress, with no lane since 20 December 2026. CI's rule (#623) and the route pass folder change (#647) are merged.
- Impact: 2. Effort: 2 days estimated. Dependencies: none.
- Source: the audit lane's sweep of the default branch, 25 November 2026.

## What is whose

- **This task:** CI's rule, and what the tools, the scripts and the source hold.
- **T-824:** older wording in the docs, after CI's rule has landed.

## Decisions

- 15 December 2026: CI's rule comes before any rewording, so that a line reworded stays reworded.
- 15 December 2026: it runs in CI's Change scope job. A pull request of record files alone skips every job but that one
  and Test, and Test checks nothing out, so a check in any other job would not see it.
- 15 December 2026: only what a change adds is refused. Nobody has to reword an old line to edit it, or to move a file.
- 15 December 2026, the release lead: CI's answer comes after a line is public, so the same is asked before a push. There
  it reads each commit that is not on the remote yet, one by one, and the commits' messages.
- 15 December 2026, the release lead: a branch named `revert-...` is let through. A revert is usually urgent, and brings
  back only what the default branch already held.

## What has changed

- `.github/scripts/public-lines.mjs` refuses an added line that names a person's home folder or a folder on a drive.
  Placeholders (`C:/path/to/...`) and the system's own folders pass. It names the file and the line and never prints the
  path.
- `node .github/scripts/public-lines.mjs --before-push` asks the same of what has not been pushed.
- The production route pass writes its report and screenshots to the folder its workflow names
  (`PRODUCTION_ROUTE_PASS_DIR`), else to the repository's ignored `artifacts/` folder, so the production receipt
  workflow no longer names a folder on one computer.

## Open

- What the tools, the scripts and the source hold. The test and seed addresses are T-908's (#664). Comments in 17
  files under `packages/` quote word for word the option labels the founder chose on 8 and 17 October 2026 for public
  discovery and the forward book; `packages/api/src/services/public-discovery.ts` (lines 32 to 37 and 44) also quotes
  two of the options' descriptions (low priority).
- People's names: CI cannot hold them, since a list would publish them. The review looks for them.
- What CI's rule cannot see: a path put together from parts, a folder without its drive, a file's own name, a file git
  takes for binary, a pull request's own text. The review looks for those too.
