# The living timetable — the attention system (goal 19, D3)

**Status:** the exact tokens for goal 19's D3 table, written at S0 (8 October 2026,
T-651) and consumed by S3 (the board), S4 (the ring) and S8 (the wall). Every colour
below was measured with the WCAG relative-luminance formula against the ground it sits
on; dots, rings and edges clear 3:1, text clears 4.5:1. The ramp runs green as the
organisers are due, then orange as the guests are; since 22 November 2026 live is calm,
in the house ink, and red is for trouble only (at risk and the exceptions). Blake chose
the calm live after blind one-look tests of the board drawn both ways: with live in
oxblood every reviewer read the live rooms as rooms in trouble, and with the calm live
none did. This supersedes the 10 November decision that live stays red. Severity rides
on cadence and a copper halo, never on colour alone; every state pairs an icon, a verb
and a colour.

Surfaces: since 10 November 2026 the board wears the desks' register, Blake's concept
C ("the rooms"): the office board and the phone are the desks' ivory sheet on the sage
ground (`--house-sheet`, `styles/house-tokens.css`), read room by room, with the forest
decision panel beside them. That choice also answered human input 1: the wall frames the
rooms in forest and sets each room on paper, so the attention system reads every slot on
ivory there too. The tokens below are measured on the sheet; the wall redeclares the same
paper values for its rooms rather than a dark set.

## Tokens

The tokens are custom properties scoped to the board root (`.dayboard`), named `--lt-*`.
The paper values are the defaults; `[data-register="wall"]` on the same root redefines
them. A component never names a hex; it names a token.

### Paper register — office, phone and the wall's rooms (ground `--house-sheet` #f2eddd, raised `--house-paper` #faf8f1)

Measured 10 November 2026, when the board moved onto the desks' sheet.

| Token | Value | On the sheet | On raised | Carries |
|---|---|---|---|---|
| `--lt-hairline` | `var(--hk-forest)` #385542 | 7.04 | 7.76 | a scheduled slot's dot, a quiet room's edge |
| `--lt-green` | #3f8a57 | 3.60 | 3.96 | organisers due: dot, icon and the room's edge |
| `--lt-amber` | #a07614 | 3.52 | 3.88 | guests due: dot, icon and edge |
| `--lt-amber-deep` | #b5581a | 4.10 | 4.52 | imminent: dot, icon and edge |
| `--lt-live` | `var(--house-ink-1)` #14302A | 12.07 | 13.30 | live (since 22 November 2026): an ink dot inside a thin ink ring that breathes, the room's edge and the legend's chip; on the forest panel live is `--house-sage-lit` |
| `--lt-sage` | `var(--hk-sage)` #a9c3a4 | decorative | decorative | clear-down on the bar; its words use `--lt-sage-ink` |
| `--lt-sage-ink` | `var(--house-sage-text)` #2f5a3a | 6.78 | 7.47 | clear-down's dot and an owned ring's edge |
| `--lt-faded` | `var(--house-slate-dot)` #8e9992 | edge only | edge only | done: the faded dot and bar; the words stay full ink |
| `--lt-red` | `var(--hk-alert)` #c2503e | 3.98 | 4.38 | changeover at risk: the room's edge, the legend's dot and a short turn-round's rule on the bar; the words say why |
| `--lt-phase` | #29658b | 5.39 | 5.94 | the next scheduled activity: the edge and its line's icon (T-688) |
| `--lt-supplier` | #75518b | 5.42 | 5.98 | a supplier due soon or late: the edge and its line's icon, on the office view only (T-688) |
| `--lt-ring` | `var(--house-copper-text)` #94491f | 5.55 | 6.11 | attention, urgent and owned: the copper ring and its halo |
| `--lt-urgent-label` | `var(--house-brick-text)` #8a3522 | 6.86 | 7.56 | the URGENT word inside the ring and on the rail |
| `--lt-stale-band` | `var(--house-slate-wash)` #e3e3db | surface | surface | the offline or stale band: at the foot of the office's screen, across the top of the wall |
| `--lt-stale-text` | `var(--house-slate-text)` #545e59 | 5.74 | 6.33 | the band's words (5.21 on the band) |
| `--lt-ink` | `var(--house-ink-1)` #14302a | 12.07 | 13.30 | all other text; never tinted by state |

### The wall — `[data-register="wall"]`

The wall's rooms are paper (the table above, redeclared on the wall's root), each a card
in a forest frame (`--house-forest-deep`) that carries the header, the clock and the
legend in the forest inks. Until 10 November 2026 the wall redefined every token on the
register's dark arrangement (ground #1e2721); Blake's choice of concept C retired that
set.

### Cadence and amplitude

| Token | Value | For |
|---|---|---|
| `--lt-breath-organisers` | 4s | organisers due |
| `--lt-breath-guests` | 3s | guests due |
| `--lt-breath-imminent` | 2s | imminent |
| `--lt-breath-live` | 4s | live: the room's heartbeat and the liveness signal |
| `--lt-breath-attention` | 4s | an unowned request's ring, after its arrival |
| `--lt-pulse-urgent` | 1.5s | urgent, until somebody takes it |
| `--lt-arrival` | 200ms | one arrival stamp when a request lands |
| `--lt-live-amplitude` | 0.12 | the live overlay's peak opacity: at most 12 % luminance change |
| `--lt-dot-amplitude` | 0.35 | the breathing dot's opacity floor is 1 − this |
| `--lt-epoch-phase-ms` | set once per mount | the phase of corrected now inside the 60-second epoch |

## The states

Trigger times are venue-local on the corrected clock (D9). "Setup" is the booking's
earliest phase in that room, falling back to the booking's start; where one event visits a
room twice, the clear-down of the visit before is not the next one's setup, and is known by
its kind (`templateKey`), never by its name. "Doors" is the booking's
start. Every state has an icon (lucide), a verb the slot reads aloud, a colour token and a
motion; reduced motion keeps the words and loses only the motion.

| State | Trigger | Icon · verb | Colour | Motion | Reduced motion | Sound |
|---|---|---|---|---|---|---|
| Scheduled | more than 60 min before setup | `Clock` · "Scheduled 13:00" | ink on the lane, `--lt-hairline` | none | — | — |
| Organisers due | setup within 60 min | `Wrench` · "Organisers · 48 min"; "Setting up · doors 18:00" once the set-up has begun by the sheet's own time; "Doors · 48 min" when nothing says when it begins | `--lt-green` | dot breath, `--lt-breath-organisers` | "Organisers · 48 min", steady dot | — |
| Guests due | doors within 30 min | `Users` · "Guests · 22 min" | `--lt-amber` | dot breath, `--lt-breath-guests` | "Guests · 22 min" | — |
| Imminent | doors within 10 min | `DoorOpen` · "Doors · 6 min" | `--lt-amber-deep` | dot breath, `--lt-breath-imminent` | "Doors · 6 min" | — |
| Live | start ≤ now < end | `Radio` · "LIVE · 1 h 12 elapsed"; a booking that runs for days, "LIVE · day 3 of 5" | `--lt-live`, the house ink: a still dot in a thin ring | the ring round the dot breathes, `--lt-breath-live` | "LIVE · 1 h 12 elapsed", steady dot and ring | — |
| Clear-down | end to the setup of the next function that opens once it has ended, within the turnaround; one booked over its own hours (an option, a room block) takes none of it | `RotateCcw` · "Clear-down · 40 min" | `--lt-sage` hatch, `--lt-sage-ink` label | none | — | — |
| Done | marked done by a hallkeeper (S5) | `Check` · "Done 17:40" | `--lt-faded` edge | none | — | — |
| Attention | a request landed and nobody owns it | `Bell` · "1 request · nobody has this" | `--lt-ring` with a count | one `--lt-arrival` stamp, then ring breath `--lt-breath-attention` until somebody takes it | steady ring and count | one chime, opt-in |
| Urgent | an urgent request nobody has taken; an overrun; a changeover at risk | `AlertTriangle` · "URGENT · waiting 3 min" | `--lt-ring`, label `--lt-urgent-label` | ring pulse `--lt-pulse-urgent` until somebody takes it | steady ring and "URGENT" | one chime, opt-in |
| Owned | accepted | `UserCheck` · "Elaine has this" | `--lt-ring` steady | none | — | — |
| Offline or stale | either live line (the day's, the requests') down more than 60 s, one that has brought nothing for 45 s, a ping's answer included, counted as down; or data older than 2 min while the socket is down or the last refresh failed (a quiet afternoon with the socket up is live however old its read); if the requests' line is down, their rail then says when its list was read | `WifiOff` · "Offline since 14:02 · reconnecting" | `--lt-stale-band`, `--lt-stale-text` | none; every breath on the board stops | — | — |

Priority when several apply to one slot: offline or stale over everything (the band, and
no breath anywhere); then urgent, attention and owned rings sit on top of the timed state,
which keeps its own colour and words; a slot is never two colours at once, so the ring is
the second channel and the timed state the first.

Bookings can lie over each other's hours in one room: an option nobody let go, a viewing or
a house block beside a confirmed booking. While a confirmed one, or one seen in use, is
under way there, running or being cleared away, the room is that one's: it leads the card
whichever began first, and the next action and the pictured room speak of it too. Of two
that are alike, one that runs leads before one that is being cleared away. The other waits
under All of today, and a risk on it is still said; the wall does not name it.

Since 22 November 2026 (the sentence-first board, T-753) the room cards draw no ring: the
requests nobody has are the next action and the panel of unclaimed requests, and the
attention and urgent cadences above breathe and pulse as a halo round the next action's
mark, with the arrival stamp on it. The opened slot keeps each request's card.

### One edge, one instruction (T-688)

Each booking wears one steady edge in the colour of the most pressing thing about it, and
one line of words for its own next instruction. The line keeps its own colour and icon when
a risk takes the edge. A request takes no edge: the cards draw none (T-753). What comes then
wears an edge too, but only for something it asks, a change to read or a risk, because its
line does not say its state.

The edge pulses twice, and only for an instruction that was not standing when the board last
looked. It does not pulse for one that shows again as a stronger one goes, for a booking that
has just appeared, or for the suppliers or the rota being read for the first time. An edge
folded under All of today gives its two pulses when it is first on show, if what it is for
still stands; the closed fold says meanwhile what it hides. A new risk pulses at
`--lt-pulse-urgent`, everything else over 2 s. A frozen board
keeps every edge and word and moves nothing; what changed meanwhile pulses once when it is
live again. Under reduced motion the edge changes colour and the words say why.

Heather (`--house-heather-*`) is not used here: it marks where something came from, never how
it stands (`styles/house-tokens.css`).

### What the room was seen doing (S5)

Observations are facts beside the schedule (D1): set, doors open, live, flipping, done,
cleaned, each with the hallkeeper's own time from the corrected clock at the tap. The slot
reads the latest fact by that time, whatever order the facts arrived, as a marginal line
("Doors open 18:52", "Room set 17:40"); the timed state keeps its colour and words. Three
facts change the slab:

| Seen | Trigger | Icon · verb | Colour | Resolves |
|---|---|---|---|---|
| Done or cleaned | the latest fact is done or cleaned | `Check` · "Done 22:48" / "Cleaned 23:10" | `--lt-faded` edge, nothing left to tick | — |
| Overrun | the latest fact is doors open, live or flipping; five minutes past the booking's end; no done signal | `AlertTriangle` · "Overrun · 12 min past 23:00", detail "Live 19:05 · not marked done" | `--lt-red` edge; the words in ink (law 8) | a done or cleaned tap |
| Changeover at risk | the room before this slot was seen and its latest fact is not cleaned, that booking has ended, and the turnaround it needs no longer fits before this setup | `AlertTriangle` · "Changeover at risk · Guests · 15 min", detail "Chamber dinner not yet cleared · 15 min until setup, 30 min needed" | `--lt-red` edge | a cleaned tap on the room before, or this slot's doors |

A room nobody has recorded raises nothing: without a done signal there is no overrun, and
without a doors-open or live signal there is nothing to overrun. The overrun threshold and
the instant a changeover becomes at risk are boundaries like any other, so the clock ticks
to them exactly. Nothing observed ever writes a time on the booking.

## Laws

1. **Phase lock.** Every cadence (4, 3, 2 and 1.5 s) divides 60 s, so one 60-second
   epoch aligns them all. A CSS animation starts when it is applied, so a phase
   sampled once at mount would align only the breaths that began then; instead each
   breathing element samples its own `--lt-epoch-phase-ms` as
   `(correctedNow − epochStart) mod 60000` the moment its breath begins (a slab's
   motion changing at a boundary, a ring mounting for a new request, a freeze
   lifting) and declares `animation-delay: calc(-1ms * var(--lt-epoch-phase-ms))`
   (`useBreathPhase` in `lib/use-board-clock.ts`). Two screens, and two breaths that
   began an hour apart, land on the venue's minute grid. When the clock correction
   itself moves by half a second the phase is sampled again and the breath shifts
   once onto the corrected grid.
2. **CSS only.** Animation is on `transform` and `opacity` only, declared in
   `day-board.css`. No React render per frame, no JavaScript timer drives a pulse.
3. **Boundary-exact ticks.** The next state transition is scheduled to the millisecond
   with one `setTimeout` from the derivation (the earliest boundary among all slots),
   never polled every 30 s. A tick costs ≤ 2 ms on the main thread with a dense day.
4. **A pulse exists only for a state a person can act on,** and it quiets once
   somebody has it, while the unresolved work stays as a steady slab with its ring. Seen is
   not taken: it says that somebody looked, so the wait goes on, on the board and for the
   escalation. One handed on waits until its relief takes it; the board says whose it is to
   take ("handed to Callum, waiting 3 min") and tells nobody else to take it.
5. **Nothing strobes.** The fastest cadence is 1.5 s (0.67 Hz), far under the
   three-flashes-per-second threshold. Amplitudes are small: live's ring never drops
   under two thirds of its ink, and a dot never drops under 65 % opacity.
6. **The live breath, the ring round live's ink dot, is the one ambient motion in the
   product,** because it doubles as
   the liveness signal: every breath stops the instant a live line drops after it has
   been up (`data-frozen` on the board root), and the stale band follows a minute
   later, so a still LIVE slab is itself the warning that the display is not live. A
   board that has never connected since mount breathes for that first minute and then
   shows the band.
7. **Colour never carries meaning alone.** Every state is an icon, a verb and a colour;
   the legend is worded exactly as the slots are.
8. **Text is never tinted by state.** `--lt-ink` everywhere; tone lives in the dot, the
   edge, the ring and the hatch.
9. **Red is for trouble only** (22 November 2026). Live is `--lt-live`, the house ink,
   never `--vv-oxblood`, which stays the refusal colour elsewhere in the product; red
   is for at risk and the exceptions, brick for urgent. This replaces the earlier law
   that kept red for live.
10. **The ring's words never breathe.** The copper ring is a static line round full-ink
    words; a second line outside it, the halo, is what breathes or pulses, so the count
    and the words hold their contrast at every point of the cycle (law 8 applied to the
    ring). The wall shows no slot detail at all (D11): a slab there is a group, not a
    button.

## What could not be read

One notice says it, however many parts it is, and from when what is still shown was read
(`lib/board-notice.ts`); where a press helps, one press reads all of it again, and one in
vain is answered with when it was tried. It comes and goes by itself, so in the office it
stands at the foot of the screen, over the end of the page, and moves nothing that a finger
may be on its way to (`DayBoardFoot.tsx`; above the rooms it pushed them down, on a phone by
129 px for a lost line alone). On the wall, which nobody touches, it stays above what it is
about. How fresh the day is has a line of its own under the date, as high whatever it says.

Words that a failed read changes take no other room than the ones they replace: nobody is
called late from a read that has failed since, so "is late: due at" becomes "was due at" in
the day's sentence, and "Supplier late" becomes "Supplier due" on a room. Every wording
stands in the same place, one of them seen and read out (`boardHeadline` in
`lib/day-board-rooms.ts`, `.dayboard-summary-held` and `.dayboard-duty-words`).

## Sound

Opt-in, once per device, from a visible control on the board ("Chime on arrivals"). One
chime per arrival and one per escalation to this person; never on a tick, never repeated.
The sample is the building's own room tone (HUMAN.md 6) once Blake records it, and a
plain bell until then. Audio off loses nothing: the ring and the words are the signal.

## Accessibility

Targets are 44 px. The next-action line and the stale band are `role="status"`; an
arrival is announced through an `aria-live="polite"` region and an urgent request through
`aria-live="assertive"`, each once. Under `prefers-reduced-motion: reduce` every
animation is `none` and the words are already carrying the state. Contrast is as the
tables above measure; S3's house-tokens test holds every `--lt-*` dot and ring to ≥ 3:1
on its ground and every label to ≥ 4.5:1.
