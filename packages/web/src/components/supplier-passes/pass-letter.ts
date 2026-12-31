import {
  SUPPLIER_PASS_LINE_TITLES,
  defaultSupplierPassExpiry,
  lastPageOf,
  oneEmailAddress,
  supplierPassFacts,
  supplierPassLinkExpiry,
  type SupplierPassArrivalTime,
  type SupplierPassEarlierPage,
  type SupplierPassFacts,
} from "@omnitwin/types";
import type { SupplierPassBoard, SupplierPassSummary } from "../../api/supplier-coordination.js";
import { passState, sameHolder } from "./supplier-pass-words.js";

// ---------------------------------------------------------------------------
// What a pass's email will say, worked out from the board as the page knows it,
// and the address it goes to. The API writes the letter itself, from the pass
// as it is stored and the day as it stands by then; both use the same words
// (@omnitwin/types supplier-pass-message.ts), and the board says what moved.
// ---------------------------------------------------------------------------

const at = (iso: string | null | undefined): Date | null => iso === null || iso === undefined ? null : new Date(iso);

function facts(board: SupplierPassBoard, more: Pick<Parameters<typeof supplierPassFacts>[0], "arrivals" | "contact" | "expiresAt">): SupplierPassFacts {
  return supplierPassFacts({
    venueName: board.venueName, timeZone: board.venueTimeZone, eventStartsAt: board.eventStartsAt, rooms: board.rooms, address: board.venueAddress, ...more,
  });
}

export function factsOfNew(board: SupplierPassBoard, { arrivals, expiresAt }: {
  readonly arrivals: readonly SupplierPassArrivalTime[];
  /** The day chosen for it; undefined for the one the API works out. */
  readonly expiresAt: string | undefined;
}): SupplierPassFacts {
  return facts(board, { arrivals, contact: board.issuer, expiresAt: expiresAt ?? board.defaultExpiresAt });
}

export function factsOfMade(board: SupplierPassBoard, pass: SupplierPassSummary, now: Date): SupplierPassFacts {
  const { eventLines } = board;
  const arrivals = pass.items.flatMap(({ title, arrivalWindow }) => {
    // The Day Board's own time as it is now: the pass may carry an older one.
    const window = title !== SUPPLIER_PASS_LINE_TITLES.arrival || eventLines === undefined ? arrivalWindow
      : eventLines.arrivals.find(({ id }) => id === pass.eventLines?.arrivalId)?.arrivalWindow ?? null;
    return window === null ? [] : [{ title, window }];
  });
  return facts(board, { arrivals, contact: pass.madeBy, expiresAt: madePassStops(board, pass, now)?.toISOString() ?? null });
}

/** The day that the next link to a pass stops, as the API works it out where nobody chooses one. */
export function madePassStops(board: Pick<SupplierPassBoard, "eventLastMomentAt">, pass: Pick<SupplierPassSummary, "issuedAt" | "expiresAt">, now: Date): Date | null {
  const [own, eventLastMoment] = [at(pass.expiresAt), at(board.eventLastMomentAt)];
  // A day chosen for a pass that has had no link yet stands, unless the Diary has moved its event past it.
  const chosenStands = pass.issuedAt === null && (own === null || eventLastMoment === null || own.getTime() >= eventLastMoment.getTime());
  return supplierPassLinkExpiry({ requested: null, own, firstLink: chosenStands, eventLastMoment, now }) ?? defaultSupplierPassExpiry(eventLastMoment);
}

/** The day to ask for with a link that is copied, where the pass's own would come before the event is over: a draft's first
 *  link keeps the day it was made with, and the Diary may have moved the event past it. Undefined where the API's own does. */
export function stopsAnew(board: Pick<SupplierPassBoard, "eventLastMomentAt">, pass: Pick<SupplierPassSummary, "issuedAt" | "expiresAt">, now: Date): string | undefined {
  const [own, eventLastMoment] = [at(pass.expiresAt), at(board.eventLastMomentAt)];
  if (pass.issuedAt !== null || own === null || eventLastMoment === null || own.getTime() >= eventLastMoment.getTime()) return undefined;
  return madePassStops(board, pass, now)?.toISOString();
}

/** The page of theirs that a new link takes the place of, as the API finds it: what this supplier may have had by any of
 *  their passes that no longer opens, or that this press closes. */
export function earlierPageFor(
  passes: readonly SupplierPassSummary[], holder: { readonly supplierId: string | null; readonly name: string }, closes: readonly (SupplierPassSummary | null)[],
): SupplierPassEarlierPage | null {
  return lastPageOf(passes
    .filter((pass) => sameHolder(pass, holder) && (passState(pass) !== "live" || closes.some((closed) => closed?.id === pass.id)))
    .map((pass) => pass.reached ?? null));
}

// --- Whom it goes to -----------------------------------------------------------------

const wholeAddress = (typed: string | null | undefined): string | null => {
  const read = oneEmailAddress(typed ?? "");
  return read.ok ? read.address : null;
};

/** The one whole address in a supplier's record: a new pass for them goes there and nowhere else. */
export function addressOnRecord(board: SupplierPassBoard, supplierId: string | null): { readonly onFile: string | null; readonly address: string | null } {
  const onFile = supplierId === null ? null : board.suppliers.find(({ id }) => id === supplierId)?.email ?? null;
  return { onFile, address: wholeAddress(onFile) };
}

export interface GoesTo {
  /** Null where somebody has to give one. */
  readonly address: string | null;
  /** The one that could not take the last email. */
  readonly refused: string | null;
  /** What the supplier's record has, as somebody typed it there, and the one whole address in it. */
  readonly onFile: string | null;
  readonly record: string | null;
}

/** Where a pass that was made before goes. One that went to them goes where it went; one that did not goes to the address
 *  in their record, which somebody may have mended since; an address that was refused is asked about again. */
export function addressOfMade(board: SupplierPassBoard, pass: SupplierPassSummary): GoesTo {
  const { onFile, address: record } = addressOnRecord(board, pass.supplierId);
  const kept = wholeAddress(pass.contactEmail);
  const email = pass.emailed?.email ?? null;
  const refused = email?.state === "not_sent" && email.why === "address_refused" ? kept : null;
  if (refused !== null) return { address: record === refused ? null : record, refused, onFile, record };
  const went = passState(pass) !== "draft" && email !== null && email.state !== "not_sent";
  return { address: went ? kept ?? record : record ?? kept, refused: null, onFile, record };
}
