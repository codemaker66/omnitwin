import { isBookingEnquiry } from "@omnitwin/types";
import { listEnquiries, type Enquiry, type EnquiryListQuery } from "../../../api/enquiries.js";

// ---------------------------------------------------------------------------
// The tray's open enquiries: the newest a date can be held for, in the stages
// a hold may be made from. The list the server keeps also holds requests that
// ask for no room (access to a workspace, an enquiry about Venviewer): those
// are left out here, so the tray reads on past them. It says there are no
// open enquiries only once the list has been read to its end.
// ---------------------------------------------------------------------------

const TRAY_ENQUIRY_STATES: readonly string[] = ["submitted", "under_review"];
/** The most the tray lists. */
export const TRAY_ENQUIRY_LIMIT = 50;
/** One row beyond the limit only reveals that more exist. */
const PAGE = TRAY_ENQUIRY_LIMIT + 1;
/** The tray's first question, but for its venue. */
export const TRAY_FIRST_PAGE = { states: TRAY_ENQUIRY_STATES, order: "created_desc", limit: PAGE } satisfies EnquiryListQuery;

export interface OpenEnquiries {
  readonly rows: readonly Enquiry[];
  /** More are open than the tray lists. */
  readonly more: boolean;
}

export async function readOpenEnquiries(venueId: string, signal: AbortSignal): Promise<OpenEnquiries> {
  const open: Enquiry[] = [];
  const read = new Set<string>();
  for (let offset = 0; ; offset += PAGE) {
    const page = await listEnquiries(
      { ...TRAY_FIRST_PAGE, venueId, ...(offset === 0 ? {} : { offset }) },
      signal,
    );
    // One that came in between two pages moves the rest down by one, so the
    // next page can begin with a row already read.
    const fresh = page.filter((enquiry) => !read.has(enquiry.id));
    for (const enquiry of fresh) {
      read.add(enquiry.id);
      // The server filters by stage; this also covers one that predates that.
      if (TRAY_ENQUIRY_STATES.includes(enquiry.state) && isBookingEnquiry(enquiry.eventType)) open.push(enquiry);
    }
    if (open.length > TRAY_ENQUIRY_LIMIT || page.length < PAGE || fresh.length === 0) break;
  }
  return { rows: open.slice(0, TRAY_ENQUIRY_LIMIT), more: open.length > TRAY_ENQUIRY_LIMIT };
}
