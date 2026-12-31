import { Fragment, type CSSProperties, type ReactElement } from "react";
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
export function paragraphsOf(body: string): readonly (readonly string[])[] {
  return body.split(/\n[^\S\n]*(?:\n[^\S\n]*)+/u)
    .map((paragraph) => paragraph.split("\n").map((line) => line.trim()))
    .filter((lines) => lines.some((line) => line !== ""));
}

/** How much of a letter an inbox shows beside its subject. */
const PREVIEW_LENGTH = 140;

/** What an inbox shows under the subject: the letter itself, past its greeting. */
export function previewOf(paragraphs: readonly (readonly string[])[]): string {
  const [greeting, ...rest] = paragraphs;
  const words = (rest.length === 0 ? [greeting ?? []] : rest).flat().join(" ");
  // Cut between two characters, never through one written as a pair (an emoji).
  return words.length <= PREVIEW_LENGTH ? words : `${words.slice(0, PREVIEW_LENGTH - 1).replace(/[\uD800-\uDBFF]$/u, "").trimEnd()}…`;
}

/** A letter's paragraphs as they are printed, each line on a line of its own. */
export function Paragraphs({ paragraphs, style }: { readonly paragraphs: readonly (readonly string[])[]; readonly style?: CSSProperties }): ReactElement {
  return (
    <>
      {paragraphs.map((lines, index) => (
        <Text key={String(index)} style={{ ...paragraphStyle, ...style }}>
          {lines.map((line, at) => (
            <Fragment key={String(at)}>
              {at === 0 ? null : <br />}
              {line}
            </Fragment>
          ))}
        </Text>
      ))}
    </>
  );
}

export function EnquiryReplyEmail({ venueName, body }: EnquiryReplyEmailData): ReactElement {
  const paragraphs = paragraphsOf(body);
  return (
    <VenueLayout venueName={venueName} label="Your enquiry" preview={previewOf(paragraphs)}>
      <Paragraphs paragraphs={paragraphs} />
    </VenueLayout>
  );
}

export async function enquiryReplyEmail(data: EnquiryReplyEmailData): Promise<string> {
  return render(<EnquiryReplyEmail {...data} />);
}
