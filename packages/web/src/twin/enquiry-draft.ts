// -----------------------------------------------------------------------------
// enquiry-draft — what a guest has typed into the tour's enquiry form.
//
// Held above the form (TwinViewerControls), so closing it, on purpose or by a
// stray press, keeps every word until a send succeeds; the next opening starts
// from it, for ten minutes. After that the next opening starts empty, because
// one open page can serve several people (a tablet in the hall). Memory only:
// never written to storage, so nothing outlives the page.
// A module of its own so the rail can hold the draft without loading the form,
// which arrives only when a visitor reaches for Enquire.
// -----------------------------------------------------------------------------

export interface TwinEnquiryDraft {
  readonly email: string;
  readonly phone: string;
  readonly name: string;
  readonly eventDate: string;
  readonly eventType: string;
  readonly guestCount: string;
  readonly message: string;
}

export const EMPTY_TWIN_ENQUIRY_DRAFT: TwinEnquiryDraft = {
  email: "",
  phone: "",
  name: "",
  eventDate: "",
  eventType: "",
  guestCount: "",
  message: "",
};

/** How long what was typed, and what became of a send, is kept once the form
 *  has been put away. */
export const TWIN_ENQUIRY_DRAFT_KEPT_MS = 10 * 60 * 1000;

const DRAFT_FIELDS = [
  "email",
  "phone",
  "name",
  "eventDate",
  "eventType",
  "guestCount",
  "message",
] as const satisfies readonly (keyof TwinEnquiryDraft)[];

/** Whether two drafts hold the same words in every field. */
export function sameTwinEnquiryDraft(a: TwinEnquiryDraft, b: TwinEnquiryDraft): boolean {
  return DRAFT_FIELDS.every((field) => a[field] === b[field]);
}

/** Whether nothing has been typed yet. */
export function isEmptyTwinEnquiryDraft(draft: TwinEnquiryDraft): boolean {
  return sameTwinEnquiryDraft(draft, EMPTY_TWIN_ENQUIRY_DRAFT);
}
