import { describe, expect, it } from "vitest";
import { heldLayoutChange, leftBehindWords, restoreReceipt, type CannotSave, type RestoreReceiptInput } from "../editor-save-status.js";

// ---------------------------------------------------------------------------
// What the planner says when work outlives the page or the layout it was made
// in (QoL D-01, D-X3): the restore receipt, the note left when another layout
// opens before the last changes arrived, and what holds a switch when the
// changes could be neither saved nor kept. Plain words; times in the venue's
// zone; "kept on this device" only when the device holds the work.
// ---------------------------------------------------------------------------

const NOW = new Date("2026-10-27T21:43:00Z");

const restoring: RestoreReceiptInput = {
  restored: { changes: 3, editedAt: new Date("2026-10-27T21:41:00Z") },
  isSaving: false,
  isDirty: true,
  isOnline: true,
  keptOnDevice: true,
  lastSavedAt: new Date("2026-10-26T18:00:00Z"),
  now: NOW,
};

describe("the restore receipt", () => {
  it("says how many changes came back, when they were made, and that they are saving", () => {
    expect(restoreReceipt(restoring)).toEqual({
      lead: "Restored 3 changes you made at 21:41 on this device",
      status: "Saving",
      working: true,
    });
    expect(restoreReceipt({ ...restoring, isSaving: true, isDirty: true })).toMatchObject({ status: "Saving", working: true });
  });

  it("then says when they were saved", () => {
    expect(restoreReceipt({ ...restoring, isDirty: false, lastSavedAt: new Date("2026-10-27T21:42:00Z") })).toEqual({
      lead: "Restored 3 changes you made at 21:41 on this device",
      status: "Saved 21:42",
      working: false,
    });
  });

  it("counts one change as one", () => {
    expect(restoreReceipt({ ...restoring, restored: { changes: 1, editedAt: restoring.restored.editedAt } }).lead)
      .toBe("Restored 1 change you made at 21:41 on this device");
  });

  it("names the day when the changes were not made today, in the venue's zone", () => {
    expect(restoreReceipt({ ...restoring, restored: { changes: 2, editedAt: new Date("2026-10-26T21:41:00Z") } }).lead)
      .toBe("Restored 2 changes you made yesterday at 21:41 on this device");
    expect(restoreReceipt({ ...restoring, restored: { changes: 2, editedAt: new Date("2026-10-24T20:41:00Z") } }).lead)
      .toBe("Restored 2 changes you made on Sat 24 Oct at 21:41 on this device");
    // 23:30 in London on the 26th is still the 26th there, though the 27th in some zones.
    expect(restoreReceipt({ ...restoring, restored: { changes: 2, editedAt: new Date("2026-10-26T23:30:00Z") }, now: new Date("2026-10-27T00:10:00Z") }).lead)
      .toBe("Restored 2 changes you made yesterday at 23:30 on this device");
  });

  it("says where the work waits while offline", () => {
    expect(restoreReceipt({ ...restoring, isOnline: false })).toMatchObject({ status: "Offline · kept on this device", working: false });
    expect(restoreReceipt({ ...restoring, isOnline: false, keptOnDevice: false })).toMatchObject({ status: "Offline · kept in this tab" });
  });
});

describe("the note left by another layout opening", () => {
  it("says the changes are kept here and save when that layout opens again", () => {
    expect(leftBehindWords({ roomName: "Grand Hall", kept: true, savesOnReturn: true }))
      .toBe("Your changes to the Grand Hall layout are kept on this device and save when you open it again.");
  });

  it("names the room without a doubled article, and copes without one", () => {
    expect(leftBehindWords({ roomName: "The Saloon", kept: true, savesOnReturn: true }))
      .toBe("Your changes to the Saloon layout are kept on this device and save when you open it again.");
    expect(leftBehindWords({ roomName: null, kept: true, savesOnReturn: true }))
      .toBe("Your changes to that layout are kept on this device and save when you open it again.");
  });

  it("promises no save it cannot make", () => {
    expect(leftBehindWords({ roomName: "Grand Hall", kept: true, savesOnReturn: false }))
      .toBe("Your changes to the Grand Hall layout are kept on this device.");
    expect(leftBehindWords({ roomName: "Grand Hall", kept: false, savesOnReturn: false }))
      .toBe("Your changes to the Grand Hall layout did not reach Venviewer, and this browser could not keep them.");
  });

  it("says that the person's own version is kept, where only what they changed on a newer one is not", () => {
    expect(leftBehindWords({ roomName: "Grand Hall", kept: false, savesOnReturn: false, ownVersionKept: true }))
      .toBe("Your version of the Grand Hall layout is kept on this device. What you changed on the newer version did not reach Venviewer, and this browser could not keep it.");
  });
});

describe("a switch held for changes that are neither saved nor kept", () => {
  it("says why, and offers to try again or to go without them", () => {
    expect(heldLayoutChange("the Saloon", { ownVersion: null, onNewerOnes: 0, inTheOpenOne: true, cannotSave: null })).toEqual({
      heading: "Your changes to this layout have not reached Venviewer yet.",
      body: "This browser cannot keep them on this device, so the Saloon waits until they are saved.",
      actions: [{ id: "try-again", label: "Try again" }, { id: "leave-anyway", label: "Open the Saloon without them" }],
    });
  });

  it("says that the person's own version is kept, where the changes are to a newer one", () => {
    expect(heldLayoutChange("the Saloon", { ownVersion: "kept", onNewerOnes: 0, inTheOpenOne: true, cannotSave: null })).toEqual({
      heading: "What you changed on the newer version has not reached Venviewer yet.",
      body: "Your version is kept on this device. This browser cannot keep both, so the Saloon waits until the changes are saved.",
      actions: [{ id: "try-again", label: "Try again" }, { id: "leave-anyway", label: "Open the Saloon without them" }],
    });
  });

  it("names the person's own version too, where that is on this page alone as well", () => {
    expect(heldLayoutChange("the Saloon", { ownVersion: "here", onNewerOnes: 0, inTheOpenOne: true, cannotSave: null })).toEqual({
      heading: "Your version of this layout, and what you changed on the newer one, have not reached Venviewer yet.",
      body: "This browser cannot keep them on this device, so the Saloon waits.",
      actions: [{ id: "try-again", label: "Try again" }, { id: "leave-anyway", label: "Open the Saloon without them" }],
    });
  });

  it("offers no save that has nothing to send, where the version that is open is not what waits, and brings back what does", () => {
    const actions = [{ id: "bring-back", label: "Bring it back" }, { id: "leave-anyway", label: "Open the Saloon without it" }];
    expect(heldLayoutChange("the Saloon", { ownVersion: "here", onNewerOnes: 0, inTheOpenOne: false, cannotSave: null })).toEqual({
      heading: "Your version of this layout has not reached Venviewer yet.",
      body: "This browser cannot keep it on this device, so the Saloon waits. Bring it back to choose which version goes on.",
      actions,
    });
    expect(heldLayoutChange("the Saloon", { ownVersion: "kept", onNewerOnes: 1, inTheOpenOne: false, cannotSave: null })).toEqual({
      heading: "What you changed on a newer version has not reached Venviewer yet.",
      body: "Your version is kept on this device. This browser cannot keep both, so the Saloon waits. Bring what you changed back to choose which version goes on.",
      actions,
    });
  });

  it("names every version that waits, and says which one comes back first", () => {
    expect(heldLayoutChange("the Saloon", { ownVersion: "here", onNewerOnes: 1, inTheOpenOne: false, cannotSave: null })).toEqual({
      heading: "Your version of this layout, and what you changed on a newer one, have not reached Venviewer yet.",
      body: "This browser cannot keep them on this device, so the Saloon waits. Bring back what you changed last and choose which version goes on. Your own can be brought back after that.",
      actions: [{ id: "bring-back", label: "Bring it back" }, { id: "leave-anyway", label: "Open the Saloon without them" }],
    });
    expect(heldLayoutChange("the Saloon", { ownVersion: "kept", onNewerOnes: 2, inTheOpenOne: false, cannotSave: null })).toEqual({
      heading: "What you changed on newer versions has not reached Venviewer yet.",
      body: "Your version is kept on this device. This browser cannot keep the rest, so the Saloon waits. Bring back what you changed last and choose which version goes on. The rest can be brought back after that.",
      actions: [{ id: "bring-back", label: "Bring it back" }, { id: "leave-anyway", label: "Open the Saloon without them" }],
    });
  });

  it("does not say that a save is all it waits for, where a version beneath is to be chosen after it", () => {
    const said = (ownVersion: "kept" | "here"): readonly string[] => {
      const held = heldLayoutChange("the Saloon", { ownVersion, onNewerOnes: 1, inTheOpenOne: true, cannotSave: null });
      return [held.heading, held.body];
    };
    expect(said("here")).toEqual([
      "Your version of this layout, and what you changed on newer ones, have not reached Venviewer yet.",
      "This browser cannot keep them on this device, so the Saloon waits.",
    ]);
    expect(said("kept")).toEqual([
      "What you changed on newer versions has not reached Venviewer yet.",
      "Your version is kept on this device. This browser cannot keep the rest, so the Saloon waits.",
    ]);
  });

  it("says why, and offers nothing that saves, while nothing can be saved", () => {
    const said = (ownVersion: "kept" | "here" | null, inTheOpenOne: boolean, cannotSave: CannotSave, onNewerOnes = ownVersion === "kept" && !inTheOpenOne ? 1 : 0): readonly string[] => {
      const held = heldLayoutChange("the Saloon", { ownVersion, onNewerOnes, inTheOpenOne, cannotSave });
      return [held.body, ...held.actions.map((action) => action.label)];
    };
    expect(said("here", false, "in-review")).toEqual([
      "This browser cannot keep it on this device, and it cannot be saved now that this layout has gone to the venue and is locked, so the Saloon waits.",
      "Open the Saloon without it",
    ]);
    expect(said("kept", false, "signed-out")).toEqual([
      "Your version is kept on this device. This browser cannot keep both, and what you changed cannot be saved until you sign in, so the Saloon waits.",
      "Open the Saloon without it",
    ]);
    expect(said(null, true, "phase-preview")).toEqual([
      "This browser cannot keep them on this device, and they cannot be saved until you leave the preview, so the Saloon waits.",
      "Open the Saloon without them",
    ]);
    expect(said("kept", true, "in-review")).toEqual([
      "Your version is kept on this device. This browser cannot keep both, and what you changed cannot be saved now that this layout has gone to the venue and is locked, so the Saloon waits.",
      "Open the Saloon without them",
    ]);
  });
});
