import { RequestIdSchema } from "./requests.js";

// ---------------------------------------------------------------------------
// The Day Board's address, open on one request (T-1117).
//
// The first screen's line of what waits, the bell and an alert on a phone each
// lead to one request, not to a board on which it must be found. The server
// writes the address into an inbox row or an alert, and the page reads it, so
// both take it from here. An old notice names the board alone and still opens
// it.
// ---------------------------------------------------------------------------

export const DAY_BOARD_PATH = "/hallkeeper/today";

/** The part of the address that names the request. */
export const DAY_BOARD_REQUEST_PARAM = "request";

/** Stands where a request's id would: the one to answer first, as the board
 *  orders them when it is opened. A number of what waits is minutes old by the
 *  time it is pressed, and the request that was first then may be answered. */
export const FIRST_WAITING_REQUEST = "first";

/** `request` is a request's id, or FIRST_WAITING_REQUEST. */
export function dayBoardRequestPath(request: string): string {
  return `${DAY_BOARD_PATH}?${DAY_BOARD_REQUEST_PARAM}=${request}`;
}

/** The request an address asks for, or null when it asks for none or for
 *  something that is not a request. */
export function requestInAddress(value: string | null): string | null {
  if (value === null) return null;
  if (value === FIRST_WAITING_REQUEST) return value;
  const id = RequestIdSchema.safeParse(value);
  return id.success ? id.data : null;
}
