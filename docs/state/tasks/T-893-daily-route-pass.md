# T-893: the production receipt's browser pass runs every day

- Status: in review.
- Impact: 2. Effort: half a day. Dependencies: T-762's route pass folder change (same workflow), T-892.
- Source: T-762's proof runs, 16 December 2026. The browser pass had last run on the default branch on 8 November, so
  a broken live page went unseen for five weeks.

## What has changed

- `production-receipt.yml` also runs every day at about 05:30 UTC, with the browser pass on. It can still be
  dispatched by hand with the same inputs.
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

## Open

- The first scheduled run after the merge is the end check.
