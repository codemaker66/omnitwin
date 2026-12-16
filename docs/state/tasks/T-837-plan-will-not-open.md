# T-837: a plan that will not open says so in plain words, and offers to try again, sign in or start a new one

- Status: in-progress. In review as [#569](https://github.com/codemaker66/omnitwin/pull/569).
- Impact: 3. Effort: 3 days. Dependencies: T-817. Built on #568 (T-798), #595 (T-871) and #613 (T-866), which merged first.
- Source: found in the T-817 pass, 9 December 2026, by reading and then in a real browser: after a save clash, Reload with the connection gone left the person on "Layout could not be loaded", and its one button led back to the same screen.

## What changes

When a plan would not open, the planner showed "Layout could not be loaded", the failed request's own message and one button, "Start a fresh planner draft". There was no way to try again or to sign in from there, and the button took the failing address out of the history. The failure was not tied to its plan, so going back or forward could show it over a plan that was open and sound. After a save clash, a Reload whose read failed showed the same screen, sent the let-go work to the plan once more, and told the next plan that the work was kept on this device, where Reload had deleted it. Until #568 (12 December) the button could also lead straight back to the same screen.

The screen now reads "This plan would not open", or "This plan would not load again" for a plan that was open in the page. It says what the person can do in plain words, and offers:

- Try again. It reads the same plan again, by the route the person's sign-in calls for. If that read fails too, the keyboard is put on the screen's heading, because the button it was on went with the screen.
- Sign in, only for a visitor known to be signed out. It comes back to that plan.
- Start a new plan. It goes to the planner's own address and asks for a new plan, never the last draft this browser kept. The page leaves whatever layout is still open as it arrives there, that layout's unsaved work first (#568). The failing address stays in the history, so Back tries it again.

The store records which read failed, and whether it was made as someone signed in. The page shows the screen only at that plan's address, and for a link only once this visit has read the plan. A plan whose reload failed shows the screen again when the person comes back to its address, and is read again only when they press Try again, or when they have signed in since that read was made, or signed out (one account taking another's place waits for Try again). A link whose read fails before the sign-in is known stays loading until it is, for eight seconds at most.

Reload after a save clash now lets the unsaved work go at once, before the saved version is read. The pieces go back to the last saved state, nothing is marked unsaved, and the copy this device kept goes with it. Before, the work stayed in memory: it was sent to the plan once more as the planner gave way to the loading screen, and when the read then failed and the layout was later left, the next plan was told the work was kept on this device, where Reload had already deleted the copy. A save still in flight is left to finish. The revert tells the live room nothing, since other people may already hold the newer version. The action log keeps its contract and records the gestures that were made.

A guest's own draft whose reload failed is not made theirs, or saved as theirs, when they sign in: it is read again first, and what is then saved as theirs is what was read.

The screen is never left under the planner's arrival curtain (T-871): it carries the curtain's lift. The curtain now keeps the planner out of reach until the room is drawn (T-866); the screen is shown in place of the planner, so that hold does not reach it.

## Checked

- The cases that pin the change: `EditorPage.load-failure.test.tsx` (43 cases: the real page and the real store, with the network, the 3D room and the heavy panels replaced), `EditorPage.load-failure-bridge.test.tsx` (2: the same, with the real bridge between the store and the scene), three of the 12 in `EditorPage.arrival-curtain.test.tsx`, one of the 13 in `EditorPage.sign-in-claim.test.tsx`, and nine of the store's own in `editor-store.test.ts` (five for Reload, four for the record of a failed read).
  - Seen failing first: the screen's first 13 cases, on master's page of 9 December; the keyboard case, with the keyboard on the page's body where the heading was expected; three of the store's five cases for Reload; and the four cases of the last change, on the page before it: three because a sign-in after a failed reload read nothing (the case about a guest's draft among them), one because another plan's screen took the keyboard. Cases written after their code are shown to bite by the planted breakages below.
- At `8c765b984`, which is master `0ce5c2c92` with this change, on GitHub's hosted Linux runners: the seven test files nearest the change, 201 cases, none failing. Every test file that mentions the store or the page: 137 files, 2,601 cases, none failing. Seven more are skipped by their own rule: master's checks of a finished build, which run only where one has just been made. Lint on the changed files, the web typecheck, and the listening page's typecheck and lint: all clean.
- 57 copies of the changed code, each with one decision of the change removed or inverted (43 of the page, 14 of the store), and 2 of the bridge the change relies on, were run at `8c765b984`, on the same runners, against the test files `EditorPage.load-failure`, `EditorPage.load-failure-bridge`, `EditorPage.arrival-curtain`, `EditorPage.room-switch`, `EditorPage.sign-in-claim`, `editor-store` and `editor-bridge`, after a control run with no breakage (149 cases, all passing). 56 of the 59 were caught: 54 by a case that names the behaviour, and two because they make the page read the plan without end, which the run's time limit stopped. The three that were not are named in the pull request, with why none of them changes anything these cases can see.
- In a browser (Playwright's Chromium drawing in software, on GitHub's hosted Linux runners), on the production build of `8c765b984`, against a stand-in API whose reads fail on demand, at 1366 by 641 with a mouse and at 393 by 852 and 320 by 568 by touch, with the same result at all three.
  - A link whose read fails shows the screen, never under the arrival curtain. Try again while the read still fails brings the screen back with the keyboard on its heading. Try again once the read works opens the plan at the same address.
  - Start a new plan opens a new plan. Back reads the link again; Forward shows the new plan with no failure over it.
  - After a save clash, Reload with the reads failing shows the screen; one press of Start a new plan opens a new plan. Nothing is written to the old plan from Reload on, the screen does not come back on the way out, and the new plan carries no note saying work was kept.
  - The same journey on a build of master `0ce5c2c92`, at 1366 by 641, is the "before" in the pull request.
  - Not run in a browser: signing in from the screen. The stand-in has no sign-in; the unit cases above cover it.

## Open

- The start-up of a new plan still waits for the sign-in with no end of its own; only the read of a plan has the eight-second bound. Left for its own change.
- When the layout still open has work that can be neither saved nor kept on this device, Start a new plan brings the person back to that layout and says nothing of why. #568 names this limit. What the planner should say and offer there is a product decision, recorded with T-798.
- One press of Start a new plan can still make two plans if the account changes while the request is out (#568's limit of two requests for one stay).
- A new plan opens for the venue the planner's own address resolves to. A link's address names no venue.
- A piece in hand when the old plan failed is still in hand in the new plan: the planner does not end a placement when a layout closes. Left for its own change.
- The save clash itself still offers only Reload on today's chrome: the next change of the T-817 pass.
- Start a new plan carries none of the options on the failing address, as the old button carried none. A chrome flag on a link holds for the new plan only if the planner has already shown under it on this device.
- Offline, the screen still offers Start a new plan, which cannot start one until the device is back online. The old button was the same.
- If Reload is pressed while a save is still in flight, that save is left to finish and the work is not let go under it. Should that save and the read then both fail, the work can be sent once more, and the note that it is kept on this device can outlive the copy.
- Closing the planner's sign-in dialog before it has loaded can leave the sign-in marked as loading. This screen bounds its own wait on it; the cause is not fixed here.
- Not yet live. Its check on the live site follows the deploy.
