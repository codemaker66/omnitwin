import type { ReactElement } from "react";
import { Button, Link, Section, Text } from "@react-email/components";
import { render } from "@react-email/render";
import { PROPOSAL_LETTER_BUTTON, greetedAs, type ProposalLetterText } from "@omnitwin/types";
import { VenueLayout, buttonStyle, formatCalendarDay, linkStyle, paragraphStyle } from "./email-templates.js";
import { Paragraphs, paragraphsOf, previewOf } from "./enquiry-reply-email.js";

// ---------------------------------------------------------------------------
// The letter a proposal goes to its client in, on the venue's letterhead. What
// it says of the proposal comes from the version it speaks of, and a fact that
// version does not hold is left out. It names no price.
//
// The desk is shown the same letter before it goes (GET /proposals/:id/emails):
// both are made from `proposalLetter`, and the link is in neither.
// ---------------------------------------------------------------------------

export interface ProposalLetterFacts {
  readonly venueName: string;
  /** The client's name as the proposal is addressed; null when they gave none. */
  readonly clientName: string | null;
  readonly title: string;
  /** The team's own message to the client, in the version. */
  readonly message: string | null;
  /** The stored calendar date, YYYY-MM-DD. */
  readonly eventDate: string | null;
  readonly guestCount: number | null;
  /** How many the client guarantees, by which the version is priced; absent while nobody has. */
  readonly guestsGuaranteed?: number;
  /** The client has had an earlier version. */
  readonly updated: boolean;
}

/** The letter in its order: its words, the button, and what is said under it. */
export interface ProposalLetter {
  readonly subject: string;
  readonly opening: readonly (readonly string[])[];
  readonly button: string;
  readonly closing: readonly (readonly string[])[];
}

/** One line of what somebody typed: a line break in it is a space. */
export function oneLine(text: string): string {
  return text.replace(/[\p{Cc}\p{Zl}\p{Zp}]+/gu, " ").trim();
}

/** Whether the team's own message begins by greeting its reader: "Dear Isla,",
 *  "Hello and thank you for coming", "Good morning", or their name alone on its
 *  first line, "Isla,". */
function greets(message: string, clientName: string): boolean {
  const first = message.trimStart().split(/\r?\n/u, 1)[0] ?? "";
  const alone = /^(.+?)\s*,$/u.exec(oneLine(first))?.[1]?.toLowerCase();
  if (alone !== undefined && [clientName, clientName.split(/\s/u, 1)[0]].some((name) => name?.toLowerCase() === alone)) return true;
  return /^(?:dear|hello|hi|hey)(?![\p{L}\p{N}'\u2019-])/iu.test(first)
    || /^good (?:morning|afternoon|evening|day)\b[^.]{0,60}(?:[,!]|$)/iu.test(first.trimEnd());
}

/** ", for 120 guests", and ", for 120 guests (110 guaranteed)" where the client guarantees another number than is expected. */
function forGuests({ guestCount, guestsGuaranteed = 0 }: ProposalLetterFacts): string {
  const guests = guestCount === null || guestCount === 0 ? guestsGuaranteed : guestCount;
  return guests === 0 ? "" : `, for ${String(guests)} ${guests === 1 ? "guest" : "guests"}${
    guestsGuaranteed === 0 || guestsGuaranteed === guests ? "" : ` (${String(guestsGuaranteed)} guaranteed)`}`;
}

function proposalLetter(facts: ProposalLetterFacts): ProposalLetter {
  const [venue, title] = [oneLine(facts.venueName), oneLine(facts.title)];
  const greeted = greetedAs(oneLine(facts.clientName ?? ""));
  const day = formatCalendarDay(facts.eventDate);
  const said = paragraphsOf(facts.message ?? "");
  const introduction = `Here is our proposal for ${title}${day === null ? "" : `, on ${day}`}${forGuests(facts)}.`;
  return {
    subject: `Your ${facts.updated ? "updated " : ""}proposal from ${venue}: ${title}`,
    // Greeted once: by the team's message where it does so itself, otherwise as a reply to an enquiry greets.
    opening: said.length > 0 && greets(facts.message ?? "", oneLine(facts.clientName ?? "")) ? said
      : [[greeted === null ? "Hello," : `Dear ${greeted},`], ...(said.length === 0 ? [[introduction]] : said)],
    button: PROPOSAL_LETTER_BUTTON,
    closing: [
      ["You can ask a question, ask for a change or accept it on that page. You do not need an account."],
      ["Anybody with this link can read the proposal, so send it on only to people who should see it."],
      [`You can also reply to this email. It reaches ${venue}.`],
    ],
  };
}

/** The letter as the desk reads it before it goes. */
export function proposalLetterText(facts: ProposalLetterFacts): ProposalLetterText {
  const { subject, opening, button, closing } = proposalLetter(facts);
  return { subject, paragraphs: [...opening, [button], ...closing].map((lines) => lines.join("\n")) };
}

export interface ProposalEmailData extends ProposalLetterFacts {
  /** The address of the letter's own link, in full. */
  readonly link: string;
}

export function ProposalEmail({ link, ...facts }: ProposalEmailData): ReactElement {
  return <LetterWithLink venueName={facts.venueName} label="Your proposal" link={link} letter={proposalLetter(facts)} />;
}

/** A letter about a proposal as it is printed: its words, the button with the address in full under it, and what is said below. */
export function LetterWithLink({ venueName, label, link, letter: { opening, button, closing } }: {
  readonly venueName: string; readonly label: string; readonly link: string; readonly letter: Omit<ProposalLetter, "subject">;
}): ReactElement {
  return (
    <VenueLayout venueName={oneLine(venueName)} label={label} preview={previewOf(opening)}>
      <Paragraphs paragraphs={opening} />
      <Section style={{ margin: "20px 0" }}>
        <Button href={link} style={buttonStyle}>{button}</Button>
        <Text style={{ ...paragraphStyle, margin: "14px 0 0", fontSize: 13, wordBreak: "break-all" }}>
          <Link href={link} style={linkStyle}>{link}</Link>
        </Text>
      </Section>
      <Paragraphs paragraphs={closing} />
    </VenueLayout>
  );
}

export async function proposalEmail(data: ProposalEmailData): Promise<{ readonly subject: string; readonly html: string }> {
  return { subject: proposalLetter(data).subject, html: await render(<ProposalEmail {...data} />) };
}
