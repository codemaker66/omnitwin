# T-965: the page-load case times the built site a visitor loads

- Status: in review, in the pull request that adds this file.
- Impact: 2. Effort: 1 day. Dependencies: T-944 (done).
- Source: after T-944 the page-load case timed the development server CI's browser shards serve, against 10 s, while the built site a visitor loads showed its canvas in 0.5 to 1.3 s. A budget so far above what it measures cannot see a regression.
- Terms: one case, timing what a visitor loads. Its job serves the Build job's own dist, passed on as an artifact and not rebuilt, so that it times the commit under review, and it keeps T-944's measure on the page's own clock. The browser release gate stays whole: every case of the reviewed inventory counted exactly once across the CPU, GPU and built-site partitions, and a case missing from all, in two, or in a partition no list gives it fails the gate. The budget comes from the built site's measured loads on both clouds, with the reasons written here. The change is inside the GPU scope (it adds a file under `.github/gpu/`), so its pull request is ready before its first push.

## Measurements

- On hosted runners, in the shape this change gives CI: one job built the web app as the Build job does and passed its dist on as an artifact; twelve fresh machines each downloaded it, served it with Vite's preview and loaded the planner as the case does, seventeen times each.
- On the page's own clock the canvas was shown in 0.42 to 0.95 s in 204 loads of 204: 0.44 to 0.63 s on three Amazon machines and 0.42 to 0.95 s on nine Azure machines. Most of the spread is between kinds of machine, not between loads on one.
- Six machines loaded first with the browser's graphics untouched and six after one drawing in them. A machine's first load fell inside the range of its later ones either way, and the drawing took 34 to 53 ms. The case's browser draws through SwiftShader, not the capture browser's Mesa libraries whose first read on a fresh machine T-905 found slow, so the built-site job needs no warm-up.
- The changed case passed 48 runs of 48 on those machines.
- T-944's earlier 96 loads of the built site on six more machines, timed by the runner rather than the page, took 0.50 to 1.30 s.
- With the change itself, on four more machines: the case passed 32 runs of 32 on the Build job's dist, and skipped on the development server. One planted fault, every canvas hidden by a style until 4 s, failed it in 12 runs of 12, the page recording 4,004 to 4,032 ms; each run first confirmed a hidden canvas was there.
- On the same commit, a hosted runner's run of the gate's own tests passed all 490 in `.github/gpu`; the gate's listing command found 467 cases, the restated identity among them and the retired one gone (469 since T-906 added two, #677).

## The budget

- 3 s, on the page's own clock, which is the clock the case reads. The slowest of the 204 loads on that clock took 0.947 s, so 3 s is 3.2 times it.
- Why not 2 s, about twice the slowest: loads already ranged over more than twofold between kinds of machine (0.42 s on the fastest, 0.95 s on the slowest, both on Azure machines), the two clouds' slowest loads differed about 1.5 times (0.63 s on Amazon, 0.95 s on Azure), a kind not yet sampled could be slower again, and a retried case fails the browser release gate. The margin is against flaking.
- What that costs: the budget catches a regression of about three times or more on the slowest runner seen, not a smaller one. Each run's report carries the case's own page-clock time as an annotation, so a drift towards the budget shows before it fails.
- The runner's clock, which T-944 showed can trail the page by seconds, is not the measure; T-944's 96 runner-clock loads (0.50 to 1.30 s) only bound it from above.

## What has changed

- The case is restated as "page loads within its budget, on the built site": its title no longer names a number, so a later budget change does not change its identity. It skips unless the run serves the built site (`E2E_WEB_SERVER=preview`), and checks the page's own time to its first shown canvas against 3 s. `docs/operations/performance-budgets.md` says the same.
- CI: the Build job names its dist by a digest of every file's path and bytes and uploads it, hidden files included. A new job, E2E built site, downloads it, requires the digest, and runs the cases `.github/gpu/built-site-tests.txt` names against Vite's preview. The CPU shards leave those cases out, joining that list to `gpu-tests.txt`, since Playwright reads one list of cases to leave out.
- The browser release gate (`reconcile-browser.mjs`, policy version 2): the built-site partition beside the CPU and GPU ones. It reads the same list, requires each line to name exactly one case of the reviewed inventory, and requires those cases from the built-site job alone. It requires the Build and built-site jobs to have succeeded, on both sides of the GPU scope.
- What each dist check proves:
  - The Build job's digest step names the dist it made: a sha256 over every regular file's path and bytes.
  - The built-site job's Require step, before the run, stops the job if the downloaded dist is not that one.
  - After the run, `record-built-site` hashes the dist the preview served, by the same pipeline written in Node and pinned against the shell's in the gate's tests, without being given the Build job's digest, and puts it in the receipt, which is bound to the run, attempt, commit, tree and report hashes.
  - The gate requires that receipt's digest to equal the Build job's output, and the report to record Vite's preview on 127.0.0.1:4176 (its command and its address), so the case ran on that build at the address the page was sent to.
- The gate's tests plant the three failures: the case missing from every partition, the case run by a CPU shard as well as its own job, and a case run by the built-site job that no list gives it; and further refusals (the case skipped in the built-site job, as it would be without `E2E_WEB_SERVER=preview`; a line naming a describe or no case; a GPU case moved by the list; a development-server result; a page sent to another address; another dist; a retried case).
- The built-site job's timeout, 35 minutes, is above Playwright's 26-minute global timeout in CI, so a hang still ends in Playwright's report and its evidence is uploaded.
- The baseline restates the case one for one (`inventoryAdmissions`), and the gate's README says how the cases are now divided.

## Open

- None known.
