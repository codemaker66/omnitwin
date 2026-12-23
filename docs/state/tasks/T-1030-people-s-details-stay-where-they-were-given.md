# T-1030: people's details stay with the people they were given to

- Status: In review.
- Impact: 4. Effort: two days. Dependencies: none. No database change.
- Source: a review of who can read what is kept about people, each point read again on the code of 23 December 2026.

## What it does

- **The team's private notes stay with the team.** The desk says that only the team sees a note. An enquiry sent from an
  account reads each step of its own history and no note, but for the two it already has: a note on declining it, which is
  emailed to it, and one its own account wrote.
- **The desk says who learns that a review has started.** An enquiry sent from an account shows its stage there,
  and the sentence says so.
- **A supplier's note is read whole before it goes.** A note goes on a pass word for word, whatever is written in it. The
  sheet that makes the pass shows all of it, not its first three lines, and says that it goes as written.
- **The address that serves every venue is not sent a guest's details.** Where a venue has nobody who is emailed about an
  enquiry, one address set for all of them is told which venue has an enquiry that nobody was emailed about, and nothing
  of the guest.
- **An email address typed as the occasion is not an event's name.** A title that holds one already counted as no
  title. An occasion that holds one is left out whole, and the event is called "Event" and its day.
- **A guest's plan cannot be opened from a log line.** The warning about a removed room names the room and the
  venue, and no plan.
- **A read nobody used is gone.** `GET /supplier-coordination/packs/:id` was a second way to read a pass, and no page asked for it.
- **Venviewer's own pages are for Venviewer.** The draft price list, the sales deck and the made-up walkthrough need a
  Venviewer administrator. Anyone else reads at `/pricing` that subscriptions are not yet public.

## Checks

- On a real PostgreSQL: the enquiry's own account reads its history beside the team's reading of the same one; the
  removed read; what the one address is sent; the log line of a removed room.
- In the web's own cases: the two sentences on the desk for each kind of enquiry, a long note shown whole, and the three
  pages opened by a venue's staff, a venue's administrator, a Venviewer operator and a Venviewer administrator.

## Open

- An event stored under such a name before this keeps it. The pages that show an event's name show "Event" and its day
  instead; the client's own file, which only the team reads, shows it as it was.
- The occasion stays stored as it was typed, and an erasure of that guest leaves it on the event.
- An enquiry about Venviewer's own subscriptions names no venue and is still filed with the first hall. Where it should go
  is not decided here.
