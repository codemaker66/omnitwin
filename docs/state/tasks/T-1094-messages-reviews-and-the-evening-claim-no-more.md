# T-1094: messages, layout reviews and Mission Control claim no more than they know

- Status: In progress.
- Impact: 4. Effort: medium. Dependencies: none. No migration, no setting and no new route.
- Source: faults already on the project's own list, each read again on the current code before it was taken up. Built in three cloud
  sessions as [T-1041](T-1041-small-fixes-from-cloud-sessions.md) describes, read whole here, and by a second reader.

## What changed

**Messages between a client and the venue**
- "Delivered to Fiona" is said once her screen has the message: when it asks for what comes after it. It was said the moment the
  answer was put together, also when that answer was lost on the way.
- The same holds for a client's page. It records only what the client can be shown, never the team's own notes.
- A message that came while the page was out of sight is marked as read when somebody comes back to the page and has it in front of
  them. It never was, so its author went on waiting.

**The Layout reviews desk**
- A list that was asked for before a decision, and arrives after it, no longer puts the decided layout back in the queue. The desk
  lets that answer go and quietly asks again.
- Somebody who reviews for every venue is told which venue each layout is for, in the list, in the open review and in what comes
  next, and whose hallkeepers an approval emails: "the hallkeepers at North Hall". It said "your venue's hallkeepers", whoever they
  were. For a venue's own reviewers every word is as it was.

**Mission Control, at the foot of an event's page**
- From the first move of the history slider the page says that it looks back, and offers nothing that would change the evening. It
  went on saying "Live now", with the buttons for the present, until the older moment had loaded.
- The number shown is the number of what is shown. While another moment is on its way the page says so; when one does not load, it
  says what it is still showing, with "Try again".
- When a press of now fails (a phase, an incident, the end of the event), that is said beside the present only: not over an older
  moment, not over another event, and not again when the question about the end is asked anew.
- "Return to live" goes to the newest there is, also when something happened since the page was last drawn.
- Its times are the venue's, whatever the clock of the device.
- A tab that nobody looks at asks for nothing, and asks at once when it is seen again. An event that is over is read once a minute
  instead of every five seconds. An older moment that was on its way when the page went out of sight is asked for again.

## Left as it is, and known

- Mission Control's very first reading is not given up when the page was hidden during it. If that one gets no answer, "Loading
  Mission Control…" stays until the page is reloaded.

## Checks

On hosted Linux machines. The first two sets played this change on the master of 25 December, 21:02 UTC, with T-1086, which has landed
before it. The third played it once more under the change that follows it.

- Types of the shared package, the API and the web app; lint of every changed file.
- The shared package's own 4,922 cases. Every web test that reaches a changed file: 71 files, 2,257 cases, and the 327 that read the
  source as text. All green.
- Every API test that reaches one: 86 files without a database (1,491 cases), then with a real PostgreSQL 135 files (2,515 cases). 22 more
  files skipped themselves there, because they ask for a database of their own; the second set made those databases and played them: 310
  cases, all green, none skipped.
- The third set gave every file the database that it asks for from the start: 138 API files and 254 web files (7,347 cases), all green. Four
  files that had skipped a part of themselves in the first set played whole in it.
- 19 planted mistakes, one at a time, each caught by the case that should notice it: sixteen in the web app and three in the API, among
  them another client's message recorded as this one's, a failed press shown over an older moment, and one venue's name given to every layout.
- In a browser, on a computer and a phone: Mission Control looking back, with a moment on its way, one that does not load and the return
  to the present; the Layout reviews desk of somebody who reviews for every venue, up to an approval. The browser cases that already open
  these pages and a conversation passed. The four that need three people really signed in did not run there.

## Not done

- "Delivered" and a message read on coming back to the page are held by tests in a page and on PostgreSQL, not looked at on two real
  screens.
- Nobody's sign-in was changed while an approval was on its way: how the desk answers that is not tested.
- After the release: that the pages which need no sign-in still open. The three places themselves need the venue's staff signed in,
  so they are not looked at on the live site.
