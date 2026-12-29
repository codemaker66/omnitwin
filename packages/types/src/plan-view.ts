import { z } from "zod";

// ---------------------------------------------------------------------------
// A visitor's plan through a view-only link (fix-first item 11, 16 Oct 2026
// upgrade brief).
//
// An organiser with no account draws a layout and wants to show it to a
// partner, a boss or a parent. The planner address cannot be the thing they
// send: an anonymous plan's configuration id IS its edit capability. So the
// organiser's browser asks for a separate view token (stored only as its
// SHA-256, revocable, and expiring), and the recipient's page reads this
// projection through it. The projection carries the room, the outline, what
// is placed and where, and the provenance line. It never carries the
// configuration id, the short code, the planner address or any price.
// ---------------------------------------------------------------------------

/** The provenance line every visitor plan carries, on paper and on screen. */
export const VISITOR_PLAN_PROVENANCE = "Drawn by a visitor; not reviewed by the venue.";

/** How long a view-only link works from the moment it is made. */
export const PLAN_VIEW_LINK_DAYS = 30;

/** Working links one plan may have at once; stopping one frees a place. */
export const PLAN_VIEW_LINK_LIMIT = 5;

/** A view token: 32 random bytes (256 bits) in unpadded base64url. */
export const PlanViewTokenSchema = z.string().regex(/^[A-Za-z0-9_-]{43}$/u);

/**
 * What a plan is, for somebody who only sees it through a link, so that they take it for no more than it is. Nothing is
 * said of what passes between its planner and the venue: a plan that was sent, sent back or turned down is "not
 * approved", and no more.
 */
export const PLAN_VIEW_STANDINGS = ["visitor", "organiser", "venue", "approved", "put-away"] as const;
export const PlanViewStandingSchema = z.object({
  kind: z.enum(PLAN_VIEW_STANDINGS),
  /** When the venue approved it; null for any other plan, and for one whose day was not kept. */
  approvedAt: z.iso.datetime().nullable(),
});
export type PlanViewStanding = z.infer<typeof PlanViewStandingSchema>;

/** One placed item as the view draws it: a footprint, never an id. */
export const PlanViewFootprintSchema = z.object({
  name: z.string().min(1).max(200),
  category: z.string().min(1).max(50),
  x: z.number(),
  z: z.number(),
  rotationY: z.number(),
  scale: z.number().positive(),
  widthM: z.number().positive(),
  depthM: z.number().positive(),
  collisionType: z.enum(["box", "cylinder"]),
});
export type PlanViewFootprint = z.infer<typeof PlanViewFootprintSchema>;

/** What is on the plan, counted by the name the planner shows. */
export const PlanViewItemSchema = z.object({
  name: z.string().min(1).max(200),
  category: z.string().min(1).max(50),
  count: z.number().int().positive(),
});
export type PlanViewItem = z.infer<typeof PlanViewItemSchema>;

export const PlanViewSchema = z.object({
  venueName: z.string().min(1).max(200),
  venueAddress: z.string().max(500),
  /** The venue's IANA zone; times are shown in the venue's clock. */
  timezone: z.string().min(1).max(100),
  roomName: z.string().min(1).max(200),
  /** The organiser's own name for the plan; null while it is the default. */
  planName: z.string().min(1).max(200).nullable(),
  /** The one line a page from before `standing` can read. A page that knows `standing` goes by that. */
  provenance: z.literal(VISITOR_PLAN_PROVENANCE),
  /** Absent from an API older than the field, which shows visitors' plans only. */
  standing: PlanViewStandingSchema.optional(),
  lastChangedAt: z.iso.datetime(),
  /** When this link stops working, unless the organiser stops it sooner. */
  linkExpiresAt: z.iso.datetime(),
  /** Real metres on the floor plane (x across, z down the page): the room's own
   *  outline, however many points it was recorded with. A limit here would not
   *  shorten a room; it would leave its link one that nobody can open. */
  outline: z.array(z.object({ x: z.number(), z: z.number() })).min(3),
  objects: z.array(PlanViewFootprintSchema).max(2000),
  items: z.array(PlanViewItemSchema).max(2000),
});
export type PlanView = z.infer<typeof PlanViewSchema>;

/** The line under a plan's name, on the page and on the paper. `day` writes a moment as a day in the venue's clock. */
export function planViewStandingLine(standing: PlanViewStanding | undefined, day: (at: string) => string): string {
  switch (standing?.kind) {
    case undefined:
    case "visitor":
      return VISITOR_PLAN_PROVENANCE;
    case "organiser":
      return "Drawn by the organiser; not approved by the venue.";
    case "venue":
      return "Drawn by the venue.";
    case "approved":
      return standing.approvedAt === null ? "Approved by the venue." : `Approved by the venue on ${day(standing.approvedAt)}.`;
    case "put-away":
      return "The venue has put this plan away.";
  }
}

/** A working link as its organiser sees it. The token itself is shown once. */
export const PlanViewLinkSchema = z.object({
  id: z.uuid(),
  prefix: z.string().min(4).max(16),
  createdAt: z.iso.datetime(),
  expiresAt: z.iso.datetime(),
  /** The venue's IANA zone, so the organiser reads the same last day as the
   *  person they send the link to. Absent from an API older than the field, and
   *  read as absent if it is not a name: a clock never hides a link. */
  timezone: z.string().min(1).max(100).optional().catch(undefined),
  /** Whether it goes on once the plan is saved to an account. Beside a plan that is nobody's yet, whoever reads a list of
   *  its links is told of each which it is: links of both kinds can stand in it. Absent from an API older than the field. */
  outlivesClaim: z.boolean().optional(),
});
export type PlanViewLink = z.infer<typeof PlanViewLinkSchema>;

/** The answer to making a link: the only time the token leaves the server. */
export const IssuedPlanViewLinkSchema = PlanViewLinkSchema.extend({
  token: PlanViewTokenSchema,
});
export type IssuedPlanViewLink = z.infer<typeof IssuedPlanViewLinkSchema>;

/**
 * What a page sends to make a link to a plan that is its reader's to share. The page chooses the link's id and its token,
 * as a browser chooses the secret of a plan it makes: a press whose answer was lost is asked again with the same two, and
 * however often it is asked, and in whatever order the platform gets to it, there is one link with one address.
 */
export const MakePlanLinkSchema = z.strictObject({ id: z.uuid().toLowerCase(), token: PlanViewTokenSchema });
export type MakePlanLink = z.infer<typeof MakePlanLinkSchema>;
