// -----------------------------------------------------------------------------
// What a guest typed into the walkthrough's enquiry form, kept for this tab
// (T-963). Closing the form, to wait out a refusal that says when they can send
// again or by a stray click, never loses it: it is there when the form opens
// again, until the enquiry is sent. Session storage only, so nothing outlives
// the tab, and a failure to store changes nothing else. The planner keeps its
// own draft for each plan (components/editor/GuestEnquiryModal.tsx).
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

export const EMPTY_TWIN_DRAFT: TwinEnquiryDraft = {
  email: "", phone: "", name: "", eventDate: "", eventType: "", guestCount: "", message: "",
};

export const TWIN_DRAFT_KEY = "venviewer.twin-enquiry-draft";

const FIELDS = Object.keys(EMPTY_TWIN_DRAFT) as (keyof TwinEnquiryDraft)[];

/** The draft this tab holds, field by field; anything unreadable is left empty, never cut short. */
export function readTwinDraft(): TwinEnquiryDraft {
  try {
    const raw = window.sessionStorage.getItem(TWIN_DRAFT_KEY);
    const parsed: unknown = raw === null ? null : JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null) return EMPTY_TWIN_DRAFT;
    const draft: Record<keyof TwinEnquiryDraft, string> = { ...EMPTY_TWIN_DRAFT };
    for (const field of FIELDS) {
      const value: unknown = Reflect.get(parsed, field);
      if (typeof value === "string") draft[field] = value;
    }
    return draft;
  } catch {
    return EMPTY_TWIN_DRAFT;
  }
}

/** Keeps the draft. Nothing is kept for an empty form. */
export function storeTwinDraft(draft: TwinEnquiryDraft): void {
  try {
    if (FIELDS.every((field) => draft[field] === "")) window.sessionStorage.removeItem(TWIN_DRAFT_KEY);
    else window.sessionStorage.setItem(TWIN_DRAFT_KEY, JSON.stringify(draft));
  } catch {
    // Best effort: private browsing or a full store keeps the form working.
  }
}

/** Once an enquiry is sent, forgets the draft if it is what was sent. A draft
 *  changed while the enquiry was on its way (the form closed and opened again,
 *  and typed in) is newer work, and is kept. */
export function forgetTwinDraftIfSent(sent: TwinEnquiryDraft): void {
  const held = readTwinDraft();
  if (FIELDS.every((field) => held[field] === sent[field])) storeTwinDraft(EMPTY_TWIN_DRAFT);
}
