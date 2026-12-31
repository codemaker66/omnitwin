# T-1044: the bridge between Trades Hall Studio and the platform

- Status: in review, in the pull request that adds this file. No page loads the package: nothing people see changes.
- Impact: 4. Effort: 8 days. Dependencies: T-925 (a plan is opened with one read) and T-926 (a plan document is made and
  saved), both on master, the second behind a closed switch.
- Source: slice S2 of [the contract](../../engineering/studio-bridge.md) between Studio and the platform. Section numbers
  below are the contract's.

## What has changed

`packages/studio-bridge` is new. It is the only code that knows both sides: it opens a plan for Studio, keeps each change on
the device, saves it, and says one true thing about where the work is. What it promises, and the cases in which it cannot,
stand in [its README](../../../packages/studio-bridge/README.md). It was built in three parts and joined:

- **How work is saved** (`src/core/protocol`). One function takes a state and an event and gives the next state and what
  to do. Which of the four states is shown (5.1) is worked out after each event and stored nowhere, so a sentence and the
  facts it rests on cannot part. Every sentence is in `words.ts`.
- **Studio's records on the device** (`src/core/records`). They become the document the platform stores, and back. Several
  records change as one: the whole change is written down first, and is made once the device has given it back. Versions a
  person did not choose are set aside in the browser's larger store for thirty days.
- **A real browser** (`src/browser`): storage, the lock between tabs, the sign-in library, the network, the page.
  `scripts/build.mjs` makes one file of it all, at most 80 KB compressed.
- **The kit** (`src/kit`, `scripts/pack-kit.mjs`): the same front door over a made-up platform, with checks, so that
  Studio's side can be built and tried without ours.
- **A made-up platform, devices, tabs and people** (`src/model`), with a judge that keeps its own account of what each person
  did. It shares no comparison with the code it judges. Its people have a screen of their own, so a page that goes on from a room
  that is out of date is seen.

Beside the package: its entry in the lockfile, with no outside dependency; sample plans in the shared types' tests; four
browser cases (`packages/web/e2e/studio-bridge.spec.ts`), which the browser gate's counted list now holds.

## Decisions

Where the contract is silent, the package has chosen. Studio's side has not answered the ones marked with a star.

| Question | Built |
| --- | --- |
| A device that refuses to keep the work | This tab's memory. The page says so, and asks before it is closed. |
| Two tabs of one plan | The tab that is looked at sends for both. A visible tab that waits takes over after three seconds without an answer. |
| Two tabs that change the room before either has heard of the other's change | The later change is refused, its page shows the first at once, and the person makes theirs again. Studio writes a whole room from its screen, so taking it would undo the first. |
| A page that the browser had put to sleep | When it is looked at again it reads what other tabs saved meanwhile, before it says anything of its own. |
| Work made here with nobody signed in, that the platform does not have yet * | Named to whoever signs in there, from whichever page, and nothing of it shown (row 60). "Open that work" shows a copy, and "Keep mine" saves it in their name. The work itself stays for whoever made it. An earlier form brought it along by itself for whoever signed in from the page that showed it. An independent read showed that at a shared computer this could save one person's work in another's name, so nothing goes by itself any more. |
| Notes that somebody may be shown only after they sign in | The work is saved with the notes untouched, and one line offers a reload that shows them. |
| A note that somebody wrote by the plan's link, on a table that a colleague then took away or cleared | "Keep mine" sends it with the table again. Nothing puts it back by itself. |
| A page that finds a record of the plan gone or unreadable | "Not saved", why, and Reload, and nothing about what the device keeps, a guest list that is still there included. The lines come back with the reload. Such a page takes nothing from another tab's record and never takes the turn to send. It asks once a minute what became of the plan, and says so. |
| Words that may have been taken out, on a copied piece that the person has written on | Only an address, a number or a name is known again, and only that goes. A few unusual words with capitals can look like a name; they are named in the question, so nothing goes that the page has not shown. What the person wrote beside it stays, and two notes that say the same thing about two people are two notes. |
| Words that may have been taken out of the plan, while the person has not said whether they stay | The plan takes no change on that device, in any window, and the page says so and names what would go. The first form let the work go on, and followed the words through every copy, undo and save. Independent reads went on finding another way for a name to come back or for somebody's own words to go. With the question first there is nothing to follow. |
| A name that was taken out at one place, while the plan says it still at another | The plan's words stand where it went. Anywhere else the person is asked: a colleague may have written it over an older text, or written it again since, and nothing on the device says which. |
| What an undo brings back after a save of its own | The record remembers the last thousand notes and possible names that such saves took off the plan. If words have gone from the plan since, they are asked about when they stand there again. |
| A note of their own that a reader by link is not given back | Not asked about. Whoever is named in it goes from the device, and the plan's note is left alone. |
| Asked to wait longer than ten seconds for a new plan, or refused at an opening because too many asked | Said at once, with the time to try again. Nobody is led to a plan made behind their back an hour later. |
| Pieces outside the room, when the platform refuses them | The page says how many. Which ones is not told yet. |
| "Open without signing in" | Holds for that page and for a reload the bridge makes, though the library goes on naming the person whose sign-in was refused. The next page asks again. |
| A new plan that nobody answers for | Asked for three times under one id. Then the page says that it is not known, and pressed again it asks for the same plan. |
| An eleventh version set aside | At a press: refused with one line, and nothing is replaced. At an opening: the platform's version is taken all the same. |
| "Keep mine" when the device will not keep the other version | The page says so. A second press goes on without it. |
| Work that only a tab holds, when words are taken out of the plan | Not sent from there any more, because the words cannot leave a room that is open. The page says so. |
| Table numbers from the older planner that Studio would change * | The plan opens to look at, with the numbers beside it. Studio says what its signs read each time that its room is another one, because another tab can bring in a version that the older planner has numbered anew. |
| Something that Studio says while the bridge is telling it something | Dealt with after the step the bridge is at. In the middle of one, a change could be sent twice. |
| Studio's newest records: people, request, printed, meal, scenes, the scenes at work, lighting | Agreed on 26 December 2026. Kept on the device, named to the person by their kind, and never sent. |
| They are asked which version stands, and take their own change back | Nothing of theirs is left to choose, so the page asks no more. The newer version is offered and does not come by itself, because a reload would end the redo. Found late: the page used to go on asking. |
| A first layout that is undone * | Studio leaves an empty room. A room record that is gone is a fault, and the store refuses to take it away. |
| A piece with a field the contract does not name, such as a lock * | Kept on the device. The whole room is not sent, and the person is told which field. |
| "Keep it as a new plan" * | Takes the room. The event and the set-ups stay with the old plan, and nobody is told. |

## Open

- **The API's own routes over a real connection.** The made-up platform is held to them by recorded sessions: the API's
  `plan-save-traces-postgres.test.ts` sends the same requests to the routes, on a real database, and compares every answer.
  The package as a page loads it has also saved through the API itself on a throwaway database, in a private walk at a desk
  and on a phone, with a made-up sign-in. A page that saves through the live site is still to be tried. The older planner's own writes are not among the sessions:
  they come with the taking over of its plans (T-926).
- **Studio.** Its first module has to load the bridge before anything else of Studio's. That is its builder's to write, with
  the kit.
- A real sign-in, a screen reader, and a page that the system freezes: made up here, because there is no page yet.
- **A real iPhone in the hand.** A simulated one (Safari 18.6) has been measured since: a tab that is left sleeps within a
  second and keeps its lock, and the bridge already does what that needs (section 3.6 of the contract, "Which of two tabs sends").
- Small, and left as they are: a wait of more than a year names no year; in the hour that comes twice in October a time can be either; a
  window whose answer came late, from before the plan was theirs, can offer "Reload" for a version it has already; a name that was erased from the
  plan stays in a version set aside, on that person's own device, when nothing there says that it went.
- In a browser that cannot lock between its windows, one window can settle a save that another still tries to send. If the second
  one then dies before the answer, its work is asked about at the next opening and not saved by itself. Nothing is lost.
- Landing this rebuilds the API, because the lockfile and the Dockerfile change. Nothing in the image does.
- A guest list can go before its day by a clock that is weeks ahead, on a page that has had no answer from the platform.
- Words that were taken out of a plan can stay in a version set aside when the browser's larger store fails. They stay on
  that person's own device until the version's day, and are not sent.
- What was made with nobody signed in: the known cases stand in the README. The one that can leave something out of sight
  is a guest list of nobody's beside one of the person's own.
- After "Keep it as a new plan" the old plan's copy stays, so a sign-out goes on naming it. Whether it may go once the new
  plan is saved is open.
- A new plan asked for with no answer, and the page loaded again before another press: the next press makes another one.
- The kit cannot show yet that leaving asks first, nor a change of who is signed in.
- A sign-out reads every copy first and then takes the clean ones, without another look at each.
- Every change works out the whole plan and its digest again. On a slow phone and a full plan that may be felt: to be
  measured on the first page.
- Somebody who opened a plan by its link sends the note they write on a piece once. If they change it later, the platform
  keeps the first and the page says "Saved" (4.6, slice S8). Studio's room has no place to write a note yet.
