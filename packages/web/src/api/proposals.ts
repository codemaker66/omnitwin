import { z } from "zod";
import {
  DeskAgreementSchema,
  DeskDepositSchema,
  ProposalCommentAuthorTypeSchema,
  ProposalLayoutSnapshotSchema,
  ProposalNextVersionSchema,
  ProposalStatusSchema,
  ProposalVersionPayloadSchema,
  QuoteSnapshotSchema,
  ScheduleSchema,
  VAT_BASES,
  VAT_TREATMENTS,
  type CreateQuote,
  type ProposalNextVersion,
  type ProposalVersionPayload,
  type RecordAcceptance,
} from "@omnitwin/types";
import { api } from "./client.js";

// ---------------------------------------------------------------------------
// Public proposal client — share-link surface only.
//
// Responses are validated at the boundary (house rule, T-422) so contract
// drift surfaces as ApiError(RESPONSE_VALIDATION_ERROR) instead of crashing
// inside the page. Money stays in integer minor units in transit; the page
// formats for display only.
// ---------------------------------------------------------------------------

export const PublicProposalSchema = z.object({
  title: z.string(),
  status: ProposalStatusSchema,
  sentAt: z.string().nullable(),
  venueName: z.string().nullable(),
  clientMessage: z.string().nullable(),
  capacityNote: z.string().nullable(),
  roomSummary: z.string().nullable().optional(),
  layoutSummary: z.string().nullable().optional(),
  packageSummary: z.array(z.string()).optional(),
  quote: QuoteSnapshotSchema.nullable(),
  /** The sum before VAT is said too: an organisation wants it. */
  saysBeforeVat: z.boolean().optional(),
  /** When it is to be paid. Not there where the version does not say it, from
   *  an API before it could, and on the older six-letter link. */
  schedule: ScheduleSchema.optional(),
  /** The event's day as it stands now, for the payments kept without one: null
   *  while it has none. There only beside a schedule, and not there from an API
   *  before it said so. */
  eventDay: z.string().nullable().optional(),
  version: z.number().int().positive(),
  comments: z.array(z.object({
    kind: z.string(),
    authorName: z.string().nullable(),
    body: z.string(),
    createdAt: z.string(),
    /** Who wrote it, as the venue recorded it: never read from a name, which
     *  the client types. */
    from: z.enum(["venue", "client"]),
  })).optional(),
  packages: z.array(z.object({
    label: z.string(),
    quantity: z.number().int(),
    totalMinor: z.number().int(),
    status: z.string(),
  })).optional(),
  layoutSnapshot: ProposalLayoutSnapshotSchema.nullable().optional(),
  /** The event it is for, as the venue holds it (roadmap X1). Empty from an
   *  API before it, so the page never breaks against one a deploy behind. */
  facts: z.object({
    eventDate: z.string().nullable(),
    guestCount: z.number().int().nullable(),
    /** How many the client guarantees, once their event says so. */
    guestsGuaranteed: z.number().int().positive().optional(),
    occasion: z.string().nullable(),
    roomName: z.string().nullable(),
    roomSlug: z.string().nullable(),
  }).default({ eventDate: null, guestCount: null, occasion: null, roomName: null, roomSlug: null }),
  /** Who accepted it on this page (the name they gave, if any) and when.
   *  `recorded`: they told the venue away from it, and the venue wrote it down:
   *  in whose name, how, on which day, and when it was written. Absent for an
   *  acceptance given here, and from an API before it said. */
  accepted: z.object({
    by: z.string().nullable(),
    at: z.string(),
    recorded: z.object({ by: z.string().nullable(), how: z.string(), on: z.string(), at: z.string() }).nullable().optional(),
  }).nullable().default(null),
  /** The venue, for its own room photographs and the printed address. */
  venueSlug: z.string().nullable().default(null),
  venueAddress: z.string().nullable().default(null),
  /** When the version shown was saved. */
  preparedAt: z.string().nullable().default(null),
  /** The venue team's preview only: the version the client's link shows,
   *  and whether that link still opens. */
  sentVersion: z.number().int().positive().nullable().default(null),
  linkOpen: z.boolean().default(true),
});

export type PublicProposal = z.infer<typeof PublicProposalSchema>;
/** The proposal as the API sends it, before the defaults above fill it. */
export type PublicProposalPayload = z.input<typeof PublicProposalSchema>;

export type ProposalResponseAction = "accept" | "request_changes";

/** `already`: someone had accepted this very version before this answer. */
const RespondResultSchema = z.object({ status: ProposalStatusSchema, already: z.boolean().optional() });
export type ProposalRespondResult = z.infer<typeof RespondResultSchema>;

export async function getPublicProposal(shareCode: string): Promise<PublicProposal> {
  return api.get(`/public/proposals/${encodeURIComponent(shareCode)}`, PublicProposalSchema);
}

export async function getProposalShare(token: string): Promise<PublicProposal> {
  return api.get(`/proposal-share/${encodeURIComponent(token)}`, PublicProposalSchema);
}

/** An answer names the version the client read, so one made on a page older
 *  than the version now sent is refused (409 PROPOSAL_VERSION_CHANGED). */
export async function respondToProposal(
  shareCode: string,
  action: ProposalResponseAction,
  note?: string,
  version?: number,
): Promise<ProposalRespondResult> {
  return api.post(
    `/public/proposals/${encodeURIComponent(shareCode)}/respond`,
    { action, note: note ?? null, ...(version === undefined ? {} : { version }) },
    true,
    RespondResultSchema,
  );
}

export async function commentOnProposalShare(
  token: string,
  input: {
    readonly body: string;
    readonly kind?: "comment" | "request_changes";
    readonly authorName?: string | null;
    readonly authorEmail?: string | null;
    readonly version?: number;
    /** The message's own id, made on this page: sent again under it, it is kept once. */
    readonly messageId?: string;
  },
): Promise<{ kind: string; authorName: string | null; body: string; createdAt: string }> {
  const CommentSchema = z.object({
    kind: z.string(),
    authorName: z.string().nullable(),
    body: z.string(),
    createdAt: z.string(),
  });
  return api.post(`/proposal-share/${encodeURIComponent(token)}/comment`, input, true, CommentSchema);
}

/** `scheduleShown` is said only by a page that has drawn the version's
 *  payments: without it a yes to a version that has any is refused (409 SCHEDULE_NOT_SHOWN). */
export async function approveProposalShare(
  token: string,
  input: { readonly body?: string; readonly authorName?: string | null; readonly authorEmail?: string | null; readonly version?: number; readonly scheduleShown?: true } = {},
): Promise<ProposalRespondResult> {
  return api.post(`/proposal-share/${encodeURIComponent(token)}/approve`, input, true, RespondResultSchema);
}

// ---------------------------------------------------------------------------
// Staff proposal client — dashboard authoring surface (T-427 phase 4).
//
// Row schemas follow the dashboard house pattern (see enquiries.ts): status
// fields stay z.string() so a newly added server-side status never hard-fails
// the list view. Content payloads keep the STRICT types schema — the claim
// guard must hold at this boundary too.
// ---------------------------------------------------------------------------

export const StaffProposalSchema = z.object({
  id: z.string(),
  venueId: z.string(),
  opportunityId: z.string().nullable(),
  enquiryId: z.string().nullable(),
  configurationId: z.string().nullable(),
  title: z.string(),
  status: z.string(),
  currentVersion: z.number().int(),
  /** The version last sent to the client; absent from an API before it said. */
  sentVersion: z.number().int().positive().nullable().optional(),
  shareCode: z.string().nullable(),
  sentAt: z.string().nullable(),
  createdBy: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
  deletedAt: z.string().nullable(),
});

export type StaffProposal = z.infer<typeof StaffProposalSchema>;

export const ProposalHistoryEntrySchema = z.object({
  id: z.string(),
  proposalId: z.string(),
  fromStatus: z.string(),
  toStatus: z.string(),
  changedBy: z.string().nullable(),
  /** The person at the venue who made the move; absent from an API before it said. */
  changedByName: z.string().nullable().optional(),
  note: z.string().nullable(),
  createdAt: z.string(),
  /** An acceptance the venue wrote down: how the client told it, and the day
   *  they did (ACCEPTED_BY_HAND_WAYS). Null on every other move; absent from
   *  an API before it kept them. */
  acceptedHow: z.string().nullable().optional(),
  acceptedOn: z.string().nullable().optional(),
});

export type ProposalHistoryEntry = z.infer<typeof ProposalHistoryEntrySchema>;

// Conversation thread (T-427 phase 6). `authorType` is recorded when the
// comment is written: "client" for posts through the share link, "staff"
// for venue-team replies.
export const ProposalCommentRowSchema = z.object({
  id: z.string(),
  kind: z.string(),
  authorType: ProposalCommentAuthorTypeSchema,
  authorName: z.string().nullable(),
  body: z.string(),
  isClientVisible: z.boolean(),
  createdAt: z.string(),
});

export type ProposalCommentRow = z.infer<typeof ProposalCommentRowSchema>;

export const StaffProposalVersionSchema = z.object({
  id: z.string(),
  proposalId: z.string(),
  version: z.number().int(),
  payload: ProposalVersionPayloadSchema,
  sourceHash: z.string(),
  createdBy: z.string().nullable(),
  createdAt: z.string(),
});

export type StaffProposalVersion = z.infer<typeof StaffProposalVersionSchema>;

const StaffQuoteLineItemSchema = z.object({
  id: z.string(),
  quoteId: z.string(),
  pricingRuleId: z.string().nullable(),
  description: z.string(),
  quantity: z.number().int(),
  unitAmountMinor: z.number().int(),
  lineTotalMinor: z.number().int(),
  sortOrder: z.number().int(),
  /** Its VAT, where the quote says it. */
  vatTreatment: z.enum(VAT_TREATMENTS).nullable().optional(),
  vatRateBp: z.number().int().nullable().optional(),
  vatMinor: z.number().int().nullable().optional(),
});

export const StaffQuoteSchema = z.object({
  id: z.string(),
  venueId: z.string(),
  opportunityId: z.string().nullable(),
  proposalId: z.string().nullable(),
  enquiryId: z.string().nullable(),
  spaceId: z.string().nullable(),
  name: z.string(),
  status: z.string(),
  currency: z.string(),
  subtotalMinor: z.number().int(),
  totalMinor: z.number().int(),
  /** Null where it says nothing of VAT; not there from an API before it could. */
  vatBasis: z.enum(VAT_BASES).nullable().optional(),
  vatMinor: z.number().int().nullable().optional(),
  validUntil: z.string().nullable(),
  supersededByQuoteId: z.string().nullable(),
  notes: z.string().nullable(),
  createdBy: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
  deletedAt: z.string().nullable(),
});

export const StaffQuoteWithItemsSchema = StaffQuoteSchema.extend({
  lineItems: z.array(StaffQuoteLineItemSchema),
});

export type StaffQuoteWithItems = z.infer<typeof StaffQuoteWithItemsSchema>;

export interface CreateProposalInput {
  readonly venueId: string;
  readonly title: string;
  readonly opportunityId?: string | null;
  readonly enquiryId?: string | null;
  readonly configurationId?: string | null;
}

/** A proposal as the Proposals desk shows it (roadmap X1): who it is for,
 *  their event's date, guests and occasion from its deal or enquiry, and what
 *  its latest version comes to. Defaulted for an API from before them. */
export const DeskProposalSchema = StaffProposalSchema.extend({
  /** The event it is for, once it has taken one. */
  eventId: z.string().nullable().optional(),
  dealTitle: z.string().nullable().default(null),
  /** The client by the name they gave; null where they gave none. */
  clientName: z.string().nullable().default(null),
  /** What they are listed under: their name, or the number somebody who gave none is filed under.
   *  Absent from an API from before the two were told apart. */
  clientFiledUnder: z.string().nullable().optional(),
  /** The record they were read from, a contact's or an enquiry's; null where there is neither, and absent as above. */
  clientRecordId: z.string().nullable().optional(),
  eventDate: z.string().nullable().default(null),
  guestCount: z.number().int().nullable().default(null),
  /** How many the client guarantees, once their event says so. */
  guestsGuaranteed: z.number().int().positive().nullable().optional(),
  eventType: z.string().nullable().default(null),
  latestTotalMinor: z.number().int().nullable().default(null),
  latestCurrency: z.string().nullable().default(null),
  /** How a venue registered for VAT writes its prices, where the version that
   *  figure is from says nothing of VAT. */
  latestVatUnstated: z.enum(["included", "added"]).nullable().optional(),
  /** When a link to it was last opened since it was last sent; the team's
   *  previews never count, and anyone the link reaches does. */
  linkOpenedAt: z.string().nullable().default(null),
  /** The version the client's link shows, once sent. */
  sentVersion: z.number().int().positive().nullable().default(null),
  /** When it was last sent (a send before each was stamped kept the first's). */
  lastSentAt: z.string().nullable().default(null),
  /** Whether it has a link that records being opened; the older share code
   *  records nothing. */
  hasLink: z.boolean().default(true),
  /** Whether the client's link still opens, by where the proposal stands. */
  linkOpen: z.boolean().default(true),
  /** How many of its links open, and how many were closed. Absent from an API
   *  that cannot close them, so closing them is then not offered. */
  openLinks: z.number().int().nonnegative().optional(),
  closedLinks: z.number().int().nonnegative().optional(),
  /** How many were ever made, which only grows: whether there is one that this
   *  page has not shown. Absent from an API that closes them without asking. */
  madeLinks: z.number().int().nonnegative().optional(),
  /** The room of the layout it carries, or null once that layout or room is
   *  removed. Absent from an API from before it, so nothing is claimed. */
  layoutRoomName: z.string().nullable().optional(),
  /** Whether that layout is the client's own, from their enquiry. */
  layoutFromEnquiry: z.boolean().optional(),
  /** Their enquiry's own layout and its room while it is live, whether or not
   *  the proposal carries it: what staff may put back once left out (A10). */
  enquiryLayoutId: z.string().nullable().optional(),
  enquiryLayoutRoomName: z.string().nullable().optional(),
  /** Where an accepted one's deposit stands. Only the list says it: absent
   *  from a proposal read alone, and from an API from before it. */
  deposit: DeskDepositSchema.nullable().optional(),
  /** Where an accepted one's agreement stands, in the same way. */
  agreement: DeskAgreementSchema.nullable().optional(),
});

export type DeskProposal = z.infer<typeof DeskProposalSchema>;

/** A new link, with the proposal as its row on the desk now reads. */
const ShareTokenResultSchema = z.object({
  token: z.string(),
  shareUrl: z.string(),
  tokenPrefix: z.string(),
  proposal: DeskProposalSchema,
});

export type ShareTokenResult = z.infer<typeof ShareTokenResultSchema>;

/** The desk's groups, in the order a booker works them. */
export const PROPOSAL_DESK_GROUPS = ["waiting", "drafts", "with_client", "accepted", "closed"] as const;
export type ProposalDeskGroup = (typeof PROPOSAL_DESK_GROUPS)[number];

export interface ProposalDeskPage {
  readonly rows: readonly DeskProposal[];
  /** How many there are in the group asked for (or in all). */
  readonly total: number;
  /** Every status's count over the whole list, never the page. */
  readonly statusCounts: Readonly<Record<string, number>>;
  /** How many accepted ones have their deposit still to come, over the whole
   *  list; null from an API from before it. */
  readonly depositsToCome: number | null;
  /** How many accepted ones have an agreement nobody has signed, over the
   *  whole list; null from an API from before it. */
  readonly agreementsUnsigned: number | null;
}

const ProposalDeskPageSchema = z.object({
  data: z.array(DeskProposalSchema),
  meta: z.object({ total: z.number().int().nonnegative() }),
  statusCounts: z.record(z.string(), z.number().int().nonnegative()),
  depositsToCome: z.number().int().nonnegative().nullable().default(null),
  agreementsUnsigned: z.number().int().nonnegative().nullable().default(null),
}).transform(({ data, meta, statusCounts, depositsToCome, agreementsUnsigned }): ProposalDeskPage =>
  ({ rows: data, total: meta.total, statusCounts, depositsToCome, agreementsUnsigned }));

/** `deposit`: only the accepted ones whose deposit is still to come.
 *  `agreement`: only those whose agreement nobody has signed. */
export async function listProposalDesk(query: {
  readonly limit: number; readonly offset: number; readonly group?: ProposalDeskGroup; readonly deposit?: "to_come"; readonly agreement?: "unsigned";
}, signal?: AbortSignal): Promise<ProposalDeskPage> {
  const params = new URLSearchParams({ limit: String(query.limit), offset: String(query.offset) });
  if (query.group !== undefined) params.set("group", query.group);
  if (query.deposit !== undefined) params.set("deposit", query.deposit);
  if (query.agreement !== undefined) params.set("agreement", query.agreement);
  return api.getEnvelope(`/proposals/desk?${params.toString()}`, ProposalDeskPageSchema, signal);
}

/** How many accepted ones have their deposit still to come, as the desk itself
 *  counts them, with no more of the list than the smallest page; null from an
 *  API from before it. */
export async function countDepositsToCome(signal?: AbortSignal): Promise<number | null> {
  return (await listProposalDesk({ limit: 1, offset: 0, deposit: "to_come" }, signal)).depositsToCome;
}

/** How many accepted ones have an agreement nobody has signed, counted and
 *  read in the same way. */
export async function countAgreementsUnsigned(signal?: AbortSignal): Promise<number | null> {
  return (await listProposalDesk({ limit: 1, offset: 0, agreement: "unsigned" }, signal)).agreementsUnsigned;
}

/** The proposal exactly as its client reads it, for the venue team. Never
 *  counted as the link being opened. */
export async function getProposalPreview(id: string): Promise<PublicProposal> {
  return api.get(`/proposals/${encodeURIComponent(id)}/preview`, PublicProposalSchema);
}

/** One proposal with the same facts as its row on the desk. */
export async function getDeskProposal(id: string): Promise<DeskProposal> {
  return api.get(`/proposals/${id}`, DeskProposalSchema);
}

export async function createProposal(input: CreateProposalInput): Promise<StaffProposal> {
  return api.post("/proposals", input, undefined, StaffProposalSchema);
}

/** Renames it, only while it stands where the screen showed it. A version
 *  already saved keeps the name it was saved under. */
export async function updateProposalTitle(id: string, title: string, expectedStatus: string): Promise<StaffProposal> {
  return api.patch(`/proposals/${id}`, { title, expectedStatus }, StaffProposalSchema);
}

/** Leaves the layout out of the versions saved from now (A10), with null, or
 *  puts the client's own back by naming it: the server takes a layout only if
 *  it is still the one on their enquiry, and only while the proposal stands
 *  where the screen showed it. */
export async function changeProposalLayout(id: string, configurationId: string | null, expectedStatus: string): Promise<StaffProposal> {
  return api.patch(`/proposals/${id}`, { configurationId, expectedStatus }, StaffProposalSchema);
}

/** Moves it, answering with its row as the desk now reads it: the figure that
 *  stands and whether the client's link opens change with the move. `version`
 *  goes with an answer recorded for the client: the version they were sent, so
 *  the API refuses it (PROPOSAL_VERSION_CHANGED) if another has gone since.
 *  `expectedStatus` is where the screen showed it: the API refuses the move
 *  (PROPOSAL_STATUS_CHANGED) if it stands anywhere else by then. */
export async function transitionProposal(
  id: string, status: string, { note, ...from }: { readonly note?: string; readonly version?: number; readonly expectedStatus?: string } = {},
): Promise<DeskProposal> {
  return api.post(`/proposals/${id}/transition`, { status, note: note ?? null, ...from }, undefined, DeskProposalSchema);
}

/** The client accepted by phone, by email, on paper or in person, and the
 *  venue writes it down: who, how and on which day, on the version sent. The
 *  same press sent again is answered as the first was, and an acceptance that
 *  came another way since is refused (409 PROPOSAL_STATUS_CHANGED). */
export async function recordProposalAcceptance(id: string, acceptance: RecordAcceptance): Promise<DeskProposal> {
  return api.post(`/proposals/${id}/acceptance`, acceptance, undefined, DeskProposalSchema);
}

/** Archives an accepted proposal refused only for its contract's signature,
 *  naming the unsigned version that refusal named. The API refuses it again
 *  if money is due or another version has been prepared since; its history
 *  records the archive as made with the contract unsigned. */
export async function archiveProposalUnsigned(id: string, contractVersionId: string): Promise<DeskProposal> {
  return api.post(`/proposals/${id}/transition`, { status: "archived", unsignedContractVersionId: contractVersionId }, undefined, DeskProposalSchema);
}

/** Sends the version the booker confirmed; a newer one saved meanwhile is
 *  refused (409 PROPOSAL_VERSION_CHANGED) rather than sent unseen. */
export async function createProposalShareToken(id: string, version?: number): Promise<ShareTokenResult> {
  return api.post(`/proposals/${id}/share-token`, version === undefined ? {} : { version }, undefined, ShareTokenResultSchema);
}

const ClosedLinksSchema = z.object({ closed: z.number().int().nonnegative(), proposal: DeskProposalSchema });

/** Closes every link to it that opens, and says how many that was: none when
 *  they were closed already. A link made afterwards opens. `madeLinks` is how
 *  many had been made when the person was asked: while one made since opens,
 *  the API closes none (409 LINK_MADE_SINCE). */
export async function closeProposalLinks(id: string, madeLinks?: number): Promise<z.infer<typeof ClosedLinksSchema>> {
  return api.post(`/proposals/${id}/close-links`, madeLinks === undefined ? {} : { madeLinks }, undefined, ClosedLinksSchema);
}

export async function getProposalHistory(id: string): Promise<ProposalHistoryEntry[]> {
  return api.get(`/proposals/${id}/history`, z.array(ProposalHistoryEntrySchema));
}

export async function getProposalComments(id: string): Promise<ProposalCommentRow[]> {
  return api.get(`/proposals/${id}/comments`, z.array(ProposalCommentRowSchema));
}

export async function postProposalComment(id: string, body: string): Promise<ProposalCommentRow> {
  return api.post(`/proposals/${id}/comments`, { body }, undefined, ProposalCommentRowSchema);
}

/** `basedOn` is the version the words were written from; the API then refuses
 *  the save (PROPOSAL_VERSION_CHANGED) if another was saved meanwhile.
 *  `basis` is the check the composer showed (getProposalNextVersion); the API
 *  refuses the save (REVISION_CONFLICT) if it would now take anything else. */
export async function createProposalVersion(
  id: string,
  payload: ProposalVersionPayload,
  basedOn?: number,
  basis?: string,
): Promise<StaffProposalVersion> {
  const query = new URLSearchParams();
  if (basedOn !== undefined) query.set("basedOn", String(basedOn));
  if (basis !== undefined) query.set("basis", basis);
  const search = query.toString() === "" ? "" : `?${query.toString()}`;
  return api.post(`/proposals/${id}/versions${search}`, payload, undefined, StaffProposalVersionSchema);
}

/** What a version saved now would take that the latest does not show its
 *  client: the layout's drawing and the event's facts (the composer's check). */
export async function getProposalNextVersion(id: string): Promise<ProposalNextVersion> {
  return api.get(`/proposals/${id}/versions/next`, ProposalNextVersionSchema);
}

export async function getLatestProposalVersion(id: string): Promise<StaffProposalVersion> {
  return api.get(`/proposals/${id}/versions/latest`, StaffProposalVersionSchema);
}

export async function createQuote(input: CreateQuote): Promise<StaffQuoteWithItems> {
  return api.post("/quotes", input, undefined, StaffQuoteWithItemsSchema);
}

/** Removes a draft quote (a version that did not save leaves none behind). */
export async function deleteQuote(id: string): Promise<void> {
  return api.delete(`/quotes/${id}`);
}
