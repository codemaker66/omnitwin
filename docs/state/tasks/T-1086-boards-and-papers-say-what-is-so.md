# T-1086: the event-day board, a printed setup sheet's check and the Clients desk say what is so

- Status: In progress.
- Impact: 4. Effort: medium. Dependencies: none. No migration, no setting and no new route.
- Source: faults already on the project's own list, each read again on the current code before it was taken up. Built in five cloud
  sessions as [T-1041](T-1041-small-fixes-from-cloud-sessions.md) describes, read whole here, and by a second reader.

## What changed

**A printed setup sheet whose hours have moved**
- The code on an approved sheet carries a mark of the hours that very copy prints. The check compares it with the Diary: when the
  evening has been moved, retimed or cancelled, or its set-up starts at another time, the page says "Not current: the hours have
  changed." and to ask the duty manager for a new print. It said "This is the current sheet.", because only the layout's version was
  looked at.
- When the hours still stand it says so. A sheet printed before this change carries no mark, and the page says that the hours were
  not compared.
- Moved back, the same paper is right again. Each day of an event on several days is judged by its own hours.
- Neither the paper's code nor the answer says which hours, or what changed. No sheet looks different, and nothing approved changes.

**The event-day board (`/ops/events/<id>`)**
- "Setup progress" counts the lines a hallkeeper can tick there. It also counted supplier notes, clearing away and lines let go,
  which have no button, so a room that was completely ready read "8 of 12, 67%" for ever. It says 100% only when every line is done.
- "Supplier arrivals" lists who the office entered on the Day Board for this event: when each is due, on the venue's clock, at which
  door, who is not marked in, who has arrived and who has gone. It was always empty. Contact names and notes stay on the Day Board.
- Without a connection the page counts a tick the same way as the server does, so the bar does not jump when the line is back.

**The Clients desk**
- "Coming up" and "Recently in touch" leave out people who only asked for access or asked about Venviewer itself. Twenty of them
  pushed every real client off the list.
- A client's file says the day a deal was won or lost: "Won on Tue 1 Dec 2026". "Won" stood beside the day the deal was made. Where
  the deal's own timeline does not say, no day is given.
- The notice and the email that tell the team of a new enquiry write its date in words, "Friday 14 May 2027", as every other email does.

**A page that breaks**
- The screen that stands in for it says "This page stopped because of a fault on our side. Reload it to carry on. Anything you had not
  saved may need entering again." It printed the program's own error. The error still goes whole to the error reports.
- A request that got no answer reads "Couldn't reach the server", with "Try again". It was called a fault.

**The name on the tab**
- A supplier's brief is called by its title, the venue and the day of the event, so that ten of them saved or printed can be told
  apart. All were called "Supplier pass — Trades Hall Glasgow", whichever venue sent them.
- A proposal's tab names no venue until it is known whose it is.

## Left as it is, and known

- A setup sheet that is open on a phone did not say that its hours have moved since it was opened, and the event-day board said "No
  supplier arrival has been captured for this event." once every supplier had been let go with its booking. Both are mended in
  [the small things from two walks](T-1165-small-things-from-two-walks.md).
- The card that a chat app draws under a supplier's or a client's link still names Trades Hall for every venue: it is made before
  anybody knows whose link it is.
- The event-day board shows a supplier, and does not mark one in or out. That is done on the Day Board.

## Checks

On hosted Linux machines. The first set played the commit that this change was made from, joined with the master of 25 December,
21:02 UTC; the second its join with the master of 26 December, 14:40 UTC. What landed after that is workflows and papers.

- Types of the shared package, the web app, the API and the browser cases; lint of every changed file that the project lints. The one
  file outside it is the preview of an email (`packages/api/emails/`), where the date of a made-up enquiry changed its form.
- The shared package's own 4,911 cases. Every web test that reaches a changed file: 75 files, 2,056 cases, and the 327 cases that
  read the source as text. All green.
- Every API test that reaches one: 275 files, first without a database (2,602 cases), then with a real PostgreSQL (5,214 cases in
  244 of the files). 42 of the files skipped themselves there, whole or in part, 748 cases, because they ask for a database of their
  own that the first set did not make; the first version of this record named only 31 of them.
- The second set made those databases and played the 42, with every API test file that this change or T-1071 (master's last change to
  the same service) touches: 56 files, 1,148 cases, all green, none skipped, hallkeeper-timing among them. With them the types of the
  API and the web app, and the event-day page's own 422 cases, a file that T-1049 changed as well.
- Ten planted mistakes, one at a time, each caught by the case that should notice it: a tick without a connection that keeps the old
  count, a brief's tab without the day, an archived deal given a day, suppliers judged by another moment, the venue's clock not read,
  another event's supplier shown, a deal back from the archive given a day, the search for a set-up ended by the wrong booking, a
  sheet's mark that changes with nothing moved, and an administrator's list that holds requests.
- Five more in the rule that finds a set-up's hours, against that rule's own suite: three caught. One changes nothing, because the
  hours are bounded a second time where they are made. The last is out of that suite's reach, which reads one event at a time; the
  paper check's case of two events that share a layout is the one that reads both.
- Every changed page looked at on the whole product with its made-up venue, on a computer and a phone: the event-day board with a
  supplier due, one arrived and one still to come; a client's file with a deal won that day; the check of a print whose hours have
  changed, still stand, and were not compared; a page that breaks and one that never comes; a supplier's brief. For the paper check
  the server's three answers were planted in the browser; the rule behind them has its own cases on PostgreSQL.

## Not done

- No real phone scanned a printed code. The code stays within the 49 squares a side that the print was made for, which a test holds.
- After the release: the page of a printed sheet's check, read on the live site without signing in.
