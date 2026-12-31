import type { ReactElement } from "react";
import { Button, Heading, Section, Text } from "@react-email/components";
import { render } from "@react-email/render";
import { greetedAs, occasionSaid, rotaClock, rotaDayMonth, rotaDayMonthYear, rotaLocalDate, rotaMinuteOfDay, rotaWeekdayName } from "@omnitwin/types";
import { BOOKED_SUBJECT } from "./booked-letter.js";
import { MetaRow, VenueLayout, buttonStyle, h2Style, metaTableStyle, paragraphStyle, theRoom } from "./email-templates.js";

// ---------------------------------------------------------------------------
// The letter that tells a client that they are booked: the room, the day and
// the hours, as the Diary has them confirmed. It names every booking of theirs
// that stands, so the newest one a client has is always the whole of it, and
// it says nothing of money or terms, which are the proposal's and the
// agreement's.
// ---------------------------------------------------------------------------

export interface BookedEmailData {
  readonly venueName: string;
  readonly clientName: string | null;
  readonly eventType: string | null;
  readonly timeZone: string;
  /** In their order; never none. */
  readonly rooms: readonly { readonly roomName: string; readonly startsAt: Date; readonly endsAt: Date }[];
  readonly configUrl: string | null;
}

type Held = Pick<BookedEmailData["rooms"][number], "startsAt" | "endsAt">;

/** An evening that runs past midnight is still that evening's until this hour. */
const NEXT_MORNING = 6 * 60;

const LIST = new Intl.ListFormat("en-GB", { style: "long", type: "conjunction" });

function clock(at: Date, timeZone: string): string {
  const minute = rotaMinuteOfDay(at.getTime(), timeZone);
  return minute === 0 ? "midnight" : minute === 720 ? "12 noon" : rotaClock(at.getTime(), timeZone);
}

interface Said {
  readonly day: string;
  readonly hours: string;
}

/** "Saturday 18 September 2027", "12 noon to midnight"; a booking over several days says its first and its last. */
export function bookedDayAndHours({ startsAt, endsAt }: Held, timeZone: string): Said {
  const [from, to] = [rotaLocalDate(startsAt.getTime(), timeZone), rotaLocalDate(endsAt.getTime(), timeZone)];
  // The day before the one it ends on, for an end at midnight or in the small hours.
  const lastNight = rotaLocalDate(endsAt.getTime() - NEXT_MORNING * 60_000, timeZone);
  const early = rotaMinuteOfDay(endsAt.getTime(), timeZone) < NEXT_MORNING;
  const [starts, ends] = [clock(startsAt, timeZone), clock(endsAt, timeZone)];
  const last = early ? lastNight : to;
  if (from === to || from === last) {
    return { day: `${rotaWeekdayName(from)} ${rotaDayMonthYear(from)}`, hours: `${starts} to ${ends}${from === to || ends === "midnight" ? "" : " the next morning"}` };
  }
  const sameYear = from.slice(0, 4) === last.slice(0, 4);
  return {
    day: `${rotaWeekdayName(from)} ${sameYear ? rotaDayMonth(from) : rotaDayMonthYear(from)} to ${rotaWeekdayName(last)} ${rotaDayMonthYear(last)}`,
    hours: `from ${starts} on the first day to ${ends}${early && ends !== "midnight" ? " the morning after the last" : " on the last"}`,
  };
}

interface Letter {
  readonly subject: string;
  readonly greeting: string;
  readonly opening: string;
  readonly rooms: readonly (Said & { readonly room: string })[];
}

function letterOf(data: BookedEmailData): Letter {
  const rooms = data.rooms.map((room) => ({ room: theRoom(room.roomName), ...bookedDayAndHours(room, data.timeZone) }));
  const days = [...new Set(rooms.map(({ day }) => day))];
  const [day = ""] = days;
  const greeted = greetedAs(data.clientName ?? "");
  return {
    subject: days.length > 1 ? `${BOOKED_SUBJECT} at ${data.venueName} on ${String(days.length)} dates`
      : `${BOOKED_SUBJECT}: ${LIST.format([...new Set(rooms.map(({ room }) => room))])}, ${day}`,
    greeting: greeted === null ? "Hello," : `Dear ${greeted},`,
    opening: `Your ${occasionSaid(data.eventType)} at ${data.venueName} is booked. This is our confirmation in writing.`,
    rooms,
  };
}

export function BookedEmail(data: BookedEmailData): ReactElement {
  const { greeting, opening, rooms } = letterOf(data);
  const sentence = (text: string): string => `${text.charAt(0).toUpperCase()}${text.slice(1)}`;
  return (
    <VenueLayout venueName={data.venueName} label="Your booking" preview={rooms.map(({ room, day, hours }) => `${sentence(room)}, ${day}, ${hours}`).join(". ")}>
      <Heading style={h2Style()}>You are booked</Heading>
      <Text style={paragraphStyle}>{greeting}</Text>
      <Text style={paragraphStyle}>{opening}</Text>
      {rooms.map(({ room, day, hours }, index) => (
        <table key={index} role="presentation" cellPadding={0} cellSpacing={0} style={metaTableStyle}>
          <tbody>
            <MetaRow label="Room" value={sentence(room)} />
            <MetaRow label={day.includes(" to ") ? "Days" : "Day"} value={day} />
            <MetaRow label="Hours" value={sentence(hours)} />
          </tbody>
        </table>
      ))}
      <Text style={paragraphStyle}>If anything here is not as you expect, reply to this email and tell us.</Text>
      {data.configUrl !== null && (
        <Section style={{ marginTop: 16 }}>
          <Button href={data.configUrl} style={buttonStyle}>View your layout</Button>
        </Section>
      )}
    </VenueLayout>
  );
}

export async function bookedEmail(data: BookedEmailData): Promise<{ readonly subject: string; readonly html: string }> {
  return { subject: letterOf(data).subject, html: await render(<BookedEmail {...data} />) };
}
