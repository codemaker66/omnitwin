import { z } from "zod";
import { VenueIdSchema } from "./venue.js";

// ---------------------------------------------------------------------------
// User ID — UUID v4
// ---------------------------------------------------------------------------

export const UserIdSchema = z.uuid();

export type UserId = z.infer<typeof UserIdSchema>;

// ---------------------------------------------------------------------------
// User Role — the Venviewer role vocabulary
//
// "planner" is the default role for users created via Clerk auth.
// "client" is a legacy alias — both have identical permissions.
//
// "caterer" is supplier-class and event-scoped: it holds no venue-wide
// capability. "sales" works the commercial surface without touching the venue
// record. "manager" is senior venue authority and holds every venue
// capability short of Venviewer platform administration.
//
// This list is the single definition of the vocabulary. Every gate derives
// from it — the capability sets in packages/api/src/utils/query.ts, auth.ts
// ALLOWED_ROLES, the diary read/write sets, EVENT_PLAN_AUDIENCE_ROLES and the
// router's allowedRoles literals — so a new role is added here first.
// ---------------------------------------------------------------------------

export const USER_ROLES = [
  "client", "planner", "staff", "hallkeeper", "admin", "caterer", "sales", "manager",
] as const;

export const UserRoleSchema = z.enum(USER_ROLES);

export type UserRole = z.infer<typeof UserRoleSchema>;

/**
 * Who administers a venue: its record (name, address, brand) and its rooms,
 * and the times the Diary keeps between functions. The API's
 * `canAdministerVenue` reads this list, and so do the web's controls, so the
 * two cannot drift: a hallkeeper runs the room and does not edit the venue's
 * record, and sales does not either. A Venviewer platform administrator
 * passes at every venue, on its own axis (PlatformRole below).
 */
export const VENUE_ADMINISTRATION_ROLES = ["admin", "manager", "staff"] as const satisfies readonly UserRole[];

/** Who may change the terms every new agreement is prepared from (T-1115): the
 *  venue's own administrator or manager. The rest of its commercial team reads
 *  them. The API's canSetContractTerms and the web's form both read this set. */
export const CONTRACT_TERMS_EDIT_ROLES = ["admin", "manager"] as const satisfies readonly UserRole[];

// ---------------------------------------------------------------------------
// Platform Role — Venviewer operating-company authority
//
// This is deliberately separate from UserRole and workspace_memberships.role.
// A customer can be a workspace owner/admin without becoming a Venviewer
// platform administrator. Server-side platform routes must check this field,
// not `role === "admin"`.
// ---------------------------------------------------------------------------

export const PLATFORM_ROLES = ["none", "operator", "admin"] as const;

export const PlatformRoleSchema = z.enum(PLATFORM_ROLES);

export type PlatformRole = z.infer<typeof PlatformRoleSchema>;

// ---------------------------------------------------------------------------
// Email — reusable email schema
// ---------------------------------------------------------------------------

export const EmailSchema = z
  .string()
  .trim()
  .min(1, "Email must not be empty")
  // As long as the columns that keep it: a longer one was refused by the database,
  // after the form had taken it.
  .max(255, "Email must be at most 255 characters")
  .check(z.email("Email must be a valid email address"));

// ---------------------------------------------------------------------------
// User — the full persisted entity (matches DB columns)
//
// Includes Clerk-specific fields (clerkId) and profile fields
// (displayName, phone, organizationName) that the previous schema omitted.
// ---------------------------------------------------------------------------

export const UserSchema = z.object({
  id: UserIdSchema,
  clerkId: z.string().nullable(),
  email: EmailSchema,
  name: z.string().trim().min(1).max(200),
  displayName: z.string().nullable(),
  phone: z.string().nullable(),
  organizationName: z.string().nullable(),
  role: UserRoleSchema,
  platformRole: PlatformRoleSchema.default("none"),
  venueId: VenueIdSchema.nullable(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});

export type User = z.infer<typeof UserSchema>;

// ---------------------------------------------------------------------------
// CreateUser — fields needed to create a new user (via webhook or admin)
// ---------------------------------------------------------------------------

export const CreateUserSchema = z.object({
  clerkId: z.string().min(1).optional(),
  email: EmailSchema,
  name: z.string().trim().min(1).max(200),
  displayName: z.string().nullable().optional(),
  phone: z.string().nullable().optional(),
  organizationName: z.string().nullable().optional(),
  role: UserRoleSchema,
  platformRole: PlatformRoleSchema.default("none"),
  venueId: VenueIdSchema.nullable(),
});

export type CreateUser = z.infer<typeof CreateUserSchema>;
