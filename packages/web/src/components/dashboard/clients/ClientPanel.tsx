import { useEffect, useId, useMemo, useState, type ReactElement, type ReactNode, type RefObject } from "react";
import { VENUE_TEAM_ROLE_LABELS, type ClientFileLayout, type LiveClientFile, type MergedClientFile } from "@omnitwin/types";
import { ArrowLeft, ArrowUpRight, ChevronRight, X } from "lucide-react";
import { Link } from "react-router-dom";
import { ApiError } from "../../../api/client.js";
import * as clientsApi from "../../../api/clients.js";
import { canReadInternalEventData } from "../../../lib/event-access.js";
import { COMMERCIAL_ROLES, mayNoteOn, noteVenueOf, opensDiary } from "../../../lib/role-capabilities.js";
import { useAuthStore } from "../../../stores/auth-store.js";
import { telHref } from "../../hallkeeper/sheet-facts.js";
import { ActivityStatus } from "../../shared/Activity.js";
import { venueDate } from "../enquiries/enquiry-desk-format.js";
import { NotesOn } from "../notes/NotesOn.js";
import {
  detailWords, elsewhereWords, fileView, lineLabel, nothingWords, notShownWords, recordsWords, type FileLine, type FileReader,
} from "./client-file-format.js";
import type { ClientRef } from "./clients-desk-format.js";

// ---------------------------------------------------------------------------
// One client's file, in the forest panel beside the search: who they are and
// how to reach them, what is still to come, and everything the venue has done
// with them, newest first, each line a step to the desk that keeps it.
//
// One read (GET /clients/file) from whichever of their records was opened, and
// it says no more than that read knows: a file that is not whole says so, one
// that could not be read says that and nothing of the client, and a role that
// may not open it is told who can. Reading only; every change is made where
// the record lives.
// ---------------------------------------------------------------------------

type PanelState =
  | { readonly status: "loading" }
  | { readonly status: "ready"; readonly file: LiveClientFile; readonly merged: MergedClientFile | null }
  | { readonly status: "missing" }
  | { readonly status: "refused" }
  | { readonly status: "no-venue" }
  | { readonly status: "signed-out" }
  | { readonly status: "error" };

export interface ClientPanelProps {
  readonly client: ClientRef;
  readonly layout: "wide" | "single";
  readonly headingRef: RefObject<HTMLHeadingElement>;
  /** Whether this reader works the commercial record (the pipeline's gate). */
  readonly canSeeCommercial: boolean;
  /** Now, redrawn each minute, so what was to come passes into the history. */
  readonly nowMs: number;
  readonly onClose: () => void;
  readonly onViewEnquiry: (enquiryId: string) => void;
  readonly onOpenDeal: (dealId: string) => void;
  readonly onOpenProposal: (proposalId: string) => void;
}

/** A name longer than this is set smaller, so that how to reach them and what
 *  is still to come stay on the first screen. */
const LONG_NAME = 36;

/** A person can be merged more than once; a loop in what is stored must not
 *  keep the page reading for ever. */
const MOST_MERGES = 5;

/** The file itself, following a merged person to the one they were joined to. */
async function load(client: ClientRef): Promise<PanelState> {
  let ref = client;
  let merged: MergedClientFile | null = null;
  for (let step = 0; step <= MOST_MERGES; step += 1) {
    const file = await clientsApi.getClientFile(ref);
    if (file.status === "live") return { status: "ready", file, merged };
    merged = file;
    ref = { kind: "contact", id: file.mergedInto.id };
  }
  return { status: "error" };
}

function failureOf(error: unknown): PanelState {
  if (!(error instanceof ApiError)) return { status: "error" };
  if (error.status === 404) return { status: "missing" };
  if (error.status === 403) return { status: "refused" };
  if (error.status === 401) return { status: "signed-out" };
  return error.code === "VENUE_REQUIRED" ? { status: "no-venue" } : { status: "error" };
}

const HEADINGS: Readonly<Record<Exclude<PanelState["status"], "ready">, string>> = {
  loading: "Opening client",
  missing: "Not found",
  refused: "Not open to your role",
  "no-venue": "On record at more than one venue",
  "signed-out": "Your sign-in has expired",
  error: "Could not open",
};

/** Who opens the People Book, by the names the Team page gives the roles. */
const WHO_CAN_OPEN = COMMERCIAL_ROLES.map((role) => VENUE_TEAM_ROLE_LABELS[role].toLowerCase());
const WHO_CAN_OPEN_WORDS = `${WHO_CAN_OPEN.slice(0, -1).join(", ")} or ${WHO_CAN_OPEN.at(-1) ?? ""}`;

export function ClientPanel(props: ClientPanelProps): ReactElement {
  const { client, layout, onClose } = props;
  const headingId = useId();
  const [state, setState] = useState<PanelState>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);

  // Read by who the client is, not by the reference's identity: the page
  // reads the reference back from the address whenever the address changes
  // (a search settling), and the same client is not read, or shown as
  // opening, again. An answer that comes once another client is open is let go.
  const { kind, id } = client;
  useEffect(() => {
    let current = true;
    setState({ status: "loading" });
    load({ kind, id })
      .then((loaded) => { if (current) setState(loaded); })
      .catch((error: unknown) => { if (current) setState(failureOf(error)); });
    return () => { current = false; };
  }, [kind, id, attempt]);

  // One heading throughout, so the focus a reader was given as the client
  // opened stays on it while it loads, and reads its name once it has.
  const heading = state.status === "ready" ? nameOf(state.file) : HEADINGS[state.status];
  const tryAgain = (
    <div className="enq-actions">
      <button type="button" className="enq-quiet" onClick={() => { setAttempt((count) => count + 1); }}>Try again</button>
    </div>
  );

  return (
    <section className="enq-panel cl-panel" data-register="forest" aria-labelledby={headingId} aria-busy={state.status === "loading"}>
      <div className="enq-panel__body">
        <div className="enq-panel__bar">
          {layout === "single" ? (
            <button type="button" className="enq-back" onClick={onClose}>
              <ArrowLeft size={16} aria-hidden="true" /> Back to clients
            </button>
          ) : <span />}
          {layout === "wide" && (
            <button type="button" className="enq-close" onClick={onClose} aria-label="Close client" aria-keyshortcuts="Escape">
              <X size={18} aria-hidden="true" />
            </button>
          )}
        </div>
        {state.status === "ready" && (
          <p className="enq-eyebrow">{["Client", state.file.person.role ?? null].filter((part): part is string => part !== null).join(" · ")}</p>
        )}
        <h2 className={state.status === "loading" ? "vv-sr-only" : `enq-panel__name${heading.length > LONG_NAME ? " cl-name--long" : ""}`} id={headingId} ref={props.headingRef} tabIndex={-1}>
          {heading}
        </h2>
        {state.status === "loading" && <ActivityStatus variant="panel">Opening client…</ActivityStatus>}
        {state.status === "missing" && (
          <p className="enq-next__hint">This client is not on this venue’s record, or has been removed.</p>
        )}
        {state.status === "refused" && (
          <p className="enq-next__hint">
            This person is in the People Book, which your role does not open. Someone in one of these roles can open it: {WHO_CAN_OPEN_WORDS}.
          </p>
        )}
        {state.status === "no-venue" && (
          <p className="enq-next__hint">
            Your account is not connected to one venue, and each venue keeps its own record of them. Open them from an account at the venue.
          </p>
        )}
        {state.status === "signed-out" && (
          <>
            <p className="enq-next__hint" role="alert">Sign in again, then open this client. Nothing here has changed.</p>
            {tryAgain}
          </>
        )}
        {state.status === "error" && (
          <>
            <p className="enq-next__hint" role="alert">This client’s history could not be read, so nothing of it is shown.</p>
            {tryAgain}
          </>
        )}
        {state.status === "ready" && <ClientFileBody {...props} file={state.file} merged={state.merged} />}
      </div>
    </section>
  );
}

function nameOf(file: LiveClientFile): string {
  return file.person.name ?? file.person.emails[0] ?? file.person.phones[0] ?? "No name recorded";
}

function ClientFileBody(props: ClientPanelProps & { readonly file: LiveClientFile; readonly merged: MergedClientFile | null }): ReactElement {
  const { file, merged, canSeeCommercial, nowMs } = props;
  const auth = useAuthStore();
  const diary = opensDiary(auth.user);
  const events = canReadInternalEventData(auth);
  // Their calls and notes have a list of their own, for whoever may read it, and are not told twice.
  const venueId = noteVenueOf(auth.user);
  const personId = file.person.records.find((record) => record.kind === "contact")?.id;
  const notes = venueId !== null && personId !== undefined && mayNoteOn("contact", auth.user, venueId) ? { venueId, personId } : null;
  const notesApart = notes !== null;
  const reader = useMemo<FileReader>(() => ({ commercial: canSeeCommercial, diary, events, notesApart }), [canSeeCommercial, diary, events, notesApart]);
  const view = useMemo(() => fileView(file, reader, nowMs), [file, reader, nowMs]);
  const { person } = file;
  const mergedOn = merged === null ? null : venueDate(merged.mergedAt);
  const records = recordsWords(person.records);
  const notShown = notShownWords(reader);
  const empty = view.toCome.length === 0 && view.history.length === 0;
  const elsewhere = empty ? null : elsewhereWords(file, reader);
  const line = (entry: FileLine, dated: string): ReactElement => <Line key={entry.key} line={entry} dated={dated} {...props} />;

  return (
    <>
      {person.organisation !== null && person.organisation !== undefined && <p className="cl-organisation">{person.organisation}</p>}
      {merged !== null && (
        <p className="cl-said" role="status">
          The person you opened was joined to {merged.mergedInto.name}{mergedOn === null ? "" : ` on ${mergedOn}`}. This is their file.
        </p>
      )}
      {!file.complete && (
        <p className="cl-said" role="note">
          This is not the whole history. They have more linked records than one page follows, so other enquiries, and what came of them, may be missing.
        </p>
      )}
      {elsewhere !== null && <p className="cl-said" role="note">{elsewhere}</p>}
      {(person.emails.length > 0 || person.phones.length > 0) ? (
        <div className="enq-contact cl-reach">
          {person.emails.map((email) => <a key={email} href={`mailto:${email}`}>{email}</a>)}
          {person.phones.map((phone) => <a key={phone} href={telHref(phone)}>{phone}</a>)}
        </div>
      ) : <p className="enq-next__hint">No email address or phone number is recorded.</p>}
      {records !== "" && <p className="cl-records">{records}</p>}

      {view.facts.length > 0 && (
        <dl className="enq-facts cl-facts">
          {view.facts.map((fact) => (
            <div key={fact.label}>
              <dt>{fact.label}</dt>
              <dd className={fact.tone === "muted" ? "enq-facts__muted" : fact.tone === "words" ? "enq-facts__room" : undefined}>{fact.value}</dd>
            </div>
          ))}
        </dl>
      )}

      {view.toCome.length > 0 && (
        <section className="enq-section">
          <h3>Still to come</h3>
          <ol className="cl-lines">{view.toCome.map((entry) => line(entry, entry.when))}</ol>
        </section>
      )}
      {notes !== null && <NotesOn venueId={notes.venueId} thing={{ kind: "contact", id: notes.personId }} className="enq-section" />}
      <section className="enq-section">
        <h3>History</h3>
        {view.history.length === 0 && (
          <p className="enq-next__hint">
            {empty ? nothingWords(file, reader) : "Nothing before what is still to come."}
          </p>
        )}
        {view.history.map((year) => (
          <section key={year.year} aria-label={year.year} className="cl-year">
            <h4>{year.year}</h4>
            <ol className="cl-lines">{year.lines.map((entry) => line(entry, entry.whenInYear))}</ol>
          </section>
        ))}
        {notShown !== null && <p className="cl-not-shown">{notShown}</p>}
      </section>

      {file.layouts !== undefined && file.layouts.length > 0 && (
        <section className="enq-section">
          <h3>Layouts</h3>
          <ul className="cl-list">
            {file.layouts.map((layout) => <LayoutItem key={layout.id} layout={layout} opens={reader.events} />)}
          </ul>
        </section>
      )}
    </>
  );
}

/** A layout they saved: a step to it in the planner for a role that opens it. */
function LayoutItem({ layout, opens }: { readonly layout: ClientFileLayout; readonly opens: boolean }): ReactElement {
  const words = (
    <>
      <span className="cl-item__title">{layout.name}</span>
      <span className="cl-item__detail">
        {[layout.room, `${layout.pieces.toLocaleString("en-GB")} ${layout.pieces === 1 ? "piece" : "pieces"}`]
          .filter((part): part is string => part !== null).join(" · ")}
      </span>
    </>
  );
  if (!opens) return <li><div className="cl-item cl-item--still">{words}</div></li>;
  return (
    <li>
      <a className="cl-item" href={`/plan/${layout.id}`} target="_blank" rel="noreferrer">
        {words}
        <ArrowUpRight size={16} aria-hidden="true" className="cl-item__go" />
        <span className="vv-sr-only"> (opens in a new tab)</span>
      </a>
    </li>
  );
}

/** One record: what it is, what it says and when, and a step to the desk that
 *  keeps it where this reader opens that desk. */
function Line({ line, dated, onViewEnquiry, onOpenDeal, onOpenProposal }: Pick<ClientPanelProps, "onViewEnquiry" | "onOpenDeal" | "onOpenProposal"> & {
  readonly line: FileLine;
  readonly dated: string;
}): ReactElement {
  const { opening } = line;
  const body: ReactNode = (
    <>
      <span className="cl-line__head">
        <span className="cl-line__what">{line.what}</span>
        <span className={`cl-line__when${line.pressing ? " cl-line__when--pressing" : ""}`}>{dated}</span>
      </span>
      {line.title !== null && <span className="cl-line__title">{line.title}</span>}
      {line.details.length > 0 && <span className="cl-line__detail">{detailWords(line)}</span>}
      {opening !== null && <ChevronRight size={16} aria-hidden="true" className="cl-line__go" />}
    </>
  );
  if (opening === null) return <li><div className="cl-line">{body}</div></li>;
  if (opening.kind === "page") {
    return <li><Link className="cl-line cl-line--opens" to={opening.href} aria-label={lineLabel(line)}>{body}</Link></li>;
  }
  const open = opening.kind === "enquiry" ? onViewEnquiry : opening.kind === "deal" ? onOpenDeal : onOpenProposal;
  return (
    <li>
      <button type="button" className="cl-line cl-line--opens" aria-label={lineLabel(line)} onClick={() => { open(opening.id); }}>{body}</button>
    </li>
  );
}
