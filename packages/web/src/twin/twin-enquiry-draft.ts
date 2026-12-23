// -----------------------------------------------------------------------------
// What a guest typed into the walkthrough's enquiry form, kept for this tab
// (T-963). Closing the form, to wait out a refusal that says when they can send
// again or by a stray click, never loses it: it is there when the form opens
// again, until the enquiry is sent.
//
// What is kept: the seven fields as typed (email, phone, name, event date and
// type, guests, message), under one key in the tab's session storage, from the
// first change until the enquiry is sent. Sent, it is let go, unless it was
// changed while the enquiry was on its way: that is newer typing, not yet
// sent, and is kept. The browser drops session storage when the tab is closed
// (a tab it reopens from its history brings its page's storage back with it),
// and anyone who opens the form in the same tab before then sees the draft, as
// with the planner's own draft for each plan (components/editor/GuestEnquiryModal.tsx).
// A failure to store changes nothing else.
//
// Kept beside it, under a key of its own, is how many sends of this form have
// had no answer. One may have arrived all the same, and a form that opened
// again with its draft and no word of that would read as never sent.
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
export const TWIN_UNANSWERED_KEY = "venviewer.twin-enquiry-unanswered";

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

/** How many of the form's sends in this tab have had no answer. Any of them may have arrived. */
export function twinSendsUnanswered(): number {
  try {
    const count = Number(window.sessionStorage.getItem(TWIN_UNANSWERED_KEY) ?? "0");
    return Number.isInteger(count) && count > 0 ? count : 0;
  } catch {
    return 0;
  }
}

function storeUnanswered(count: number): void {
  try {
    if (count === 0) window.sessionStorage.removeItem(TWIN_UNANSWERED_KEY);
    else window.sessionStorage.setItem(TWIN_UNANSWERED_KEY, String(count));
  } catch {
    // Best effort, as for the draft.
  }
}

/** A send goes out. Counted before its answer: the form can be closed, or the page reloaded, while it is on its way. */
export function twinSendGoesOut(): void {
  storeUnanswered(twinSendsUnanswered() + 1);
}

/** A send was refused, so it never reached the venue. One sent before it may still have. */
export function twinSendRefused(): void {
  storeUnanswered(Math.max(0, twinSendsUnanswered() - 1));
}

/** Once an enquiry is sent, forgets the draft if it is what was sent, and any
 *  send that had no answer: the guest is told that this one arrived. A draft
 *  changed while the enquiry was on its way (the form closed and opened again,
 *  and typed in) is newer work, and is kept. */
export function forgetTwinDraftIfSent(sent: TwinEnquiryDraft): void {
  const held = readTwinDraft();
  if (FIELDS.every((field) => held[field] === sent[field])) storeTwinDraft(EMPTY_TWIN_DRAFT);
  storeUnanswered(0);
}
