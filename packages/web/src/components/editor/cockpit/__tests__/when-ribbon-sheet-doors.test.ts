import { describe, expect, it } from "vitest";
import { hireDoors } from "@omnitwin/types";
import {
  deriveRibbonHandles,
  moveRibbonHandle,
  ribbonPhaseWrites,
  type RibbonHandle,
  type RibbonPhaseInput,
  type RibbonPhaseWrite,
} from "../when-ribbon-model.js";

// ---------------------------------------------------------------------------
// The hallkeeper's sheet takes Guests in from the event's doors phase, its
// arrival, and never from the end of a Setup (the owner's ruling of 5 December
// 2026; hireDoors in @omnitwin/types). One booking walked through the When
// ribbon's own functions: typed as the doors, 18:00 to 23:00, its start then
// pulled back to 15:00 to take in the set-up, as the ruling asks.
//
// Every event the product makes already holds an untimed arrival and an
// untimed clear-down among its default phases. The ribbon reads only timed
// phases, so it asks to create them, the server refuses a second of either
// kind, and the writes, sent one at a time, stop there.
// ---------------------------------------------------------------------------

const MINUTE_MS = 60_000;
const at = (iso: string): number => Date.parse(iso);
// Saturday 19 September 2026, BST: 18:00 on the clock is 17:00 UTC.
const TYPED = { startMs: at("2026-09-19T17:00:00.000Z"), endMs: at("2026-09-19T22:00:00.000Z") };
const PULLED = { startMs: at("2026-09-19T14:00:00.000Z"), endMs: TYPED.endMs };
const GUESTS = at("2026-09-19T17:00:00.000Z");
const RIBBON_DOORS = at("2026-09-19T18:00:00.000Z");

const hireOf = (slot: { readonly startMs: number; readonly endMs: number }) =>
  ({ startsAt: new Date(slot.startMs).toISOString(), endsAt: new Date(slot.endMs).toISOString() });

/** What the event's phases are once the ribbon's writes are sent one at a time to an event the product made. */
function saved(writes: readonly RibbonPhaseWrite[], stored: readonly RibbonPhaseInput[]): readonly RibbonPhaseInput[] {
  let current = [...stored];
  for (const write of writes) {
    // The event already has its arrival and its clear-down, untimed: a second is refused, and nothing after it is sent.
    if (write.op === "create" && write.templateKey !== "setup") break;
    const id = write.phaseId ?? `${write.templateKey}-made`;
    const endsAt = new Date(Date.parse(write.startsAt) + write.durationMinutes * MINUTE_MS).toISOString();
    const next: RibbonPhaseInput = { id, templateKey: write.templateKey === "setup" ? null : write.templateKey, name: write.name, startsAt: write.startsAt, endsAt };
    current = [...current.filter((phase) => phase.id !== id), next];
  }
  return current;
}

/** One inner marker let go, moved by `minutes` (none: let go where it stands, as a click does), and saved as the ribbon saves it. */
function release(
  slot: { readonly startMs: number; readonly endMs: number },
  stored: readonly RibbonPhaseInput[],
  marker: RibbonHandle,
  minutes: number,
) {
  const shown = deriveRibbonHandles(slot, stored);
  const from = marker === "doors" ? shown.doorsMs : marker === "live" ? shown.liveMs : shown.clearDownMs;
  const next = moveRibbonHandle(shown, marker, from + minutes * MINUTE_MS);
  return { shown, after: saved(ribbonPhaseWrites(next, stored), stored) };
}

const spans = (phases: readonly RibbonPhaseInput[]): string[][] => phases.map((phase) => [phase.name, phase.startsAt, phase.endsAt]);

describe("the sheet's doors after the When ribbon saves a booking typed as the doors", () => {
  it("a plain click saves the ribbon's own Setup, 18:00 to 19:00, and no arrival: the sheet keeps the booking's start", () => {
    const { shown, after } = release(TYPED, [], "live", 0);
    expect(shown.doorsMs).toBe(RIBBON_DOORS);
    expect(spans(after)).toEqual([["Setup", "2026-09-19T17:00:00.000Z", "2026-09-19T18:00:00.000Z"]]);
    expect(hireDoors(hireOf(TYPED), after)).toBeNull();
  });

  it("never prints the doors at 19:00, an hour after the guests, once the start is pulled to 15:00 and any marker is let go", () => {
    const clicked = release(TYPED, [], "live", 0).after;
    const [setup] = clicked;
    if (setup === undefined) throw new Error("the click saved a Setup");
    // Wherever the Diary left the Setup when the start moved: opened with the new start, keeping its end, or where it stood.
    const placements: readonly (readonly RibbonPhaseInput[])[] = [clicked, [{ ...setup, startsAt: "2026-09-19T14:00:00.000Z" }]];
    let lets = 0;
    for (const stored of placements) {
      for (const marker of ["doors", "live", "clear-down"] as const) {
        for (const minutes of [0, 15]) {
          const label = `${stored[0]?.startsAt ?? "?"}, ${marker} moved ${String(minutes)} min`;
          const { shown, after } = release(PULLED, stored, marker, minutes);
          // The ribbon draws its Doors at the Setup's end, an hour after the guests come.
          expect(shown.doorsMs, label).toBe(RIBBON_DOORS);
          // It saves the Setup from the new start, 15:00, to where its Doors now stand.
          const doorsNow = marker === "doors" ? RIBBON_DOORS + minutes * MINUTE_MS : RIBBON_DOORS;
          expect(spans(after), label).toEqual([["Setup", "2026-09-19T14:00:00.000Z", new Date(doorsNow).toISOString()]]);
          // No doors phase is saved, so the sheet reads the booking's start, 15:00, never 19:00 or later.
          expect(hireDoors(hireOf(PULLED), after), label).toBeNull();
          lets += 1;
        }
      }
    }
    expect(lets).toBe(12);
  });

  it("reads the doors phase once it is saved, at the time the guests come", () => {
    const stored: readonly RibbonPhaseInput[] = [
      { id: "setup", templateKey: null, name: "Setup", startsAt: "2026-09-19T14:00:00.000Z", endsAt: "2026-09-19T18:00:00.000Z" },
      { id: "arrival", templateKey: "arrival", name: "Arrival", startsAt: new Date(GUESTS).toISOString(), endsAt: "2026-09-19T17:30:00.000Z" },
    ];
    expect(deriveRibbonHandles(PULLED, stored).doorsMs).toBe(GUESTS);
    expect(hireDoors(hireOf(PULLED), stored)?.guestsIn).toBe(new Date(GUESTS).toISOString());
  });
});
