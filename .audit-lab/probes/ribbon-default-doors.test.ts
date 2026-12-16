import { describe, expect, it } from "vitest";
import { hireDoors } from "@omnitwin/types";
import {
  deriveRibbonHandles,
  ribbonPhaseWrites,
  type RibbonPhaseInput,
  type RibbonPhaseWrite,
} from "../when-ribbon-model.js";

// Lab probe, never committed: where a timed doors phase can come from on the
// ribbon as it stands. An event the product makes holds an untimed arrival,
// so the ribbon's ask to create one is refused (the case beside this file).
// An event with no arrival row at all (as the seed writes its events) takes
// the ribbon's create: a plain click saves the arrival at the Doors the ribbon
// draws, its own default an hour after the start, and the sheet then reads it.

const MINUTE_MS = 60_000;
const at = (iso: string): number => Date.parse(iso);
// 18:00 to 23:00 BST, typed as the doors.
const TYPED = { startMs: at("2026-09-19T17:00:00.000Z"), endMs: at("2026-09-19T22:00:00.000Z") };

function savedEverything(writes: readonly RibbonPhaseWrite[], stored: readonly RibbonPhaseInput[]): readonly RibbonPhaseInput[] {
  let current = [...stored];
  for (const write of writes) {
    const id = write.phaseId ?? `${write.templateKey}-made`;
    const endsAt = new Date(Date.parse(write.startsAt) + write.durationMinutes * MINUTE_MS).toISOString();
    current = [...current.filter((phase) => phase.id !== id), { id, templateKey: write.templateKey === "setup" ? null : write.templateKey, name: write.name, startsAt: write.startsAt, endsAt }];
  }
  return current;
}

describe("the ribbon's default doors on an event with no arrival row", () => {
  it("a plain click saves the arrival at the ribbon's default, 19:00, and the sheet reads it as guests in", () => {
    const shown = deriveRibbonHandles(TYPED, []);
    const after = savedEverything(ribbonPhaseWrites(shown, []), []);
    console.log(JSON.stringify(after.map((phase) => [phase.name, phase.startsAt, phase.endsAt])));
    expect(after.find((phase) => phase.templateKey === "arrival")?.startsAt).toBe("2026-09-19T18:00:00.000Z");
    expect(hireDoors({ startsAt: new Date(TYPED.startMs).toISOString(), endsAt: new Date(TYPED.endMs).toISOString() }, after)?.guestsIn)
      .toBe("2026-09-19T18:00:00.000Z");
  });
});
