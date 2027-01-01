import { useEffect, useRef } from "react";
import { useAuthStore } from "../../stores/auth-store.js";
import type { LoadoutEnd } from "./loadout-captions.js";
import type { NightsEnd } from "./nights/use-night-presses.js";
import type { PricingEnd } from "./pricing/pricing-unsaved.js";
import type { RotaEnd, StaffEnd } from "./rota/rota-unsaved.js";
import type { SetupRecord } from "./setup-unsaved.js";

// ---------------------------------------------------------------------------
// A save can end after the desk that sent it has gone: the person opened
// another desk while it was on its way, and may have come back since. The desk
// on screen then shows a list read before that save, and a form whose words
// (desk-words.ts) have just been let go. So the desk that sent it tells the one
// on screen, which reads its list again and goes on to what was saved, rather
// than offer it a second time.
//
// Only a desk that has gone tells, once, as its save ends. So no desk hears of
// a save of its own, and reading a list again tells nobody anything. A desk
// hears only of the saves of the person signed in, at the venue it shows.
// ---------------------------------------------------------------------------

/** What each desk is told of a save that it did not send itself. */
interface LeftSaves {
  readonly rota: RotaEnd;
  /** The staff drawer, which is closed and opened again over one rota too. */
  readonly staff: StaffEnd;
  readonly pricing: PricingEnd;
  /** A client's setup: the record as the server last told it, if it did. */
  readonly clients: SetupRecord | null;
  /** The page of one reference loadout. */
  readonly loadout: LoadoutEnd;
  /** A look through a night, or the office's close of one. */
  readonly nights: NightsEnd;
}
type Desk = keyof LeftSaves;

/** Whose save it was, and at which venue; null where a desk is of no one venue. */
interface Sender {
  readonly person: string;
  readonly venueId: string | null;
}

type Hear<D extends Desk> = (sender: Sender, end: LeftSaves[D]) => boolean;
const HEARING: { readonly [D in Desk]: Set<Hear<D>> } = { rota: new Set(), staff: new Set(), pricing: new Set(), clients: new Set(), loadout: new Set(), nights: new Set() };

/** Told by a desk that has gone. True when the desk on screen has said what
 *  came of it in the very place that the person is looking at. */
export function tellDeskOnScreen<D extends Desk>(desk: D, sender: Sender, end: LeftSaves[D]): boolean {
  return [...HEARING[desk]].map((hear) => hear(sender, end)).includes(true);
}

/** Heard by the desk on screen, for as long as it is. */
export function useLeftSave<D extends Desk>(desk: D, venueId: string | null, onEnded: (end: LeftSaves[D]) => boolean): void {
  const person = useAuthStore((store) => store.user?.id ?? "");
  const latest = useRef(onEnded);
  latest.current = onEnded;
  useEffect(() => {
    const hear: Hear<D> = (sender, end) => sender.person === person && sender.venueId === venueId && latest.current(end);
    HEARING[desk].add(hear);
    return () => { HEARING[desk].delete(hear); };
  }, [desk, person, venueId]);
}
