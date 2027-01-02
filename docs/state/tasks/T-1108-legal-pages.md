# T-1108: the privacy policy, the terms and the accessibility statement say what the product does

- Status: in review, in the pull request that adds this file.
- Impact: 3. Effort: 1 day. Dependencies: T-1024 (what the team writes down of a call), which it stands on.
- Source: a reading of the three legal pages, sentence by sentence, against the code (December 2026).

## What it was, and what it is

| Page | It said | It says |
| --- | --- | --- |
| Privacy, the switch | "Your visits may be measured", to a browser that asks sites not to measure and never was | A state of its own: "Your browser asks sites not to measure you, so your visits are not measured." |
| Privacy, the contact record | Always deleted 24 months after the last contact | With a booking or a contract it is kept with it, as the nightly pass does |
| Privacy, the providers | None uses the information for its own purposes | Apart from Stripe, whose own entry already said so |
| Privacy, the lawful basis | Nothing of clients' and planners' accounts | An entry beside the venue staff's |
| Privacy, the message | "in your own words" | The home page's form writes it and shows it; the planner's and the walkthrough's take a note |
| Privacy, what the browser keeps | Cookies, a theme and a page-speed choice | Five entries more: an enquiry that was sent, a plan and what was being typed, a layout started for an event, the way back from the payment page, and work on the venue's own devices. Each with its end |
| Terms | "the date remains available to anyone else" until the venue confirms | Nothing is kept until then, and the date may already be taken or closed |
| Accessibility | The site can be operated with a keyboard | Most of it can. Furniture cannot be put into a plan piece by piece with one, which is also among the known problems, with drawing on the floor and measuring. Tables and chairs, or rows of chairs, for a number of guests can be laid out in an empty room with one, and it says so |
| Accessibility | The site has a light and a dark theme | "About the venue" has, the three legal pages follow it, and the others look the same in both |
| Accessibility | Two contrast failures in the walkthrough section of the home page | No page has those words now, and the entry has gone with them; the home page's words are measured in the browser |

All three pages and their lines in `public/sitemap.xml` are dated 27 December 2026. By the pages' own rule that is to be
the day the change goes live, so if that is another day, the dates move with it.

## The switch

Global Privacy Control and Do Not Track are read in one place, `observability/measurement-choice.ts`, for the switch and
for the page-speed reporter. The reporter used to read them itself, at the start of a visit only. It now asks the same
question before every send, so a signal that begins while a page is open stops that page's measurements too.

While the browser asks, the switch is unavailable and its status line is its description. A press changes nothing and
keeps nothing. A choice kept from before is left as it was: it holds, and can be undone, once the browser no longer asks.
Where the browser also refuses the site its storage, the line about the signal is the one shown.

## What the browser keeps

Each entry was written from the code that keeps it.

| Entry on the page | Kept by | Until |
| --- | --- | --- |
| An enquiry you sent | `api/enquiry-send-key.ts`, `GuestEnquiryModal.tsx` (session storage) | The key: it is answered, or the tab is closed. Whether one has arrived: the tab is closed |
| Your plan and what you were typing | `lib/tracked-claim-secret.ts`, `lib/planner-draft-storage.ts`, `MarkupPersistence.tsx` (local storage); `GuestEnquiryModal.tsx` (session storage) | The plan's key: the plan is in an account. Unsaved changes: they are saved, the sign-out, or 30 days. Notes on the floor: they are cleared. A half-written enquiry: it is sent, or the tab is closed |
| A layout you start for an event | `lib/event-layout-starts.ts` (local storage) | The layout is made, the sign-out, or a day |
| Your way back from the payment page | `components/proposal/deposit-return.ts` (session storage) | Stripe's page brings the visitor back, or the tab is closed. The browser's own Back button leaves it |
| Work on the venue's own devices | `lib/event-day-offline-queue.ts`, `lib/refused-work.ts`, `lib/progress-sync-queue.ts`, `lib/taken-issues.ts` (IndexedDB) | It is sent, or somebody removes it |

The thirty days and the one day are held to the constants that the code counts by, in `LegalPage.test.tsx`. A new store
of a person's own work needs its entry in the same change, and the case that names every entry its name.

## How it was verified

- Cases in `measurement-choice.test.ts` and `web-vitals.test.ts`: each signal, both and neither, with and without a stored
  choice, with a choice held for the tab, with storage refused, and a signal that begins while a page is measured.
- Cases in `LegalPage.test.tsx`: the switch as it is drawn and pressed with each signal and with both, with and without a
  stored choice, with a choice held for the tab, and with storage refused; and the words of every sentence above. A signal
  that begins while the page is open reaches the switch's line at the next press or load.
- `e2e/front-door-responsive.spec.ts` reads the home page at 390 and at 1440 wide, for the size and the contrast of every
  word that a screen reader is given; the small labels in the capacity table on a phone are not among them. The cases
  keep their names, so none is added to the count.
- The home page's contrast was held before this change, and more strictly: `e2e/accessibility-route-audit.spec.ts` asks
  7:1 of its ordinary words and 4.5:1 of its large ones, at 390, 1024 and 1440 wide. The front door's own cases add how
  large each word is drawn, 12 px or more, and the words in tags that the audit passes over.

## What is open

- Not everything that the browser keeps has an entry of its own on the page, so the page says that the main things are
  listed: a visitor's answer to "What are you planning?" (`lib/event-kind-record.ts`), the stock commands of the venue's
  staff that have not been sent (`components/dashboard/inventory/`), and what a few pages beside the planner keep of a
  visitor's own choices have none yet. The case that names the entries compares the page with a list of its own, and a
  store without an entry does not turn it red.
- The planner's kit (`?kit=on`) keeps guest lists with names on the device (`lib/guest-list/store.ts`). It is offered
  nowhere today. Nobody offers it before the privacy page has an entry for those lists.
- Furniture still cannot be put into a plan piece by piece with a keyboard. The statement says so; the planner has
  not changed.
- The contrast of words over a photograph is measured against the ground behind the picture, and not against the picture.
