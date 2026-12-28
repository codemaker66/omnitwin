import type { ReactElement } from "react";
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

export interface EventInvitationEmailData extends InvitationLetterFacts {
  /** The address of the event's own page, in full. */
  readonly link: string;
}

export function EventInvitationEmail({ link, ...facts }: EventInvitationEmailData): ReactElement {
  const { opening, button, closing } = eventInvitationLetter(facts);
  const paragraphs = paragraphsOf(opening);
  return (
    <VenueLayout venueName={facts.venueName} label="Your event" preview={previewOf(paragraphs)}>
      <Paragraphs paragraphs={paragraphs} />
      <Section style={{ margin: "20px 0" }}>
        <Button href={link} style={buttonStyle}>{button}</Button>
        <Text style={{ ...paragraphStyle, margin: "14px 0 0", fontSize: 13, wordBreak: "break-all" }}>
          <Link href={link} style={linkStyle}>{link}</Link>
        </Text>
      </Section>
      <Paragraphs paragraphs={paragraphsOf(closing)} />
    </VenueLayout>
  );
}

export async function eventInvitationEmail(data: EventInvitationEmailData): Promise<{ readonly subject: string; readonly html: string }> {
  return { subject: eventInvitationLetter(data).subject, html: await render(<EventInvitationEmail {...data} />) };
}
