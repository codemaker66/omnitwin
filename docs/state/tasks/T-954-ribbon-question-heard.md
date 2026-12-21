# T-954: the When ribbon's question takes the keys, or is put in its live region, when an Undo or a typed time opens it

- Status: in review.
- Impact: 2 (anyone who moves a booking from the keyboard or with a screen reader). Effort: half a day.
- Dependencies: none.
- Source: seen while the When ribbon's questions were checked from the keys (T-946, T-953).

## What has changed

- A question about a move opened by Undo pressed from the keys (on a time moved while provisional and confirmed
  since), or by a time typed in the time field for a confirmed booking and every time a client typed, opened with no
  words in the ribbon's polite live region, and Undo's left the keys on the bar, so a person with a screen reader had
  to look for it.
- Each of the ribbon's questions is now given once, by one rule:
  - Opened from the keys, the question takes them, on the answer that can be undone or that stores nothing ("Move
    it"; "Leave it" for a client's proposal, which has no Undo, and for the line that asks for Doors; "Not yet" for
    "Confirm this time"), straight from the control that opened it. The question is an alert dialog named with its
    words, so the keys arrive inside a question that names itself, and the live region is given nothing.
  - A time typed in the time field leaves the keys in the field, where nothing names the question: there the live
    region is given the question with its choices ("Move the confirmed booking to 18:00 – 22:00? Move it, or Leave
    it."). The person is typing, and the next key must not answer a question. Sent with "Set" from the keys, the
    question takes them, as that button is disabled as the field empties.
  - Opened by a pointer, the question about a move and "Confirm this time" are given neither the keys nor words.
    The line that asks for Doors is the one exception, and this is older than this change: opened by a pointer, its
    live region is given it with its choices, because it tells that a marker let go was not saved, which the person
    did not ask for, and someone who let the marker go may not be looking at the line.
- Undo and "Set" pressed from the keys used to give the keys to the bar and then to "Move it" in the same render, and
  "Confirm this time" to the bar and then to "Not yet": the bar's name, as the keys passed it, carried the asked hours
  as if the booking had already moved. The keys now go straight to the answer.
- The bar's own Enter, "Confirm this time" and the line that asks for Doors, opened from the keys, used to give their
  question both ways: in the live region, and as the name of the question the keys went into, so it was likely said
  twice. Only the name gives it now.
- The words go when the question closes, however it is answered, so the same question asked again from the time field
  is given again. A typed time that closes a question by being refused leaves the refusal to its own alert.
- An Enter kept while another write was out asks once that write is over: the live region is given the question, and
  no keys are taken from wherever the person has gone meanwhile.
- Escape pressed in the time field while a question stands answers it no and leaves the keys in the field, whatever
  opened the question: a time typed there, the bar or a marker pulled by the pointer, or "Confirm this time" pressed
  with the mouse. Before, it gave the keys to the bar, or to Live's marker for the line that asks for Doors, so the
  next arrow meant for the field started a move of the booking held from the keys (two of them proposed 12:30 – 16:30),
  and the next Backspace reached the planner, which removed the selected piece. Escape pressed anywhere else in the
  ribbon gives the keys where it did before.

## Decisions

- Kept, of the two ways a question was given at once: its name, as the keys go into it, wherever they go in; the live
  region only where they do not (the time field, and the Doors line opened by a pointer). A screen reader names the
  dialog the focus enters on its own. Words set in a polite live region in the same moment as the focus moves can be
  read after the focus's own announcement, so twice, or be cut short by it, depending on the screen reader; the focus
  is the one of the two that cannot be lost. Where the keys stay in the field nothing else gives the question, so the
  live region does, with its choices, since the keys are not on them.
- The time field is the one exception to the rule for the keys: the question is given by the live region there, and
  Escape pressed there leaves the keys there.
- Every question about a move is opened through one function that is told where it was opened from (the pointer, the
  keys or the time field), so the rule is kept in one place.
- A question opened from the keys takes them in the render that shows it. The bar takes them meanwhile only should the
  question's answer be unable to (were it disabled), and then the live region is given the question instead, so that
  it is still given once.

## Checked

What was checked is what a screen reader is given: the words of the live region and the control with the keys, with
the name of the question it stands in, in Chromium's accessibility tree and in the page. No screen reader was run.

- 18 cases read every change of the live region, in order, every control the keys pass through, and the control that
  has them with the name of the question it stands in: Undo from the keys and with the mouse, "Leave it", Escape and
  the same Undo again, a typed time sent with Enter, with "Set" from the keys and with "Set" by the mouse, the same time
  typed again after a no and after a yes, a time typed over a question the bar's Enter opened, a refused time, a kept
  Enter, a client's proposal, "Confirm this time" from the keys, the line that asks for Doors from the keys and by the
  pointer, and Escape pressed in the time field over each kind of question, with an arrow and Backspace pressed next.
  On the head first reviewed, 7 fail: the keys went by way of the bar, or the question was given twice. The 11 that
  pass were right before, among them the Doors line opened by the pointer, which is kept.
- Three older cases, of the bar's Enter, "Confirm this time" from the keys and the Doors line from the keys, had
  asserted the question in the live region as well as in the name the keys go into; they now assert the name alone,
  and fail on the head first reviewed.
- 23 planted faults, all caught: 18 from before, and the keys given to the bar on the way to the question, the
  question about a move, "Confirm this time" and the Doors line from the keys each given twice, and the Doors line
  opened by the pointer given nothing.
- In Chromium at 1366 by 641, what the browser's accessibility tree gives as the focused control and the question it
  stands in, every control the keys pass through, and every word the live region was given:
  - Undo pressed with Enter: the keys pass "Move it" alone, in the question named "Move the confirmed booking to
    13:00 – 17:00?", and the live region is only emptied of the held hour's words; pressed again after "Leave it",
    the same. On the head first reviewed, the keys passed the bar and then "Move it", and the live region was given
    the question with its choices as well. Before that head, the keys went to the bar, outside the question, and the
    live region was given nothing.
  - "6pm-10pm" typed with Enter: the keys stay in the time field, in no question, and the live region is given the
    question with its choices, once. Sent with "Set" from the keys, the keys pass "Move it" alone, in the named
    question, and the live region is given nothing; on the head first reviewed they passed the bar first and the
    words were given as well, and before that head the keys went to the bar and nothing was given.

## Open

- No screen reader was run. Whether one speaks an alert dialog as it appears, before the keys reach it, is not known
  here: one that does would give a question opened from the time field a second time, and one opened by a pointer a
  first time, where this record says the live region alone, or nothing, gives it.
- Whether "Set" pressed in a screen reader's browse mode counts as the keys is not known.
