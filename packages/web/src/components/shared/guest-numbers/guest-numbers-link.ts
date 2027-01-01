// Where an event's guest numbers stand on its own day, and where a venue names
// who is told them. Kept by themselves, so that a page that only leads there
// carries none of either.

export const GUEST_NUMBERS_PLACE = "guest-numbers";
export const GUEST_NUMBERS_HASH = `#${GUEST_NUMBERS_PLACE}`;

export function guestNumbersHref(eventId: string): string {
  return `/ops/events/${encodeURIComponent(eventId)}${GUEST_NUMBERS_HASH}`;
}

export const NUMBERS_TOLD_PLACE = "numbers-told";
export const NUMBERS_TOLD_HREF = `/dashboard?view=settings#${NUMBERS_TOLD_PLACE}`;
