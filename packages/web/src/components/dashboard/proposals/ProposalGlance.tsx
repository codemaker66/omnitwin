import type { ReactElement } from "react";
import { ArrowUpRight } from "lucide-react";
import type { DeskProposal, StaffProposalVersion } from "../../../api/proposals.js";
import { formatMinorAsCurrency } from "../../../lib/money-input.js";
import { guestsWords } from "../../proposal/proposal-document-format.js";
import { eventDateLong } from "../enquiries/enquiry-desk-format.js";

/** Pounds as the desk says them: whole ones without their pence. */
export function money(minor: number, currency: string): string {
  return formatMinorAsCurrency(minor, currency).replace(/\.00$/u, "");
}

/** What the client reads of the version at a glance: its room, its day, its guests and what it comes to, or that one of
 *  them is not recorded. Taken from the version itself, which is what goes. */
export function glanceFacts({ payload }: Pick<StaffProposalVersion, "payload">): readonly { readonly label: string; readonly value: string; readonly known: boolean }[] {
  const facts = payload.facts ?? null;
  const said = (label: string, value: string | null, without: string): { readonly label: string; readonly value: string; readonly known: boolean } =>
    ({ label, value: value ?? without, known: value !== null });
  const room = facts?.roomName?.trim() ?? "";
  return [
    said("Room", room === "" ? null : room, "Not recorded"),
    said("Date", eventDateLong(facts?.eventDate ?? null), "Not recorded"),
    said("Guests", guestsWords(facts?.guestCount ?? null, facts?.guestsGuaranteed), "Not recorded"),
    said("Comes to", payload.quote === null ? null : money(payload.quote.totalMinor, payload.quote.currency), "No quote in it"),
  ];
}

/** Beside the question to send it: what they will read, and the page itself to look at first. Nothing until the version that goes is read. */
export function ProposalGlance({ proposal, latest }: { readonly proposal: DeskProposal; readonly latest: StaffProposalVersion | null }): ReactElement | null {
  if (latest === null || latest.version !== proposal.currentVersion) return null;
  return (
    <div className="pr-glance" data-testid="send-glance">
      <dl>
        {glanceFacts(latest).map(({ label, value, known }) => (
          <div key={label}><dt>{label}</dt><dd data-known={known}>{value}</dd></div>
        ))}
      </dl>
      {/* A tab of its own, so that the question stays as it is. */}
      <a className="enq-quiet pr-preview" href={`/proposal-preview/${encodeURIComponent(proposal.id)}`} target="_blank" rel="noopener noreferrer" data-testid="glance-preview">
        See what they will read <ArrowUpRight size={14} aria-hidden="true" />
        <span className="vv-sr-only"> (opens in a new tab)</span>
      </a>
    </div>
  );
}
