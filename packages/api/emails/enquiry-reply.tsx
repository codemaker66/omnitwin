import {
  EnquiryReplyEmail,
  type EnquiryReplyEmailData,
} from "../src/services/enquiry-reply-email.js";

const sampleData: EnquiryReplyEmailData = {
  venueName: "Trades Hall Glasgow",
  body: [
    "Dear Fiona,",
    "Thank you for thinking of Trades Hall Glasgow for your wedding on Saturday 12 June 2027.",
    "How many guests are you expecting?",
    "With best wishes,\nMoira Wallace\nTrades Hall Glasgow",
  ].join("\n\n"),
};

export default function Preview() {
  return <EnquiryReplyEmail {...sampleData} />;
}
