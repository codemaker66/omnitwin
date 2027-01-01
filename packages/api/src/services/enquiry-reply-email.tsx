import { Fragment, type ReactElement } from "react";
import { Text } from "@react-email/components";
import { render } from "@react-email/render";
import { VenueLayout, paragraphStyle } from "./email-templates.js";

// ---------------------------------------------------------------------------
// The reply a member of the venue's team sends from the Enquiries desk
// (T-1025): their own letter, word for word, on the venue's letterhead. The
// letterhead's footer already says who it is from, so nothing is added to it:
// no heading, no button, no words of ours.
// ---------------------------------------------------------------------------

export interface EnquiryReplyEmailData {
  readonly venueName: string;
  /** The letter as it was sent: paragraphs with an empty line between them. */
  readonly body: string;
}

/** The letter's paragraphs, each as its lines. */
function paragraphsOf(body: string): readonly (readonly string[])[] {
  return body.split(/\n[^\S\n]*(?:\n[^\S\n]*)+/u)
    .map((paragraph) => paragraph.split("\n").map((line) => line.trim()))
    .filter((lines) => lines.some((line) => line !== ""));
}

/** How much of a letter an inbox shows beside its subject. */
const PREVIEW_LENGTH = 140;

/** What an inbox shows under the subject: the letter itself, past its greeting. */
function previewOf(paragraphs: readonly (readonly string[])[]): string {
  const [greeting, ...rest] = paragraphs;
  const words = (rest.length === 0 ? [greeting ?? []] : rest).flat().join(" ");
  return words.length <= PREVIEW_LENGTH ? words : `${words.slice(0, PREVIEW_LENGTH - 1).trimEnd()}…`;
}

export function EnquiryReplyEmail({ venueName, body }: EnquiryReplyEmailData): ReactElement {
  const paragraphs = paragraphsOf(body);
  return (
    <VenueLayout venueName={venueName} label="Your enquiry" preview={previewOf(paragraphs)}>
      {paragraphs.map((lines, index) => (
        <Text key={String(index)} style={paragraphStyle}>
          {lines.map((line, at) => (
            <Fragment key={String(at)}>
              {at === 0 ? null : <br />}
              {line}
            </Fragment>
          ))}
        </Text>
      ))}
    </VenueLayout>
  );
}

export async function enquiryReplyEmail(data: EnquiryReplyEmailData): Promise<string> {
  return render(<EnquiryReplyEmail {...data} />);
}
