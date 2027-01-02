import type { Enquiry, EnquiryPage } from "../../../api/enquiries.js";
import type { ListedEnquiries } from "../enquiry-list-paging.js";
import type { DeskFilter } from "./enquiry-desk-format.js";

// ---------------------------------------------------------------------------
// Reads of the list and changes made here cross on their way. The newer of two
// copies of an enquiry stands, whichever lands last, so the list, the panel
// beside it and the actions in it always say the same.
// ---------------------------------------------------------------------------

/** The copy that stands: the one landing, unless the one held is newer.
 *  Recording a reply does not count as an update on the server, so a reply
 *  already known here is never forgotten. Nor is it that a layout came with it:
 *  a read leaves that out where the version could not be read just then, or the
 *  layout was removed since, and the desk says of itself which it was. */
export function fresher(held: Enquiry | undefined, landing: Enquiry): Enquiry {
  if (held === undefined) return landing;
  if (Date.parse(landing.updatedAt) < Date.parse(held.updatedAt)) return held;
  const replied = (held.firstResponseAt ?? null) !== null && (landing.firstResponseAt ?? null) === null;
  const cameWithLayout = held.planSent !== undefined && landing.planSent === undefined;
  return !replied && !cameWithLayout ? landing : {
    ...landing,
    ...(replied ? { firstResponseAt: held.firstResponseAt, firstResponseBy: held.firstResponseBy, firstResponseChannel: held.firstResponseChannel } : {}),
    ...(cameWithLayout ? { planSent: held.planSent } : {}),
  };
}

/** How long after a panel opened what comes may still move the rest of it.
 *  Later than that somebody may be reaching for a button. */
export const PANEL_OPENING_MS = 1_000;

/** A page as it stands beside what is already known here: a row that has since
 *  left the filter is dropped, and the rows after it have moved up one. */
export function landPage(page: EnquiryPage, filter: DeskFilter, known: ReadonlyMap<string, Enquiry>): EnquiryPage {
  const rows = page.rows.map((row) => fresher(known.get(row.id), row))
    .filter((row, index) => filter === "all" || row.state === filter || row === page.rows[index]);
  const gone = page.rows.length - rows.length;
  return gone === 0 ? { ...page, rows } : { ...page, rows, total: Math.max(0, page.total - gone) };
}

/** The most rows one read may ask for (GET /enquiries). */
export const REREAD_LIMIT = 100;

/** How many rows a quiet read asks for, to put back all that is listed. */
export function rereadLimit(listed: ListedEnquiries, pageSize: number): number {
  return Math.min(REREAD_LIMIT, Math.max(pageSize, listed.nextOffset));
}

/** The list after a quiet read of its beginning. A list longer than one read
 *  can hold keeps its rows, and says so when it no longer matches. */
export function rereadList(listed: ListedEnquiries, page: EnquiryPage): ListedEnquiries & { readonly changedBelow: boolean } {
  if (listed.nextOffset <= REREAD_LIMIT) {
    return { rows: page.rows, nextOffset: page.offset + page.rows.length, total: page.total, changedBelow: false };
  }
  const landed = new Map(page.rows.map((row) => [row.id, row]));
  const same = page.total === listed.total && page.rows.every((row, index) => listed.rows[index]?.id === row.id);
  return { rows: listed.rows.map((row) => landed.get(row.id) ?? row), nextOffset: listed.nextOffset, total: listed.total, changedBelow: !same };
}
