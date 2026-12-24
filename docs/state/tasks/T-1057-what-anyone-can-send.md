# T-1057: whatever anyone sends, the answer says what is wrong, and a translated page stays open

- Status: In progress.
- Impact: 4. Effort: large. Dependencies: none. Server and web; no database change, no new setting.
- Source: Blake asked for the product to be tried with inputs that could crash it, and three reports of the error service were to
  be looked into.

Two new tools send the product what nobody thought of. One asks every address of the server, as every role and as nobody, with
extreme values, broken text and ids that do not exist. The other presses, types and drags at random in a real browser while the
answers go wrong. What they found and what was then read beside it is below. "Failed" means that the server answered with its own
"something went wrong" and nobody was told what to change.

## What changed

**Text, dates and numbers that cannot be kept**
- A character that cannot be saved, half an emoji in some fields, the year 0 or a number beyond what a field holds: some 45 addresses
  failed. All of them now say so, and the log names the address, so that its own form can be made to say which field it was.
- An enquiry typed in by staff took a day that does not exist and any number of guests, and then failed. It has the limits of the
  guest's own form, and names the field.
- A guest called '-Bob lost the apostrophe when a downloaded guest list was pasted back.
- In a date and time field, a year that is still being typed was told that the clocks skip that hour.

**Events**
- A new event that ends before it starts, and a layout that is added to the same event twice, failed. Each is now told what is wrong.
- An issue on the day, and an incident of a running event, were given to whoever was named, and failed for a person who
  is not there. Each goes to someone of the event's venue, or to whoever takes it on. The screens offer nothing else today.
- A comfort check that asks for a review and says that none is needed failed.

**What a platform administrator does**
- Naming a venue that is not there failed on seven addresses. They say that the venue was not found.
- A connection to another service with a stored password's name but not where it is kept, or the other way round, failed.

**The server itself**
- When it was replaced by a new version while someone's laptop slept with a live page open, it waited longer than it is given, was cut
  off, and lost its last batch of speed measurements. It now waits three seconds.
- A live connection asked for at an address that has none was left open for good.
- A refused command of the event's mission or the Event Architect was answered rightly, and then logged as a failure of the server.
- A message of some thousands of nested brackets to the address for AI assistants failed.

**A page that the browser has translated**
- The browser's own translation takes the words out of the page and puts others there. When such a page then changed, it was lost: the
  recovery screen came instead of the Diary or the Day Board. It stays open now.

## Found here, mended elsewhere

- A hold with a place among the options fails when an administrator's override puts it back to interest only. T-1033 mends it.
- A deal or a proposal for a venue that is not there, and a deal's task for a person who is not there, fail. T-1043 has those files.

The server's tool knows these four, names them at the end of a run and does not count them as new.

## The two tools

`packages/api/README.md` and `packages/web/README.md` say how to run them. Neither runs in CI. The same seed asks the same things again.
