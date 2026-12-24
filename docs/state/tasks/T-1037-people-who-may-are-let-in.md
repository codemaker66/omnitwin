# T-1037: people who may do something are let in

- Status: In review
- In the pull request that adds this file, on top of T-1024 and T-1034; it lands after both. No database change.
- Impact: 4. Effort: one day. Dependencies: T-933 (`components/auth/leave-device.ts`), T-1001 (`lib/device-answer.ts`).
- Source: four findings of the December 2026 review, taken by goal 23 ([T-924](T-924-the-house-behind-the-room.md)).

## What went wrong

- A manager opened the event-day board, read a change to the plan and pressed "Acknowledge change": the server refused every
  press. On the Day Board the same change was shown to a manager with no button at all. The server's rule named hallkeepers,
  staff and admins; it dated from before managers joined the venue's floor, and the Day Board copied it.
- A sign-out that the sign-in provider refused, or never answered, said nothing. The page forgot the person first and went to
  the sign-in page, where the session that was still there let them back in. This held for the staff header, for
  "Use another account" on a refusal and for a client's own home.
- On the access card a sign-out could go wrong with nobody told. The last person's access check was still under way at the
  press; when it was granted, their workspace opened in place of the card, and a sign-out that then failed was said on a card
  that was no longer there.
- Find and the Clients desk offered a salesperson every layout the search found. A layout that belongs to somebody else opens
  only for its owner and the venue's floor, so the planner refused them in a new tab.
- "Venviewer" at the top of the access card led to the planner, which is behind the same card.

## What changes

- **Anybody who works the venue's floor settles a change for all of it**: hallkeepers, staff, managers and admins, on both
  boards. The acknowledgement keeps the role of whoever gave it. A Venviewer administrator with no role on any venue's
  floor is recorded as an administrator. Sales, clients, caterers and another venue's floor are refused, as before.
- **A sign-out is finished at the provider before the page forgets the person** (`signOutHere` in `leave-device.ts`, used by
  all four ways out). Only the provider's request is made, and not its script's own sign-out: that one lets go of the person
  before it asks, and the page then stood at "Checking access…" with nothing said. When the request is refused, has had no
  answer for fifteen seconds, or cannot be made because the script has not loaded, the page says "Sign out did not finish, so
  you may still be signed in here. Please try again." where the person pressed. On the staff pages it is said over the page and
  stays until it is dismissed, since the menu may have been closed. The person stays on the page as it was and the way out is
  offered again. The button keeps the keyboard's place while it works. Without a connection the script answers as if it had
  asked, so the sessions are counted afterwards: while one is still listed, the page says that the sign-out did not finish.
  Once it is done, the person goes from the page, the browser's other tabs are told, and the next page is loaded afresh; so it
  is when the answer comes after the fifteen seconds. Where that late answer has already taken the person from this page, the
  other tabs are told and nothing more is loaded. If another person has signed in by the time the provider answers, the page
  leaves them alone. Going back afterwards reads the page afresh instead of showing it as it stood.
- **The access card stands until the person has seen how their sign-out ended**, also when their access is granted meanwhile.
  Only "Check my access" takes back what was said and lets somebody in who has decided to stay. Whoever signs in next is not
  held behind it.
- **The search says of each layout whether the planner opens it for whoever searched** (`opens`), by the rule of the planner's
  own two reads: the floor opens every layout of its venue, an owner their own, and anybody a guest's plan that nobody has
  claimed. One that would be refused stands on the Clients desk without a link and says "a manager or hallkeeper can open it";
  in Find it leads there, and a phone gives the line that says so two lines instead of cutting it. An older server says
  nothing of it, and the link is offered as before.
- **"Venviewer" on the access card leads to the public front page.**

## Proof

- `floor-changes-postgres.test.ts`: each role of the floor settles a change on a real database, and four others are refused.
- `client-search-postgres.test.ts`: what the search says of four kinds of layout, for sales and for the floor, is compared
  with what the planner's two reads then answer.
- `find-anything.spec.ts`, the phone case: at 390 and 320 pixels the line that says who can open a layout stands whole.
- `LeavingTheDevice.test.tsx`, on the page with its own check of who is signed in and a stand-in that behaves as the
  provider's script does: a refused sign-out from the staff header, from a refusal and from a client's home, and one without
  a connection from a client's home, each with a second press that works. On the step that all four ways out share, by itself:
  a provider that never answers, an answer that comes too late, a script that has not loaded, the word to the other tabs, and
  another person signed in meanwhile.
- `WorkspaceAccess.test.tsx`: a refused sign-out from the access card, which stays and offers its way out again; access that
  is granted while the sign-out goes, once with a sign-out that fails, once with one that goes through and once with somebody
  else signing in; and a new check, which takes back what was said.
- Nobody has tried any of this against the live sign-in provider: what a sign-out asks of it was read in its public script.

## Open

- The planner is still closed to somebody who is signed in with an account that no venue has invited, though a signed-out
  visitor may use it. That is a question of the planner's own address.
- "Open their layout" on an enquiry is offered to sales whoever owns the layout.
- A sign-out that does not finish has already switched this device's alerts off, and let go of what the device had kept of
  layouts begun and not saved.
- After "Sign out did not finish" the page is in use again. If the provider's answer comes after all, the page is left without
  a question, also when something has been typed since.
- On a client's home and on a refusal the words stand beside the button. A client who opens a plan while the button still says
  "Signing out…" has left it, and a sign-out that fails then is said nowhere.
- On Safari the provider's own way out also renews its mark on the device when that has eight days or less left. This one does
  not, so somebody who comes back there may be asked to confirm that it is them once more.
- Words typed at a desk and not saved are let go when somebody agrees to leave them. If the sign-out then does not finish,
  they are gone although that person is still signed in.
