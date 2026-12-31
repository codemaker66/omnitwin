// Where an event's supplier passes stand on its own day. Kept by itself, so that
// a page that only leads there carries nothing else of them.

export const SUPPLIER_PASSES_PLACE = "supplier-passes";
export const SUPPLIER_PASSES_HASH = `#${SUPPLIER_PASSES_PLACE}`;

export function supplierPassesHref(eventId: string): string {
  return `/ops/events/${encodeURIComponent(eventId)}${SUPPLIER_PASSES_HASH}`;
}
