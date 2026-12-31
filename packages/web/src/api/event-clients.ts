import { EventParticipantSchema, EventParticipantsSchema, type EventParticipant, type EventParticipants, type LetInToEvent } from "@omnitwin/types";
import { api } from "./client.js";

// Who on the client's side can open an event's own page, for the venue. What
// the client's own pages ask is event-invitations.ts.

const clientsPath = (eventId: string): string => `/events/${encodeURIComponent(eventId)}/participants`;
const onePath = (eventId: string, participantId: string): string => `${clientsPath(eventId)}/${encodeURIComponent(participantId)}`;

/** GET /events/:eventId/participants: everything for whoever may let somebody in, the names alone for the venue's other people. */
export async function getEventClients(eventId: string, signal?: AbortSignal): Promise<EventParticipants> {
  return api.get(clientsPath(eventId), EventParticipantsSchema, signal);
}

/** Lets somebody in, and sends the one letter that tells them. Asked twice it is one person and one letter. */
export async function letInToEvent(eventId: string, wanted: Omit<LetInToEvent, "part">, signal?: AbortSignal): Promise<EventParticipant> {
  return api.post(clientsPath(eventId), wanted, false, EventParticipantSchema, { signal });
}

/** The same letter once more, where it did not go or nobody can tell: they get it once. */
export async function sendInvitationAgain(eventId: string, participantId: string, signal?: AbortSignal): Promise<EventParticipant> {
  return api.post(`${onePath(eventId, participantId)}/letter`, undefined, false, EventParticipantSchema, { signal });
}

/** They can no longer open the page. Asked twice it changes nothing the second time. */
export async function takeOffEvent(eventId: string, participantId: string, signal?: AbortSignal): Promise<EventParticipant> {
  return api.post(`${onePath(eventId, participantId)}/removal`, undefined, false, EventParticipantSchema, { signal });
}
