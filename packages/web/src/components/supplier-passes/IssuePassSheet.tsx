import { useCallback, useId, useMemo, useRef, useState, type FormEvent, type ReactElement } from "react";
import { createPortal } from "react-dom";
import { SUPPLIER_PASS_LINE_TITLES, supplierTrade } from "@omnitwin/types";
import { X } from "lucide-react";
import { ApiError } from "../../api/client.js";
import {
  createSupplierPass,
  makeSupplierPassLink,
  type SupplierPassBoard,
  type SupplierPassLine,
  type SupplierPassScopeItem,
  type SupplierPassSummary,
} from "../../api/supplier-coordination.js";
import { saveMayHaveLanded } from "../../lib/may-have-landed.js";
import { useFocusTrap } from "../../lib/use-focus-trap.js";
import { ActivityIndicator, ActivityStatus } from "../shared/Activity.js";
import {
  arrivalChoice,
  dayAndTime,
  defaultScope,
  endOfVenueDay,
  lineAsWritten,
  longDay,
  messageCarries,
  needsKeptTogether,
  offerableScope,
  passMessage,
  passState,
  passToReplace,
  roomList,
  sameHolder,
  seeSentence,
  shortDay,
  theirArrival,
  venueDateInput,
} from "./supplier-pass-words.js";

// ---------------------------------------------------------------------------
// The "Issue pass" sheet (A Door for Everyone Outside, stage 1).
//
// Staff choose who the pass is for and which parts of the approved layout go
// on it, see in one sentence what the holder will and will not see, and make
// the pass. Nothing is sent from here: the sheet hands back a message that
// carries the essentials itself (day, arrival, address, who to ask for, the
// link), whichever of them the pass has, for the person to send from their own
// phone or inbox.
//
// The same sheet makes a new link for a pass that already exists, which
// stops the earlier link working.
// ---------------------------------------------------------------------------

export type IssuePassRequest =
  | { readonly mode: "issue"; readonly replace: SupplierPassSummary | null }
  | { readonly mode: "link"; readonly pass: SupplierPassSummary };

type Phase =
  | { readonly kind: "form" }
  | { readonly kind: "working"; readonly step: "pass" | "link" }
  | LinkFailed
  | { readonly kind: "ready"; readonly holder: string; readonly url: string; readonly carries: string; readonly message: string };

/** What a link that was made without its answer coming back has stopped: the pass it took the place of, the
 *  link the holder had, or nothing, for a pass that had none. */
type Stopped = "earlier" | "link" | "nothing";

interface LinkFailed {
  readonly kind: "link_failed";
  readonly packId: string;
  readonly holder: string;
  /** Whether the pass had a link before this sheet was opened. */
  readonly sentBefore: boolean;
  /** Why the last press was refused; null when no answer came to it. */
  readonly refusal: { readonly words: string; readonly withdrawn: boolean } | null;
  /** Set once any press got no answer, until a link is ready: its link may have been made. */
  readonly lost: Stopped | null;
  /** The pass that the last press asked to withdraw. */
  readonly named: string | null;
  /** The arrivals on the pass, for the message once a link is made. */
  readonly arrivals: readonly Arrival[];
}

type CopyState = "idle" | "message" | "link" | "blocked";

type Contact = { readonly name: string; readonly phone: string | null } | null;
type Arrival = { readonly title: string; readonly window: string };

const OTHER = "other";

interface Holder {
  readonly supplierId: string | null;
  readonly name: string;
}

function holderKeyFor(supplierId: string): string {
  return `supplier:${supplierId}`;
}

/** The holder's earlier pass that a fresh one takes the place of: the one asked for while it
 *  still opens, else the one of theirs that does, else the one asked for unless it was
 *  withdrawn, else their newest that was not, which may be a draft or one that has ended.
 *  The fresh pass itself is never its own earlier one. */
function earlierPass(
  passes: readonly SupplierPassSummary[], holder: Holder, asked: SupplierPassSummary | null, freshPassId: string | null,
): SupplierPassSummary | null {
  const others = passes.filter((pass) => pass.id !== freshPassId);
  const named = asked !== null && sameHolder(asked, holder) ? others.find((pass) => pass.id === asked.id) ?? asked : null;
  const theirs = passToReplace(others, holder);
  if (named === null || theirs === null) return named ?? theirs;
  if (passState(named) === "live") return named;
  return passState(theirs) === "live" || passState(named) === "withdrawn" ? theirs : named;
}

function absoluteLink(shareUrl: string): string {
  try {
    return new URL(shareUrl, window.location.origin).toString();
  } catch {
    return shareUrl;
  }
}

function refusalWords(err: unknown, fallback: string): string {
  if (err instanceof ApiError) {
    if (err.status === 401) return "Your sign-in has ended. Sign in again, then make it from the board.";
    if (err.status === 403) return "Only the events team can issue passes. Ask one of them to make it.";
    // The API's refusals for a stop date or a withdrawn pass are written to
    // be read: they say what to choose instead.
    if (err.status === 409 || err.status === 422) return err.message;
  }
  return fallback;
}

/** What became of a link that was not handed over. One whose answer was lost is never called not
 *  made, and what it may have stopped is said until a link is ready. */
function linkFailedWords({ holder, sentBefore, refusal, lost }: LinkFailed): string {
  const stopped = lost === "earlier" ? "their earlier pass has already stopped working"
    : lost === "link" ? "the link they have has already stopped working" : null;
  if (refusal === null) {
    return `${sentBefore ? `No answer came about the new link for ${holder}` : `The pass for ${holder} was made, but no answer came about its link`}. Nothing was sent. ${
      stopped === null ? "" : `If the link was made after all, ${stopped}. `}Make the link again before you close this.`;
  }
  if (lost === null) return `${sentBefore ? `No new link was made for ${holder}` : `The pass for ${holder} was made, but its link was not`}. ${refusal.words}`;
  return `The last try for ${holder} was refused. ${refusal.words} No answer came to the try before${stopped === null ? ", so there may be a link that nobody has" : `: if that link was made after all, ${stopped}`}.${
    refusal.withdrawn ? "" : " Make them a link that works, here or from the board."}`;
}

function arrivalsOf(items: readonly { readonly title: string; readonly arrivalWindow: string | null }[]): readonly Arrival[] {
  return items.flatMap((item) => item.arrivalWindow === null ? [] : [{ title: item.title, window: item.arrivalWindow }]);
}

const ON_THE_PASS = "Its time, door and room go on the pass; its contact and note stay on the Day Board.";

/** Why the arrival stands as it does, under the choice. */
function arrivalHint(why: "earlier" | "name" | "none" | "gone" | "picked", chosen: boolean): string {
  switch (why) {
    case "name": return `Chosen because it is the only one there under this name. ${ON_THE_PASS}`;
    case "earlier": return `The one their earlier pass was made with. ${ON_THE_PASS}`;
    case "gone": return "The one you chose is no longer on the Day Board. Choose again, or leave it off.";
    case "none": return "None there is clearly theirs. Choose theirs, or leave it off.";
    case "picked": return chosen ? ON_THE_PASS : "The pass then has only the times written on the parts above, if there are any.";
  }
}

/** The parts a fresh pass for this holder starts with: their parts on the
 *  latest plan, plus any general note their earlier pass already carried. A
 *  catering part (`catering`) whose own words the event's lines stand in for is
 *  known on the earlier pass by the line every one of them brings. */
export function startingScope(
  scope: readonly SupplierPassScopeItem[],
  holder: Holder | null,
  replace: SupplierPassSummary | null,
  catering: ReadonlySet<string> = new Set(),
): ReadonlySet<string> {
  if (holder === null) return new Set();
  const chosen = new Set(defaultScope(scope, holder.supplierId));
  if (replace !== null) {
    const carried = new Set(replace.items.map((item) => item.title));
    for (const item of offerableScope(scope, holder.supplierId)) {
      if (carried.has(item.title) || (catering.has(item.instructionId) && carried.has(SUPPLIER_PASS_LINE_TITLES.guests))) {
        chosen.add(item.instructionId);
      }
    }
  }
  return chosen;
}

export function IssuePassSheet({ board, request, onClose }: {
  readonly board: SupplierPassBoard;
  readonly request: IssuePassRequest;
  readonly onClose: (changed: boolean) => void;
}): ReactElement {
  const headingId = useId();
  const trap = useFocusTrap<HTMLDivElement>();
  const messageRef = useRef<HTMLTextAreaElement>(null);
  const changedRef = useRef(false);
  const lostRef = useRef<Stopped | null>(null);
  const timeZone = board.venueTimeZone;

  const onPlanIds = useMemo(
    () => new Set(board.scope.map((item) => item.supplierId).filter((id): id is string => id !== null)),
    [board.scope],
  );
  const onPlan = useMemo(() => board.suppliers.filter((entry) => onPlanIds.has(entry.id)), [board.suppliers, onPlanIds]);
  const others = useMemo(() => board.suppliers.filter((entry) => !onPlanIds.has(entry.id)), [board.suppliers, onPlanIds]);
  const supplierFor = useCallback(
    (key: string): Holder | null => {
      const entry = board.suppliers.find((s) => holderKeyFor(s.id) === key);
      return entry === undefined ? null : { supplierId: entry.id, name: entry.name };
    },
    [board.suppliers],
  );

  const explicitReplace = request.mode === "issue" ? request.replace : null;

  // Who the sheet opens on: the holder of the pass being replaced, else the
  // first supplier on the plan who has no pass yet, so the usual next pass is
  // one tap away.
  const [initial] = useState((): { readonly key: string; readonly otherName: string; readonly addressedTo: string } => {
    if (explicitReplace !== null) {
      const entry = explicitReplace.supplierId === null ? undefined : board.suppliers.find((s) => s.id === explicitReplace.supplierId);
      return entry === undefined
        ? { key: OTHER, otherName: explicitReplace.title, addressedTo: explicitReplace.contactName ?? "" }
        : { key: holderKeyFor(entry.id), otherName: "", addressedTo: explicitReplace.contactName ?? entry.contactName ?? "" };
    }
    const waiting = onPlan.find((entry) => !board.passes.some((pass) => passState(pass) !== "withdrawn" && pass.supplierId === entry.id));
    const first = waiting ?? onPlan[0];
    return first === undefined
      ? { key: "", otherName: "", addressedTo: "" }
      : { key: holderKeyFor(first.id), otherName: "", addressedTo: first.contactName ?? "" };
  });

  // Lines from the event's own record, where the API sends them: the parts
  // they go with, and the arrivals on the Day Board.
  const { eventLines } = board;
  const catering = useMemo(() => new Map((eventLines?.catering ?? []).map((part) => [part.instructionId, part])), [eventLines]);
  const cateringIds = useMemo(() => new Set(catering.keys()), [catering]);
  const dietary = eventLines?.dietary;

  const [holderKey, setHolderKey] = useState(initial.key);
  const [otherName, setOtherName] = useState(initial.otherName);
  const [addressedTo, setAddressedTo] = useState(initial.addressedTo);
  const [chosen, setChosen] = useState<ReadonlySet<string>>(() => startingScope(
    board.scope,
    initial.key === OTHER ? { supplierId: null, name: initial.otherName } : supplierFor(initial.key),
    explicitReplace,
    cateringIds,
  ));
  // Whether somebody whose trade the file cannot tell is the caterer: null until the office says.
  const [catererAnswer, setCatererAnswer] = useState<boolean | null>(null);
  // Null until somebody chooses: the arrival is then the one that is theirs beyond doubt.
  const [arrivalPick, setArrivalPick] = useState<{ readonly id: string | null } | null>(null);

  const holder = useMemo((): Holder | null => {
    if (holderKey === OTHER) {
      const name = otherName.trim();
      return name.length === 0 ? null : { supplierId: null, name };
    }
    return supplierFor(holderKey);
  }, [holderKey, otherName, supplierFor]);

  const replace = useMemo((): SupplierPassSummary | null => {
    return holder === null ? null : earlierPass(board.passes, holder, explicitReplace, null);
  }, [board.passes, explicitReplace, holder]);

  const offerable = useMemo(() => {
    if (holderKey === OTHER) return offerableScope(board.scope, null);
    const supplier = supplierFor(holderKey);
    return supplier === null ? [] : offerableScope(board.scope, supplier.supplierId);
  }, [board.scope, holderKey, supplierFor]);

  const defaultDate = venueDateInput(board.defaultExpiresAt, timeZone);
  const latestDate = venueDateInput(board.latestExpiresAt, timeZone);
  const todayDate = venueDateInput(new Date().toISOString(), timeZone);
  const [untilDate, setUntilDate] = useState(defaultDate);

  const [phase, setPhase] = useState<Phase>({ kind: "form" });
  const [error, setError] = useState<string | null>(null);
  const [copy, setCopy] = useState<CopyState>("idle");

  const chooseHolder = useCallback((key: string) => {
    setHolderKey(key);
    setCatererAnswer(null);
    setArrivalPick(null);
    setError(null);
    if (key === OTHER || key === "") {
      setChosen(new Set());
      setAddressedTo("");
      return;
    }
    const next = supplierFor(key);
    const entry = board.suppliers.find((s) => holderKeyFor(s.id) === key);
    const carried = next !== null && explicitReplace !== null && sameHolder(explicitReplace, next) ? explicitReplace : null;
    setChosen(startingScope(board.scope, next, carried, cateringIds));
    setAddressedTo(carried?.contactName ?? entry?.contactName ?? "");
  }, [board.scope, board.suppliers, cateringIds, explicitReplace, supplierFor]);

  const togglePart = useCallback((instructionId: string) => {
    setChosen((previous) => {
      const next = new Set(previous);
      if (next.has(instructionId)) next.delete(instructionId);
      else next.add(instructionId);
      return next;
    });
  }, []);

  const chosenItems = useMemo(
    () => offerable.filter((item) => chosen.has(item.instructionId)),
    [chosen, offerable],
  );

  // How many guests need what goes to a caterer alone. The trade on file says who is one; where it cannot,
  // somebody has to say, unless a pass that the office made for them already gives them the needs.
  const onFile = holder === null ? null : board.suppliers.find((entry) => entry.id === holder.supplierId)?.category ?? null;
  const trade = supplierTrade(onFile);
  const feeds = trade !== "untold" ? trade === "caterer" : catererAnswer ?? (replace?.eventLines?.dietary?.given === true ? true : null);
  const asksCaterer = dietary !== undefined && holder !== null && trade === "untold" && chosenItems.some((item) => catering.has(item.instructionId));
  const linesOf = (instructionId: string): readonly SupplierPassLine[] => {
    const { lines = [] } = catering.get(instructionId) ?? {};
    return dietary === undefined || feeds === true ? lines : lines.filter((line) => line.kind !== "dietary");
  };

  // The arrival that goes on the pass: the one chosen, else the one the pass it
  // replaces was made with, else the only one under their name. One that has
  // gone from the Day Board meanwhile goes on no pass, and the sheet says so.
  const dueAt = useMemo(() => {
    const arrivals = eventLines?.arrivals ?? [];
    const named = holder === null ? null : theirArrival(arrivals, holder.name);
    const earlier = arrivals.find((arrival) => arrival.id === replace?.eventLines?.arrivalId) ?? null;
    if (arrivalPick === null) return { arrival: earlier ?? named, why: earlier !== null ? "earlier" as const : named !== null ? "name" as const : "none" as const };
    const picked = arrivals.find((arrival) => arrival.id === arrivalPick.id) ?? null;
    return { arrival: picked, why: picked === null && arrivalPick.id !== null ? "gone" as const : "picked" as const };
  }, [arrivalPick, eventLines, holder, replace]);

  // The stop date: the server's own default when untouched, else the end of
  // the chosen day on the venue's clock, never past the latest allowed.
  const untilProblem = useMemo((): string | null => {
    if (untilDate.length === 0) {
      return board.defaultExpiresAt === null
        ? "The event has no date in the Diary yet, so choose the day this pass stops working."
        : "Choose the day this pass stops working.";
    }
    if (untilDate < todayDate) return "That day has passed. Choose today or later.";
    if (latestDate.length > 0 && untilDate > latestDate) {
      return `A pass can stay open until ${shortDay(board.latestExpiresAt, timeZone) ?? latestDate} at the latest.`;
    }
    return null;
  }, [board.defaultExpiresAt, board.latestExpiresAt, latestDate, timeZone, todayDate, untilDate]);

  const expiresAtToSend = useMemo((): string | undefined => {
    if (board.defaultExpiresAt !== null && untilDate === defaultDate) return undefined;
    const end = endOfVenueDay(untilDate, timeZone);
    if (end === null) return undefined;
    const latest = Date.parse(board.latestExpiresAt);
    return new Date(Number.isFinite(latest) ? Math.min(end.getTime(), latest) : end.getTime()).toISOString();
  }, [board.defaultExpiresAt, board.latestExpiresAt, defaultDate, timeZone, untilDate]);

  const blocker = holder === null
    ? holderKey === OTHER ? "Write the name of the person or firm the pass is for." : "Choose who the pass is for."
    : chosenItems.length === 0
      ? "Tick at least one part to put on the pass."
      : asksCaterer && feeds === null
        ? `Say whether ${holder.name} is the caterer.`
        : untilProblem;

  const sentence = holder === null ? null : seeSentence({
    holder: holder.name,
    day: longDay(board.eventStartsAt, timeZone),
    rooms: roomList(board.rooms),
    parts: chosenItems.length,
    arrivals: arrivalsOf(chosenItems).length,
    due: dueAt.arrival?.arrivalWindow ?? null,
    hasAddress: board.venueAddress !== null,
    contact: board.issuer,
  });

  const working = phase.kind === "working";

  const close = useCallback(() => {
    if (working) return;
    onClose(changedRef.current);
  }, [onClose, working]);

  const finish = useCallback((input: {
    readonly holder: string;
    readonly shareUrl: string;
    readonly expiresAt: string | null;
    readonly arrivals: readonly Arrival[];
    readonly contact: Contact;
  }) => {
    const url = absoluteLink(input.shareUrl);
    const facts = {
      day: longDay(board.eventStartsAt, timeZone),
      rooms: roomList(board.rooms),
      address: board.venueAddress,
      arrivals: input.arrivals,
      contact: input.contact,
    };
    setCopy("idle");
    setPhase({
      kind: "ready",
      holder: input.holder,
      url,
      carries: messageCarries(facts),
      message: passMessage({ venueName: board.venueName, ...facts, url, until: shortDay(input.expiresAt, timeZone) }),
    });
  }, [board.eventStartsAt, board.rooms, board.venueAddress, board.venueName, timeZone]);

  const makeLink = useCallback((input: {
    readonly packId: string;
    readonly holder: string;
    readonly supersedesPackId: string | null;
    readonly sentBefore: boolean;
    readonly arrivals: readonly Arrival[];
    readonly contact: Contact;
  }) => {
    setPhase({ kind: "working", step: "link" });
    setError(null);
    void makeSupplierPassLink(input.packId, input.supersedesPackId === null ? {} : { supersedesPackId: input.supersedesPackId })
      .then((result) => {
        changedRef.current = true;
        finish({ holder: input.holder, shareUrl: result.shareUrl, expiresAt: result.pack.expiresAt, arrivals: input.arrivals, contact: input.contact });
      })
      .catch((err: unknown) => {
        // The link may have been made although its answer was lost, so Close reads the board again.
        changedRef.current = true;
        const before = lostRef.current;
        const stops: Stopped = input.supersedesPackId !== null ? "earlier" : input.sentBefore ? "link" : "nothing";
        // What an earlier press may have stopped stays stopped, whatever this one was for.
        const lost = !saveMayHaveLanded(err) ? before : before === null || before === "nothing" ? stops : before;
        lostRef.current = lost;
        setPhase({
          kind: "link_failed",
          packId: input.packId,
          holder: input.holder,
          sentBefore: input.sentBefore,
          refusal: saveMayHaveLanded(err) ? null
            : { words: refusalWords(err, "Nothing was sent."), withdrawn: err instanceof ApiError && err.code === "SUPPLIER_PACK_NOT_SHAREABLE" },
          lost,
          named: input.supersedesPackId,
          arrivals: input.arrivals,
        });
      });
  }, [finish]);

  const issue = useCallback((event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (working || blocker !== null || holder === null || board.handoff === null) return;
    const arrivals = arrivalsOf(chosenItems);
    const replacing = replace?.id ?? null;
    const addressee = addressedTo.trim();
    setPhase({ kind: "working", step: "pass" });
    setError(null);
    void createSupplierPass({
      handoffPackId: board.handoff.id,
      supplierInstructionIds: chosenItems.map((item) => item.instructionId),
      supplierId: holder.supplierId,
      title: holder.name,
      contactName: addressee.length === 0 ? null : addressee,
      ...(expiresAtToSend === undefined ? {} : { expiresAt: expiresAtToSend }),
      // How many need what goes on the pass only where this sheet has shown it.
      ...(eventLines === undefined ? {} : {
        eventLines: {
          arrivalId: dueAt.arrival?.id ?? null,
          ...(eventLines.dietary === undefined ? {} : { dietaryNumbers: true as const, ...(asksCaterer && feeds !== null ? { holderIsCaterer: feeds } : {}) }),
        },
      }),
    })
      .then((bundle) => {
        changedRef.current = true;
        makeLink({
          packId: bundle.pack.id, holder: holder.name, supersedesPackId: replacing, sentBefore: false, contact: board.issuer,
          // The Day Board may have moved since this sheet read it: the message says what the pass says.
          arrivals: eventLines === undefined ? arrivals : arrivalsOf(bundle.items),
        });
      })
      .catch((err: unknown) => {
        setPhase({ kind: "form" });
        if (saveMayHaveLanded(err)) {
          // The pass may stand on the board although its answer was lost, so Close reads the board again.
          changedRef.current = true;
          setError("No answer came, so the pass may have been made. Nothing was sent. Close this and look on the board for one marked “Not sent” before you make it again.");
          return;
        }
        setError(refusalWords(err, "The pass could not be made. Nothing was sent. Try again."));
      });
  }, [addressedTo, asksCaterer, blocker, board.handoff, board.issuer, chosenItems, dueAt, eventLines, expiresAtToSend, feeds, holder, makeLink, replace, working]);

  const copyText = useCallback((text: string, which: "message" | "link") => {
    const select = (): void => {
      const area = messageRef.current;
      if (area !== null) {
        area.focus();
        area.select();
      }
      setCopy("blocked");
    };
    const clipboard = typeof navigator === "undefined" ? undefined : navigator.clipboard;
    if (clipboard === undefined || typeof clipboard.writeText !== "function") {
      select();
      return;
    }
    clipboard.writeText(text).then(() => { setCopy(which); }, select);
  }, []);

  const linkPass = request.mode === "link" ? request.pass : null;
  // A pass whose link was never made may stand in for an earlier one: finishing it here withdraws that one too.
  const linkReplaces = linkPass === null || passState(linkPass) !== "draft"
    ? null : earlierPass(board.passes, { supplierId: linkPass.supplierId, name: linkPass.title }, null, linkPass.id);
  const title = phase.kind === "ready"
    ? `Pass ready for ${phase.holder}`
    : linkPass !== null
      ? `${passState(linkPass) === "draft" ? "Make the link" : "New link"} for ${linkPass.title}`
      : explicitReplace !== null ? `Fresh pass for ${explicitReplace.title}` : "Issue pass";

  const wordsFor = (earlier: SupplierPassSummary | null): string | null => {
    if (earlier === null) return null;
    const made = dayAndTime(earlier.createdAt, timeZone) ?? "earlier";
    if (passState(earlier) === "withdrawn") return `This replaces their withdrawn pass from ${made}; their page will say what changed for them.`;
    if (passState(earlier) === "draft") return `Another pass for them, made ${made}, has no link yet. It is withdrawn when this one is made.`;
    return `Their earlier pass, made ${made}, stops working when this one is made. What they confirmed on it stays on record, and their page will say what changed for them.`;
  };
  const replaceWords = wordsFor(replace);

  const body = (): ReactElement => {
    if (phase.kind === "ready") {
      return (
        <div className="issue-pass-body">
          <p className="issue-pass-lede">{phase.carries}</p>
          <label className="issue-pass-field">
            <span>Message to send</span>
            <textarea ref={messageRef} readOnly value={phase.message} rows={9} />
          </label>
          <div className="issue-pass-row">
            <button type="button" className="issue-pass-button is-primary" onClick={() => { copyText(phase.message, "message"); }}>
              Copy message
            </button>
            <button type="button" className="issue-pass-button" onClick={() => { copyText(phase.url, "link"); }}>
              Copy link only
            </button>
          </div>
          <p className="issue-pass-status" role="status">
            {copy === "message" ? "Message copied." : copy === "link" ? "Link copied." : copy === "blocked"
              ? "This device would not copy. The message is selected: copy it with your keyboard, or press and hold."
              : ""}
          </p>
          <p className="issue-pass-note">
            The link is shown only here. If you close this before sending it, make a new link from the board; the one here then stops working.
          </p>
          <div className="issue-pass-row is-end">
            <button type="button" className="issue-pass-button" onClick={close}>Done</button>
          </div>
        </div>
      );
    }

    if (phase.kind === "link_failed") {
      const next = linkPass !== null ? linkReplaces : holder === null ? null : earlierPass(board.passes, holder, explicitReplace, phase.packId);
      const waits = phase.lost === null && phase.refusal?.withdrawn !== true;
      return (
        <div className="issue-pass-body">
          <p className="issue-pass-error" role="alert">{linkFailedWords(phase)}</p>
          {waits && <p className="issue-pass-note">{phase.sentBefore ? "The link they have is as it was." : "It waits on the board as “Not sent” until its link is made."}</p>}
          {next !== null && next.id !== phase.named && <p className="issue-pass-note">{wordsFor(next)}</p>}
          <div className="issue-pass-row">
            <button
              type="button"
              className="issue-pass-button is-primary"
              onClick={() => {
                makeLink({
                  packId: phase.packId,
                  holder: phase.holder,
                  supersedesPackId: next?.id ?? null,
                  sentBefore: phase.sentBefore,
                  arrivals: phase.arrivals,
                  contact: linkPass === null ? board.issuer : linkPass.madeBy,
                });
              }}
            >
              Make the link
            </button>
            <button type="button" className="issue-pass-button" onClick={close}>Close</button>
          </div>
        </div>
      );
    }

    if (linkPass !== null) {
      const draft = passState(linkPass) === "draft";
      return (
        <div className="issue-pass-body">
          <div className="issue-pass-decision" data-register="forest">
            <p>
              {draft
                ? `This makes the link for ${linkPass.title}'s pass.`
                : `This makes a new link to ${linkPass.title}'s pass. The link sent before stops working as soon as this one is made.`}
            </p>
            {linkReplaces !== null && <p>{wordsFor(linkReplaces)}</p>}
            <p>Nothing is sent: you copy the message and send it yourself.</p>
            {error !== null && <p className="issue-pass-error" role="alert">{error}</p>}
            <button
              type="button"
              className="issue-pass-button is-primary"
              disabled={working}
              aria-busy={working}
              onClick={() => {
                makeLink({ packId: linkPass.id, holder: linkPass.title, supersedesPackId: linkReplaces?.id ?? null, sentBefore: !draft, arrivals: arrivalsOf(linkPass.items), contact: linkPass.madeBy });
              }}
            >
              {working && <ActivityIndicator size={18} />}
              {working ? "Making the link…" : draft ? "Make the link" : "Make the new link"}
            </button>
          </div>
        </div>
      );
    }

    return (
      <form className="issue-pass-body" onSubmit={issue} noValidate>
        <fieldset className="issue-pass-group" disabled={working}>
          <legend>Who it is for</legend>
          <label className="issue-pass-field">
            <span>Supplier</span>
            <select value={holderKey} onChange={(event) => { chooseHolder(event.target.value); }}>
              {holderKey === "" && <option value="">Choose who the pass is for</option>}
              {onPlan.length > 0 && (
                <optgroup label="Named on this plan">
                  {onPlan.map((entry) => <option key={entry.id} value={holderKeyFor(entry.id)}>{entry.name}</option>)}
                </optgroup>
              )}
              {others.length > 0 && (
                <optgroup label="Other suppliers on file">
                  {others.map((entry) => <option key={entry.id} value={holderKeyFor(entry.id)}>{entry.name}</option>)}
                </optgroup>
              )}
              <option value={OTHER}>Someone not on file</option>
            </select>
          </label>
          {holderKey === OTHER && (
            <label className="issue-pass-field">
              <span>Their name or firm</span>
              {/* Another name is another firm: what was said of the last one is not said of this. */}
              <input value={otherName} maxLength={200} autoComplete="off" onChange={(event) => { setOtherName(event.target.value); setCatererAnswer(null); }} />
            </label>
          )}
          <div className="issue-pass-field">
            <label htmlFor={`${headingId}-addressed`}>Addressed to</label>
            <input
              id={`${headingId}-addressed`}
              value={addressedTo}
              maxLength={160}
              autoComplete="off"
              aria-describedby={`${headingId}-addressed-hint`}
              onChange={(event) => { setAddressedTo(event.target.value); }}
            />
            <small id={`${headingId}-addressed-hint`}>The name their page opens with. Leave it empty to use the contact on file.</small>
          </div>
        </fieldset>

        <fieldset className="issue-pass-group" disabled={working}>
          <legend>What goes on the pass</legend>
          {offerable.length === 0 ? (
            <p className="issue-pass-note">
              {holderKey === OTHER
                ? "Only the plan's general notes can go to someone not on file, and this plan has none. Choose a supplier on the plan instead."
                : "Nothing on the approved layout is for them yet. Choose another supplier, or add their part to the plan and compile it again."}
            </p>
          ) : (
            <ul className="issue-pass-parts">
              {offerable.map((item) => {
                const lines = linesOf(item.instructionId);
                // What to look at before the needs go on, for the office alone.
                const look = dietary === undefined || !lines.some((line) => line.kind === "dietary") ? []
                  : [...(chosen.has(item.instructionId) ? [replace?.eventLines?.dietary?.otherPlanNow ?? null] : []), ...dietary.look].filter((words) => words !== null);
                const lookId = `${headingId}-look-${item.instructionId}`;
                return (
                  <li key={item.instructionId}>
                    <label className="issue-pass-part">
                      <input
                        type="checkbox"
                        checked={chosen.has(item.instructionId)}
                        aria-describedby={look.length === 0 ? undefined : lookId}
                        onChange={() => { togglePart(item.instructionId); }}
                      />
                      <span className="issue-pass-part-text">
                        <strong>{item.title}</strong>
                        {catering.get(item.instructionId)?.inPlaceOfItsWords !== true && <span className="issue-pass-part-detail">{item.detail}</span>}
                        {lines.map((line) => (
                          <span key={line.kind} className="issue-pass-part-detail"><b>{line.title}</b>{`\n${lineAsWritten(line.detail)}`}</span>
                        ))}
                        {dietary !== undefined && catering.has(item.instructionId) && trade === "other" && holder !== null && (
                          <span className="issue-pass-part-detail">{`Dietary needs go to a caterer only, and ${holder.name} is on file as ${onFile ?? ""}.`}</span>
                        )}
                        <span className="issue-pass-part-meta">
                          {item.supplierId === null ? "General note" : "Their part"}
                          {item.arrivalWindow === null ? "" : ` · arrive ${item.arrivalWindow}`}
                          {!catering.has(item.instructionId) ? "" : dietary === undefined ? " · as the event has it now" : " · guests and times as the event has them now"}
                        </span>
                      </span>
                    </label>
                    {look.length > 0 && (
                      <ul className="issue-pass-looks" id={lookId}>{look.map((words) => <li key={words}>{needsKeptTogether(words)}</li>)}</ul>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
          {asksCaterer && (
            <fieldset className="issue-pass-ask">
              <legend>{`Is ${holder.name} the caterer?`}</legend>
              <p className="issue-pass-note">
                {onFile === null || onFile.trim() === "" ? "" : `They are on file as ${onFile}, which does not say. `}Only a caterer is told how many guests need what.
              </p>
              <label>
                <input type="radio" name={`${headingId}-caterer`} checked={feeds === true} onChange={() => { setCatererAnswer(true); }} />
                Yes, they feed the guests
              </label>
              <label>
                <input type="radio" name={`${headingId}-caterer`} checked={feeds === false} onChange={() => { setCatererAnswer(false); }} />
                No
              </label>
            </fieldset>
          )}
        </fieldset>

        {eventLines !== undefined && (
          <fieldset className="issue-pass-group" disabled={working}>
            <legend>When they arrive</legend>
            {eventLines.arrivals.length === 0 ? (
              <p className="issue-pass-note">
                No supplier is on the Day Board for this event yet. Once they are, their time and door can go on the pass.
              </p>
            ) : (
              <div className="issue-pass-field">
                <label htmlFor={`${headingId}-arrival`}>On the Day Board</label>
                <select
                  id={`${headingId}-arrival`}
                  value={dueAt.arrival?.id ?? ""}
                  aria-describedby={`${headingId}-arrival-hint`}
                  onChange={(event) => { setArrivalPick({ id: event.target.value === "" ? null : event.target.value }); }}
                >
                  <option value="">Leave the arrival off the pass</option>
                  {eventLines.arrivals.map((arrival) => <option key={arrival.id} value={arrival.id}>{arrivalChoice(arrival)}</option>)}
                </select>
                <small id={`${headingId}-arrival-hint`}>{arrivalHint(dueAt.why, dueAt.arrival !== null)}</small>
              </div>
            )}
          </fieldset>
        )}

        <fieldset className="issue-pass-group" disabled={working}>
          <legend>Works until</legend>
          <div className="issue-pass-field">
            <label htmlFor={`${headingId}-until`}>Last day the link opens</label>
            <input
              id={`${headingId}-until`}
              type="date"
              value={untilDate}
              min={todayDate}
              max={latestDate.length > 0 ? latestDate : undefined}
              required
              aria-describedby={`${headingId}-until-hint`}
              onChange={(event) => { setUntilDate(event.target.value); }}
            />
            <small id={`${headingId}-until-hint`}>
              {board.defaultExpiresAt === null
                ? "The event has no date in the Diary yet, so choose one."
                : `Seven days after the event (${shortDay(board.defaultExpiresAt, timeZone) ?? defaultDate}) unless you choose another day.`}
              {` A pass can stay open until ${shortDay(board.latestExpiresAt, timeZone) ?? latestDate} at the latest.`}
            </small>
          </div>
        </fieldset>

        <div className="issue-pass-decision" data-register="forest">
          <h3>What they will see</h3>
          {sentence === null ? (
            <p>Choose who the pass is for to see what it will show them.</p>
          ) : (
            <>
              <p>{sentence.will}</p>
              <p>{sentence.willNot}</p>
            </>
          )}
          {replaceWords !== null && <p>{replaceWords}</p>}
          <p>Nothing is sent: making the pass gives you a message to copy and send yourself.</p>
          {blocker !== null && <p className="issue-pass-why" id={`${headingId}-why`}>{blocker}</p>}
          {error !== null && <p className="issue-pass-error" role="alert">{error}</p>}
          {working && <ActivityStatus>{phase.step === "pass" ? "Making the pass…" : "Making the link…"}</ActivityStatus>}
          <button
            type="submit"
            className="issue-pass-button is-primary"
            disabled={working || blocker !== null}
            aria-busy={working}
            aria-describedby={blocker === null ? undefined : `${headingId}-why`}
          >
            {working && <ActivityIndicator size={18} />}
            {working ? "Making the pass…" : "Make the pass"}
          </button>
        </div>
      </form>
    );
  };

  return createPortal(
    <div
      className="issue-pass-scrim"
      onMouseDown={(event) => { if (event.target === event.currentTarget && phase.kind === "form") close(); }}
    >
      <div
        ref={trap}
        className="issue-pass-sheet"
        data-register="ivory"
        role="dialog"
        aria-modal="true"
        aria-labelledby={headingId}
        onKeyDown={(event) => { if (event.key === "Escape") { event.preventDefault(); close(); } }}
      >
        <header className="issue-pass-header">
          <div>
            <p className="issue-pass-kicker">
              {board.venueName ?? "Supplier pass"}
              {board.eventStartsAt === null ? "" : ` · ${longDay(board.eventStartsAt, timeZone) ?? ""}`}
            </p>
            <h2 id={headingId}>{title}</h2>
          </div>
          <button type="button" className="issue-pass-close" aria-label="Close" disabled={working} onClick={close}>
            <X aria-hidden="true" size={20} />
          </button>
        </header>
        {body()}
      </div>
    </div>,
    document.body,
  );
}
