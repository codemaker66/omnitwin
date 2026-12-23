# Event access and client schedule — Goal15 / T-611 / F-03

Status: **Goal15 / T-611 scoped COMPLETE.** API `04dbd8bb` is healthy, web `28209abc` is Vercel Ready on `venviewer.com`, the changed live event-to-layout flow passed with the existing founder account, and all 15 refreshed public smoke checks passed. Updated 15 September 2026 from retained local, hosted-CI and production evidence. This is one bounded delivery within the Friday 18 September programme; it does not establish whole-product launch readiness, full CI success or founder aesthetic acceptance. No next goal is activated.

## Implemented result

Clients and the equivalent default `planner` role receive a strict event-scoped working schedule through their current owned layout relationship. The saved planner leads to the event page and back to an eligible layout. Internal phase graphs, staff notes, snapshots, commercial information and venue-wide Diary stay behind current operational authority. Ordinary venue admins see their venue's submitted client enquiries in both the list and pagination count.

Creating an event no longer grants permanent internal access after a user's venue role changes. Revenue analytics, Event Architect and event notifications now apply the corresponding current event authority. Notification authority and read state are filtered before pagination, and concurrent read acknowledgements use one database upsert. The current policy and lifecycle limits are recorded in [the access decision](../engineering/event-client-access.md).

## Authority matrix

| Person or role | Customer schedule | Internal event work | Enquiry inbox |
| --- | --- | --- | --- |
| Client / booker (`client` or `planner`) | Current eligible owned layout associated with that event | Denied | Own enquiries |
| Sales or operational staff (`staff`) | Current venue authority | Existing venue-scoped work; specific write/review rules retained | Current venue |
| Venue manager/admin (`admin`, platform role none) | Current venue authority | Current venue; no global platform privilege | Current venue |
| Hallkeeper (`hallkeeper`) | Current venue authority | Existing operational read/write and review boundaries retained | Current venue |
| Caterer / supplier | No automatic event grant from a job title or supplier record; an eligible owned layout can qualify a customer account | Existing explicitly scoped supplier flow only; no venue-wide customer grant | Own enquiries if using a customer account |
| Other venue staff/admin | Denied without legitimate current authority | Denied | Their own venue only |
| Platform admin | Explicit platform authority | Existing platform authority | Existing platform scope |
| Signed out, removed account, invalid or revoked relationship | Denied | Denied | Authentication required |

Professions map to these existing capabilities; no fictitious global profession roles were added. Accepted-workspace membership management, general messaging and complete supplier lifecycle remain separate work.

## Source and isolation

Implementation branch: `codex/event-access-client-schedule-20260914`, isolated in a separate worktree, based on verified web/master `91220e00072700143f9c73dfa151bb47b17917d6`. The 14 September 23:27 UTC release preflight records the earlier master/web baseline and API `7f2a701b4dade7d9d6048a82511ffa83cf4ff821`. The implementation was subsequently committed and pushed as `04dbd8bb89453a893cb882474002417a00ca46fc`; its clean source fingerprint and production receipts below supersede that pre-release observation. The one-line web-only lint correction is `28209abcb0f8bac3a115ca42fd1d81e81f621125`, also pushed to master; it changes no API behavior or dependencies.

Owned PostgreSQL 16.6 listens only on 127.0.0.1:55481, with separate `venviewer_goal15` browser/API and `venviewer_goal15_access_test` regression databases under task-owned user `goal15`. Both use all 69 checkout migrations through 0070. No production database is used for tests. Dependencies were installed with the frozen lockfile. No migration is introduced; T605's dirty commercial work and reserved 0071/0072 are preserved. The pending Flow/runtime branch is not included.

The local acceptance build receipt explicitly records E2E fixture authentication, the loopback API, stable before/after web source fingerprints, and `productionDeployable: false`. This flagged build must never be published. It renders retained hash-verified public room assets and real furniture geometry. Its synthetic authentication is separate from the live Clerk/Google session recorded below; it does not prove mobile 60 fps, survey dimensions, layout safety or founder aesthetic acceptance.

## Local automated evidence

These results have overlapping coverage and must not be added together as unique tests. Earlier failing evidence remains retained: the permission regressions reproduced 48 failures before correction, and later coherence, configuration-binding and rendered UI findings were fixed with their own checks.

| Check | Verified result | Retained evidence |
| --- | --- | --- |
| Full API suite | 2,931 passed; 251 skipped; 173 files passed and 13 skipped | `api-tests-all.log` |
| Shared types | 2,237 passed across 99 files; no type errors | `types-tests.log` |
| API typecheck and build | Both exited 0 | typecheck, build |
| Web typecheck and local acceptance build | Both exited 0 at the recorded candidate stage | typecheck, build |
| Required real PostgreSQL gate | 53 passed, zero skipped: 28 projection cases and 25 event-capability cases, serial execution; 69 exact migration hashes/timestamps matched before/after and replay was unchanged | gate receipt |
| Database gate rejection tests | 3 passed; unsafe/missing targets, drift and failed/skipped/incomplete reports rejected | guard results |
| Full local HTTP acceptance | 25 passed against the actual API and disposable PostgreSQL; source fingerprints unchanged across the run | HTTP receipt |
| Operational UI guards | 123 passed across 7 files; loading, logout, unknown/customer roles, stale responses and platform-admin preservation covered | web results |
| Planner disclosure correction | 34 passed: 15 PlannerCockpit and 19 WhenRibbon cases; focused lint passed | QA regression results |
| Final actual-router admission | 33 passed: both Architect URLs enforce operational authority; the authenticated event page defers eligibility to its projection, including explicit platform-admin base-role aliases; pending/signed-out states make no projection request | route results, web/E2E typecheck |
| Hosted-lint repair | 13 hook/schedule tests passed; focused ESLint and full web/E2E typechecks exited 0; removed only the redundant null comparison after the existing early return | tests, lint, typecheck |

The separate required PostgreSQL gate covers its two named suites; it does **not** convert all 251 optional skips in the general API run into passes. Hosted CI has now executed this gate successfully on Linux with **53 passes and zero skips**. It creates a dedicated `venviewer_event_access_test` database on its existing disposable PostgreSQL service; an absent target cannot silently skip it. Other hosted jobs are qualified separately below.

The projection's real SQL tests cover two venues and clients, current persisted authority despite stale claims, the production local-user identity bridge after downgrade, link/owner/role/deletion/variant changes, malformed associations, safe fields and an in-flight read snapshot barrier. The capability suite covers analytics authority, notification recipient/event isolation and pagination, and five concurrent acknowledgements producing one read marker. The independent API/SQL/CI review found no material issue in its reviewed diff; it retains exact file hashes and does not substitute for live verification.

The 25 HTTP checks also create and submit a real enquiry inside the disposable fixture, verify its inclusion in an ordinary venue admin's inbox, exclude it from the other client's inbox, deny customer Diary/internal graph/analytics and foreign-venue access, and verify committed ownership revocation and restoration. Authentication uses the explicit test seam, not a Clerk provider session; external delivery was not configured.

## Actual local browser evidence

The client opened the event page, followed its owned layout into the rendered planner, and returned to the schedule. Recorded requests show the selected-configuration schedule request returning 200 alongside actual layout and furniture assets. The final panel observation contains no internal phase-graph, room-timeline, Diary or platform-runtime request. These are local fixture observations, not production account checks.

An actual inspector edit moved the selected table group from X = 3.03 m to 3.13 m and saved through the API. PostgreSQL snapshots show 162 objects throughout: revision 1 became revision 2, exactly one nine-object group's transforms changed, and the other 153 domain objects remained unchanged. Reopening the layout retained revision 2 and the same change; the inspector was then used to restore the original X. See before, saved, reopened and restore interaction. This proves this grouped edit/save/reopen path; it is not a drag-performance measurement.

Taking the actual browser offline caused an honest schedule error and removed the previous schedule. Restoring the connection and selecting Try again recovered all eight phases from the API. Separately, a committed SQL owner transfer in the disposable database followed by Refresh hid the old event name and phases; restoring the owner and retrying recovered all eight. Receipts: network error/retry, SQL revoke, denied rendering, SQL restore, recovered rendering. This verifies revocation on the subsequent read, not unsolicited push revocation of an idle page.

The second client, using the `planner` alias, saw only its own private layout and its overnight event. The view displayed `Fri 18 Sept · 23:30–Sat 19 Sept · 01:00`, the next-day departure, and explicit “Time to be confirmed” / “Room to be confirmed” for the unassigned phase. That client was denied the first client's event. See second-client snapshot, other-client denial and overnight mobile capture.

Rendered QA found and corrected an empty customer Booking time disclosure, a desktop dark background overriding the ivory schedule, and mobile overflow from full-viewport width plus margins. The final DOM and computed-style checks recorded:

| Viewport | Final schedule bounds | Surface and content |
| --- | --- | --- |
| Desktop 1440 × 1000 | x 12, right 1426; 1414 × 292 | Ivory `rgb(247,245,238)`, dark ink `rgb(23,62,51)`, opaque phase cards; 8 phases; Booking time absent |
| Mobile 390 × 844 | x 10, right 380, bottom 834; 370 × 302; document width 390 | Same readable palette, contained horizontal phase scrolling, 8 phases; Booking time absent |

The retained computed colors give approximately 10.86:1 ink-on-paper and 6.20:1 secondary-text-on-card contrast; these two calculated pairs are not a complete accessibility audit. Final captures are desktop and mobile. Both observed panel checks recorded no captured page errors. Earlier network logs include a failed external font request, and the deliberate offline/denied checks record their expected request errors; the entire run is not described as error-free.

The ordinary venue admin opened the actual operations page with all eight phases, then the enquiry inbox containing two submitted enquiries created through the local API acceptance runs. Opening an enquiry showed its exact title, the message “Disposable integration check; no external communication”, submitted status, status history and the correct saved-layout link. The fixture had no approved handoff, so its operations page explicitly reported that state; this did not exercise a live mission. No Start Review, opportunity creation, AI draft or external action was invoked. See admin operations, inbox, enquiry detail and detail capture.

The browser checks in this section use synthetic local identities and data. Both Architect URLs now use the same operational guard, and the event page admits authenticated identities to its server-owned projection. The final 33 route/guard cases and web/E2E typecheck passed. The final frontend review records the findings, corrections and file hashes; earlier failing test and typecheck receipts remain retained.

After committing `04dbd8bb`, the local fixture build was rebuilt and exercised again. The committed-client browser receipt records eight phases, opening the owned layout, no customer Booking time control, and denial of the direct Architect run URL. Captures: committed client planner, internal-route denial. This closes the earlier local alias-verification gap; it remains synthetic-auth evidence, separate from the production account below.

## Existing platform CI limits

Read-only audit of baseline CI 34160437128 found 97 failed cases, 136 passed, 42 skipped and 76 not run across four shards. The original logs are retained. Source comparison confirms several outdated labels, missing panel expansion steps and invalid non-UUID fixtures, plus missing Linux screenshot baselines. Two performance tests missed their stated thresholds; other workflow and visual failures remain unresolved. This is not a passing current platform E2E gate and does not qualify the Friday launch. The local F03 checks above do not erase or weaken those failures.

## Hosted release CI and remaining security work

The retained CI 34910493519 observation is for exact source `04dbd8bb`. Build and Typecheck passed. The required event-access database gate applied all 69 migrations to a fresh PostgreSQL 16.15 Linux fixture, replayed them unchanged, and passed all 53 required cases with zero skips. The observed job-status snapshot still had the overall Test job and E2E shards running; no final pass is inferred for them.

Hosted Lint caught a new redundant null comparison in the schedule hook; its failing log is retained. The existing null-binding early return already narrows the value. Web-only28209abc removes that comparison without changing behavior;13 tests, focused lint and full web/E2E typechecks passed. The final hosted snapshot confirms **Test, Lint, Build and Typecheck passed** on exact28209abc. Its own required PostgreSQL receipt confirms53 passed, zero skipped,69 migrations and unchanged replay. All four broader E2E shards were still running at the snapshot; Security Audit failed. No complete green platform CI result is inferred.

Security Audit failed with **2 high and 6 moderate findings against unchanged dependency versions**. The audit log and applicability review distinguish production Sharp paths from development/CI js-yaml and Vitest paths. Upstream publication was in August; GitHub Advisory Database entries arrived on 8 September. These are current audit findings, not newly disclosed vulnerabilities now or evidence of exploitation. Minimum compatible fixes identified are Sharp **0.35.4**, js-yaml **4.3.2** and Vitest/mocker **4.1.11**. No dependency/lockfile change, fix or suppression is claimed here. A bounded remediation, Linux rebuild and verification goal under **F-15 Privacy/security/access lifecycle** in the [Friday package register](friday-release-package-register-2026-09-15.md) is the next recommendation; it is **not activated**. Full CI is not green, and this security work remains necessary for Friday public readiness.

## Production release and changed live flow

| Verification | Observed result | Evidence |
| --- | --- | --- |
| API native Railway deployment | `7bf6e2b2-35ce-4884-9c16-c4d27a2c8d3e` SUCCESS; provider master SHA and public `/health/version` both `04dbd8bb89453a893cb882474002417a00ca46fc`; `/health/ready` 200 | native release receipt |
| Initial web production deployment | Vercel Ready, source `04dbd8bb`, Production, custom domain `venviewer.com`; deployment `dpl_5jkvZX84MbvreS6jiksCDQNn4UR2` | provider/domain binding, deployment |
| Final web production deployment | `28209abcb0f8bac3a115ca42fd1d81e81f621125`, Vercel Ready, Production, `venviewer.com`; deployment `dpl_4jp8ZTLQrD3NNQPGmMZ8u8NdWKsN`. One web hook comparison removed; API remains `04dbd8bb` | final provider/domain binding, deployment |
| Final public identity and smoke | Web index and current entry assets returned 200 with retained hashes; API exact SHA/ready checks passed; **15 public checks passed, zero failed** | final identity, final public smoke |
| Production authentication wall | Injected local fixture flags did not authenticate a fresh production browser; the event URL redirected to normal sign-in and no fixture identity appeared | auth-wall check |

The release owner authenticated the **existing founder account through the normal Clerk/Google flow**, using the identity already authorized in [GOAL.md](../../GOAL.md). The account has explicit platform-admin authority. On production `04dbd8bb`, the owner opened existing DEMO event `fa64096b-4bbe-4d76-87a8-2b938343d863`, saw **eight phases and two eligible layouts**, followed its primary saved plan `3b18bfc3-4a40-4723-8130-13134c80e16e`, observed the **162-object planner** (18 tables and 144 chairs), and returned to the event page. Refresh showed Activity then recovered the schedule. After final `28209abc` provider/domain verification, reloading the live page again rendered all eight phases and two layouts. The authenticated production journey receipt records the actual UI and screenshot observation. This proves the changed live event-to-layout-to-event journey with a real provider session; public smoke remains a separate GET/HEAD check.

No account was created, impersonated or promoted for this run. No production account/business data was written and no message was sent. The authenticated production account is a platform administrator, so this does **not** prove ordinary-client provider access, cross-client exclusion or provider revocation. The client, planner-alias, ordinary venue-admin, negative-access and committed-revocation checks above remain separately qualified local API/PostgreSQL/rendered evidence with synthetic authentication.

The final web HTML SHA-256 is `b93a00b0d1089ce2a04948ce1d343ad59adfdff538178d303030901be8b3d9ab`, with `/assets/index-CDaUarYH.js` and `/assets/index-DNroCu9R.css`. The smoke configuration closeout records expected web `28209abc` / API `04dbd8bb`, the final HTML/entry-asset expectations and final config SHA-256 `3126c0b3bed0bca8073463071fa404f36ea3513974ef56cb56732949e2b5f3e0`. The prior configuration is backed up. The passed candidate and installed final config are byte-identical; all 15 public checks passed. Scheduler XML, runner, wrapper and timing remain unchanged, with VenviewerSmokeMON **Ready**, next run **21 September at 08:00 BST**. This changes only GET/HEAD smoke expectations, not credentials.

T-601 explicitly accepted the serial release-lane handback. Task-owned local API, web and PostgreSQL services were stopped and all four task-owned Playwright contexts closed; fixtures/evidence remain retained, and the live founder schedule was left open as the deliverable. The final report/engineering documentation is prepared for the release owner's separate documentation commit; no unrelated shared-owner source is included.

Physical-device mobile performance, ordinary-client real-provider/revocation proof, founder aesthetic acceptance and the broader Friday ecosystem remain unqualified by this slice. A responsive viewport is not an iPhone/Android 60 fps result, and the working schedule does not establish a confirmed booking or approved event plan. **Goal15/T-611 is complete for its scoped implementation, verification, deployment and live-flow outcome.** This report does not activate another goal or declare the full Friday platform ready.
