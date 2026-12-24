import { z } from "zod";
import { ClientFileSchema, ClientRecordRefSchema, type ClientFile, type ClientRecordRef } from "@omnitwin/types";
import { api } from "./client.js";

// ---------------------------------------------------------------------------
// Zod schemas — single source of truth.
//
// Punch list #8: each shape used to be a hand-written `interface` and every
// call site cast the API response with `as T`, trusting the server. If the
// API contract drifted (renamed field, missing column, string-where-number),
// the app would crash deep in component code with no useful error.
//
// Now: schemas are the source of truth, TypeScript types are derived via
// `z.infer`, and every call site passes the schema to `api.get()` which
// validates the response at the boundary. Mismatches throw a clean
// `RESPONSE_VALIDATION_ERROR` with the exact field issues.
//
// This module is the demonstration migration. Other api/*.ts modules
// (configurations, enquiries, loadouts, spaces, uploads) still use the
// legacy `as T` path and emit dev-mode warnings until they are migrated.
// ---------------------------------------------------------------------------

const ClientUserSchema = z.object({
  id: z.string(),
  displayName: z.string().nullable(),
  organizationName: z.string().nullable(),
  email: z.string(),
  phone: z.string().nullable(),
  configurationCount: z.number(),
  enquiryCount: z.number(),
});
export type ClientUser = z.infer<typeof ClientUserSchema>;

const GuestLeadSchema = z.object({
  id: z.string(),
  email: z.string(),
  phone: z.string().nullable(),
  name: z.string().nullable(),
  enquiryCount: z.number(),
  convertedToUserId: z.string().nullable(),
});
export type GuestLead = z.infer<typeof GuestLeadSchema>;

const ConfigSearchResultSchema = z.object({
  id: z.string(),
  name: z.string(),
  spaceName: z.string().nullable(),
  userName: z.string().nullable(),
  createdAt: z.string(),
  /** Whether the planner opens it for this person; absent from an API from
   *  before it said so. */
  opens: z.boolean().optional(),
});
export type ConfigSearchResult = z.infer<typeof ConfigSearchResultSchema>;

// The commercial record the search also finds (roadmap X1): only the roles
// that work it receive any, and an API from before them sends none.
const ContactSearchResultSchema = z.object({
  id: z.string(),
  name: z.string(),
  email: z.string().nullable(),
  phone: z.string().nullable(),
  accountName: z.string().nullable(),
});
export type ContactSearchResult = z.infer<typeof ContactSearchResultSchema>;

const AccountSearchResultSchema = z.object({
  id: z.string(),
  name: z.string(),
  accountType: z.string(),
  primaryContactId: z.string().nullable(),
});
export type AccountSearchResult = z.infer<typeof AccountSearchResultSchema>;

const DealSearchResultSchema = z.object({
  id: z.string(),
  title: z.string(),
  stage: z.string(),
  preferredDate: z.string().nullable(),
  guestCount: z.number().nullable(),
  contactName: z.string().nullable(),
});
export type DealSearchResult = z.infer<typeof DealSearchResultSchema>;

const ProposalSearchResultSchema = z.object({
  id: z.string(),
  title: z.string(),
  status: z.string(),
  currentVersion: z.number(),
  opportunityId: z.string().nullable(),
  sentAt: z.string().nullable(),
});
export type ProposalSearchResult = z.infer<typeof ProposalSearchResultSchema>;

/** One human the words found, whichever of their records matched: a People
 *  Book person, a signed-in account and a guest who enquired are one row. */
const PersonSearchResultSchema = z.object({
  /** The record their file opens from. */
  ref: ClientRecordRefSchema,
  name: z.string().nullable(),
  email: z.string().nullable(),
  phone: z.string().nullable(),
  /** Every record of theirs this reader may open. */
  records: z.array(ClientRecordRefSchema),
  /** 1 where a record holds the words as typed; less for a near spelling. */
  rank: z.number(),
});
export type PersonSearchResult = z.infer<typeof PersonSearchResultSchema>;

const SearchResultsSchema = z.object({
  users: z.array(ClientUserSchema),
  guestLeads: z.array(GuestLeadSchema),
  configurations: z.array(ConfigSearchResultSchema),
  contacts: z.array(ContactSearchResultSchema).default([]),
  accounts: z.array(AccountSearchResultSchema).default([]),
  deals: z.array(DealSearchResultSchema).default([]),
  proposals: z.array(ProposalSearchResultSchema).default([]),
  // Absent from an API from before it joined one human's records.
  people: z.array(PersonSearchResultSchema).optional(),
  /** False when the links ran past what one search follows, so two rows may be one person. */
  peopleComplete: z.boolean().optional(),
});
export type SearchResults = z.infer<typeof SearchResultsSchema>;

const RecentEnquirySchema = z.object({
  id: z.string(),
  state: z.string(),
  name: z.string(),
  /** Null for a caller who gave only a phone number. */
  email: z.string().nullable(),
  guestEmail: z.string().nullable(),
  guestPhone: z.string().nullable(),
  guestName: z.string().nullable(),
  userId: z.string().nullable(),
  eventType: z.string().nullable(),
  preferredDate: z.string().nullable(),
  createdAt: z.string(),
  /** The guest's lead, so a guest opens on their own profile; null for a
   *  signed-in client, or from an API before it said. */
  leadId: z.string().nullable().default(null),
});
export type RecentEnquiry = z.infer<typeof RecentEnquirySchema>;

const RecentEnquiryListSchema = z.array(RecentEnquirySchema);

// ---------------------------------------------------------------------------
// API functions — every call passes its schema to api.get() for validation
// ---------------------------------------------------------------------------

export async function searchClients(q: string): Promise<SearchResults> {
  return api.get(`/clients/search?q=${encodeURIComponent(q)}`, SearchResultsSchema);
}

/** One person's whole history at the venue, from any record that stands for them. */
export async function getClientFile(ref: ClientRecordRef): Promise<ClientFile> {
  return api.get(`/clients/file/${ref.kind}/${ref.id}`, ClientFileSchema);
}

export async function getRecentEnquiries(): Promise<RecentEnquiry[]> {
  return api.get("/clients/recent", RecentEnquiryListSchema);
}

/** Live enquiries whose date is today or within the year ahead, soonest first. */
export async function getUpcomingClients(): Promise<RecentEnquiry[]> {
  return api.get("/clients/upcoming", RecentEnquiryListSchema);
}
