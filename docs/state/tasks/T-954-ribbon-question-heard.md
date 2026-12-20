# T-954: the When ribbon's question is heard when an Undo or a typed time opens it

- Status: in review.
- Impact: 2 (anyone who moves a booking from the keyboard or with a screen reader). Effort: half a day.
- Dependencies: none.
- Source: seen while the When ribbon's questions were checked from the keys (T-946, T-953).

## What has changed

- The ribbon's questions follow one rule: opened from the keys, a question is said in the ribbon's polite live
  region with its choices ("Move the confirmed booking to 13:00 – 17:00? Move it, or Leave it.") and takes the keys,
  on the answer that can be undone or that stores nothing; opened by a pointer, it is neither said nor given the
  keys. Two ways into the question about a move did not follow it:
  - Undo pressed from the keys, on a time moved while provisional and confirmed since: the question opened in
    silence and the keys went to the bar, so a person with a screen reader heard nothing and had to look for it.
  - A time typed in the time field for a confirmed booking, and every time a client typed: the question opened in
    silence.
- Undo from the keys now asks as the bar's own keys do: said with its choices, with the keys on "Move it". Undo
  pressed with the mouse opens the question as every pointer does.
- A time typed in the field is said with its choices, and the keys stay in the field: the person is typing, and the
  next key must not answer a question. Sent with "Set" from the keys, the question takes them, as that button is
  disabled as the field empties: on "Move it", or on "Leave it" for a client's proposal, which has no Undo.
- The words go when the question closes, however it is answered, so the same question asked again is heard again.
  A typed time that closes a question by being refused leaves the refusal to its own alert.
- An Enter kept while another write was out asks once that write is over: the question is said, and no keys are
  taken from wherever the person has gone meanwhile.
- Escape pressed in the time field while a question stands answers it no and leaves the keys in the field, whatever
  opened the question: a time typed there, the bar or a marker pulled by the pointer, or "Confirm this time" pressed
  with the mouse. Before, it gave the keys to the bar, or to Live's marker for the line that asks for Doors, so the
  next arrow meant for the field moved the booking, and the next Backspace reached the planner, which removed the
  selected piece. Escape pressed anywhere else in the ribbon gives the keys where it did before.

## Decisions

- The time field is the one exception to the rule, and only for the keys: the question is still said there, and
  Escape pressed there leaves the keys there.
- Every question about a move is opened through one function that is told where it was opened from (the pointer,
  the keys or the time field), so the rule is kept in one place.

## Checked

- 15 cases read every change of the live region, in order, and the control that has the keys: Undo from the keys and
  with the mouse, "Leave it", Escape and the same Undo again, a typed time sent with Enter, with "Set" from the keys
  and with "Set" by the mouse, the same time typed again after a no and after a yes, a time typed over a question, a
  refused time, a kept Enter, a client's proposal, and Escape pressed in the time field over each kind of question (a
  typed time's, one the pointer opened, "Confirm this time" and the line that asks for Doors), with an arrow and
  Backspace pressed next. On the code before the change 13 fail; the 2 that pass were right before (Undo by the mouse,
  and a typed time that asks nothing).
- 18 planted faults, all caught.
- In Chromium at 1366 by 641, before and after, what the browser's accessibility tree gives as the focused control,
  and every word the live region was given. Undo pressed with Enter: the region is given the question with its
  choices once, and the keys are on "Move it"; pressed again after "Leave it", it is given again. Before, nothing
  was given and the keys were on the bar. "6pm-10pm" typed with Enter: the same, with the keys still in the time
  field and "Leave it" one Shift+Tab back; sent with "Set" from the keys, the keys are on "Move it". Before,
  nothing was given either way.
- In the same browser, Escape pressed in the time field over the typed time's question leaves the keys in the field,
  and two presses of the left arrow then leave the booking at 13:00 – 17:00. Before, Escape gave the keys to the bar,
  and the same two presses proposed 12:30 – 16:30. The bar pulled three hours by the mouse while the keys were in the
  field leaves them there (so it was before), and Escape then leaves them there too; before, it gave them to the bar.

## Open

- Pressed from the keys, Undo and "Set" give the keys to the bar and then to "Move it" in the same render; the
  bar's own Enter gives them to "Move it" only. Chromium's accessibility tree reports only "Move it". Whether another
  browser or a screen reader speaks the bar first is not known.
- Not tried with a screen reader itself: whether a question opened from the keys is heard twice (from the live
  region, and again as the keys enter the question, whose name is the same words), and whether "Set" pressed in a
  screen reader's browse mode counts as the keys.
