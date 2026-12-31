import { isClientSideRole, type Message } from "@omnitwin/types";

/**
 * The opening words of a client's request where somebody at the venue wrote
 * them down, because the client asked by phone: the request is the client's,
 * and the message that begins its conversation is signed by the one who wrote
 * it. Null while that has not been read, and where the client typed it.
 *
 * For a request that a client made: what the team asked for itself opens with
 * the team's own words, and nobody wrote those down for anyone.
 */
export function writtenDownBy(messages: readonly Message[], threadId: string | null): Message | null {
  const opening = messages.find((message) => message.threadId === threadId && message.kind === "request");
  return opening === undefined || isClientSideRole(opening.authorRole) ? null : opening;
}
