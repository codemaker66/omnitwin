# T-1020: the lockfile takes domutils past five new denial-of-service advisories

- Status: in review. Pull request opened on 22 December 2026.
- Impact: 4. Effort: under an hour. Dependencies: none.
- Source: GHSA-42h4-gpjh-8xhf (high), published on 22 December 2026 at 18:50 UTC, and four moderate ones beside it (GHSA-qx47-vpjg-465w, GHSA-f3vc-4w2g-4762, GHSA-5pwf-qwq7-cwxj, GHSA-pvqx-4ghw-x6gp): domutils up to 4.0.2 can be made to use the processor, or the call stack, without a limit by a deeply nested document. From then on `pnpm audit --audit-level=moderate` failed on the lockfile's domutils 3.2.2, so every CI run's Security Audit job failed. The deploy runs only when the whole CI run succeeds, so no run of the default branch could deploy.

## Where it is used

One place brings it in: the mail renderer (`@react-email/render` 2.0.7, through html-to-text 9.0.5 and htmlparser2 8.0.2), in the API. It is loaded with the renderer, but it only works when a message is turned into plain text or an HTML document is read. The API asks for neither: every call in `services/email-templates.tsx` renders HTML from our own templates. So nobody could reach the fault here; it stopped the releases.

## What the pull request changes

- `package.json`: `pnpm.overrides` gains `"domutils@<4.1.0": "4.1.2"`. The first fixed release is 4.1.0; there is no fixed 3.x, and 4.1.2 is the newest (4 December 2026). It is one major above what htmlparser2 8 asks for. The major's change is that the package is an ES module only, for Node 20.19 and later; the API's image and CI run Node 22.
- `pnpm-lock.yaml`: resolved again with pnpm 9.15.4 (lockfile only). domutils 3.2.2 becomes 4.1.2 and brings its own dom-serializer 3.2.0, domhandler 6.0.1, domelementtype 3.0.0 and entities 9.0.0 beside the older ones that the renderer's other parts keep. Nothing else changes.
- `packages/types/src/__tests__/dependency-pins.test.ts`: the test that holds the audited pins expects this one.

## Checked

- `pnpm audit --audit-level=moderate` on the default branch's lockfile: five findings, all in domutils (four moderate, one high). On this branch's lockfile: no known vulnerabilities.
- The renderer was installed on its own twice, without the override and with it, under Node 22.18. The same page rendered as HTML and as plain text, html-to-text loaded with `require`, a feed read, and htmlparser2's own use of domutils (find, text, print) gave the same output to the byte.
- The pull request's own CI run is the check of the whole build, every suite (the API's render every message) and the API's image.

## Later

The override can go when the mail renderer's html-to-text takes a release of htmlparser2 that asks for domutils 4.1 or later. Its newest, html-to-text 10.0.1, asks for htmlparser2 10.1, which still asks for the 3.x line.
