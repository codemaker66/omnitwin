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

## Decisions

- The time field is the one exception to the rule, and only for the keys: the question is still said there.
- Every question about a move is opened through one function that is told where it was opened from (the pointer,
  the keys or the time field), so the rule is kept in one place.

## Checked

- 11 cases read every change of the live region, in order, and the control that has the keys: Undo from the keys and
  with the mouse, "Leave it", Escape and the same Undo again, a typed time sent with Enter, with "Set" from the keys
  and with "Set" by the mouse, the same time typed again after a no and after a yes, a time typed over a question, a
  refused time, a kept Enter, and a client's proposal. On the code before the change 9 fail; the 2 that pass were
  right before (Undo by the mouse, and a typed time that asks nothing).
- 14 planted faults, all caught.
- In Chromium at 1366 by 641, before and after, what the browser's accessibility tree gives as the focused control,
  and every word the live region was given, for Undo from the keys and for a typed time.

## Open

- None known.
