# T-1134: only the button accepts a proposal

- Status: In progress.
- Impact: 4. Effort: small. Dependencies: none. Web only: no migration, no setting, no new route and no new words.
- Source: a walk through the whole product with a keyboard, 28 December 2026.

## What was wrong, and what changes

On a client's proposal the box "Your name" and the button "Accept version 1" were one form, so Enter in the box sent it: the proposal was accepted by
somebody who had only finished typing. "Go" on a phone's keyboard did the same.

- Accepting takes the button itself: by finger, by mouse, or with the keyboard on it (Enter or Space).
- Enter in the box, or a phone's own key for it, sends nothing. The name stays, and so does the place on the page.
- Asked for without a name, the button still asks for it, as before. The answer still names the version that was read.

The two other boxes beside this decision, a message and a change that is asked for, have several lines: Enter starts a new one there, as it did.

## Left as it is

- The venue still sees at once that a proposal was accepted, and whose name was given. Nothing on the server changes.

## Checks

- A browser case that stood already is longer: a name, Enter, nothing is sent; then Tab to the button and Enter there, which sends the answer; and Enter in
  the box again, after a newer version came, sends nothing more. It is red on the page of before, for this reason. So is the new page test.
- In a browser at 390 and 1440 pixels, with made-up answers: Enter three times in the name; Space, a finger and the mouse on the button, each of which sends
  one answer; Enter in the name while the answer is on its way, and after a refusal; Enter in the two other boxes. What a screen reader is given is the same as before.
- Not tried: Safari, a real phone, a screen reader.
