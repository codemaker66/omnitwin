# T-1125: a telephone link rings the number that is written, and two small ones

- Status: Done, in #860. Live since 28 December 2026, 17:19 UTC.
- Impact: 3. Effort: small. Dependencies: none. No migration, no setting and no new route.
- Source: the reading of the whole code from 24 to 26 December 2026.

## What was wrong, and what changes

**A telephone link could ring a wrong number.** On an enquiry, a client's file, a deal and a supplier's pass, "+44 (0)7700 900123" became a link that
dials +4407700900123, which is nobody's number. An extension's digits were joined to the number, and two numbers in one field became one long one. All
four pages now use the rule that the hallkeeper's sheet already had (`telHref` in `packages/web/src/components/hallkeeper/sheet-facts.ts`): a 0 alone
in brackets is left out after a country code, and the number is read up to the first letter, slash, comma, semicolon or hash, so an extension or a second
number after one of those is not dialled. That rule also ended "0141/552 2418" at the slash. A slash or a comma before the ninth digit now stands inside a
number that begins with 0 or a plus, and one before the fifth digit inside any other, on the four pages and on the sheet.
What is shown stays as it was typed, and the same people see the same numbers as before.

**A guest flow file with a measure that cannot be right is refused with words that say what to check.** That was so for a floor that is too large. It
is now also so for a place or a way in more than 100 m outside the room, a way in more than 100 m wide, a phase of more than 7 days and a floor more
than 500 m long. Rooms as the planner and the Event Architect send them are worked out as before, and replays already kept still open.

**The runbook named the old web address for two live settings.** Whoever set `CORS_ORIGINS` as it said would have shut venviewer.com out of its own
API, and links in emails would have started with the old address. Both rows, and the line that says how to mend a refused address, are right now.

## Left as it is, and known

- "+44 07700 900123" and "+44 (0141) 496 0100", where the 0 does not stand alone in brackets, are still dialled with that 0, here as on the hallkeeper's
  sheet.
- Two numbers with only a space, a dash, "&" or a new line between them still make one long number.
- A slash or a comma late in a long number, as in "0044 141 496/0100", still ends it, and "0800 1111, 999" is dialled as one. The whole number is on the screen.
- A word inside a number, as in "+44 (mobile) 7700 900123", still ends it. The whole number is on the screen.
- The first table of the runbook still gives the old address for the web. T-1058 rewrites that page; where the two meet, T-1058's words are the right ones.

## Checks

- 17 new cases for the telephone links: 16 red without the change, and one holds a short number with an extension; on 107 ways of typing a number the old and the new rule were compared. 7 for guest flow: 6 red without it, and one holds what must stay allowed.
- Looked at in a browser at 390 and 1280 pixels: the enquiry, the client's file and the supplier's pass. The deal's panel was checked by its tests alone.
- The runbook's two values are those of `packages/api/.env.production.example`; the live API lets both addresses of the first one in (asked on 28 December 2026).
- A second reader read and ran this before it went live, and found the slash. Every other test and browser case: the pull request's own run on hosted machines.
- Not tried: a real phone.
