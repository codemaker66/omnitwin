# The kit for Studio's own tests

The bridge without a server, for trying Studio's side of it. It is the real bridge, whole: its save machine, its records
and its store. Only the platform, the device, the clock and the sign-in are made up, and they stay in the page's memory.
It asks nobody anything and needs nothing installed. Nothing of Studio's is in it.

| | |
|---|---|
| `venviewer-bridge-fake.js` | One module: `open`, `control`, `checks`, `proposed`, `rows`, the names of the rows that `status` can show, and `forms`, the names of the states that `form` can show. |
| `fixtures/<name>.json` | The sample plans. `about` says what each is, and `expect` what it must come to. All of it is made up. |

It is made from the bridge as it is built today, which is ahead of what the two sides have agreed. Where a name or a rule
is only put forward, the interface says so.

## In a test

```js
import { open, control, checks } from './kit/venviewer-bridge-fake.js'

const kit = control()               // a page and a device of their own; the one before is over
kit.serve(plan, 'owner')            // a file from fixtures/, as owner, venue, platform, maker or link
kit.readOnly(null)                  // a plan that can be changed; without this it is view only, as on the real platform today
const outcome = await open({ ref: plan.plan.id, page: '3d', decode })
const studio = startBridged(outcome)          // yours
studio.groupWithEntranceMove()                // yours
const { ok, lines } = checks['K-ONE'](kit.report(), { change: 'group with an entrance move' })
assert.ok(ok, lines.join('\n'))
```

In a page, map the name that the boot module imports to the kit's file. `open` is the same, so the adapter does not
change. `control` is called before `open`: from then on it also listens to the page's own two storages. The kit leaves no
page: give `open` a `leave`, as `leave: (go, to) => { … }`, to see where the bridge would go. `to` is null for a reload.

| `control()` answers | |
|---|---|
| `serve(plan, as)` | What the next `open` reads, and who reads it. |
| `answer(kind, code)` | The next `open` comes to this end of the interface's section 6 instead. |
| `begun(plans)` | How many plans with something in them were begun in this browser before the page opens: `1` is the plan that is served, `2` also another one, `0` none at all. `open` with `last` finds one where nothing is said of it. Call it before `open`. |
| `readOnly(reason)` | `sent`, `in-review`, `approved`, `archived`, `snapshot`, `saving-not-open`, or null. While a page is open, `tick(1000)` lets it hear. The other reasons lie in a plan: `over-ceiling`, `older-table-2`, `zero-scale`. `words-in-doubt` cannot be called up here yet. |
| `device(fault, write)` | `refuse`: the browser keeps nothing. `full` and `drop-next-write`: from, or at, the write with this number, 1 for the next. One change is several writes. `clear`: everything is gone. `other-tab-commit`: another tab moves a piece. `other-tab-commit-asleep`: it does, and this tab is not told, as one that slept. `other-tab-load`: another tab reads the plan afresh, and what this one knows of held notes is out of date. |
| `tick(ms)` | Time goes by for the bridge, and for nothing else. Await it. A save goes out after a few seconds of it. |
| `status(state, cause)` | The status is this row of section 9.2 until the next call; with nothing, it is the bridge's own again. |
| `sending(how)` | `'open'`: the platform takes a send of this plan, so the button stands. `'answer-lost'`: it takes the next one, and the answer is lost on the way back. `'closed'`, as it is without this and as the real platform is today: there is no button. A sample that is kept as rows counts as one document from then on, because no other plan can be sent. Call it before `open`. |
| `guests(how, kept)` | `'open'`: the platform keeps guests' names with a plan, and `plan.guests` says where they are. `kept` are those it has already, as `{ cards, waiting }`. `'closed'`: it keeps them and gives them to nobody. `'none'`, as it is without this and as the real platform is today: `plan.guests` gives null. Call it before `open`. A plan served to `'platform'` shows which seats are taken, and no name. |
| `form(name)` | The button and the form of a send are in this state until the next call, one of `forms`; with nothing, they are the bridge's own again. Those that begin with `enquiry` are what somebody with no account sees. |
| `report()` | What has happened since `open`, or since `forget()`. |
| `forget()` | The next report starts here. Call it between opening and the change that a check is about. |
| `reload()` | The page is loaded again on the same device, and `open` may be called once more. Without a connection a plan is known again there by its own id, or by a short name of six characters such as `event2`, as on the platform; by any other `ref` it is not. |
| `watch(storage)` | Listens to a storage of your own that a module is handed. |

A report holds names, counts, ids and places, and no word that a person wrote. `sending` in it is the button and the form
without the name in the field; `isNameGiven(text)` says whether a text is that name. What a visitor typed is left out in
the same way, and `isAnswerGiven(label, text)` says whether a text is what the bridge has for the field with that label.

### Sending a plan to its venue

`plan.sending` is the button and the form (section 8.6). To see it through:

```js
kit.serve(plan, 'owner'); kit.readOnly(null); kit.sending('answer-lost')
const { plan } = await open({ ref, page: '3d', decode })
plan.sending.open()                                      // the button
await plan.sending.send({ name: field.value })           // "Send it now", with what stands in the field
await kit.tick(0)                                        // "No answer yet. The plan may have gone. Checking again."
await kit.tick(20_000)                                   // "Sent to … today at 14:31", and the plan is view only
```

After it `plan.choose('withdraw')` takes the plan back. `reload()` and `open` then give the page as it is opened again.

Somebody with no account sends it with an enquiry, by the same button and form. `kit.serve(plan, 'maker')` before `open`
shows it: `form.name` is null and `form.ask` has the fields. Pass on what is typed as it is typed, with
`plan.sending.keep({ email, name, phone, message })`, and all of it once more with `plan.sending.send({ ask })`. The plan
stays open afterwards.

Two things a browser does are not here. Nobody signs in or out while a page is open: `status('not-saved', 'signed-out')`
shows what is said then. And the browser's own question before a page with unkept work is left is never asked: the bridge
sees to it, and nothing of it is Studio's.

## The checks

Each is `(report, seen) => { ok, lines }`. `seen` is what only your own test can know: what is on screen. **A check
that is not given what it asks for fails**, and its line says what it wants. None passes because nobody looked.

| Check | Plans | `seen` |
|---|---|---|
| K-GATE | any, and each end of section 6 | `entryImported`: `'before'`, `'after'` or `'never'`. |
| K-STORE | any, after a whole session | `links`: every link Studio built. |
| K-SAMPLE | every plan and every end | `reached`: which of `seedHall`, `initialTables`, `eventSamples.js` was called or read. The last of them the desk may read on a plan that can be changed, to offer a sample day: take the report before anybody asks for one. For anything but a plan, `miniature`: the ids it draws. |
| K-STORED | any, opened and left alone; `former-theatre` | `poses`: `{ room, … }`, one list of `{ id, x, z, angle }` for each view, in the room's metres and radians. A stack is judged by its base. |
| K-ONE | `dinner` | `change`: a row of section 8.3, by the names in the check's own line. `failed: true` when a fault was planted with `device`, or the store was made to refuse it, and then `whole`: the records that the same change names when nothing fails. It is made whole or not at all. |
| K-WORDS | any, and each row of `rows` | `status`: every line on screen that the bridge gave. `page`: all the text on the page. |
| K-RO | any, for each reason | `controls`: the write controls on offer now. `controlsWhenOpen`: those the same page has when the plan can be changed. |
| K-2D | any | `looked`: `links`, `hash routes`, `direct launches`, `Reset demo`. `found`: the ways that were found. `editorLoaded`: whether `plan/index.html?plan=…` loaded its editor. |
| K-STACK | `stack-of-ten`, after a replacement | `restores`: `{ members: 'same' or 'changed', offered }`, one of each. |
| K-ISSUES | `zero-scale`, `centre-at-limit`, `centre-past-limit` | `placedOutside`: whether a piece can be put down past today's walls. For a refused plan, `editable`, and `inspected`: the ids in the inspection drawing. |
| K-COUNT | `held-member`, `held-base` as `link` | `warning`: what is said before the replacement. Take the report while it is on screen. |
| K-MINI | every plan | `drawn`: `room` and `miniature`, each `{ pieces, tables }`: every id, stack members among them, and the ids drawn as dining tables. `invited`: whether the invitation calls the room furnished. |
| K-HELD | `held-member`, `held-base` as `link` | `tried`: `'remove'`, `'copy'`, `'add to a stack'` or `'change after a stale token'`. For the two that make pieces, `made`: their ids, and `holds`: the ids shown as held. |
| K-BUSY | any, taken at rest | `during`: what `report().busy` was during each of the eight kinds, by the names in the check's own line. A Studio that takes no files leaves that kind out and says `without: ['an upload']`. |

Five more are in `proposed`. They hold nobody before both sides have agreed them.

| Check | Plans | `seen` |
|---|---|---|
| K-LIMIT | `at-the-ceiling`; `over-ceiling` | `path`: how one piece more was tried. For `over-ceiling`, `drawn`: every id drawn, and `controls`. |
| K-SETS | `dinner`, `group-id-odd`, `rigid-groups` | `when`: `'opened'`, `'changed'` or `'equally near'`: a chair put exactly as near to two tables of its group. Then also `reason`: what is said in place of the change. |
| K-NUMBERS | `older-table-2`, once Studio has told `plan.signs` what its signs say | `numbers`: `{ id, numbers }` for each table that wore a number, as on screen. `atFirstLook`: whether they are there when the plan is first drawn. `beforeAnyControl`. `byNumber`: what was entered or found by a table's number. |
| K-TABS | any, after `forget()` and `device('other-tab-commit')`, and once more with `other-tab-commit-asleep` | `poses`, as for K-STORED: every view draws what the other tab did, and writes nothing to do so. Give the page the moment it needs first. A tab that slept may have one change refused, or asks for a look with `plan.look()`; it tries nothing more before the other's work is on its screen. |
| K-SEND | any, with `sending('open')` and the form open; each of `forms` | `send`: `{ answer, button, form, name, works }`, as on screen: every text of the venue's answer (what the venue wrote is one text, whole and with its line breaks, though a phone may show the first lines and a way to the rest), the button's words, every text in the form, what stands in its field, and whether a sign of something that works is shown. Null, an empty list and false where there is none. The button stands only on a plan that can be changed, so call `readOnly(null)` first. |

`every-service`, `exact-numbers` and `at-every-bound` are for the records, and not made to be looked at.
