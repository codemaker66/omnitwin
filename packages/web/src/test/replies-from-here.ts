import type { DecisionEmail, EnquiryReplies } from "@omnitwin/types";

/**
 * The enquiry routes that send a letter, for a suite that is not about them:
 * nothing was sent from here, nothing stands in the way of a letter, nothing
 * is said of a decision's email, and no proposal is out of date. Spread into its mock of
 * api/enquiries.js.
 */
export const noRepliesFromHere = {
  getEnquiryReplies: (enquiryId: string): Promise<EnquiryReplies> => Promise.resolve({
    enquiryId, replies: [], seen: { replyIds: [], firstResponseAt: null, proposalSentAt: null, status: "submitted" },
    sending: { refusal: null, to: "client@example.test", answersTo: "events@venue.test", testVenue: false },
  }),
  getDecisionEmail: (enquiryId: string): Promise<DecisionEmail> => Promise.resolve({ enquiryId, decision: null, email: null, toldSince: null }),
  getEnquiryOutOfDate: (): Promise<readonly never[]> => Promise.resolve([]),
  replyHeldBack: (): null => null,
  sendEnquiryReply: (): Promise<never> => Promise.reject(new Error("This suite sends no letter.")),
  sendDecisionEmailAgain: (): Promise<never> => Promise.reject(new Error("This suite sends no letter.")),
};
