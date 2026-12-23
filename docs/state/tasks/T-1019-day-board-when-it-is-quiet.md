# T-1019: the Day Board when it is quiet

- Status: built on 22 December 2026; in review as #749.
- Impact: 3. Effort: half a day. Dependencies: T-753 (#501), whose board this is.
- Source: the live board, looked at on 22 December 2026. With nobody waiting, which is most of the time, its forest
  panel was a few words over a bare slab the height of the screen, and looked unfinished.

## What changed

- **The room fills what the requests leave.** Under the list the panel pictures one room, to its own edges, with its
  name and when it is wanted: "Booked from 18:30", "In use now", "Clearing down", "Done for the day" or "Free all day"
  (`lib/pictured-room.ts`). It is the room the next action is about, so the largest name on the panel never sends
  anyone to another. With no next action it is the next room wanted, or else the last to finish, or else the venue's
  first. The words are about that room alone and never name an event, as T-753 asks of a photograph on this board.
  Only a confirmed booking, or a room a hallkeeper has seen in use, is "booked" or "in use": an option, a viewing and a
  house block keep their card's own words, "Provisional · 1st option · from 18:30". The picture gives its space back as
  the list grows: under 300 px it is a low strip, and under 160 px it goes.
- **Free rooms in the space the day leaves.** The office's sheet is now as tall as the panel beside it, with its tools
  at the foot. Where 200 px or more are left between them, up to four free rooms are pictured there, never the one
  already on the panel, and not while the list of rooms is narrowed.
- **No photograph, no slab.** For a venue without photographs the panel is as tall as its words. A day that could not
  be read draws no panel.
- **The crooked frame line** no longer crosses the panel of requests. An opened slot keeps it.
- **An empty day speaks in the sentence's place** on every screen: "Nothing scheduled today." was a grey notice under
  it. A request that waits on such a day is said first, and "Free today:" lists the rooms. The rooms chosen
  from the list on another day do not narrow it, because it has no menu to undo the choice.
- **A wall with nothing booked** hangs up to four of its rooms, side by side, where it was almost blank, and draws no
  key to marks that aren't there. A request is still said in the band above them. A wall with one or two rooms in use
  loads photographs large enough for the height it gives them.
- The pale hairline down the sheet's cut edge is gone.

## What to know

- Only the four panorama views are large enough to stand this tall. The supplied photographs of the galleries and the
  smaller rooms are thumbnails, and two of them show a set event, so `dayBoardRoomView()` never returns them. When a
  gallery is the room wanted, another room stands in for it and its words begin "Also": "Also booked from 18:30".
- `EMPTY_ROOM_VIEWS` holds where a tall crop of each view stands. The room cards keep the middle of the picture.
- A phone and a narrow window have no panel, and load no photograph for one. A photograph with no space is never loaded.
- On paper the sheet is only as long as its words, and none of these pictures print.
- Left for later: a wall for a venue with no photographs is still bare on an empty day.

## How it was checked

All with made-up data on a development build; nothing on the live service.

- Unit tests: all of `src/pages/hallkeeper` and the colour tokens, 643 passing, with new ones for which room is
  pictured and its words, the empty day's sentence, the free rooms on the sheet and on the wall, a day still loading or
  not read, a venue with no photographs, and the printed sheet. Types and lint are clean.
- The board's five browser cases in `e2e/day-board.spec.ts` pass.
- Rendered and looked at: 24 pictures of quiet and busy days, from 375 to 2560 px wide, the office, the wall, a phone
  and a tablet. No sideways scrolling in any. A reader who had not worked on it went through the first version; what
  they found is in this one.
- Contrast of each name and its words against the brightest pixel behind it, over 26 sizes and rooms: the lowest is
  5.15 to 1 for the small words (4.5 needed) and 4.05 to 1 for the large names (3 needed).
- Thirty requests, all shown: the list scrolls to its last line and the picture gives way.
- Printed to A4: an empty, a quiet and a busy day are one page each, words only.

## After it went live

#749 merged on 22 December 2026 as c9501c88e and was looked at on the live site the same evening, signed in, at
office, wall and phone size.

One point left from the release reviews of the Day Board follows in its own change: the day's sentence counted anything
whose time had come as a function, so an option nobody had taken up read "One function is live." The sentence now holds
to the rule the pictures follow. Only a confirmed booking, or a room a hallkeeper has seen in use, is a function. What
else has its time now is named for what it is: "One option is down for this time." An option in the hour before its
doors is "still to come", not "getting ready", and once its time has passed no room is said to be clearing down.

The counts under the sentence ("1 live") are as they were: they filter the cards by the clock's state, and each card
carries its own words, "Provisional · 1st option".
