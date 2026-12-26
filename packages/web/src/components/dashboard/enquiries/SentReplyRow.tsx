import type { ReactElement } from "react";
import type { EnquiryReply, SentEmailState } from "@omnitwin/types";
import { ActivityIndicator } from "../../shared/Activity.js";
import { venueMoment } from "./enquiry-desk-format.js";
import { whyNot } from "./letters-said.js";
import { LongWords } from "./LongWords.js";
import "./EnquiryReplyComposer.css";

// ---------------------------------------------------------------------------
// A letter sent from the desk, in the enquiry's timeline (T-1025): who sent
// it, when, to whom, its words, and what is known of its email.
// ---------------------------------------------------------------------------

const STATE_WORDS: Readonly<Record<SentEmailState, string>> = {
  sent: "Reply sent",
  not_sent: "Reply not sent",
  going: "Reply on its way",
  unknown: "Reply written; nobody can tell whether it went",
};
const TONE: Readonly<Record<SentEmailState, string>> = { sent: "approved", not_sent: "declined", going: "review", unknown: "declined" };

export function SentReplyRow({ reply, viewerId, testVenue }: {
  readonly reply: EnquiryReply;
  readonly viewerId: string | null;
  /** A test venue's email goes to the venue's own address, whoever the letter is to. */
  readonly testVenue: boolean;
}): ReactElement {
  const { sentBy, email } = reply;
  const at = email.sentAt ?? reply.writtenAt;
  // An account that has gone leaves its letters without a name.
  const who = sentBy === null ? `To ${reply.to}.` : `By ${sentBy.id === viewerId ? "you" : sentBy.name}, to ${reply.to}.`;
  return (
    <li>
      <span className="enq-dot" data-tone={TONE[email.state]} aria-hidden="true" />
      <strong>{email.state === "going" && <ActivityIndicator size={16} />}{STATE_WORDS[email.state]}</strong>
      <time dateTime={at}>{venueMoment(at) ?? at}</time>
      <p className="enq-timeline__who">{who}{testVenue ? " This is a test venue, so its email goes to the venue’s own address." : ""}{whyNot(email)}</p>
      <LongWords words={`${reply.subject}\n\n${reply.body}`} className="enq-timeline__letter" whose="the letter" />
    </li>
  );
}
