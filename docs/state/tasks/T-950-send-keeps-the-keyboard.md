# T-950: Send keeps the keyboard where it is while it works

- Status: done. [#693](https://github.com/codemaker66/omnitwin/pull/693) merged on 21 December 2026 (master c025c6ef1) and is live on production, where a read-only check passed the same day (below).
- Impact: 3. Effort: 1 day. Dependencies: T-817, T-884.
- Source: found in the T-884 pass: the button was switched off while the layout was prepared, and a switched-off button drops the keyboard.

## What changes

While a send is being prepared the Send to Events Team button is no longer switched off, in the desk's panel, the phone's top bar and the heads-up chrome's Send sheet. It is said to be busy (`aria-busy`) and to take no press (`aria-disabled`), looks as it did, and keeps the keyboard. One press goes through at a time, by the shared hook (`use-send-press.ts`), whatever the button shows; the hook now also turns away a press in the moment between its answer and the page drawing it. A polite region beside each button says "Preparing layout" while it works. The planner's press spring skips what says it takes no press. A room timeline preview still switches the button off, with its reason.

## Checked

- At ee5c67664, which is this change on master 22b7a66d6, on GitHub's hosted Linux runners, on 21 December 2026:
  - 9 of the 51 cases in the three files that carry the change fail on master's sources. With them, the files nearest: 656 cases in 27 files, none failing. Every web test file that mentions the panel, the phone's bar, the send press, the planner's page or the send sheet: 1,312 cases in 61 files, none failing.
  - Lint on the changed files and the web typecheck: clean. The three files, ten times over beside four busy processes: no failure.
  - 19 copies of the changed code, each with one decision removed or inverted, after a control run with none (51 cases, all passing). All 19 were caught.
- Two independent readers read the change, each with a second reader told to refute: 10 findings, 9 confirmed, 1 in part, none refuted. Two musts (a press slipping through between the answer and the page; a stylesheet case that threw) are answered, with the heads-up Send, the spoken working words and the phone's `aria-busy`. The enquiry form's own Send and the activity convention's example stay under Open. The hosted run's planted faults found the preview's switching-off held in no case of the change's own files; it is held now.
- In a browser (Playwright's Chromium, the production build, a stand-in API) at 1366 by 641, with a mouse, 393 by 852, by touch and 320 by 568, by touch: Send given the keyboard and Enter pressed over a slow save and a refused one. Before, the button was switched off while it worked and the keyboard was on the bare page, and stayed there after a refusal. After, the keyboard stayed on Send throughout, and was on it beside the words that say why a save was refused. A second Enter while it worked saved nothing more, before and after.
- Not checked: the heads-up chrome's Send in a browser (unit cases only), a real phone's keyboard, Safari, and a real screen reader.

## 21 December 2026: merged, and checked live

- Live on production, 21 December 2026, between 05:52 and 05:55 UTC, read-only. The check ran in Playwright's Chromium on a GitHub-hosted runner, drawing in software, at a desk size of 1100 by 700 with a mouse, as a visitor, from an instrument branch that is never merged. The draft the planner makes on opening was answered inside the browser by a stand-in, and so was everything the planner then read or saved of that draft. Any other write to the API would have been refused there, and a write to any other host would have been listed; there was neither. One visit; 10 checks of 10.
- The press. The stand-in was given one round table and the planner was opened on it. The table was chosen and moved with the arrow keys, and the stand-in refused the saves that followed, as a server in trouble would. Send to Events Team was given the keyboard and Enter was pressed. Seven samples were taken as the press went through: the keyboard was on the bare page in none of them, and on Send in the last, beside the words; the panel said "Not sent: your latest changes did not save. Send again to try once more." No save of the layout went through.
- What the check did not catch: the stand-in refused at once, so no sample caught the button saying it was preparing, and the check of the samples taken while it works passed with none. The seven samples after the press are what it read.
- The control: against a build from before the fix (1a42057f2) the keyboard was on the bare page in all seven samples, and not on Send beside the words that say why; those two of the 10 checks fail and the rest pass. Against a build of the deployed commit all 10 pass.
- The web's production deployment at the check was b9bc66f52's (21 December 2026, 05:23 UTC), which holds this change (live since master c025c6ef1, 02:29 UTC), and the page's entry script was `/assets/index-Bt0jMiA3.js`.
- Not checked live: the phone's top bar, the heads-up chrome's Send sheet, the press over a slow save, and anything under Open.

## Open

- The enquiry form's own Send still switches its button off while the enquiry is sent, and drops the keyboard as the others did.
- The activity convention's example still shows a button switched off while it works.
- Not checked: the heads-up chrome's Send in a browser (unit cases only), a real phone's keyboard, Safari, and a real screen reader.

