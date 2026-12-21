# T-893: the production receipt's browser pass runs every day

- Status: done. Merged as #658, 17 December 2026.
- Impact: 2. Effort: half a day. Dependencies: T-762's route pass folder change (same workflow), T-892.
- Source: T-762's proof runs, 16 December 2026. The browser pass had last run on the default branch on 8 November, so
  a broken live page went unseen for five weeks.

## What has changed

- `production-receipt.yml` is also scheduled every day at 05:30 UTC (`30 5 * * *`), with the browser pass on; GitHub
  created its first three scheduled runs between 10:54 and 11:29 UTC. It can still be dispatched by hand with the
  same inputs.
- A first job chooses the commit the receipt reads. A scheduled run reads the commit of the web's newest successful
  production deployment, so the route pass is the spec the live pages were built with. A dispatch can ask for the same
  with `sha: deployed`; otherwise it reads the commit it names, or the head of the chosen branch, as before.
- The job's summary names the web's deployed commit, the API's running build and the branch head, and says when the
  commit read is not the branch head. If no successful deployment can be read, it warns and reads the branch head.
- A scheduled run reads the build that is running now, without waiting for a newer one.

## Decisions

- 16 December 2026, the merges chat: once a day at about 05:30 UTC; exactly as read-only as the dispatched pass; read
  permissions and a concurrency group; never a gate on deploys; logs fit for a public repository. A red run is the
  signal, and the merges chat reads it each morning, so no issue is opened.
- 16 December 2026, the merges chat: a scheduled run tests the deployed commit, not the default branch's head. The
  web's deployment is the one read because the API's build can be older: Railway rebuilds it only when a file it is
  built from changes.
- The receipt reads no repository secret, so its actions keep their version tags.

## Watching the daily run

- The merges chat reads each morning's run and logs it, green, red or missed, in its queue.
- GitHub mails a failed scheduled run to whoever last changed the workflow's schedule line, which after a squash merge is
  the merging account.
- A known browser flake can turn a day red without a live fault, so a red day starts with reading the run's log.
- Scheduled runs can start hours late. 18 December 2026, the release lead: the schedule counts as broken only when no
  scheduled run of the workflow is created in the 24 hours after a slot; a run by hand stands in only for a day with none,
  and a late scheduled run is read like any receipt.

## End check

- The first scheduled run, 50285936695 for the 18 December slot (created about six hours late), read the deployed commit
  and passed. Earlier that morning, before it arrived, a run by hand (50249345532) read the same deployed commit and passed
  too.
