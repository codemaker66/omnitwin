import { TakenUpSchema, type TakenUp } from "@omnitwin/types";
import { api } from "./client.js";

/**
 * Takes up what the venue has let the signed-in person in to since they last
 * looked (POST /me/event-invitations/take-up). Asked twice it changes nothing
 * the second time.
 */
export async function takeUpEventInvitations(signal?: AbortSignal): Promise<TakenUp> {
  return api.post("/me/event-invitations/take-up", undefined, false, TakenUpSchema, { signal });
}
