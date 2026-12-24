import { describe, expect, it } from "vitest";
import {
  announceDrag,
  beginDrag,
  cancelDrag,
  commitPayload,
  dropDrag,
  ghostValidity,
  moveGhostOutside,
  moveGhostTo,
  nudgeGhost,
  placeInWords,
  type DragEnv,
  type DragState,
  type GhostRect,
} from "../board-drag.js";

// ---------------------------------------------------------------------------
// Board drag state machine (T-493; Canon §8/§15) — one pure reducer shared by
// pointer and keyboard drags. 15-minute absolute snap (1-minute with Shift),
// live ghost validity vs active inks with the reason inline, pencils commit
// on drop, ink requires explicit confirmation ("ink resists"), Esc cancels.
// ---------------------------------------------------------------------------

const LANE_A = "00000000-0000-4000-8000-0000000000a1";
const LANE_B = "00000000-0000-4000-8000-0000000000b2";
const LANE_C = "00000000-0000-4000-8000-0000000000c3";

const T17 = Date.parse("2026-09-18T17:00:00.000Z");
const T18 = Date.parse("2026-09-18T18:00:00.000Z");
const T23 = Date.parse("2026-09-18T23:00:00.000Z");

function env(overrides: Partial<DragEnv> = {}): DragEnv {
  return {
    snapMinutes: 15,
    laneOrder: [LANE_A, LANE_B, LANE_C],
    inksByLane: new Map([
      [LANE_B, [{ id: "ink-b", startMs: T18, endMs: T23, title: "Graduation ball" }]],
    ]),
    isInk: false,
    ...overrides,
  };
}

function lifted(overrides: Partial<Parameters<typeof beginDrag>[0]> = {}): DragState {
  return beginDrag({
    blockId: "hold-1",
    title: "MacLeod wedding",
    mode: "keyboard",
    originSpaceId: LANE_A,
    originStartMs: T17,
    originEndMs: T17 + 4 * 3_600_000,
    isInk: false,
    ...overrides,
  });
}

describe("beginDrag", () => {
  it("lifts into a dragging state whose ghost mirrors the origin", () => {
    const state = lifted();
    expect(state.phase).toBe("dragging");
    if (state.phase !== "dragging") return;
    expect(state.ghost.spaceId).toBe(LANE_A);
    expect(state.ghost.startMs).toBe(T17);
    expect(state.ghost.validity.kind).toBe("ok");
  });
});

describe("moveGhostTo (pointer)", () => {
  it("snaps the proposed start to the absolute quarter and preserves duration", () => {
    const state = moveGhostTo(lifted(), LANE_A, T17 + 7 * 60_000, env());
    if (state.phase !== "dragging") throw new Error("expected dragging");
    expect(state.ghost.startMs).toBe(T17);
    const eightMinutes = moveGhostTo(lifted(), LANE_A, T17 + 8 * 60_000, env());
    if (eightMinutes.phase !== "dragging") throw new Error("expected dragging");
    expect(eightMinutes.ghost.startMs).toBe(T17 + 15 * 60_000);
    expect(eightMinutes.ghost.endMs - eightMinutes.ghost.startMs).toBe(4 * 3_600_000);
  });

  it("uses the 1-minute fine step when the env says so (Shift)", () => {
    const state = moveGhostTo(lifted(), LANE_A, T17 + 7 * 60_000, env({ snapMinutes: 1 }));
    if (state.phase !== "dragging") throw new Error("expected dragging");
    expect(state.ghost.startMs).toBe(T17 + 7 * 60_000);
  });

  it("returns the SAME state while the snapped slot and its verdict are unchanged (no re-render per pointermove)", () => {
    const moved = moveGhostTo(lifted(), LANE_B, T17 + 16 * 60_000, env());
    expect(moveGhostTo(moved, LANE_B, T17 + 14 * 60_000, env())).toBe(moved);
    expect(moveGhostTo(moved, LANE_B, T17 + 22 * 60_000, env())).toBe(moved);
    // Holding the origin slot keeps the lifted state itself.
    const origin = lifted();
    expect(moveGhostTo(origin, LANE_A, T17 + 5 * 60_000, env())).toBe(origin);
  });

  it("returns a new state when the slot, the lane or the verdict changes", () => {
    const moved = moveGhostTo(lifted(), LANE_A, T17 + 16 * 60_000, env());
    const later = moveGhostTo(moved, LANE_A, T17 + 23 * 60_000, env());
    expect(later).not.toBe(moved);
    if (later.phase !== "dragging") throw new Error("expected dragging");
    expect(later.ghost.startMs).toBe(T17 + 30 * 60_000);
    const otherLane = moveGhostTo(moved, LANE_C, T17 + 16 * 60_000, env());
    expect(otherLane).not.toBe(moved);
    // Same slot, but the board refreshed and an ink now covers it: the
    // verdict is re-checked on every move, exactly as before.
    const covered = moveGhostTo(moved, LANE_A, T17 + 16 * 60_000, env({
      inksByLane: new Map([[LANE_A, [{ id: "ink-new", startMs: T18, endMs: T23, title: "New ink" }]]]),
    }));
    expect(covered).not.toBe(moved);
    if (covered.phase !== "dragging") throw new Error("expected dragging");
    expect(covered.ghost.validity).toEqual({
      kind: "warning",
      reason: 'Lands under "New ink" — a provisional hold here cannot be confirmed while that booking stands.',
    });
    expect(moveGhostTo(covered, LANE_A, T17 + 20 * 60_000, env({
      inksByLane: new Map([[LANE_A, [{ id: "ink-new", startMs: T18, endMs: T23, title: "New ink" }]]]),
    }))).toBe(covered);
  });

  it("a move from the confirming phase still returns to dragging", () => {
    const ink = moveGhostTo(lifted({ isInk: true, blockId: "ink-self" }), LANE_C, T18, env({ isInk: true }));
    const confirming = dropDrag(ink, env({ isInk: true })).state;
    expect(confirming.phase).toBe("confirming");
    const moved = moveGhostTo(confirming, LANE_C, T18, env({ isInk: true }));
    expect(moved).not.toBe(confirming);
    expect(moved.phase).toBe("dragging");
  });
});

describe("nudgeGhost (keyboard)", () => {
  it("arrows move time by the snap step and lanes by order", () => {
    let state = lifted();
    state = nudgeGhost(state, "right", env());
    if (state.phase !== "dragging") throw new Error("expected dragging");
    expect(state.ghost.startMs).toBe(T17 + 15 * 60_000);
    state = nudgeGhost(state, "left", env());
    state = nudgeGhost(state, "down", env());
    if (state.phase !== "dragging") throw new Error("expected dragging");
    expect(state.ghost.spaceId).toBe(LANE_B);
    expect(state.ghost.startMs).toBe(T17);
  });

  it("clamps lane movement at the board edges", () => {
    let state = lifted();
    state = nudgeGhost(state, "up", env());
    if (state.phase !== "dragging") throw new Error("expected dragging");
    expect(state.ghost.spaceId).toBe(LANE_A);
  });

  it("a clamped nudge that goes nowhere keeps the same state", () => {
    const top = lifted();
    expect(nudgeGhost(top, "up", env())).toBe(top);
    const bottom = nudgeGhost(nudgeGhost(top, "down", env()), "down", env());
    expect(nudgeGhost(bottom, "down", env())).toBe(bottom);
    expect(nudgeGhost(top, "right", env())).not.toBe(top);
  });
});

describe("ghostValidity", () => {
  it("is ok on a clear lane", () => {
    expect(
      ghostValidity({ spaceId: LANE_C, startMs: T18, endMs: T23 }, env(), "hold-1").kind,
    ).toBe("ok");
  });

  it("warns a pencil dropped under an ink, naming the ink", () => {
    const validity = ghostValidity({ spaceId: LANE_B, startMs: T18, endMs: T23 }, env(), "hold-1");
    expect(validity.kind).toBe("warning");
    if (validity.kind === "ok") return;
    expect(validity.reason).toContain("Graduation ball");
  });

  it("warns a viewing that falls during an ink in its own words, never that it cannot be confirmed (migration 0100)", () => {
    const validity = ghostValidity({ spaceId: LANE_B, startMs: T18, endMs: T18 + 3_600_000 }, env({ isViewing: true }), "viewing-1");
    expect(validity).toEqual({
      kind: "warning",
      reason: "Falls during \"Graduation ball\" — the room is in use then. Choose another time, or let the guest know.",
    });
    // A viewing still drops where it is warned: it is never blocked.
    const state = moveGhostTo(lifted({ blockId: "viewing-1" }), LANE_B, T18, env({ isViewing: true }));
    expect(dropDrag(state, env({ isViewing: true })).effect).toBe("commit");
  });

  it("blocks an ink overlapping another ink, naming it", () => {
    const validity = ghostValidity(
      { spaceId: LANE_B, startMs: T18, endMs: T23 },
      env({ isInk: true }),
      "ink-self",
    );
    expect(validity.kind).toBe("blocked");
    if (validity.kind === "ok") return;
    expect(validity.reason).toContain("Graduation ball");
  });

  it("never collides with itself", () => {
    const selfEnv = env({
      isInk: true,
      inksByLane: new Map([[LANE_A, [{ id: "ink-self", startMs: T17, endMs: T23, title: "Self" }]]]),
    });
    expect(
      ghostValidity({ spaceId: LANE_A, startMs: T17, endMs: T23 }, selfEnv, "ink-self").kind,
    ).toBe("ok");
  });

  it("treats touching edges as clear (half-open ranges)", () => {
    expect(
      ghostValidity({ spaceId: LANE_B, startMs: T23, endMs: T23 + 3_600_000 }, env(), "x").kind,
    ).toBe("ok");
  });
});

describe("dropDrag", () => {
  it("commits a pencil drop immediately with an ISO patch of only the changed fields", () => {
    let state = lifted();
    state = nudgeGhost(state, "right", env());
    state = nudgeGhost(state, "down", env());
    const outcome = dropDrag(state, env());
    expect(outcome.effect).toBe("commit");
    expect(outcome.state.phase).toBe("idle");
    if (outcome.effect !== "commit") return;
    expect(outcome.payload.bookingId).toBe("hold-1");
    expect(outcome.payload.patch).toEqual({
      spaceId: LANE_B,
      startsAt: new Date(T17 + 15 * 60_000).toISOString(),
      endsAt: new Date(T17 + 4 * 3_600_000 + 15 * 60_000).toISOString(),
    });
  });

  it("carries where the block stood when it was lifted, whatever the board has read since", () => {
    let state = lifted();
    state = nudgeGhost(state, "right", env());
    const outcome = dropDrag(state, env());
    if (outcome.effect !== "commit") throw new Error("expected a commit");
    expect(outcome.payload.origin).toEqual({
      spaceId: LANE_A, startsAt: new Date(T17).toISOString(), endsAt: new Date(T17 + 4 * 3_600_000).toISOString(),
    });
  });

  it("a drop with nothing changed is a no-op", () => {
    const outcome = dropDrag(lifted(), env());
    expect(outcome.effect).toBe("noop");
    expect(outcome.state.phase).toBe("idle");
  });

  it("a blocked ghost rejects the drop (the hook animates the snap-back)", () => {
    let state = lifted({ isInk: true, blockId: "ink-self", title: "Chamber dinner" });
    state = moveGhostTo(state, LANE_B, T18, env({ isInk: true }));
    const outcome = dropDrag(state, env({ isInk: true }));
    expect(outcome.effect).toBe("rejected");
    expect(outcome.state.phase).toBe("idle");
  });

  it("re-validates at drop time — a conflict that appeared mid-drag rejects the drop", () => {
    let state = lifted({ isInk: true, blockId: "ink-self", title: "Chamber dinner" });
    // LANE_C is clear when the ghost is positioned…
    state = moveGhostTo(state, LANE_C, T18, env({ isInk: true }));
    // …but a new ink lands in LANE_C before the drop (board refreshed).
    const changed = env({
      isInk: true,
      inksByLane: new Map([[LANE_C, [{ id: "ink-new", startMs: T18, endMs: T23, title: "New ink" }]]]),
    });
    const outcome = dropDrag(state, changed);
    expect(outcome.effect).toBe("rejected");
    expect(outcome.state.phase).toBe("idle");
  });

  it("re-validates a CONFIRMED ink drop too — the dialog window is not a loophole", () => {
    let state = lifted({ isInk: true, blockId: "ink-self", title: "Chamber dinner" });
    state = moveGhostTo(state, LANE_C, T18, env({ isInk: true }));
    const pending = dropDrag(state, env({ isInk: true }));
    expect(pending.effect).toBe("confirm-required");
    const changed = env({
      isInk: true,
      inksByLane: new Map([[LANE_C, [{ id: "ink-new", startMs: T18, endMs: T23, title: "New ink" }]]]),
    });
    const outcome = dropDrag(pending.state, changed);
    expect(outcome.effect).toBe("rejected");
    expect(outcome.state.phase).toBe("idle");
  });

  it("ink resists: a valid ink drop asks for explicit confirmation first", () => {
    let state = lifted({ isInk: true, blockId: "ink-self", title: "Chamber dinner" });
    state = moveGhostTo(state, LANE_C, T18, env({ isInk: true }));
    const outcome = dropDrag(state, env({ isInk: true }));
    expect(outcome.effect).toBe("confirm-required");
    expect(outcome.state.phase).toBe("confirming");
    const confirmed = dropDrag(outcome.state, env({ isInk: true }));
    expect(confirmed.effect).toBe("commit");
    expect(confirmed.state.phase).toBe("idle");
  });
});

describe("commitPayload", () => {
  it("emits only the fields that changed", () => {
    const state = lifted();
    if (state.phase !== "dragging") throw new Error("expected dragging");
    const timeOnly = commitPayload(state.context, {
      ...state.ghost,
      startMs: T17 + 15 * 60_000,
      endMs: T17 + 4 * 3_600_000 + 15 * 60_000,
    });
    expect(timeOnly.patch).not.toHaveProperty("spaceId");
    expect(timeOnly.changed).toBe(true);
    const laneOnly = commitPayload(state.context, { ...state.ghost, spaceId: LANE_C });
    expect(laneOnly.patch).toEqual({ spaceId: LANE_C });
  });
});

describe("a booking carried off the rooms", () => {
  it("waits where it stands, and letting go there moves nothing", () => {
    const over = moveGhostTo(lifted(), LANE_C, T18, env());
    const away = moveGhostOutside(over);
    if (away.phase !== "dragging") throw new Error("expected dragging");
    expect(away.ghost).toMatchObject({ spaceId: LANE_A, startMs: T17, outside: true });
    expect(away.ghost.validity).toEqual({ kind: "blocked", reason: "Let go here and it stays where it is." });
    // The same place gives the same state back: nothing renders for it.
    expect(moveGhostOutside(away)).toBe(away);
    const let_go = dropDrag(away, env());
    expect(let_go).toEqual({ state: { phase: "idle" }, effect: "outside" });
  });

  it("is carried on when it comes back over a room, the slot it left included", () => {
    const back = moveGhostTo(moveGhostOutside(lifted()), LANE_A, T17, env());
    if (back.phase !== "dragging") throw new Error("expected dragging");
    expect(back.ghost.outside).toBeUndefined();
    expect(back.ghost.validity).toEqual({ kind: "ok" });
    expect(dropDrag(back, env()).effect).toBe("noop");
  });

  it("asks nothing about a confirmed booking let go there", () => {
    expect(dropDrag(moveGhostOutside(moveGhostTo(lifted({ isInk: true }), LANE_C, T18, env({ isInk: true }))), env({ isInk: true })).effect).toBe("outside");
  });
});

describe("cancel and announcements", () => {
  const room = (spaceId: string): string => ({ [LANE_A]: "Saloon", [LANE_B]: "Grand Hall" })[spaceId] ?? "Room";
  const now = Date.parse("2026-09-17T09:00:00.000Z");
  const place = (rect: GhostRect): string => placeInWords(rect, room, now);

  it("says a place as the room, the day and the hours, with both days past midnight", () => {
    expect(place({ spaceId: LANE_B, startMs: T18, endMs: T23 - 3_600_000 })).toBe("Grand Hall, Fri 18 Sept, 19:00 to 23:00");
    expect(place({ spaceId: LANE_A, startMs: T18, endMs: T23 + 3_600_000 })).toBe("Saloon, Fri 18 Sept 19:00 to Sat 19 Sept 01:00");
  });

  it("Escape returns to idle from any phase", () => {
    expect(cancelDrag(lifted()).phase).toBe("idle");
  });

  it("announces lift, movement, and validity for the live region", () => {
    const liftedState = lifted();
    expect(announceDrag(liftedState, place)).toBe("MacLeod wedding, Saloon, Fri 18 Sept, 18:00 to 22:00. The slot is clear. Arrow keys move, Enter drops, Escape cancels.");
    const warned = moveGhostTo(liftedState, LANE_B, T18, env());
    const announcement = announceDrag(warned, place);
    expect(announcement).toContain("Graduation ball");
    expect(announcement).toContain("Grand Hall");
    expect(announceDrag(moveGhostOutside(warned), place)).toBe("MacLeod wedding is outside the rooms. Let go here and it stays where it is.");
  });

  it("asks about a confirmed booking by its new room, day and hours", () => {
    const dropped = dropDrag(moveGhostTo(lifted({ isInk: true }), LANE_C, T18, env({ isInk: true })), env({ isInk: true }));
    expect(dropped.effect).toBe("confirm-required");
    expect(announceDrag(dropped.state, place)).toContain("Move the confirmed booking MacLeod wedding to Room, Fri 18 Sept, 19:00 to 23:00?");
  });

  it("says nothing when idle", () => {
    expect(announceDrag({ phase: "idle" }, place)).toBe("");
  });
});
