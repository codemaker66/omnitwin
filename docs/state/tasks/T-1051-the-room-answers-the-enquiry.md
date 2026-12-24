# T-1051: the room answers the enquiry

- Status: In review. The owner saw the form and said yes to it on 24 December 2026, and chose its pictures (below).
- Impact: the enquiry form on the public front pages. Effort: one section of two pages. Dependencies: T-1036, whose behaviour
  this keeps, on master since 24 December 2026. Web only: no route, no database change, no new package.
- Source: the owner, 24 December 2026: the form may go live, and should look as impressive and polished as possible.

## What it is

The form's one idea is that the room answers the visitor. The questions stand on the page's paper; the picture
of the room that fits stands beside them, to the edge of the screen, with the room's name and the answer
over its foot; and the letter that will be sent lies across the edge between the two, with the visitor's name, email
and telephone signed on it. The hall waits in low light until something is given. When the server has said that it
took the enquiry, a copy of the letter folds in thirds, shows the hall's address and leaves; the visitor's own copy
stays, with "Enquiry sent".

## What to know before changing it

- **The room's name is always the answer's room**, and the picture follows it. A picture of another room goes
  dark at once and the right one lights when it arrives, so a slow or missing picture leaves the dark, never the
  wrong room under the name. The same view in another light is dissolved over.
- **One clock.** While the guest number is being typed the room, its name, the answer and the letter wait together
  (120 is typed by way of 12); they follow at once when the field is left. Send and Copy always use what is in the form.
- **Naming a mistake must not move Send.** The email's message stands on its label's line. Put under the field, it
  appeared as the visitor pressed Send and pushed the button from under the press, which was then lost.
- **A jump to the form stops under the sticky header** of `/fresh`, which is 137 px tall (`scroll-margin-top`). If that
  header changes height, change it with it; `e2e/enquiry-letter.spec.ts` fails if anything ends behind it.
- **Every mistake is named at once**, and only the first takes the focus and is read out.
- **Dressed rooms are shown only for the occasion they are dressed for**: a wedding, and a dinner in the Grand Hall.
  Everything else shows the room empty (`enquiry-photos.ts`).
- **The empty rooms are not photographs.** They are the planner's opening pictures (`public/images/arrival`,
  [T-866](T-866-living-threshold.md)): views out of the venue's own panoramas that an image model restored and relit. In them
  exit signs and other fittings are gone, the Grand Hall's fire exit is panelling, the names on its boards are ornament, its
  portrait is redrawn, and the lettering on the Saloon's wall is not what stands there. So they show how a room looks and are
  no evidence of what is in it: never call them photographs, and never read a fact about the hall from them.
- **The owner chose them, knowing that**, on 24 December 2026. The first build used them without saying what they were; the
  release lead found it before anything was published. The same views were then made from the panoramas alone, with only
  light and colour graded, and the owner was shown both sets side by side, with what the model had changed. He chose the
  restored ones for how they look. On 11 December he had allowed them for the planner's opening only.
- **The fold plays only after the server's yes**, and nothing waits for it. It is a drawing, hidden from a screen
  reader, and is not made for somebody who asked for less motion.
- The section keeps `content-visibility: auto`, so that a first visit fetches none of its pictures or its display
  face while the hero loads; it clips what is drawn outside it, which is where the letter goes.

## Changed on purpose

- "(optional)" stands beside what may be left empty.
- The letter carries the hall's name and address.
- "or call" is left out where the sentence before it already says to call.
- Once the enquiry is sent, the contact fields give way to what was sent.
- The sentences for sent, refused and nobody can tell are T-1036's, word for word. "Please call before you send it again."
  stays until T-1050 is live.

## Two older faults it mends

Both were seen on the public page on 24 December 2026, before this change, by looking only: nothing was sent.
- In a window 960 pixels high, at 820 and at 1440 wide, leaving a mistyped email moved Send 28 pixels down between the press
  and its release, and the press did nothing.
- On `/fresh`, at 1280 and at 1440 wide, a jump to the form ended with its heading behind the header (T-1036 had left it known).

## What was checked

The runs on the version that is proposed, with their results, are in the pull request. Looked at, picture by picture: the
form at 390 and 1440 pixels wide, waiting and with each of the four rooms.

Not done: nothing was tried in Safari, in Firefox, on a real phone or with a screen reader. The phone in the pictures is a
browser window of a phone's size.
