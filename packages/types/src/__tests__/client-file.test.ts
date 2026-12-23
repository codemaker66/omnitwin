import { describe, expect, it } from "vitest";
import {
  CLIENT_FILE_ENTRY_KINDS, CLIENT_FILE_STATES, CLIENT_FILE_TYPES, ClientFileSchema,
} from "../client-file.js";
import { BOOKING_LIVENESS_STATUSES, BOOKING_KINDS, deriveBookingState } from "../booking.js";

const LIVE = {
  status: "live",
  complete: true,
  person: { name: null, emails: [], phones: [], records: [{ kind: "lead", id: "a" }] },
  entries: [{ kind: "enquiry", id: "e", at: "2026-11-01T09:00:00.000Z", summary: "Enquiry · submitted", route: "/enquiries/e" }],
};

describe("a client's file", () => {
  it("lists the states and types of every kind of line, and each kind once", () => {
    expect(new Set(CLIENT_FILE_ENTRY_KINDS).size).toBe(CLIENT_FILE_ENTRY_KINDS.length);
    expect(Object.keys(CLIENT_FILE_STATES).sort()).toEqual([...CLIENT_FILE_ENTRY_KINDS].sort());
    expect(Object.keys(CLIENT_FILE_TYPES).sort()).toEqual([...CLIENT_FILE_ENTRY_KINDS].sort());
  });

  it("lists every state a booking's kind and status can make", () => {
    for (const kind of BOOKING_KINDS) {
      for (const status of BOOKING_LIVENESS_STATUSES) {
        expect(CLIENT_FILE_STATES.booking).toContain(deriveBookingState(kind, status));
      }
    }
  });

  it("reads an answer from before the facts, the organisation and the layouts were sent", () => {
    expect(ClientFileSchema.parse(LIVE)).toEqual(LIVE);
  });

  it("keeps how many of their enquiries are not in the file", () => {
    expect(ClientFileSchema.parse({ ...LIVE, enquiriesElsewhere: 2 })).toEqual({ ...LIVE, enquiriesElsewhere: 2 });
  });

  it("reads a kind of line, or of record, it does not know yet, and refuses an answer that is neither a file nor a merge", () => {
    const newer = {
      ...LIVE,
      person: { ...LIVE.person, records: [{ kind: "passport", id: "p" }] },
      entries: [{ ...LIVE.entries[0], kind: "survey" }],
    };
    expect(ClientFileSchema.parse(newer)).toEqual(newer);
    expect(ClientFileSchema.safeParse({ ...LIVE, status: "gone" }).success).toBe(false);
    expect(ClientFileSchema.parse({
      status: "merged", mergedInto: { id: "c", name: "Morag Lindsay" }, mergeId: "m", mergedAt: "2026-11-03T09:00:00.000Z",
    }).status).toBe("merged");
  });
});
