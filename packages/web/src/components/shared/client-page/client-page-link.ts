// Where "The client's own page" stands: on the event's own day. Kept by itself,
// so that a page that only leads there carries none of the panel.

export const CLIENT_PAGE_PLACE = "client-page";
export const CLIENT_PAGE_HASH = `#${CLIENT_PAGE_PLACE}`;

export function clientPageHref(eventId: string): string {
  return `/ops/events/${encodeURIComponent(eventId)}${CLIENT_PAGE_HASH}`;
}
