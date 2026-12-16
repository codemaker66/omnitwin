# Planner capture recovery and readable warnings - delivered 15 September 2026

**Deployed and verified live:** web `54ebfc61cdede41b7ae4355fd6fe0cccfe2085c5`, with API `04dbd8bb89453a893cb882474002417a00ca46fc`. The existing founder session opened the saved 162-object planner, ran Flow, opened and dismissed a readable warning, and returned to the eight-phase event schedule. This is a delivered planner increment; it is not acceptance of the entire redesign or the device/reconstruction targets.

## Delivered behavior

- **Capture recovery:** when geometry sources fail while Interior and Flow are active, camera ownership is captured before Interior yields. The fallback frames the room for the current aspect/FOV. Closing a frozen preview no longer remounts a camera owner that replays the unchanged Flow lens over recovery. Explicit camera choices remain authoritative; source quality and rendering resolution were not lowered.
- **Readable warnings:** screen-space warnings use measured placement and a counted scroll list when needed. Native tap, keyboard, dismissal, owned-focus/beam cleanup and modal deferral remain available. Placement includes the actual sibling mobile header, body-portalled View controls, expanded event schedule and visible capture notices. Selected warnings retain a spatial light/ring, with one accessible explanation rather than an overlapping duplicate tooltip.
- **Touch navigation and timetable controls:** More exposes the canonical planner lenses with 48px controls, current-state indication and focus return. Narrow and wide coarse-pointer devices can enter Flow. The expanded schedule positions lens panels clear of Hide schedule at tablet width.

The source union starts from live `28209abc`, preserves F03 event authority/revocation guards and imports the previously qualified capture/Flow chain. API, shared contracts, dependencies, lockfile and CI files are unchanged from that live base. No migrations or production business-data edits are part of this release.

## Verification

**283 tests passed across sixteen files, zero failed or skipped**, with whole web/E2E TypeScript, affected lint and an exact production-configuration build. Earlier candidate totals overlap these checks and are not additional unique coverage. Final test report and build receipt.

Actual compiled Chrome checks on Windows covered fresh 390px touch entry, all eight warning taps/disclosures/Escape-focus returns, touch scrolling, settled View presets, wide 1366px coarse-pointer entry, the 960px schedule control, and held/failed/successful capture states. At 390px the header ends at 78px, the list begins at 86px and its heading/first warning remain fully visible. With capture failure, the notice ends at 226px and warnings begin at 234px. Selected detail and Dismiss remain readable, and duplicate-label count is zero. Normal successful arrival preserves Flow/Capture/Interior. Qualification and artifact hashes, browser notes, selected-failure image.

The local client-schedule component had no linked event; that browser check qualifies its geometry and controls. The authenticated eight-phase event journey is recorded separately below.

The controlled browser fixture admitted GET/HEAD only and did not forward production API requests. Eleven geometry sources returned real worker-visible 503 responses while the environment returned 200. Earlier instrumented development-browser comparison measured horizontal room corners improving from approximately 3.80 to within 0.80 NDC at 390px; returning to desktop preserved the recovered pose. That diagnostic was external to source/build and is not a numeric compiled or physical-device result. Failed camera regressions and screenshots remain in the local `20260915` qualification evidence folder.

Visual inspection caught defects that successful taps alone missed: the sibling header obscured the first warning, an entrance-animation screenshot initially hid View text, and a separate beam tooltip covered selected warning details. The header and duplicate-caption failures remain in the `browser-followup` and `browser-header-fixed` evidence directories. The final screenshots were inspected by the implementation agent and root. All task-owned local browser contexts and servers were closed afterwards.

## Production and smoke closeout

The authorized fast-forward advanced master from 28209abc to 54ebfc61. Vercel's authenticated overview showed Ready, Production, current domain venviewer.com and the exact source link. Provider route `B5dA1SvRMrHr9C29ASTvYYZDUGyj`; GitHub Production deployment `6450156908`, successful status `18352918499`. Provider/domain receipt.

The existing signed-in founder account reloaded the approved saved plan: **18 tables, 144 chairs, 162 objects**, Layout saved and Approved. Flow completed its default simulated scenario. One review warning opened with one readable detail caption; Dismiss collapsed it and returned focus. Back restored **eight phases and two eligible layouts**. No record-editing, scenario change, publication or application-message action was used. This is desktop founder/platform-admin observation, not an ordinary-client or database-diff test. Authenticated live-flow report.

Public HTML SHA256 is `350d676a9d21d82374c0e89bac42ce76d01f0122ed999100f093265fd4057104`, with observed entry `/assets/index-DZjDn-Oi.js` and stylesheet `/assets/index-DNroCu9R.css`. API readiness returned 200 on 04db. Railway reported no deployment needed for unchanged watched paths. Independent public/provider observations.

**All 15 public smoke checks passed.** The installed config is byte-identical to the passing candidate, SHA256 `5b82572bf2f86097960c613e32135d73f8b6d681270e464f7327be93d1a9c247`. The prior configuration is backed up. Runner/wrapper hashes and full scheduler XML are unchanged; VenviewerSmokeMON remains Ready for **21 September 08:00 BST**, with its existing logged-in/awake conditions. The actual 14 September 08:00 run passed 15/15 with exit 0. Public shell checks remain distinct from the authenticated browser sequence. Config rotation receipt.

## Remaining acceptance and platform gates

At the 02:14 UTC observation, hosted CI 34919476716 had passed Test, Build, Typecheck, Lint and both required PostgreSQL migration/regression steps. E2E shards 1 and 4 had failed; shards 2 and 3 were still running. The overall CI gate is not green. Security Audit failed with the same **two high and six moderate** dependency findings as the predecessor (Sharp/libheif, js-yaml and Vitest paths). This release does not claim a green full-platform CI gate or activate the separately proposed dependency-remediation goal. [CI run](https://github.com/codemaker66/omnitwin/actions/runs/34919476716), retained security log.

A bounded comparison of the completed E2E shards 1 and 4 found that all 33 currently failing test names also failed on predecessor 28209abc; no new failed names were identified in those two shards. The planner case stops before Flow at the existing Visual layer/Splat locator timeout. Missing Linux snapshots, minimap timeouts and insufficient frame counts remain unresolved. Shard 1 also left 39 tests not run, and shards 2/3 were outside this comparison. Comparison receipt.

The live unselected warning cards still occupy a substantial part of the interior view; selection repacks them left. This density needs further design work and founder judgment. Mobile desktop-inspector parity, ordinary-client real-provider/revocation acceptance, full sublime redesign and ecosystem delivery, physical iPhone/iPad/office computers at 60fps, fast-load qualification and photographic PSNR50+ remain open. Responsive Chrome emulation, simulated Flow results and passing tests do not establish those outcomes.
