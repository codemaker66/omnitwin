import type { ReactElement } from "react";
import {
  GROUP_ORDER, GROUP_STATUSES, groupTone, groupWords, isMissingFilter, proposalStatusWords, proposalTone, type MissingFilter, type ProposalFilter,
} from "./proposals-desk-format.js";

// ---------------------------------------------------------------------------
// The groups across the copper plane: how many proposals stand in each, over
// the whole list. Each count is also its filter.
// ---------------------------------------------------------------------------

const FILTERS = [...GROUP_ORDER, "all"] as const;

export function ProposalChip({ status, stamped = false }: { readonly status: string; readonly stamped?: boolean }): ReactElement {
  return (
    <span className={`enq-chip${stamped ? " enq-chip--stamped" : ""}`} data-tone={proposalTone(status)}>
      <span className="enq-dot" aria-hidden="true" />
      {proposalStatusWords(status)}
    </span>
  );
}

interface ProposalsStagesProps {
  readonly filter: ProposalFilter;
  /** Every status's count; null until the list has been read. */
  readonly counts: Readonly<Record<string, number>> | null;
  /** How many accepted ones have no whole deposit on record; null when the list does not say. */
  readonly depositsToCome: number | null;
  /** How many accepted ones have an agreement nobody has signed; null when the list does not say. */
  readonly agreementsUnsigned: number | null;
  readonly onFilter: (filter: ProposalFilter) => void;
}

const MISSING: readonly { readonly key: MissingFilter; readonly testId: string; readonly label: string; readonly hint: string }[] = [
  { key: "agreement_unsigned", testId: "agreements-unsigned", label: "Agreement not signed", hint: "Choose one. Where its signature can be written down, the form opens with it." },
  { key: "deposit_to_come", testId: "deposits-to-come", label: "Deposit not on record", hint: "Choose one. Where its deposit can be written down, the form opens with it." },
];

/** The accepted ones that still lack their agreement's signature, or a whole
 *  deposit on record, over the whole list. It says no more than that: a venue
 *  may want no deposit. Not among the stages: a proposal stands under Accepted
 *  as well. */
function Missing({ filter, depositsToCome, agreementsUnsigned, onFilter }: Omit<ProposalsStagesProps, "counts">): ReactElement | null {
  const counted: Readonly<Record<MissingFilter, number | null>> = { agreement_unsigned: agreementsUnsigned, deposit_to_come: depositsToCome };
  const shown = MISSING.filter(({ key }) => filter === key || (counted[key] ?? 0) > 0);
  if (shown.length === 0) return null;
  return (
    <div className="pr-to-come">
      {shown.map(({ key, testId, label }) => {
        const count = counted[key]?.toLocaleString("en-GB") ?? "";
        const pressed = filter === key;
        return (
          <button key={key} type="button" className="enq-button" aria-pressed={pressed} aria-label={count === "" ? label : `${label}, ${count}`}
            data-testid={testId} onClick={() => { onFilter(pressed ? "all" : key); }}>
            {label}{count !== "" && <strong className="pr-to-come__count">{count}</strong>}
          </button>
        );
      })}
      {isMissingFilter(filter) && <p className="pr-to-come__hint">{MISSING.find(({ key }) => key === filter)?.hint}</p>}
    </div>
  );
}

export function ProposalsStages({ filter, counts, depositsToCome, agreementsUnsigned, onFilter }: ProposalsStagesProps): ReactElement {
  return (
    <>
    <div className="enq-stages pr-stages" role="group" aria-label="Show proposals by where they stand">
      {FILTERS.map((group) => {
        const count = counts === null ? null
          : group === "all" ? Object.values(counts).reduce((sum, n) => sum + n, 0)
            : GROUP_STATUSES[group].reduce((sum, status) => sum + (counts[status] ?? 0), 0);
        const label = group === "all" ? "All" : groupWords(group);
        const shown = count === null ? "" : count.toLocaleString("en-GB");
        return (
          <button
            key={group}
            type="button"
            className={`enq-stage enq-stage--${group === "all" ? "all" : groupTone(group)}`}
            aria-pressed={filter === group}
            aria-label={count === null ? label : `${label}, ${shown}`}
            onClick={() => { onFilter(group); }}
          >
            <span className={`enq-stage__count${count !== null && count > 0 ? " enq-stage__count--has" : ""}`} aria-hidden="true">
              {shown}
            </span>
            <span className="enq-stage__label" aria-hidden="true">
              {group !== "all" && <span className="enq-dot" data-tone={groupTone(group)} />}
              {label}
            </span>
          </button>
        );
      })}
    </div>
    <Missing filter={filter} depositsToCome={depositsToCome} agreementsUnsigned={agreementsUnsigned} onFilter={onFilter} />
    </>
  );
}
