import {
  findUnsupportedProposalClaim, PROPOSAL_VERSION_PAYLOAD_SCHEMA_VERSION, ProposalVersionPayloadSchema, type ProposalVersionPayload,
} from "@omnitwin/types";
import type { DeskProposal } from "../../../api/proposals.js";
import type { ComposerDraft } from "./proposals-desk-format.js";
import { readQuoteLines, type QuoteLineRead } from "./quote-lines.js";

export type VersionRead =
  /** What the version holds, its quote still to be made of the lines. */
  | { readonly ok: true; readonly payload: ProposalVersionPayload; readonly lines: readonly QuoteLineRead[] }
  /** The first thing wrong, in a sentence. */
  | { readonly ok: false; readonly problem: string };

/** The composer's words as a version takes them, or why it does not: a line that is not whole, or a certainty the venue
 *  cannot show a client. Read before anything is kept, so that a save is refused here, in words, and leaves nothing behind. */
export function readVersion(proposal: Pick<DeskProposal, "title" | "configurationId">, draft: ComposerDraft): VersionRead {
  const read = readQuoteLines(draft.lines);
  if (!read.ok) return read;
  const checked = ProposalVersionPayloadSchema.safeParse({
    schemaVersion: PROPOSAL_VERSION_PAYLOAD_SCHEMA_VERSION,
    title: proposal.title,
    clientMessage: draft.message.trim() === "" ? null : draft.message.trim(),
    configurationId: proposal.configurationId,
    layoutRevision: null,
    capacityNote: draft.capacityNote.trim() === "" ? null : draft.capacityNote.trim(),
    quote: null,
  });
  if (!checked.success) return { ok: false, problem: checked.error.issues[0]?.message ?? "The proposal's words are not valid." };
  for (const [index, line] of read.lines.entries()) {
    const claim = findUnsupportedProposalClaim(line.description);
    if (claim !== null) {
      return { ok: false, problem: `Quote line ${String(index + 1)} says "${claim}", a certainty the venue cannot show a client. Reword it and save again.` };
    }
  }
  return { ok: true, payload: checked.data, lines: read.lines };
}
