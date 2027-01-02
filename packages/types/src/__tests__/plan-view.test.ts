import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  IssuedPlanViewLinkSchema,
  MakePlanLinkSchema,
  PlanViewLinkSchema,
  PlanViewSchema,
  PlanViewTokenSchema,
  planViewStandingLine,
  VISITOR_PLAN_PROVENANCE,
} from "../plan-view.js";
import { FloorPlanOutlineSchema } from "../space.js";

// The view-only link's contract (fix-first item 11): the token shape the API
// issues and the web page accepts, and the projection a recipient reads.

const VIEW = {
  venueName: "Trades Hall Glasgow",
  venueAddress: "85 Glassford Street, Glasgow G1 1UH",
  timezone: "Europe/London",
  roomName: "Grand Hall",
  planName: null,
  provenance: VISITOR_PLAN_PROVENANCE,
  lastChangedAt: "2026-10-17T13:02:00.000Z",
  linkExpiresAt: "2026-11-16T13:02:00.000Z",
  outline: [{ x: -10, z: -5 }, { x: 10, z: -5 }, { x: 10, z: 5 }, { x: -10, z: 5 }],
  objects: [{
    name: "Velvet Banquet Chair", category: "chair", x: 0, z: 0.4, rotationY: 0, scale: 1,
    widthM: 0.42, depthM: 0.58, collisionType: "box",
  }],
  items: [{ name: "Velvet Banquet Chair", category: "chair", count: 1 }],
} as const;

describe("view-only link contract", () => {
  it("accepts exactly the tokens the API makes: 32 random bytes, unpadded base64url", () => {
    for (let index = 0; index < 50; index += 1) {
      expect(PlanViewTokenSchema.safeParse(randomBytes(32).toString("base64url")).success).toBe(true);
    }
    for (const bad of ["", "short", `${"A".repeat(42)}=`, "A".repeat(44), `${"A".repeat(42)}/`, "a".repeat(64)]) {
      expect(PlanViewTokenSchema.safeParse(bad).success, bad).toBe(false);
    }
  });

  it("reads a plan that carries the provenance line, and refuses one that does not", () => {
    expect(PlanViewSchema.parse(VIEW).provenance).toBe("Drawn by a visitor; not reviewed by the venue.");
    expect(PlanViewSchema.safeParse({ ...VIEW, provenance: "Approved by the venue." }).success).toBe(false);
  });

  it("says who drew the plan and whether the venue approved it, and of an answer that does not say so what it always said", () => {
    const line = (standing: unknown): string => planViewStandingLine(PlanViewSchema.parse({ ...VIEW, ...(standing === undefined ? {} : { standing }) }).standing, (at) => at.slice(0, 10));
    expect([undefined, "visitor", "organiser", "venue", "approved", "put-away"].map((kind) => line(kind === undefined ? undefined : { kind, approvedAt: null }))).toEqual([
      VISITOR_PLAN_PROVENANCE, VISITOR_PLAN_PROVENANCE, "Drawn by the organiser; not approved by the venue.", "Drawn by the venue.", "Approved by the venue.", "The venue has put this plan away.",
    ]);
    expect(line({ kind: "approved", approvedAt: "2026-12-21T12:00:00.000Z" })).toBe("Approved by the venue on 2026-12-21.");
    // Nothing of what passes between the two has a word here.
    for (const kind of ["submitted", "changes_requested", "rejected"]) expect(PlanViewSchema.safeParse({ ...VIEW, standing: { kind, approvedAt: null } }).success, kind).toBe(false);
  });

  it("is asked for with an id and a token that the page chose, and nothing else", () => {
    const [id, token] = ["8f1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d", randomBytes(32).toString("base64url")];
    expect(MakePlanLinkSchema.parse({ id: id.toUpperCase(), token })).toEqual({ id, token });
    for (const body of [{}, { id }, { token }, { id: "one", token }, { id, token: "guessable" }, { id, token, days: 365 }]) expect(MakePlanLinkSchema.safeParse(body).success).toBe(false);
  });

  it("has no place for an id, a short code or a price: unknown fields are dropped", () => {
    const parsed = PlanViewSchema.parse({ ...VIEW, configurationId: "secret", shortCode: "abc123", total: "£5,044" });
    expect(Object.keys(parsed).sort()).toEqual(Object.keys(VIEW).sort());
  });

  it("returns the token only with the link it was made for", () => {
    const token = randomBytes(32).toString("base64url");
    const link = IssuedPlanViewLinkSchema.parse({
      id: "8f1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d",
      prefix: token.slice(0, 8),
      createdAt: "2026-10-17T13:02:00.000Z",
      expiresAt: "2026-11-16T13:02:00.000Z",
      token,
    });
    expect(link.token).toBe(token);
  });

  it("reads a room recorded with any number of points, as the room itself is stored", () => {
    // A surveyed wall is a point every few centimetres. The room takes them
    // all, and so does its PDF, so a link to it must open as well.
    const outline = Array.from({ length: 4000 }, (_, index) => {
      const angle = (index / 4000) * Math.PI * 2;
      return { x: 10 * Math.cos(angle), z: 5 * Math.sin(angle) };
    });
    expect(FloorPlanOutlineSchema.safeParse(outline.map(({ x, z: y }) => ({ x, y }))).success).toBe(true);
    expect(PlanViewSchema.parse({ ...VIEW, outline }).outline).toHaveLength(4000);
    // Two points are still not a room.
    expect(PlanViewSchema.safeParse({ ...VIEW, outline: outline.slice(0, 2) }).success).toBe(false);
  });
});

describe("whether a link goes on once its plan is saved to an account", () => {
  const LINK = { id: "8f1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d", prefix: "AbCdEfGh", createdAt: "2026-10-17T13:02:00.000Z", expiresAt: "2026-11-16T13:02:00.000Z" } as const;

  it("is read as it was said, and as unsaid from an API from before it", () => {
    expect([true, false].map((outlivesClaim) => PlanViewLinkSchema.parse({ ...LINK, outlivesClaim }).outlivesClaim)).toEqual([true, false]);
    expect(PlanViewLinkSchema.parse(LINK)).not.toHaveProperty("outlivesClaim");
  });
});

describe("the venue's clock on a link", () => {
  const LINK = {
    id: "8f1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d",
    prefix: "AbCdEfGh",
    createdAt: "2026-10-17T13:02:00.000Z",
    expiresAt: "2026-11-16T13:02:00.000Z",
  } as const;
  const token = randomBytes(32).toString("base64url");

  it("is read from an API that sends it, when a link is made and when it is listed", () => {
    expect(PlanViewLinkSchema.parse({ ...LINK, timezone: "Europe/London" }).timezone).toBe("Europe/London");
    expect(IssuedPlanViewLinkSchema.parse({ ...LINK, token, timezone: "Europe/London" }).timezone).toBe("Europe/London");
  });

  it("may be missing: an API from before it answers as it always has", () => {
    expect(PlanViewLinkSchema.parse(LINK)).toEqual(LINK);
    expect(IssuedPlanViewLinkSchema.parse({ ...LINK, token })).toEqual({ ...LINK, token });
  });

  it("never hides a link: a value that is no name reads as missing", () => {
    for (const timezone of ["", null, 1, "x".repeat(101)]) {
      const read = PlanViewLinkSchema.safeParse({ ...LINK, timezone });
      expect(read.success, String(timezone)).toBe(true);
      expect(read.data?.timezone, String(timezone)).toBeUndefined();
    }
  });

  it("does not trouble a page from before it, which reads the four fields it knows", () => {
    // The link as the pages already open read it.
    const before = z.object({
      id: z.uuid(), prefix: z.string().min(4).max(16), createdAt: z.iso.datetime(), expiresAt: z.iso.datetime(),
    });
    expect(before.parse({ ...LINK, timezone: "Europe/London" })).toEqual(LINK);
  });
});
