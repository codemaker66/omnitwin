import type { DeviceRecords } from "../records/types.js";
import type { Scope } from "../records/scope.js";
import { guestsBegun, notPlaced, onGuests, type GuestsAsk, type GuestsEvent, type GuestsPlace, type GuestsState } from "./guests.js";

// ---------------------------------------------------------------------------
// The machine of a plan's guests in a page (guests.ts): it is told what stands
// on the device, what it decides is written there, and only then is anything
// asked for. What nobody could write down is never sent.
// ---------------------------------------------------------------------------

/** How the page has the plan open now. */
export interface GuestsOf { readonly scope: Scope; readonly at: GuestsPlace }

export interface GuestsParts {
  readonly records: Pick<DeviceRecords, "guests" | "placeGuests">;
  /** By a clock that only goes on. */
  readonly now: () => number;
  readonly newId: () => string;
  /** Null: no plan is open, or the page has ended. */
  readonly of: () => GuestsOf | null;
  readonly ask: (ask: GuestsAsk) => void;
  readonly wait: (afterMs: number) => void;
  readonly checkPlan: () => void;
}

/** Another tab writes in the same moment: what it wrote is looked at, and then it is judged afresh. */
const LOOKS_MOST = 5;

export class GuestsPage {
  private now: GuestsState;

  constructor(private readonly parts: GuestsParts) {
    this.now = guestsBegun(parts.now());
  }

  get state(): GuestsState { return this.now; }

  /** Another person is here, or another plan: what was known of the last one's guests is known of nobody's. An answer that is still on its way is not theirs either. */
  forget(): void {
    this.now = { ...guestsBegun(this.parts.now()), requests: this.now.requests };
  }

  /** Whether other guests stand on the device by it. */
  hears(event: GuestsEvent): boolean {
    let next: GuestsEvent | null = event, hasPlaced = false;
    for (let looks = 0; next !== null; ) {
      const { records, newId, now } = this.parts, open = this.parts.of();
      if (open === null) break;
      const { scope, at } = open, look = records.guests(scope, at.slot);
      const { state, place, effects } = onGuests(this.now, next, { at, look, now: now(), newId });
      if (place !== null) {
        const placed = records.placeGuests({ scope, over: look.mark, slot: at.slot, ...place });
        if (placed === "moved" && ++looks < LOOKS_MOST) continue;
        if (placed !== "placed") {
          this.now = notPlaced(state);
          break;
        }
        hasPlaced ||= place.set !== undefined;
      }
      this.now = state;
      for (const effect of effects) {
        if (effect.type === "ask") this.parts.ask(effect.ask);
        else if (effect.type === "wait") this.parts.wait(effect.afterMs);
        else this.parts.checkPlan();
      }
      next = place === null ? null : { type: "stands" };
      looks = 0;
    }
    return hasPlaced;
  }
}
