import { Fragment, type ReactElement, type ReactNode, type CSSProperties } from "react";
import {
  Body,
  Button,
  Container,
  Head,
  Heading,
  Hr,
  Html,
  Link,
  Preview,
  Section,
  Text,
} from "@react-email/components";
import { render } from "@react-email/render";
import {
  WORKSPACE_COLOURS,
  WORKSPACE_FONTS,
  rotaDayMonthYear,
  rotaWeekdayName,
  type EnquirySource,
} from "@omnitwin/types";
import { readsAsAName } from "./greetable-name.js";

// ---------------------------------------------------------------------------
// Email templates — react-email JSX
//
// Migration from raw-HTML string templates to react-email 6.0 components.
// Rationale:
//   1. Type-safe composition — the Html/Body/Container/Section primitives
//      emit inline-styled tables that Gmail/Outlook reliably render, and
//      they ship with accessibility attributes we used to hand-roll.
//   2. Preview ergonomics — `pnpm email dev` surfaces every template
//      locally at http://localhost:3001 for visual review without
//      deploying or sending a real mail.
//   3. Consistent escaping — JSX handles HTML escaping automatically,
//      removing the handful of `escapeHtml()` call sites that used to
//      guard every interpolation.
//
// Public contract: every template function is `async` and returns
// `Promise<{ subject, html }>`. Callers in Fastify routes `await` the
// template, then pass the result to `sendEmailAsync`. The subject is a
// plain string (not rendered), set outside the JSX so renderer cost
// stays linear in body length.
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// Brand + shared styles
// ---------------------------------------------------------------------------

// The House register (WORKSPACE_COLOURS, the values the web declares as
// --house-*): an ivory sheet on the pale sage plane, forest ink, a forest
// button with its own light ink, and the Newsreader serif for what is said
// (Georgia where a mail client has no web fonts). These replaced a navy, blue
// and grey palette whose muted ink (#999) measured 2.6:1 on its own ground.
//
// Client email text holds 7:1 (goals/01). Every text colour below is chosen
// from EMAIL_TEXT_PAIRS, which the email tests audit pair by pair; the
// tests also refuse any colour in the rendered HTML that is not a House
// value. Status never rides on colour alone: each callout carries its word.
const HOUSE = WORKSPACE_COLOURS;

/** Where each email text colour sits, and the contrast it must hold. The
 *  shared letterheads (Layout, VenueLayout) are read by clients, so they hold
 *  7:1. The hold reminder goes only to the member of staff who owns the hold
 *  and keeps the workspace's own AA inks. */
export const EMAIL_TEXT_PAIRS: readonly {
  readonly use: string;
  readonly text: string;
  readonly ground: string;
  readonly floor: 7 | 4.5;
}[] = [
  { use: "wordmark and headings", text: HOUSE["ink-1"], ground: HOUSE.overlay, floor: 7 },
  { use: "letterhead caption", text: HOUSE.forest, ground: HOUSE.overlay, floor: 7 },
  { use: "headings and body text", text: HOUSE["ink-1"], ground: HOUSE.sheet, floor: 7 },
  { use: "fact labels, footer and links", text: HOUSE.forest, ground: HOUSE.sheet, floor: 7 },
  { use: "quoted message", text: HOUSE["ink-1"], ground: HOUSE.paper, floor: 7 },
  { use: "button", text: HOUSE["forest-ink-1"], ground: HOUSE.forest, floor: 7 },
  { use: "secondary button", text: HOUSE["ink-1"], ground: HOUSE.sheet, floor: 7 },
  { use: "refusal callout label", text: HOUSE["brick-strong"], ground: HOUSE["brick-wash"], floor: 7 },
  { use: "refusal callout body", text: HOUSE["ink-1"], ground: HOUSE["brick-wash"], floor: 7 },
  { use: "changes callout", text: HOUSE["ink-1"], ground: HOUSE["amber-wash"], floor: 7 },
  { use: "settled callout", text: HOUSE["ink-1"], ground: HOUSE["sage-wash"], floor: 7 },
  { use: "neutral callout", text: HOUSE["ink-1"], ground: HOUSE.paper, floor: 7 },
  { use: "hold reminder body (staff only)", text: HOUSE["ink-2"], ground: HOUSE.sheet, floor: 4.5 },
  { use: "hold reminder labels and footer (staff only)", text: HOUSE["ink-3"], ground: HOUSE.sheet, floor: 4.5 },
  { use: "hold reminder caption (staff only)", text: HOUSE["ink-3"], ground: HOUSE.overlay, floor: 4.5 },
  { use: "hold reminder status chip (staff only)", text: HOUSE["amber-chip"], ground: HOUSE["amber-wash"], floor: 4.5 },
];

const cardStyle: CSSProperties = {
  maxWidth: 600,
  width: "100%",
  margin: "0 auto",
  background: HOUSE.sheet,
  border: `1px solid ${HOUSE.rule}`,
  borderRadius: 10,
  overflow: "hidden",
};

const bodyStyle: CSSProperties = {
  margin: 0,
  padding: "24px 12px",
  background: HOUSE["ground-plane"],
  fontFamily: WORKSPACE_FONTS.sans,
};

const headerBarStyle: CSSProperties = {
  background: HOUSE.overlay,
  borderBottom: `1px solid ${HOUSE.rule}`,
  padding: "16px 24px",
};

const brandWordmarkStyle: CSSProperties = {
  margin: 0,
  display: "inline",
  fontFamily: WORKSPACE_FONTS.serif,
  fontSize: 18,
  letterSpacing: "0.08em",
  color: HOUSE["ink-1"],
};

const brandCaptionStyle: CSSProperties = {
  margin: "0 0 0 12px",
  display: "inline",
  fontSize: 13,
  color: HOUSE.forest,
};

const mainSectionStyle: CSSProperties = {
  padding: "24px 24px 8px",
};

const footerStyle: CSSProperties = {
  padding: "14px 24px",
  borderTop: `1px solid ${HOUSE.rule}`,
  fontSize: 12,
  lineHeight: 1.5,
  color: HOUSE.forest,
};

/** Headings say what happened in words; none is coloured to say it instead. */
const h2Style = (): CSSProperties => ({
  margin: "0 0 14px",
  fontFamily: WORKSPACE_FONTS.serif,
  fontSize: 24,
  fontWeight: 500,
  lineHeight: 1.25,
  color: HOUSE["ink-1"],
});

export const paragraphStyle: CSSProperties = {
  fontSize: 15,
  color: HOUSE["ink-1"],
  lineHeight: 1.55,
  margin: "0 0 12px",
};

export const linkStyle: CSSProperties = {
  color: HOUSE.forest,
  textDecoration: "underline",
};

export const buttonStyle: CSSProperties = {
  padding: "12px 20px",
  background: HOUSE.forest,
  color: HOUSE["forest-ink-1"],
  textDecoration: "none",
  borderRadius: 8,
  fontSize: 14,
  fontWeight: 600,
};

const buttonSecondaryStyle: CSSProperties = {
  padding: "11px 20px",
  background: HOUSE.sheet,
  color: HOUSE["ink-1"],
  textDecoration: "none",
  borderRadius: 8,
  fontSize: 14,
  fontWeight: 600,
  border: `1px solid ${HOUSE.edge}`,
  marginLeft: 8,
};

const metaTableStyle: CSSProperties = {
  width: "100%",
  margin: "8px 0 12px",
};

const metaLabelStyle: CSSProperties = {
  padding: "6px 12px 6px 0",
  color: HOUSE.forest,
  fontSize: 13,
  width: 120,
  verticalAlign: "top",
};

const metaValueStyle: CSSProperties = {
  padding: "6px 0",
  fontSize: 14,
  color: HOUSE["ink-1"],
};

/** react-email's Hr draws its own grey (#eaeaea) unless the edge is named. */
const ruleStyle: CSSProperties = {
  marginTop: 24,
  borderTop: `1px solid ${HOUSE.rule}`,
  borderColor: HOUSE.rule,
};

type CalloutTone = "critical" | "warning" | "success" | "neutral";

/** Words that somebody typed: a line of theirs stays a line. A mail program
 *  shows no line break in a text as one, and the plain text that is sent
 *  beside this is made from it. Nothing of them is read as html. */
function typedLines(words: string): ReactNode {
  return words.split(/\r?\n/u).map((line, at) => (
    <Fragment key={String(at)}>
      {at === 0 ? null : <br />}
      {line}
    </Fragment>
  ));
}

/** A note from a person, on its tone's wash. The label is the meaning; the
 *  wash and the edge only repeat it. Brick is kept for a refusal. */
function noteCallout(
  tone: CalloutTone,
  label: string,
  body: string,
): ReactElement {
  const palette: Record<CalloutTone, { background: string; border: string; heading: string }> = {
    critical: { background: HOUSE["brick-wash"], border: HOUSE["brick-dot"], heading: HOUSE["brick-strong"] },
    warning:  { background: HOUSE["amber-wash"], border: HOUSE["amber-mark"], heading: HOUSE["ink-1"] },
    success:  { background: HOUSE["sage-wash"], border: HOUSE["sage-dot"], heading: HOUSE["ink-1"] },
    neutral:  { background: HOUSE.paper, border: HOUSE["rule-strong"], heading: HOUSE["ink-1"] },
  };
  const p = palette[tone];
  return (
    <Section
      style={{
        margin: "16px 0",
        padding: "12px 14px",
        background: p.background,
        borderRadius: 6,
        borderLeft: `3px solid ${p.border}`,
      }}
    >
      <Text style={{ margin: 0, fontSize: 13, color: p.heading, fontWeight: 700 }}>
        {label}
      </Text>
      <Text style={{ margin: "4px 0 0", fontSize: 14, lineHeight: 1.5, color: HOUSE["ink-1"] }}>{typedLines(body)}</Text>
    </Section>
  );
}

// ---------------------------------------------------------------------------
// Layout component — shared by every email
// ---------------------------------------------------------------------------

interface LayoutProps {
  readonly label: string;
  readonly preview: string;
  readonly children: ReactNode;
}

function Layout({ label, preview, children }: LayoutProps): ReactElement {
  return (
    <Html lang="en">
      <Head />
      <Preview>{preview}</Preview>
      <Body style={bodyStyle}>
        <Container style={cardStyle}>
          <Section style={headerBarStyle}>
            <Text style={brandWordmarkStyle}>VENVIEWER</Text>
            <Text style={brandCaptionStyle}>{label}</Text>
          </Section>
          <Section style={mainSectionStyle}>{children}</Section>
          <Section style={footerStyle}>
            Sent by Venviewer — Venue Planning Platform
          </Section>
        </Container>
      </Body>
    </Html>
  );
}

// ---------------------------------------------------------------------------
// Meta row — skips falsy values so conditional fields don't render empty.
//
// A bare <tr>, as HouseFact is: react-email's <Row> renders a whole <table>,
// and a table inside the facts table's <tbody> is invalid HTML that a browser
// repairs by closing the surrounding tables early. That pushed every
// paragraph after the facts, and the footer, out of the sheet.
// ---------------------------------------------------------------------------

function MetaRow({
  label,
  value,
}: {
  readonly label: string;
  readonly value: string | null | undefined;
}): ReactElement | null {
  if (value === null || value === undefined || value === "") return null;
  return (
    <tr>
      <td style={metaLabelStyle}>{label}</td>
      <td style={metaValueStyle}>{value}</td>
    </tr>
  );
}

// ---------------------------------------------------------------------------
// newEnquiryNotification — sent to hallkeeper
// ---------------------------------------------------------------------------

/** How the events team is told where an enquiry came from. */
const ENQUIRY_SOURCE_WORDS: Readonly<Record<EnquirySource, string>> = {
  website: "The website",
  walkthrough: "The walkthrough",
  planner: "The planner",
  phone: "A telephone call",
  email: "An email",
  listing: "A listing site's enquiry form",
  assistant: "An AI assistant",
};

export interface NewEnquiryData {
  /** The room the guest chose; null when they named none, so the room the
   *  enquiry is filed under is never presented as their choice. */
  readonly roomName: string | null;
  /** How it reached the venue; null where that is not known. */
  readonly source: EnquirySource | null;
  readonly eventType: string | null;
  readonly contactName: string;
  readonly contactEmail: string;
  readonly contactPhone: string | null;
  /** The stored calendar date, YYYY-MM-DD: the email words it (formatCalendarDay). */
  readonly eventDate: string | null;
  readonly guestCount: number | null;
  readonly message: string | null;
  /** Where the team opens this enquiry, behind their sign-in (routes/public-enquiries.ts
   *  enquiryDeskUrl): never a guest's own or public address, never a secret. */
  readonly enquiryUrl: string;
  /** The guest sent their layout with it from the planner: it opens from the enquiry. */
  readonly layoutSent: boolean;
}

/** The note under the team's button: where it leads, and that a sign-in comes first. */
export const ENQUIRY_LINK_NOTE = "Opens in Venviewer. Sign in if you are asked.";

export function NewEnquiryEmail(props: NewEnquiryData): ReactElement {
  return (
    <Layout label="New Enquiry" preview={props.roomName === null ? "New enquiry" : `New enquiry for ${props.roomName}`}>
      <Heading style={h2Style()}>New Enquiry Received</Heading>
      <Section>
        <table cellPadding={0} cellSpacing={0} style={metaTableStyle}>
          <tbody>
            <MetaRow label="Contact" value={props.contactName} />
            <MetaRow label="Email" value={props.contactEmail} />
            <MetaRow label="Phone" value={props.contactPhone} />
            <MetaRow label="Room" value={props.roomName ?? "Not chosen"} />
            <MetaRow label="From" value={props.source === null ? null : ENQUIRY_SOURCE_WORDS[props.source]} />
            <MetaRow label="Event type" value={props.eventType} />
            <MetaRow label="Date" value={formatCalendarDay(props.eventDate)} />
            <MetaRow
              label="Guests"
              value={props.guestCount === null ? null : String(props.guestCount)}
            />
          </tbody>
        </table>
      </Section>
      {props.message !== null && props.message !== "" && (
        <Section
          style={{
            marginTop: 16,
            padding: 12,
            background: HOUSE.paper,
            borderRadius: 6,
            borderLeft: `3px solid ${HOUSE["rule-strong"]}`,
          }}
        >
          <Text style={{ fontSize: 14, lineHeight: 1.5, color: HOUSE["ink-1"], margin: 0 }}>{typedLines(props.message)}</Text>
        </Section>
      )}
      {props.layoutSent && (
        <Text style={paragraphStyle}>They sent their layout with it. It opens from the enquiry.</Text>
      )}
      <Section style={{ marginTop: 20 }}>
        <Button href={props.enquiryUrl} style={buttonStyle}>
          {props.layoutSent ? "Open the enquiry and layout" : "Open the enquiry"}
        </Button>
        <Text style={{ margin: "10px 0 0", fontSize: 13, lineHeight: 1.5, color: HOUSE.forest }}>{ENQUIRY_LINK_NOTE}</Text>
      </Section>
    </Layout>
  );
}

export async function newEnquiryNotification(
  data: NewEnquiryData,
): Promise<{ subject: string; html: string }> {
  const about = data.roomName === null ? "New enquiry" : `New enquiry for ${data.roomName}`;
  const subject = data.eventType !== null ? `${about} — ${data.eventType}` : about;
  const html = await render(<NewEnquiryEmail {...data} />);
  return { subject, html };
}

// ---------------------------------------------------------------------------
// enquiryNobodyIsToldOf — sent to the deployment's one fallback address
//
// A venue whose team has no sales, manager or hallkeeper account has nobody
// newEnquiryNotification goes to. The fallback address serves every venue, so
// whoever reads it may work for another one: it is told which venue needs an
// account, and nothing of the guest, their event or their words.
// ---------------------------------------------------------------------------

export interface EnquiryNobodyIsToldOfData {
  readonly venueName: string;
  readonly dashboardUrl: string;
}

export function EnquiryNobodyIsToldOfEmail({ venueName, dashboardUrl }: EnquiryNobodyIsToldOfData): ReactElement {
  return (
    <Layout label="New Enquiry" preview={`${venueName} has an enquiry nobody there is emailed about`}>
      <Heading style={h2Style()}>{`An enquiry is waiting at ${venueName}`}</Heading>
      <Text style={paragraphStyle}>
        {`Nobody at ${venueName} has an account that is emailed about new enquiries, so this came to you instead. The guest has been told that their enquiry was sent to the events team.`}
      </Text>
      <Text style={paragraphStyle}>
        Their details are kept with the enquiry and left out of this email, because this address is not the venue’s own.
      </Text>
      <Text style={paragraphStyle}>
        {`To have it answered, give someone at ${venueName} a sales, manager or hallkeeper account. New enquiries are then emailed to them.`}
      </Text>
      <Section style={{ marginTop: 20 }}>
        <Button href={dashboardUrl} style={buttonStyle}>
          Open Venviewer
        </Button>
      </Section>
    </Layout>
  );
}

export async function enquiryNobodyIsToldOf(
  data: EnquiryNobodyIsToldOfData,
): Promise<{ subject: string; html: string }> {
  const html = await render(<EnquiryNobodyIsToldOfEmail {...data} />);
  return { subject: `An enquiry is waiting at ${data.venueName}, and nobody there is emailed about it`, html };
}

// ---------------------------------------------------------------------------
// enquiryAcknowledgement — sent to the ORGANISER, the moment they enquire
//
// Until this template existed, a guest who sent an enquiry through the public
// site got a 201 and silence: the only mail raised went to the venue's
// hallkeepers. This is the venue's own reply, in the venue's voice — the
// wordmark, the sign-off and the From address are the venue's, not the
// platform's (EMAIL_FROM carries the venue's name; EMAIL_REPLY_TO carries the
// monitored inbox the organiser's reply should land in).
//
// Deliberately no unsubscribe link: this is a one-off transactional reply to
// a message the organiser has just sent, not marketing they can be enrolled in.
// ---------------------------------------------------------------------------

/** An en-GB long date: "Friday 2 October 2026". The input is the stored
 *  calendar date (YYYY-MM-DD) with no time zone, so it is read and formatted
 *  in UTC — a British organiser must never be shown the day before the date
 *  they typed. An unparseable value passes through verbatim rather than
 *  rendering as "Invalid Date". */
export function formatEnGbDate(isoDate: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(isoDate)) return isoDate;
  const parsed = new Date(`${isoDate}T00:00:00.000Z`);
  if (Number.isNaN(parsed.getTime())) return isoDate;
  return new Intl.DateTimeFormat("en-GB", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(parsed);
}

/** The venue's own letterhead. Same tested primitives as `Layout`, but the
 *  venue's name leads and the footer is the venue's sign-off — a client
 *  reading this should see their venue writing to them. */
export function VenueLayout({
  venueName,
  label,
  preview,
  children,
}: {
  readonly venueName: string;
  readonly label: string;
  readonly preview: string;
  readonly children: ReactNode;
}): ReactElement {
  return (
    <Html lang="en-GB">
      <Head />
      <Preview>{preview}</Preview>
      <Body style={bodyStyle}>
        <Container style={cardStyle}>
          <Section style={headerBarStyle}>
            <Text style={brandWordmarkStyle}>{venueName}</Text>
            <Text style={brandCaptionStyle}>{label}</Text>
          </Section>
          <Section style={mainSectionStyle}>{children}</Section>
          {/* One string, so the sentence is one text node in the HTML. */}
          <Section style={footerStyle}>{`Sent by the events team at ${venueName}.`}</Section>
        </Container>
      </Body>
    </Html>
  );
}

export interface EnquiryAcknowledgementData {
  readonly venueName: string;
  /** The room the guest chose; null when they named none, so the reply never
   *  tells them they asked for the room the enquiry is filed under. */
  readonly roomName: string | null;
  /** The organiser's own name, as they gave it, or null when they gave none.
   *  Greeted by only when it reads as a name (greetingFor). */
  readonly organiserName: string | null;
  readonly eventType: string | null;
  /** Stored calendar date, YYYY-MM-DD. */
  readonly eventDate: string | null;
  readonly guestCount: number | null;
  /** The monitored address a reply reaches. Rendered as well as set as the
   *  Reply-To header, so the organiser can see where their reply goes. */
  readonly replyToEmail: string | null;
}

function greetingFor(name: string | null): string {
  return name !== null && readsAsAName(name) ? `Dear ${name},` : "Hello,";
}

export function EnquiryAcknowledgementEmail(props: EnquiryAcknowledgementData): ReactElement {
  const formattedDate = props.eventDate === null ? null : formatEnGbDate(props.eventDate);
  const replyTo = props.replyToEmail;
  // An address alone is enough to send an enquiry. A guest who gave none of
  // these four told us nothing to read back, and has nothing above to correct.
  const told = [props.roomName, props.eventType, formattedDate, props.guestCount]
    .some((fact) => fact !== null && fact !== "");
  return (
    <VenueLayout
      venueName={props.venueName}
      label="Your enquiry"
      preview={`${props.venueName} has your enquiry`}
    >
      <Heading style={h2Style()}>Thank you — we have your enquiry</Heading>
      <Text style={paragraphStyle}>{greetingFor(props.organiserName)}</Text>
      <Text style={paragraphStyle}>
        Thank you for thinking of {props.venueName}. Your enquiry
        {props.roomName === null ? null : <>{" about "}<strong>{props.roomName}</strong></>}
        {/* No reply time is promised: the venue has not said what it keeps to
            (questionnaire Q28, roadmap A6), and the email speaks for it. */}
        {" is with our events team, and one of us will come back to you personally."}
      </Text>
      {told ? (
        <>
          <Text style={paragraphStyle}>Here is what you told us:</Text>
          <Section>
            <table cellPadding={0} cellSpacing={0} style={metaTableStyle}>
              <tbody>
                <MetaRow label="Room" value={props.roomName} />
                <MetaRow label="Occasion" value={props.eventType} />
                <MetaRow label="Date" value={formattedDate} />
                <MetaRow
                  label="Guests"
                  value={props.guestCount === null ? null : String(props.guestCount)}
                />
              </tbody>
            </table>
          </Section>
        </>
      ) : null}
      <Text style={paragraphStyle}>
        {told
          ? "If anything above is wrong, or you would like to add to it, simply reply to this message"
          : "If you would like to add to it, simply reply to this message"}
        {replyTo !== null && replyTo !== "" ? (
          <>
            {" — it reaches us at "}
            <Link href={`mailto:${replyTo}`} style={linkStyle}>{replyTo}</Link>
          </>
        ) : null}
        .
      </Text>
      <Text style={paragraphStyle}>
        Nothing is held or confirmed yet; we will talk you through dates, rooms
        and costs before anything is agreed.
      </Text>
      <Text style={{ ...paragraphStyle, marginTop: 20 }}>
        With best wishes,
        <br />
        The events team, {props.venueName}
      </Text>
    </VenueLayout>
  );
}

export async function enquiryAcknowledgement(
  data: EnquiryAcknowledgementData,
): Promise<{ subject: string; html: string }> {
  const subject = `We have your enquiry — ${data.venueName}`;
  const html = await render(<EnquiryAcknowledgementEmail {...data} />);
  return { subject, html };
}

// ---------------------------------------------------------------------------
// enquiryApproved — sent to planner/guest
//
// Plain and factual: no praise and no exclamation marks. The date is said as
// a person says it ("Friday 14 May 2027"), never as the stored ISO date.
// ---------------------------------------------------------------------------

/** A stored calendar date (YYYY-MM-DD, no time zone) in the house long form:
 *  "Friday 14 May 2027", with no comma (formatEnGbDate keeps Intl's comma for
 *  the acknowledgement). Read as a calendar date, so no zone can move it to
 *  the day before. Null for anything that is not a real calendar date: the
 *  approval email is rendered after the decision has committed, so a bad date
 *  is left out rather than failing the request or printing nonsense. */
export function formatCalendarDay(isoDate: string | null): string | null {
  if (isoDate === null) return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/u.exec(isoDate);
  if (match === null) return null;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  // Date.UTC rolls an impossible day over (31 April becomes 1 May) and
  // reads years below 100 as 19xx; either way the parts no longer match.
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) {
    return null;
  }
  return `${rotaWeekdayName(isoDate)} ${rotaDayMonthYear(isoDate)}`;
}

/** "the Grand Hall": a room's name with its article, unless it has one. */
function theRoom(roomName: string): string {
  return /^the\s/iu.test(roomName) ? roomName : `the ${roomName}`;
}

/** "for the Saloon" when the guest chose the room, else "at Trades Hall". */
function enquiryPlace(data: { readonly roomName: string | null; readonly venueName: string }): string {
  return data.roomName === null ? `at ${data.venueName}` : `for ${theRoom(data.roomName)}`;
}

export interface EnquiryApprovedData {
  readonly venueName: string;
  /** The room the guest chose; null when they named none. */
  readonly roomName: string | null;
  /** Stored calendar date, YYYY-MM-DD. */
  readonly eventDate: string | null;
  readonly configUrl: string | null;
}

/** "Thank you for your enquiry for the Grand Hall at Trades Hall Glasgow on
 *  Friday 14 May 2027. We have reviewed it and would like to take it further
 *  with you." The room only when the guest chose one, the date only when
 *  there is a real one. */
function approvalSentence(data: EnquiryApprovedData): string {
  const place = data.roomName === null
    ? `at ${data.venueName}`
    : `for ${theRoom(data.roomName)} at ${data.venueName}`;
  const day = formatCalendarDay(data.eventDate);
  return `Thank you for your enquiry ${place}${day === null ? "" : ` on ${day}`}. We have reviewed it and would like to take it further with you.`;
}

/** The venue saying yes to an enquiry checks no availability and holds no
 *  date: only the Diary holds or confirms one. So this email never says
 *  "approved", which a guest reads as booked, nor anything that reads as a
 *  promise of the room on the day, and it says plainly that it books nothing —
 *  a sentence true whether the Diary holds nothing, a provisional hold or a
 *  confirmed booking made for this enquiry. */
export function EnquiryApprovedEmail(props: EnquiryApprovedData): ReactElement {
  return (
    <VenueLayout
      venueName={props.venueName}
      label="Your enquiry"
      preview={`We have reviewed your enquiry ${enquiryPlace(props)}`}
    >
      <Heading style={h2Style()}>Your enquiry</Heading>
      {/* The sentence as a single string, so the HTML carries it as one text
          node rather than fragments separated by React's comment markers. */}
      <Text style={paragraphStyle}>{approvalSentence(props)}</Text>
      <Text style={paragraphStyle}>
        This email does not book or hold a date. A date is booked only when we confirm it to you in writing.
      </Text>
      <Text style={paragraphStyle}>
        The events team will be in touch shortly to talk through dates, numbers and what happens next.
      </Text>
      {props.configUrl !== null && (
        <Section style={{ marginTop: 16 }}>
          <Button href={props.configUrl} style={buttonStyle}>
            View Your Layout
          </Button>
        </Section>
      )}
    </VenueLayout>
  );
}

export async function enquiryApproved(
  data: EnquiryApprovedData,
): Promise<{ subject: string; html: string }> {
  const subject = `Your enquiry ${enquiryPlace(data)}: next steps`;
  const html = await render(<EnquiryApprovedEmail {...data} />);
  return { subject, html };
}

// ---------------------------------------------------------------------------
// enquiryRejected — sent to planner/guest
// ---------------------------------------------------------------------------

export interface EnquiryRejectedData {
  readonly venueName: string;
  /** The room the guest chose; null when they named none. */
  readonly roomName: string | null;
  readonly eventDate: string | null;
  readonly note: string | null;
}

export function EnquiryRejectedEmail(props: EnquiryRejectedData): ReactElement {
  // Said as a person says it, like the approval; a value that is not a real
  // calendar date is left out rather than printed raw.
  const day = formatCalendarDay(props.eventDate);
  return (
    <VenueLayout
      venueName={props.venueName}
      label="Your enquiry"
      preview={`Update on your enquiry ${enquiryPlace(props)}`}
    >
      <Heading style={h2Style()}>About your enquiry</Heading>
      <Text style={paragraphStyle}>
        Thank you for your interest in{" "}
        {props.roomName === null ? null : <><strong>{props.roomName}</strong> at </>}
        <strong>{props.venueName}</strong>
        {day !== null ? (
          <>
            {" "}on <strong>{day}</strong>
          </>
        ) : null}
        . We are not able to take this booking as requested.
      </Text>
      {props.note !== null && props.note !== "" &&
        noteCallout("critical", "Note from the events team", props.note)}
      <Text style={paragraphStyle}>
        If another date or another of our rooms would suit, reply to this message
        and the events team will look at the alternatives with you.
      </Text>
    </VenueLayout>
  );
}

export async function enquiryRejected(
  data: EnquiryRejectedData,
): Promise<{ subject: string; html: string }> {
  const subject = `Update on your enquiry ${enquiryPlace(data)}`;
  const html = await render(<EnquiryRejectedEmail {...data} />);
  return { subject, html };
}

// ---------------------------------------------------------------------------
// Configuration review lifecycle templates
//
// Shared shape. Every review email references the event + venue + space
// at-a-glance and a snapshot version so the planner knows which revision
// the action applied to.
// ---------------------------------------------------------------------------

interface ConfigReviewCommon {
  readonly eventName: string;
  readonly venueName: string;
  readonly spaceName: string;
  readonly snapshotVersion: number;
}

function EventMetaTable({
  data,
  extra,
}: {
  readonly data: ConfigReviewCommon;
  readonly extra?: readonly { label: string; value: string | null }[];
}): ReactElement {
  return (
    <Section>
      <table cellPadding={0} cellSpacing={0} style={metaTableStyle}>
        <tbody>
          <MetaRow label="Event" value={data.eventName} />
          <MetaRow label="Venue" value={data.venueName} />
          <MetaRow label="Space" value={data.spaceName} />
          <MetaRow label="Version" value={`v${String(data.snapshotVersion)}`} />
          {extra?.map((row) => (
            <MetaRow key={row.label} label={row.label} value={row.value} />
          ))}
        </tbody>
      </table>
    </Section>
  );
}

// --- configSubmitted ---

export interface ConfigSubmittedData extends ConfigReviewCommon {
  readonly submittedByName: string;
  readonly reviewUrl: string;
}

export function ConfigSubmittedEmail(props: ConfigSubmittedData): ReactElement {
  return (
    <Layout
      label="Review Required"
      preview={`${props.submittedByName} submitted a layout for approval`}
    >
      <Heading style={h2Style()}>Layout Awaiting Review</Heading>
      <Text style={paragraphStyle}>
        <strong>{props.submittedByName}</strong> has submitted a layout for approval.
      </Text>
      <EventMetaTable data={props} />
      <Section style={{ marginTop: 20 }}>
        <Button href={props.reviewUrl} style={buttonStyle}>
          Open Review
        </Button>
      </Section>
      <Text style={{ fontSize: 13, color: HOUSE.forest, marginTop: 24 }}>
        Approving locks this version of the layout and tells the hallkeeper.
      </Text>
    </Layout>
  );
}

export async function configSubmitted(
  data: ConfigSubmittedData,
): Promise<{ subject: string; html: string }> {
  const subject = `Layout submitted for approval — ${data.eventName}`;
  const html = await render(<ConfigSubmittedEmail {...data} />);
  return { subject, html };
}

// --- configApproved ---

export interface ConfigApprovedData extends ConfigReviewCommon {
  readonly approvedByName: string;
  readonly approvedAt: string;
  readonly hallkeeperUrl: string;
  readonly editorUrl: string;
  readonly note: string | null;
}

export function ConfigApprovedEmail(props: ConfigApprovedData): ReactElement {
  return (
    <Layout
      label="Approved"
      preview={`Your layout for ${props.eventName} has been approved`}
    >
      <Heading style={h2Style()}>Layout Approved</Heading>
      <Text style={paragraphStyle}>
        <strong>{props.approvedByName}</strong> has approved your layout for{" "}
        <strong>{props.eventName}</strong>.
      </Text>
      <EventMetaTable
        data={props}
        extra={[{ label: "Approved", value: props.approvedAt }]}
      />
      {props.note !== null && props.note !== "" &&
        noteCallout("success", "Approver note", props.note)}
      <Text style={paragraphStyle}>
        The hallkeeper now sees this layout as the source of truth. Any edits
        you make after this point will require a new submission to propagate.
      </Text>
      <Section style={{ marginTop: 20 }}>
        <Button href={props.hallkeeperUrl} style={buttonStyle}>
          View Hallkeeper Sheet
        </Button>
        <Link href={props.editorUrl} style={buttonSecondaryStyle}>
          Open Layout
        </Link>
      </Section>
    </Layout>
  );
}

export async function configApproved(
  data: ConfigApprovedData,
): Promise<{ subject: string; html: string }> {
  const subject = `Layout approved — ${data.eventName}`;
  const html = await render(<ConfigApprovedEmail {...data} />);
  return { subject, html };
}

// --- configRejected ---

export interface ConfigRejectedData extends ConfigReviewCommon {
  readonly rejectedByName: string;
  readonly editorUrl: string;
  readonly note: string;
}

export function ConfigRejectedEmail(props: ConfigRejectedData): ReactElement {
  return (
    <Layout
      label="Action Required"
      preview={`Your layout for ${props.eventName} needs attention`}
    >
      <Heading style={h2Style()}>Layout Rejected</Heading>
      <Text style={paragraphStyle}>
        <strong>{props.rejectedByName}</strong> has reviewed your layout for{" "}
        <strong>{props.eventName}</strong> and was unable to approve it in its current form.
      </Text>
      <EventMetaTable data={props} />
      {noteCallout("critical", "Reason from the events team", props.note)}
      <Text style={paragraphStyle}>
        You can revise the layout and submit again, or contact the events team to discuss alternatives.
      </Text>
      <Section style={{ marginTop: 20 }}>
        <Button href={props.editorUrl} style={buttonStyle}>
          Open Layout
        </Button>
      </Section>
    </Layout>
  );
}

export async function configRejected(
  data: ConfigRejectedData,
): Promise<{ subject: string; html: string }> {
  const subject = `Layout needs attention — ${data.eventName}`;
  const html = await render(<ConfigRejectedEmail {...data} />);
  return { subject, html };
}

// --- configChangesRequested ---

export interface ConfigChangesRequestedData extends ConfigReviewCommon {
  readonly requestedByName: string;
  readonly editorUrl: string;
  readonly note: string;
}

export function ConfigChangesRequestedEmail(props: ConfigChangesRequestedData): ReactElement {
  return (
    <Layout
      label="Revisions Requested"
      preview={`Changes requested on your layout for ${props.eventName}`}
    >
      <Heading style={h2Style()}>Revisions Requested</Heading>
      <Text style={paragraphStyle}>
        <strong>{props.requestedByName}</strong> has reviewed your layout for{" "}
        <strong>{props.eventName}</strong> and asked for some revisions before approval.
      </Text>
      <EventMetaTable data={props} />
      {noteCallout("warning", "Requested changes", props.note)}
      <Text style={paragraphStyle}>
        Open the layout in the planner, make your revisions, and resubmit for approval.
        Your planner-authored instructions, contact details, and accessibility notes carry through.
      </Text>
      <Section style={{ marginTop: 20 }}>
        <Button href={props.editorUrl} style={buttonStyle}>
          Revise Layout
        </Button>
      </Section>
    </Layout>
  );
}

export async function configChangesRequested(
  data: ConfigChangesRequestedData,
): Promise<{ subject: string; html: string }> {
  const subject = `Changes requested on your layout — ${data.eventName}`;
  const html = await render(<ConfigChangesRequestedEmail {...data} />);
  return { subject, html };
}

// --- hallkeeperNotified ---

export interface HallkeeperNotifiedData extends ConfigReviewCommon {
  /** The day the Diary holds the room for the event, in the venue's words
   *  ("Monday 15 June 2026"); null when no booking holds it. Never a day
   *  that was only asked for. */
  readonly bookedDay: string | null;
  readonly hallkeeperUrl: string;
}

export function HallkeeperNotifiedEmail(props: HallkeeperNotifiedData): ReactElement {
  return (
    <Layout
      label="New Event"
      preview={`New event approved for ${props.venueName} — ${props.eventName}`}
    >
      <Heading style={h2Style()}>New Event Approved</Heading>
      <Text style={paragraphStyle}>A new event layout has been approved and is ready for you.</Text>
      <EventMetaTable
        data={props}
        extra={[{ label: "Date", value: props.bookedDay ?? "Not in the Diary" }]}
      />
      <Text style={{ ...paragraphStyle, marginTop: 16 }}>
        Your sheet includes the furniture manifest, technical requirements,
        accessibility callouts, dietary summary, and door schedule — everything
        you need to prep and run the event.
      </Text>
      <Section style={{ marginTop: 20 }}>
        <Button href={props.hallkeeperUrl} style={buttonStyle}>
          Open Hallkeeper Sheet
        </Button>
      </Section>
      <Hr style={ruleStyle} />
    </Layout>
  );
}

export async function hallkeeperNotified(
  data: HallkeeperNotifiedData,
): Promise<{ subject: string; html: string }> {
  const subject = `Event approved for ${data.venueName} — ${data.eventName}`;
  const html = await render(<HallkeeperNotifiedEmail {...data} />);
  return { subject, html };
}

// ---------------------------------------------------------------------------
// holdDecisionReminder — sent to the member of staff who owns a provisional
// booking, 7, 3 and 1 days before its decision date (Diary hold hygiene,
// T-527; wording and House styling T-619). Never sent to the client.
//
// Blake's hold words only: "Provisional", "1st option", "2nd option",
// "Joint 1st", "Confirmed". The internal vocabulary (pencil, ink, prospect,
// ladder position, "hold decision", "Joint hold") never reaches a person.
// Plain and factual: no praise, no exclamation marks. It says what the owner
// can do and what has NOT happened — nothing in the Diary changed and the
// client was not emailed — because an email that implies an action was
// taken on someone's behalf is worse than no email.
//
// Styled in the House workspace register (WORKSPACE_COLOURS, the values the
// web declares as --house-*): an ivory sheet, ink text, an amber status chip
// ("pending elsewhere"), a forest button with its own light ink, and a serif
// heading with a Georgia fallback for mail clients (design system §5.3).
// ---------------------------------------------------------------------------

export interface HoldDecisionReminderData {
  readonly holdTitle: string;
  readonly spaceName: string;
  /** The hold owner's display name; null or empty renders without a salutation. */
  readonly ownerName: string | null;
  /** The date the provisional booking holds, e.g. "Saturday 14 November 2026". */
  readonly holdDate: string;
  /** The decision date, e.g. "Friday 2 October 2026". */
  readonly decisionDate: string;
  /** Whole venue-local days from the day this is sent to the decision date:
   *  0 is today, 1 tomorrow. Worded from the calendar, not the schedule
   *  stage, because a daily run can deliver a T-1 reminder on the day. */
  readonly daysUntilDecision: number;
  readonly rank: number | null;
  readonly jointFlag: boolean;
  readonly diaryUrl: string;
}

function ordinalRank(rank: number): string {
  const suffix =
    rank % 100 >= 11 && rank % 100 <= 13
      ? "th"
      : rank % 10 === 1
        ? "st"
        : rank % 10 === 2
          ? "nd"
          : rank % 10 === 3
            ? "rd"
            : "th";
  return `${String(rank)}${suffix}`;
}

/** The hold's standing in Blake's words: "Provisional · 1st option",
 *  "Provisional · Joint 1st", or plain "Provisional" when no option is set. */
export function provisionalStatus(rank: number | null, jointFlag: boolean): string {
  if (rank === null) return "Provisional";
  if (rank === 1 && jointFlag) return "Provisional · Joint 1st";
  return `Provisional · ${ordinalRank(rank)} option`;
}

/** "today", "tomorrow" or "in 7 days". */
export function decisionWhen(daysUntilDecision: number): string {
  if (daysUntilDecision <= 0) return "today";
  if (daysUntilDecision === 1) return "tomorrow";
  return `in ${String(daysUntilDecision)} days`;
}

const houseBodyStyle: CSSProperties = {
  margin: 0,
  padding: "24px 12px",
  background: HOUSE["ground-plane"],
  fontFamily: WORKSPACE_FONTS.sans,
};

const houseSheetStyle: CSSProperties = {
  maxWidth: 560,
  width: "100%",
  margin: "0 auto",
  background: HOUSE.sheet,
  border: `1px solid ${HOUSE.rule}`,
  borderRadius: 10,
  overflow: "hidden",
};

const houseBandStyle: CSSProperties = {
  background: HOUSE.overlay,
  borderBottom: `1px solid ${HOUSE.rule}`,
  padding: "16px 24px",
};

const houseWordmarkStyle: CSSProperties = {
  margin: 0,
  display: "inline",
  fontFamily: WORKSPACE_FONTS.serif,
  fontSize: 18,
  letterSpacing: "0.08em",
  color: HOUSE["ink-1"],
};

const houseCaptionStyle: CSSProperties = {
  margin: "0 0 0 12px",
  display: "inline",
  fontSize: 13,
  color: HOUSE["ink-3"],
};

const houseHeadingStyle: CSSProperties = {
  margin: "0 0 12px",
  fontFamily: WORKSPACE_FONTS.serif,
  fontSize: 24,
  fontWeight: 500,
  lineHeight: 1.25,
  color: HOUSE["ink-1"],
};

const houseTextStyle: CSSProperties = {
  margin: "0 0 12px",
  fontSize: 14,
  lineHeight: 1.55,
  color: HOUSE["ink-2"],
};

const houseFactLabelStyle: CSSProperties = {
  padding: "6px 12px 6px 0",
  width: 120,
  verticalAlign: "top",
  fontSize: 13,
  color: HOUSE["ink-3"],
};

const houseFactValueStyle: CSSProperties = {
  padding: "6px 0",
  fontSize: 14,
  color: HOUSE["ink-1"],
};

const houseChipStyle: CSSProperties = {
  display: "inline-block",
  padding: "2px 8px",
  borderRadius: 999,
  background: HOUSE["amber-wash"],
  color: HOUSE["amber-chip"],
  fontSize: 13,
};

const houseButtonStyle: CSSProperties = {
  padding: "12px 20px",
  background: HOUSE.forest,
  color: HOUSE["forest-ink-1"],
  textDecoration: "none",
  borderRadius: 8,
  fontSize: 14,
  fontWeight: 600,
};

const houseFooterStyle: CSSProperties = {
  padding: "14px 24px",
  borderTop: `1px solid ${HOUSE.rule}`,
  fontSize: 12,
  lineHeight: 1.5,
  color: HOUSE["ink-3"],
};

/** One row of the facts table: a bare <tr>. react-email's <Row> renders a
 *  whole <table>, and a table inside a <tbody> is invalid HTML that a
 *  browser repairs by closing the surrounding tables early — which pushed
 *  the closing text and button out of the sheet's padding and the footer out
 *  of the sheet. */
function HouseFact({ label, children }: { readonly label: string; readonly children: ReactNode }): ReactElement {
  return (
    <tr>
      <td style={houseFactLabelStyle}>{label}</td>
      <td style={houseFactValueStyle}>{children}</td>
    </tr>
  );
}

export function HoldDecisionReminderEmail(props: HoldDecisionReminderData): ReactElement {
  const when = decisionWhen(props.daysUntilDecision);
  const name = props.ownerName?.trim() ?? "";
  return (
    <Html lang="en-GB">
      <Head />
      <Preview>{`${props.holdTitle}, ${props.spaceName}: decision date ${when}.`}</Preview>
      <Body style={houseBodyStyle}>
        <Container style={houseSheetStyle}>
          <Section style={houseBandStyle}>
            <Text style={houseWordmarkStyle}>VENVIEWER</Text>
            <Text style={houseCaptionStyle}>The Diary</Text>
          </Section>
          <Section style={{ padding: "24px 24px 8px" }}>
            {/* Whole sentences as single strings, so the HTML carries each
                one as a single text node rather than fragments separated by
                React's comment markers. */}
            {name === "" ? null : <Text style={houseTextStyle}>{`Hi ${name},`}</Text>}
            <Heading style={houseHeadingStyle}>{`Decision date ${when}`}</Heading>
            <Text style={houseTextStyle}>
              {`A provisional booking you own reaches its decision date ${when}.`}
            </Text>
            <table cellPadding={0} cellSpacing={0} style={{ width: "100%", margin: "8px 0 16px" }}>
              <tbody>
                <HouseFact label="Booking">{props.holdTitle}</HouseFact>
                <HouseFact label="Room">{props.spaceName}</HouseFact>
                <HouseFact label="Date">{props.holdDate}</HouseFact>
                <HouseFact label="Status">
                  <span style={houseChipStyle}>{provisionalStatus(props.rank, props.jointFlag)}</span>
                </HouseFact>
                <HouseFact label="Decision date">{props.decisionDate}</HouseFact>
              </tbody>
            </table>
            <Text style={houseTextStyle}>
              Confirm it, release it, or agree a new decision date with the client.
              Nothing in the Diary has changed, and the client has not been emailed.
            </Text>
            <Section style={{ margin: "20px 0 16px" }}>
              <Button href={props.diaryUrl} style={houseButtonStyle}>
                Open the Diary
              </Button>
            </Section>
          </Section>
          <Section style={houseFooterStyle}>
            You receive this because you own this provisional booking in the Diary.
            Reminders go 7, 3 and 1 days before a decision date.
          </Section>
        </Container>
      </Body>
    </Html>
  );
}

export async function holdDecisionReminder(
  data: HoldDecisionReminderData,
): Promise<{ subject: string; html: string }> {
  const subject = `Decision date ${decisionWhen(data.daysUntilDecision)} — ${data.holdTitle}, ${data.spaceName}`;
  const html = await render(<HoldDecisionReminderEmail {...data} />);
  return { subject, html };
}

// ---------------------------------------------------------------------------
// requestEscalation — sent to the venue administrator when a request marked
// "now" has been sitting unanswered for longer than the venue's own window
// (Ship Friday slice 10). The window is read from venue_settings, never from
// a constant, so this email follows whatever the venue has decided.
//
// Claim-safe copy: it reports what was asked and how long it has waited. It
// asserts nothing about safety, staffing or what anyone ought to do next.
// ---------------------------------------------------------------------------

export interface RequestEscalationData {
  /** The administrator's display name; null renders without a salutation. */
  readonly adminName: string | null;
  readonly kindLabel: string;
  readonly quantity: number | null;
  readonly roomName: string;
  readonly requestedByName: string;
  readonly detail: string | null;
  readonly waitingMinutes: number;
  readonly dayBoardUrl: string;
  /** Why it is still waiting (goal 19 S7): nobody took it, or it was handed
   *  to a relief who has not taken it. Absent means unowned. */
  readonly reason?: "unowned" | "handover";
  readonly handoverToName?: string | null;
}

export function RequestEscalationEmail(props: RequestEscalationData): ReactElement {
  const minuteWord = props.waitingMinutes === 1 ? "minute" : "minutes";
  const asked = props.quantity === null
    ? props.kindLabel
    : `${props.kindLabel} × ${String(props.quantity)}`;
  const why = props.reason === "handover"
    ? `It was handed to ${props.handoverToName ?? "a colleague"}, who has not taken it yet.`
    : "Nobody has picked this up yet.";
  return (
    <Layout
      label="Still waiting"
      preview={`${asked} in ${props.roomName} — waiting ${String(props.waitingMinutes)} ${minuteWord}`}
    >
      <Heading style={h2Style()}>A request is still waiting</Heading>
      {props.adminName !== null && props.adminName !== "" && (
        <Text style={{ ...paragraphStyle, margin: "0 0 8px" }}>
          Hi {props.adminName},
        </Text>
      )}
      <Text style={paragraphStyle}>
        {why}
      </Text>
      <Section>
        <table cellPadding={0} cellSpacing={0} style={metaTableStyle}>
          <tbody>
            <MetaRow label="Asked for" value={asked} />
            <MetaRow label="Room" value={props.roomName} />
            <MetaRow label="Asked by" value={props.requestedByName} />
            <MetaRow label="Waiting" value={`${String(props.waitingMinutes)} ${minuteWord}`} />
            <MetaRow label="Note" value={props.detail} />
          </tbody>
        </table>
      </Section>
      <Section style={{ marginTop: 20 }}>
        <Button href={props.dayBoardUrl} style={buttonStyle}>
          Open the Day Board
        </Button>
      </Section>
      <Hr style={ruleStyle} />
    </Layout>
  );
}

export async function requestEscalation(
  data: RequestEscalationData,
): Promise<{ subject: string; html: string }> {
  const asked = data.quantity === null
    ? data.kindLabel
    : `${data.kindLabel} × ${String(data.quantity)}`;
  const subject = `Still waiting — ${asked} in ${data.roomName}`;
  const html = await render(<RequestEscalationEmail {...data} />);
  return { subject, html };
}

// ---------------------------------------------------------------------------
// venueTeamInvitation — a venue administrator gave this address access to the
// venue (the Team tab, Plan 19 L1). Read by someone who has no account yet, so
// it says who invited them, what the access opens, the one rule that makes it
// work (sign up with exactly this address) and that ignoring it changes
// nothing. Client letterhead, 7:1 throughout.
// ---------------------------------------------------------------------------

export interface VenueTeamInvitationData {
  readonly venueName: string;
  /** The administrator's name; null reads as the venue's team. */
  readonly inviterName: string | null;
  readonly email: string;
  readonly roleLabel: string;
  readonly roleSummary: string;
  /** The venue-local day the grant lapses, e.g. "Tuesday 24 November 2026". */
  readonly openUntil: string;
  readonly signUpUrl: string;
}

export function VenueTeamInvitationEmail(props: VenueTeamInvitationData): ReactElement {
  const inviter = props.inviterName ?? `The team at ${props.venueName}`;
  return (
    <Layout label="Team invitation" preview={`${inviter} gave you ${props.roleLabel} access to ${props.venueName}`}>
      <Heading style={h2Style()}>Your access to {props.venueName}</Heading>
      <Text style={paragraphStyle}>
        {inviter} has given you {props.roleLabel} access to {props.venueName} on Venviewer.
      </Text>
      <table cellPadding={0} cellSpacing={0} style={metaTableStyle}>
        <tbody>
          <MetaRow label="Access" value={`${props.roleLabel}: ${props.roleSummary}`} />
          <MetaRow label="Sign up as" value={props.email} />
          <MetaRow label="Open until" value={props.openUntil} />
        </tbody>
      </table>
      <Text style={paragraphStyle}>
        Create your account with exactly this email address, then confirm it from the
        message that follows. Your access connects the moment you sign in.
      </Text>
      <Section style={{ marginTop: 20 }}>
        <Button href={props.signUpUrl} style={buttonStyle}>
          Create your account
        </Button>
      </Section>
      <Text style={{ ...paragraphStyle, marginTop: 20 }}>
        Not expecting this? You can ignore it: nothing happens unless someone signs up
        with this address.
      </Text>
      <Hr style={ruleStyle} />
    </Layout>
  );
}

export async function venueTeamInvitation(
  data: VenueTeamInvitationData,
): Promise<{ subject: string; html: string }> {
  const subject = `Your access to ${data.venueName} on Venviewer`;
  const html = await render(<VenueTeamInvitationEmail {...data} />);
  return { subject, html };
}

// ---------------------------------------------------------------------------
// bankDetailsChanged: sent to every administrator and manager of a venue when
// the account its clients pay into was given, changed or taken away (T-NNN),
// whoever did it among them: for the person whose sign-in was used it may be
// the only sign of it. It says who, when and where to look. The account is
// never in it, and the email says so, so that one with an account in it can be
// told for what it is.
// ---------------------------------------------------------------------------

export interface BankDetailsChangedData {
  readonly venueName: string;
  readonly became: "given" | "changed" | "taken away";
  /** Whose sign-in it was done with; a null name leaves the address. */
  readonly byName: string | null;
  readonly byEmail: string;
  /** By the venue's own clock, e.g. "14:05 on Tuesday 27 October 2026". */
  readonly when: string;
  /** Whether it was done with the reader's own sign-in. */
  readonly ownSignIn: boolean;
  readonly settingsUrl: string;
}

export function BankDetailsChangedEmail(props: BankDetailsChangedData): ReactElement {
  const who = props.byName ?? props.byEmail;
  return (
    <Html lang="en-GB">
      <Head />
      <Preview>{`${props.became === "taken away" ? "Taken away" : props.became === "given" ? "Given" : "Changed"} by ${who} at ${props.when}.`}</Preview>
      <Body style={houseBodyStyle}>
        <Container style={houseSheetStyle}>
          <Section style={houseBandStyle}>
            <Text style={houseWordmarkStyle}>VENVIEWER</Text>
            <Text style={houseCaptionStyle}>Venue settings</Text>
          </Section>
          <Section style={{ padding: "24px 24px 8px" }}>
            <Heading style={houseHeadingStyle}>{`The bank details for clients were ${props.became}`}</Heading>
            <table cellPadding={0} cellSpacing={0} style={{ width: "100%", margin: "8px 0 16px" }}>
              <tbody>
                <HouseFact label="Venue">{props.venueName}</HouseFact>
                <HouseFact label="By">{props.byName === null ? props.byEmail : `${props.byName}, ${props.byEmail}`}</HouseFact>
                <HouseFact label="When">{props.when}</HouseFact>
              </tbody>
            </table>
            <Text style={houseTextStyle}>
              {props.became === "taken away"
                ? "Clients read no bank details now. Open Venue settings and see that this is right."
                : `Clients read ${props.became === "given" ? "the account" : "the new account"} from now on. Open Venue settings and compare the account with a bank statement.`}
            </Text>
            <Text style={houseTextStyle}>
              {props.ownSignIn
                ? "This was done with your sign-in. If it was not you, somebody else is using it: tell another administrator of the venue now."
                : `If this surprises you, ring ${who} on a number you already know.`}
            </Text>
            <Section style={{ margin: "20px 0 16px" }}>
              <Button href={props.settingsUrl} style={houseButtonStyle}>
                Open Venue settings
              </Button>
            </Section>
          </Section>
          <Section style={houseFooterStyle}>
            {`You receive this because you are an administrator or a manager of ${props.venueName}. An email about the bank details never has the account in it.`}
          </Section>
        </Container>
      </Body>
    </Html>
  );
}

export async function bankDetailsChanged(data: BankDetailsChangedData): Promise<{ subject: string; html: string }> {
  const subject = `${data.venueName}: the bank details for clients were ${data.became}`;
  const html = await render(<BankDetailsChangedEmail {...data} />);
  return { subject, html };
}
