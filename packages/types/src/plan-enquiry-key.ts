import { sha256Hex } from "./canonical-json.js";

// ---------------------------------------------------------------------------
// Which enquiry went with a plan last (docs/engineering/studio-bridge.md, 6.1).
//
// An enquiry that brings its plan goes under a key that the page makes at the
// press. Where the answer is lost, the plan itself says afterwards which one
// went last: by the digest of its key. So the page that pressed knows its own
// again, and does not take the enquiry of another tab for it.
//
// The key itself is never given out. Whoever has it is answered as the one who
// pressed is, and a plan is read by more people than that.
// ---------------------------------------------------------------------------

/** What is hashed before the key. */
export const PLAN_ENQUIRY_KEY_DOMAIN_PREFIX = "venviewer.enquiry-key.v1:";

/** The digest of the key that an enquiry went under. The database gives a key back in small letters, whatever it was sent in. */
export function digestOfEnquiryKey(key: string): string {
  return sha256Hex(`${PLAN_ENQUIRY_KEY_DOMAIN_PREFIX}${key.toLowerCase()}`);
}
