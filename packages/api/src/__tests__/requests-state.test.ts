import { describe, it, expect } from "vitest";
import {
  REQUEST_KINDS,
  REQUEST_STATES,
  REQUEST_URGENCIES,
  STAFF_AUDIENCE_ROLES,
  USER_ROLES,
  describeRequestState,
  isOpenRequest,
  nextRequestState,
  summariseRequest,
} from "@omnitwin/types";
import { selectDueRequestEscalations, type EscalationCandidate } from "../services/requests.js";
import { canManageVenue } from "../utils/query.js";

// The rules that do not need a database: the ladder, the audience derivation,
// and which unanswered request is due to reach the venue administrator.

describe("the request ladder", () => {
  it("climbs, in either the short way or the long way", () => {
    expect(nextRequestState("sent", "acknowledged").ok).toBe(true);
    expect(nextRequestState("sent", "accepted").ok).toBe(true);
    expect(nextRequestState("sent", "resolved").ok).toBe(true);
    expect(nextRequestState("acknowledged", "accepted").ok).toBe(true);
    expect(nextRequestState("accepted", "resolved").ok).toBe(true);
  });

  it("never goes backwards", () => {
    expect(nextRequestState("accepted", "acknowledged").ok).toBe(false);
    expect(nextRequestState("resolved", "accepted").ok).toBe(false);
    expect(nextRequestState("acknowledged", "sent").ok).toBe(false);
  });

  it("says plainly when a request is already finished", () => {
    const check = nextRequestState("resolved", "resolved");
    expect(check.ok).toBe(false);
    if (!check.ok) expect(check.reason).toContain("Done");
  });

  it("uses words a hallkeeper would use, not state names", () => {
    expect(describeRequestState("acknowledged")).toBe("Seen");
    expect(describeRequestState("accepted")).toBe("Someone is on it");
    expect(describeRequestState("resolved")).toBe("Done");
  });

  it("counts everything but a finished request as open", () => {
    expect(isOpenRequest({ state: "sent" })).toBe(true);
    expect(isOpenRequest({ state: "acknowledged" })).toBe(true);
    expect(isOpenRequest({ state: "accepted" })).toBe(true);
    expect(isOpenRequest({ state: "resolved" })).toBe(false);
  });

  it("keeps the vocabulary the plan fixed", () => {
    expect([...REQUEST_KINDS]).toEqual(["refreshments", "temperature", "cleaning", "av", "access", "chairs", "tables", "setup", "other"]);
    expect([...REQUEST_URGENCIES]).toEqual(["routine", "soon", "now"]);
    expect([...REQUEST_STATES]).toEqual(["sent", "acknowledged", "accepted", "underway", "handed-over", "resolved", "reopened"]);
  });
});

describe("the audience", () => {
  it("is exactly the roles that may work the venue's floor", () => {
    // The request API admits a caller through canManageVenue before it reads
    // the stored audience, so an audience role the floor refuses can never
    // open the request it was told about. Role by role, the two agree.
    const venueId = "00000000-0000-4000-8000-00000000f100";
    for (const role of USER_ROLES) {
      const onTheFloor = canManageVenue({ role, venueId, platformRole: "none" }, venueId);
      expect(STAFF_AUDIENCE_ROLES.includes(role), role).toBe(onTheFloor);
    }
  });

  it("never includes the client's side, the pipeline or an event-scoped caterer", () => {
    for (const role of ["client", "planner", "sales", "caterer"] as const) {
      expect(STAFF_AUDIENCE_ROLES).not.toContain(role);
    }
  });

  it("carries every role that works the floor today", () => {
    expect([...STAFF_AUDIENCE_ROLES].sort()).toEqual(["admin", "hallkeeper", "manager", "staff"]);
  });
});

describe("what a slab says in one line", () => {
  it("names the thing and the room", () => {
    expect(summariseRequest({ kind: "refreshments", quantity: 6, roomName: "Grand Hall" }))
      .toBe("Refreshments × 6 · Grand Hall");
  });

  it("leaves the count out when nobody counted", () => {
    expect(summariseRequest({ kind: "temperature", quantity: null, roomName: "Saloon" }))
      .toBe("Room temperature · Saloon");
  });

  it("works without a room", () => {
    expect(summariseRequest({ kind: "other", quantity: null, roomName: null })).toBe("Something else");
  });
});

describe("which unanswered request is due to escalate", () => {
  const base: EscalationCandidate = {
    id: "r-1",
    state: "sent",
    urgency: "now",
    escalationDueAt: new Date("2026-09-16T14:03:00.000Z"),
    escalatedAt: null,
    handoverDueAt: null,
  };
  const now = new Date("2026-09-16T14:03:01.000Z");

  it("picks an urgent request nobody has answered past its window", () => {
    expect(selectDueRequestEscalations([base], now).map((row) => row.id)).toEqual(["r-1"]);
  });

  it("leaves it alone before the window has passed", () => {
    expect(selectDueRequestEscalations([base], new Date("2026-09-16T14:02:59.000Z"))).toEqual([]);
  });

  it("stops the moment somebody has it, and not when somebody only says they have seen it (T-1034)", () => {
    expect(selectDueRequestEscalations([{ ...base, state: "acknowledged" }], now).map((row) => row.id)).toEqual(["r-1"]);
    expect(selectDueRequestEscalations([{ ...base, state: "acknowledged" }], new Date("2026-09-16T14:02:59.000Z"))).toEqual([]);
    expect(selectDueRequestEscalations([{ ...base, state: "accepted" }], now)).toEqual([]);
    expect(selectDueRequestEscalations([{ ...base, state: "underway" }], now)).toEqual([]);
    expect(selectDueRequestEscalations([{ ...base, state: "resolved" }], now)).toEqual([]);
  });

  it("leaves a request seen and left more than a day ago, which the first pass would otherwise raise all at once", () => {
    const seen = { ...base, state: "acknowledged" as const };
    expect(selectDueRequestEscalations([seen], new Date("2026-09-17T14:02:59.999Z")).map((row) => row.id)).toEqual(["r-1"]);
    expect(selectDueRequestEscalations([seen], new Date("2026-09-17T14:03:00.000Z"))).toEqual([]);
    // One nobody has even seen escalates however late the pass comes.
    expect(selectDueRequestEscalations([base], new Date("2026-09-20T14:03:00.000Z")).map((row) => row.id)).toEqual(["r-1"]);
  });

  it("escalates a reopened request nobody has taken again, past its window, once (supplier-requests-2)", () => {
    const reopened = { ...base, state: "reopened" as const };
    expect(selectDueRequestEscalations([reopened], now).map((row) => row.id)).toEqual(["r-1"]);
    expect(selectDueRequestEscalations([reopened], new Date("2026-09-16T14:02:59.000Z"))).toEqual([]);
    expect(selectDueRequestEscalations([{ ...reopened, escalatedAt: now }], now)).toEqual([]);
    expect(selectDueRequestEscalations([{ ...reopened, escalationDueAt: null }], now)).toEqual([]);
  });

  it("escalates every urgency once its own window has passed (goal 19 S7)", () => {
    expect(selectDueRequestEscalations([{ ...base, urgency: "soon" }], now).map((row) => row.id)).toEqual(["r-1"]);
    expect(selectDueRequestEscalations([{ ...base, urgency: "routine" }], now).map((row) => row.id)).toEqual(["r-1"]);
  });

  it("escalates a handed-over request whose relief has not taken it by the relief window", () => {
    const handed = { ...base, state: "handed-over" as const, escalationDueAt: null, handoverDueAt: new Date("2026-09-16T14:03:00.000Z") };
    expect(selectDueRequestEscalations([handed], now).map((row) => row.id)).toEqual(["r-1"]);
    expect(selectDueRequestEscalations([handed], new Date("2026-09-16T14:02:59.000Z"))).toEqual([]);
    expect(selectDueRequestEscalations([{ ...handed, handoverDueAt: null }], now)).toEqual([]);
    expect(selectDueRequestEscalations([{ ...handed, escalatedAt: now }], now)).toEqual([]);
    // A sent request's handover window means nothing; an accepted one never escalates.
    expect(selectDueRequestEscalations([{ ...base, escalationDueAt: null, handoverDueAt: new Date(0) }], now)).toEqual([]);
    expect(selectDueRequestEscalations([{ ...handed, state: "accepted" }], now)).toEqual([]);
  });

  it("never escalates a request twice", () => {
    expect(selectDueRequestEscalations([{ ...base, escalatedAt: now }], now)).toEqual([]);
  });

  it("never escalates a venue that has set no window", () => {
    expect(selectDueRequestEscalations([{ ...base, escalationDueAt: null }], now)).toEqual([]);
  });
});
