import type { Route } from "@playwright/test";
import type { DecisionEmail, EnquiryReplies } from "@omnitwin/types";

/**
 * Answers for the letters of an enquiry nobody has written to yet, and for the
 * email of a decision nobody was sent, in a spec that is not about them. True
 * when the request was one of these, and has been answered.
 */
export function repliesAnswered(route: Route): boolean {
  const request = route.request();
  const [, enquiryId, what] = /^\/enquiries\/([^/]+)\/(replies|decision-email)$/u.exec(new URL(request.url()).pathname) ?? [];
  if (enquiryId === undefined || request.method() !== "GET") return false;
  const data: EnquiryReplies | DecisionEmail = what === "replies"
    ? {
        enquiryId, replies: [], seen: { replyIds: [], firstResponseAt: null, proposalSentAt: null, status: "submitted" },
        sending: { refusal: null, to: "client@example.test", answersTo: "events@venue.test", testVenue: false },
      }
    : { enquiryId, decision: null, email: null, toldSince: null };
  void route.fulfill({ json: { data } });
  return true;
}
