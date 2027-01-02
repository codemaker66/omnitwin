import { ClientHomeSchema, type ClientHome } from "@omnitwin/types";
import { api } from "./client.js";

/** The signed-in person's own events and plans (GET /client-home), and how each plan stands with the venue. A server
 *  from before that says nothing of it. */
export async function getClientHome(signal?: AbortSignal): Promise<ClientHome> {
  return api.get("/client-home?review=true", ClientHomeSchema, signal);
}
