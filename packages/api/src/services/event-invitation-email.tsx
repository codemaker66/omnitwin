import type { CSSProperties, ReactElement } from "react";
import { Button, Link, Section, Text } from "@react-email/components";
import { render } from "@react-email/render";
import { eventInvitationLetter, type InvitationLetterFacts } from "@omnitwin/types";
import { VenueLayout, buttonStyle, linkStyle, paragraphStyle } from "./email-templates.js";
import { Paragraphs, paragraphsOf, previewOf } from "./enquiry-reply-email.js";

// ---------------------------------------------------------------------------
// The letter that tells a client their event's page is open to them, on the
// venue's letterhead. Its words are `eventInvitationLetter`, which the desk
// shows before the letter goes. Its link is the page's plain address: nothing
// in it opens anything, so it may be kept, forwarded and logged like any other.
// ---------------------------------------------------------------------------

/** An address has no place to break at, and a phone's page is as wide as its longest word. The first is for a mail
 *  programme that does not know the second. */
const breaksAnywhere: CSSProperties = { wordBreak: "break-word", overflowWrap: "anywhere" };

export interface EventInvitationEmailData extends InvitationLetterFacts {
  /** The address of the event's own page, in full. */
  readonly link: string;
}

export function EventInvitationEmail({ link, ...facts }: EventInvitationEmailData): ReactElement {
  const { opening, button, closing } = eventInvitationLetter(facts);
  const paragraphs = paragraphsOf(opening);
  return (
    <VenueLayout venueName={facts.venueName} label="Your event" preview={previewOf(paragraphs)}>
      <Paragraphs paragraphs={paragraphs} style={breaksAnywhere} />
      <Section style={{ margin: "20px 0" }}>
        <Button href={link} style={buttonStyle}>{button}</Button>
        <Text style={{ ...paragraphStyle, margin: "14px 0 0", fontSize: 13, wordBreak: "break-all" }}>
          <Link href={link} style={linkStyle}>{link}</Link>
        </Text>
      </Section>
      <Paragraphs paragraphs={paragraphsOf(closing)} style={breaksAnywhere} />
    </VenueLayout>
  );
}

export async function eventInvitationEmail(data: EventInvitationEmailData): Promise<{ readonly subject: string; readonly html: string }> {
  return { subject: eventInvitationLetter(data).subject, html: await render(<EventInvitationEmail {...data} />) };
}
