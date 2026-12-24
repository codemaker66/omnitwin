# T-1045: the setup sheet and the Day Board say from when they are, a second day has its own hours, and smaller repairs

- Status: In progress.
- Impact: 3. Effort: small repairs, one area each. Dependencies: none. No database change, no new route, no new field.
- Source: faults already on the project's own list, each read again on the current code before it was taken up. Built in cloud
  sessions as [T-1041](T-1041-small-fixes-from-cloud-sessions.md) describes, read whole here, and by a second reader.

## What changed

**On the setup sheet** (`pages/HallkeeperPage.tsx`, `services/hallkeeper-sheet-v2-data.ts`)
- A sheet that cannot read other people's checks again says from when they are, on screen and on paper. The words go as soon as
  a reading comes in. They count from the moment the question was sent, not from its answer.
- An event that holds the room on several days printed the first day's hours on every sheet. The sheet now gives the hours of
  the booking that is not over yet, or of the last one once all are over (`bookingForSheet`). The reviews desk dates a layout by
  the same rule. The set-up of a later day does not open with a phase that began before the booking ahead of it was over, nor
  with a clear-down.
- Dressing (cloths, runners, cables) is looked up by the piece's own catalogue entry. By name, two entries of one name each
  brought both lists.
- A tablet back online looks up each waiting check once before it sends it. It read its whole waiting list for every one.
- A download is named after its layout. A call link dials the number that was typed, whatever stands around it.

**On the Day Board** (`pages/hallkeeper`)
- Its rooms, and "12 of 43 checked" under a room, say from when they are once they cannot be read again. The board asks again
  every 30 seconds, whether or not the last question was answered.
- The arrival bell rings again after a reload, from the first press anywhere on the board, and can be switched when the browser
  will not store the setting.

**On the desks**
- Save on a loadout's name that nobody changed sends nothing. It sent the name the field was opened with, over a colleague's
  newer one. A name is not called saved by what the page had read before it was sent.
- A price estimate is given only for a day and times that exist. An evening that ends at midnight is priced as before.
- A design comment with a character that cannot be stored is refused with the field and the reason.
- An open review tells the server that somebody is there every ten seconds, as the note says, and not after each change too.
- An administrator of ours whose role at a venue is client reaches the dashboard, where sign-in sends that person already.
  Nobody loses a page, and nothing about signing in itself changes.

**On our own administrators' pages**
- Capture intake says "not available" where nothing has been read; it said 0. It speaks of the full file check only where staged
  files were looked at. On it and on the asset registry, Retry keeps the keyboard's place and what arrived is read out.
- The showcase keeps the keyboard's place from slide to slide, and says to a screen reader which chapter is shown. Its two
  arrows are never switched off: at either end they say that they go no further, and keep the keyboard.

**On the server**
- A download that one visitor cancels no longer refuses the next visitor who asks for the same file.
- A processing job whose folder name is too long is recorded as refused, not as unknown.

**Tests only**
- Sign-in: made-up, forged and expired ones are refused; a person's role and venue come from the venue's records; an invitation
  to a closed or moved workspace opens nothing, and never lowers or moves an access somebody has.
- A layout is held in review in every state, also one that nobody has thought of. A layout whose room has no floor on record is
  not saved unjudged.

**Notes put right**: the release runbook, the capture runbook, the Grand Hall's model and survey notes, the Saloon's measuring
notes and the poster review's. `lib/perf.ts` loses a frame counter that nothing used.

**A check that had stopped**: the proof that the Grand Hall's scan settings and the site agree looks for the photographs' folder and
revision where they stand since 13 December. It ended in an error, seen only now because it runs when a file of the survey changes.

## Left as it is, and known

- A sheet that is approved keeps the dressing counts it was approved with. A layout with two entries of one name is corrected
  by a real edit and a new approval.
- A planner's own "Ready by" is one time for the whole layout, so on an event's second day it still names the first.
- On the Day Board, a clear-down phase that begins before an event's second visit still counts as that visit's set-up. The setup
  sheet knows better, because it reads what kind of phase it is; the calendar's answer does not say.
- The capture runbook says to start with a draft after the internal route loads the asset, which a draft cannot meet. That
  paragraph is the owner's to change.
- Half an emoji in a design comment is refused with every database driver we tried; the hosted one was not tried.

## Checked

- On hosted Linux machines, before the last four mends: the API's suite 7,707 cases, the web's 23,518, the shared types' 4,744,
  the guards' 114, types and lint of every package. The two database gates 1,042 and 1,427, event access 72, the integration
  suite 49, the browser suite 413 in its eight shares. The sign-in cases ran three times under load.
- 85 mistakes were planted one at a time. The tests caught 82 at once; the other three names were two mistakes, and both are caught
  by tests written for them.
- The pages were then used in a real browser, at 390 and 1440 px wide, with the reads refused and never answered. That found four
  faults which the simulated page cannot show, all in repairs of this task, and all mended before it was first sent:
  the showcase's arrows lost the keyboard on the first and the last slide, because a browser drops the focus of a button in the
  moment it is switched off; a heading could take the keyboard while the staff header covered it; the asset registry was shown
  from the middle of its list; and on a slow phone the heading of the capture page could end under the staff header, because the
  page became shorter in the middle of the glide to it (the release review found this one). Each has a test that fails without the
  mend.
- On the change joined with master as it was that morning: the five everyday jobs (first screen, Find, Diary, Day Board, clients)
  walked against the real API and a throwaway database, 5 of 5 inside their times; both database gates, 1,494 and 998; every changed
  web test 766; the Day Board's 216 three times at once; the API tests of both changes 494; types, lint, and the types tests 4,806.
- After the last mend, at a phone's width on a machine made slow on purpose: as it was, the heading stood under the header in 27 of
  90 tries of the review and in 1 of 20 here; mended, in none of 120 and none of 44. Two looks at that page had been red on the
  hosted machines before: partly for this fault, partly because the check looked while the page still glided. The capture page, the
  asset registry, the showcase and the Day Board were looked at once more there with a check that waits: 30 of 30, with every
  changed web test (768), types and lint.