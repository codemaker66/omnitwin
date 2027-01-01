import { compilesHandoffPack } from "../../lib/role-capabilities.js";

/** Said to someone who may not make the handoff: whom to ask. */
export const OFFICE_MAKES_HANDOFF = "The office makes the handoff from the approved layout.";

/**
 * The planner on this event, where its handoff is made (the Ops lens), for
 * whoever the API lets make it; null for anyone else. The event's page knows
 * no layout before there is a handoff, so the link names the event: the
 * planner opens its layout, or asks which when it has several. With the
 * event's one room named too, an event that has no layout is offered one.
 */
export function plannerForHandoff(
  user: Parameters<typeof compilesHandoffPack>[0],
  event: { readonly id: string; readonly venueId: string },
  roomSlug: string | null,
): string | null {
  if (!compilesHandoffPack(user, { venueId: event.venueId, isPublicPreview: true })) return null;
  const room = roomSlug === null ? "" : `&space=${encodeURIComponent(roomSlug)}`;
  return `/plan?eventId=${encodeURIComponent(event.id)}${room}`;
}
