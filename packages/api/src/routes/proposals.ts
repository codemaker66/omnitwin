import { createHash, randomBytes } from "node:crypto";
import type { FastifyBaseLogger, FastifyInstance, FastifyReply } from "fastify";
import { z } from "zod";
import { eq, and, desc, getTableColumns, inArray, isNull, sql, type AnyColumn } from "drizzle-orm";
import {
  CreateProposalCommentSchema,
  RecordAcceptanceSchema,
  VenueReplyBodySchema,
  toEventPlanAudienceRole,
  ProposalVersionContentSchema,
  ProposalVersionPayloadSchema,
  findClaimInQuoteOrIncluded,
  QuoteSnapshotSchema,
  proposalVersionPayloadDigest,
  isProposalEditable,
  ShortCodeSchema,
  PROPOSAL_STATUSES_REQUIRING_SENT_AT,
  RecordProposalEngagementSchema,
  ACCEPTED_DUE_CODE,
  archivedUnsignedNote,
  archivedUnsignedVersionIn,
  type AcceptedByHandWay,
  type AcceptedDueDetails,
  type EventPlanAudienceRole,
  type EventPlanChangeSurface,
  type ProposalCommentAuthorType,
  type ProposalEvent,
  type ProposalFacts,
  type ProposalNextVersion,
  type ProposalVersionPayload,
  type ProposalStatus,
  type QuoteSnapshot,
  type Schedule,
} from "@omnitwin/types";
import {
  clientAccounts,
  proposals,
  proposalComments,
  proposalShareTokens,
  proposalVersions,
  proposalStatusHistory,
  quoteLineItems,
  enquiries,
  events,
  configurations,
  generalAuditLog,
  opportunities,
  contacts,
  quotes,
  spaces,
  users,
  venueBillingDetails,
  venues,
} from "../db/schema.js";
import type { Database } from "../db/client.js";
import { besideTheRequest } from "../db/connection-wait.js";
import { outerColumn } from "../utils/outer-column.js";
import { LIVE_QUOTE_STATUSES } from "../services/commercial-pipeline.js";
import { authenticate, isPlatformAdmin } from "../middleware/auth.js";
import { paginate } from "../utils/pagination.js";
import { canManageCommercial, isVenueCommercialMember, roleReadsInternalEvents } from "../utils/query.js";
import { lockConflictOf, RETRY_ANSWER } from "../utils/sql-state.js";
import {
  PROPOSAL_STATES,
  canTransitionProposal,
  getAvailableProposalTransitions,
} from "../state-machines/proposal.js";
import { clientEvent, clientFacts, factsOfAnOlderVersion, layoutChange, nextVersionBasis, takenAtSave } from "../services/proposal-taken.js";
import { heldSchedule, holdEventDay } from "../services/version-schedule.js";
import { patchLinkRequest, resolveProposalLinks, type ProposalLinkRefusal } from "../services/proposal-links.js";
import { recordEventPlanChange } from "../services/event-plan-lifecycle.js";
import {
  PROPOSAL_EVENT_FIXED,
  ProposalEventFixed,
  ensureProposalEvent,
  eventAfterEdit,
  holdProposalEnquiries,
  isSentProposalStatus,
  proposalEventContext,
  settleEditedProposal,
} from "../services/proposal-event.js";
import { COMMERCIAL_AUDIENCE_ROLES, notifyCommercialTeam, notifyVenueRoles } from "../services/commercial-notifications.js";
import { tellReadyBookings } from "../services/ready-notice.js";
import { clientAnswerNotice, proposalDeskPath } from "../services/client-answer-notice.js";
import { canRenderPersistedLayout } from "../services/layout-coordinate-space.js";
import { moveDealWithProposal } from "../services/deal-stage-from-proposal.js";
import { acceptedDue, archivesUnsigned } from "../services/accepted-due.js";
import { readsAsAccepted } from "../services/deposits.js";
import { acceptedDeposits } from "../services/desk-deposits.js";
import { acceptedAgreements } from "../services/desk-agreements.js";
import { agreementNoticeWords, prepareOnAcceptance, type AgreementOnAcceptance } from "../services/contracts.js";
import { clientOf, heldProposalClient, holdProposalContact } from "../services/proposal-client.js";
import { venueCalendar } from "../services/recorded-signatures.js";
import { recordedPayments } from "../services/payments/recorded-payments.js";
import { VAT_NOT_WHOLE } from "../services/quote-money.js";
import {
  countProposalView,
  enquiryAnsweredByProposal,
  funnelBrowserSignalsEnabled,
  recordProposalEngagement,
  stampFirstResponse,
} from "../services/enquiry-funnel.js";
import { outsideTestVenues } from "../services/test-venue.js";
import { VENUE_NOT_FOUND, venueStands } from "../services/venue-stands.js";
import type { JwtUser } from "../middleware/auth.js";

// ---------------------------------------------------------------------------
// Proposal routes — T-427 phase 2.
//
// Venue scoping: proposals are authored by the venue's commercial roles (staff,
// admin, manager, sales). Creation and mutation require the actor's own venue
// unless they hold the platform-admin role. Opening one proposal, and moving it
// where its state allows, takes the same: its venue's commercial roles, as its
// list, its desk and every change to it do. A proposal carries money, and
// hallkeepers never see prices (goal 18 6b); who made it grants nothing once
// they are not one of those roles there.
// Status changes run through the proposal state machine with role policy;
// every transition writes a proposal_status_history row.
//
// SAFE language: a version is written through ProposalVersionContentSchema,
// whose claim guard rejects unsupported certainty wording, the quote's lines
// and what is included with the rest, before anything is persisted.
// ---------------------------------------------------------------------------

const IdParam = z.object({ id: z.uuid() });

const CreateProposalBody = z.object({
  venueId: z.uuid(),
  opportunityId: z.uuid().nullable().optional(),
  enquiryId: z.uuid().nullable().optional(),
  configurationId: z.uuid().nullable().optional(),
  title: z.string().trim().min(1).max(200),
});

const UpdateProposalBody = z.object({
  title: z.string().trim().min(1).max(200).optional(),
  opportunityId: z.uuid().nullable().optional(),
  enquiryId: z.uuid().nullable().optional(),
  configurationId: z.uuid().nullable().optional(),
  /** Where the proposal stood on the screen the change was made from. */
  expectedStatus: z.enum(PROPOSAL_STATES).optional(),
});

const TransitionBody = z.object({
  status: z.enum(PROPOSAL_STATES),
  note: z.string().max(1000).nullable().optional(),
  /** The second step of archiving an accepted proposal refused only for its
   *  contract's signature: the unsigned version that refusal named. The
   *  history then records the archive as made with the contract unsigned, in
   *  its own words, so no note of the caller's goes with it. */
  unsignedContractVersionId: z.uuid().optional(),
  /** For an answer the team records for the client (given by phone or email):
   *  the version the person saw the client's link show. The answer is refused
   *  when another has been sent since, so an acceptance is never put on a
   *  version nobody accepted, and when the proposal is no longer with the
   *  client, so the answer they gave themselves is never replaced. */
  version: z.number().int().positive().optional(),
  /** Where the proposal stood on the screen the move was made from. */
  expectedStatus: z.enum(PROPOSAL_STATES).optional(),
}).refine((body) => body.unsignedContractVersionId === undefined || (body.status === "archived" && (body.note ?? null) === null), {
  message: "An unsigned contract version is named only to archive, and without a note.",
  path: ["unsignedContractVersionId"],
}).refine((body) => body.note === undefined || body.note === null || archivedUnsignedVersionIn(body.note) === null, {
  // Those words are the history's own record of an archive made with the
  // contract unsigned; typed as a note on any move they would pass for it.
  message: "That note reads as the record of an archive made with the contract unsigned.",
  path: ["note"],
});

// The version a new one was written from (the desk's composer). With it, a
// save is refused when another was saved meanwhile, so no one's version is
// replaced unseen; without it (the editor's Share lens), a save goes on top.
// `basis` is what the composer's check saw the save would take (GET
// /:id/versions/next): with it, a save that would now take anything else is
// refused, so the composer never said one thing while another was saved.
const VersionBasisQuery = z.object({
  basedOn: z.string().regex(/^\d{1,9}$/u).transform(Number).optional(),
  basis: z.string().regex(/^[0-9a-f]{64}$/u).optional(),
});

const ListQuery = z.object({
  status: z.enum(PROPOSAL_STATES).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  offset: z.coerce.number().int().min(0).default(0),
});

/** How many links to it had been made when the page that closes them was read. A page from before it says nothing of it. */
const LinksSeen = z.object({ madeLinks: z.number().int().nonnegative().optional() });

/** A link that opens: not closed, and not past its last day where it has one. */
const LINK_OPENS = sql`(${proposalShareTokens.revokedAt} IS NULL AND (${proposalShareTokens.expiresAt} IS NULL OR ${proposalShareTokens.expiresAt} > now()))`;

/**
 * A proposal with who it is for, their event's date, guests and occasion, and
 * what its latest version comes to. The deal, its contact and the enquiry
 * (the proposal's own, or its deal's) are read only at the proposal's own
 * venue, so another venue's names never reach a row.
 */
function selectDeskProposals(db: Pick<ProposalTransaction, "select">) {
  const enquiryId = sql`COALESCE(${proposals.enquiryId}, ${opportunities.sourceEnquiryId})`;
  // The figure that stands: the booker's latest while it is in hand, else the
  // version the client was sent (a version saved since is a draft).
  const latestQuote = (field: "totalMinor" | "currency" | "vat") => sql`(
    SELECT ${proposalVersions.payload} -> 'quote' ->> ${field}
    FROM ${proposalVersions}
    WHERE ${proposalVersions.proposalId} = ${outerColumn(proposals.id)}
      AND ${proposalVersions.version} = CASE WHEN ${outerColumn(proposals.status)} IN ('draft', 'changes_requested')
        THEN ${outerColumn(proposals.currentVersion)} ELSE COALESCE(${outerColumn(proposals.sentVersion)}, ${outerColumn(proposals.currentVersion)}) END)`;
  // The latest send: its stamp, or a move to "sent" recorded after it (a send
  // before sends were each stamped kept the first one's).
  const lastSentAt = sql`GREATEST(${outerColumn(proposals.sentAt)}, (
    SELECT max(${proposalStatusHistory.createdAt}) FROM ${proposalStatusHistory}
    WHERE ${proposalStatusHistory.proposalId} = ${outerColumn(proposals.id)} AND ${proposalStatusHistory.toStatus} = 'sent'))`;
  // Whether its links agree as the link planner reads them: no deal, or its
  // deal live here with no enquiry but the deal's own. A layout change the
  // desk offers is then one the planner takes.
  const linksAgree = sql`(${proposals.opportunityId} IS NULL OR (${opportunities.id} IS NOT NULL
    AND (${proposals.enquiryId} IS NULL OR ${proposals.enquiryId} = ${opportunities.sourceEnquiryId})))`;
  // A layout, or its room's name, only while it is live in a live room at the
  // proposal's venue, so a removed one, or another venue's, reads as none.
  const liveLayout = (field: "id" | "room", layoutId: AnyColumn) => sql`(
    SELECT ${field === "id" ? configurations.id : spaces.name} FROM ${configurations}
    INNER JOIN ${spaces} ON ${spaces.id} = ${configurations.spaceId}
    WHERE ${configurations.id} = ${layoutId}
      AND ${configurations.venueId} = ${outerColumn(proposals.venueId)}
      AND ${configurations.deletedAt} IS NULL
      AND ${spaces.venueId} = ${outerColumn(proposals.venueId)}
      AND ${spaces.deletedAt} IS NULL)`;
  return db.select({
    ...getTableColumns(proposals),
    dealTitle: opportunities.title,
    // What the desk lists them under: their name, or the number somebody who gave none is filed under.
    clientFiledUnder: sql<string | null>`COALESCE(${contacts.name}, ${enquiries.name})`,
    clientContact: { id: contacts.id, name: contacts.name, email: contacts.email, phone: contacts.phone },
    clientEnquiry: { id: enquiries.id, name: enquiries.name, email: enquiries.email, phone: enquiries.guestPhone },
    eventDate: sql<string | null>`COALESCE(${opportunities.preferredDate}, ${enquiries.preferredDate})::text`,
    guestCount: sql<number | null>`COALESCE(${opportunities.guestCount}, ${enquiries.estimatedGuests})`,
    // How many the client guarantees: kept on the event alone, the proposal's
    // own or, until it has taken one, its deal's or enquiry's, as clientEvent
    // reads it.
    guestsGuaranteed: sql<number | null>`(
      SELECT NULLIF(${events.headcountGuaranteed}, 0) FROM ${events}
      WHERE ${events.id} = COALESCE(${outerColumn(proposals.eventId)}, ${outerColumn(opportunities.eventId)}, ${outerColumn(enquiries.eventId)})
        AND ${events.venueId} = ${outerColumn(proposals.venueId)}
        AND ${events.deletedAt} IS NULL)`,
    eventType: sql<string | null>`COALESCE(${opportunities.eventType}, ${enquiries.eventType})`,
    // The room of the layout it carries.
    layoutRoomName: sql<string | null>`${liveLayout("room", proposals.configurationId)}`,
    // Whether that layout is the client's own, from their enquiry.
    layoutFromEnquiry: sql<boolean>`COALESCE(${proposals.configurationId} = ${enquiries.configurationId}, false)`,
    // Their enquiry's own layout and its room, whether or not the proposal
    // carries it: what staff may leave out or put back (A10), only while its
    // links agree, so the desk never offers a change the server refuses.
    enquiryLayoutId: sql<string | null>`CASE WHEN ${linksAgree} THEN ${liveLayout("id", enquiries.configurationId)} END`,
    enquiryLayoutRoomName: sql<string | null>`CASE WHEN ${linksAgree} THEN ${liveLayout("room", enquiries.configurationId)} END`,
    latestTotalMinor: sql<number | null>`(${latestQuote("totalMinor")})::int`,
    latestCurrency: sql<string | null>`${latestQuote("currency")}`,
    // How a venue registered for VAT writes its prices now, where the version
    // that figure is from says nothing of VAT: also one saved while the venue
    // was not registered. Null otherwise.
    latestVatUnstated: sql<"included" | "added" | null>`(
      SELECT ${venueBillingDetails.vatBasis}
      FROM ${venueBillingDetails}
      WHERE ${venueBillingDetails.venueId} = ${outerColumn(proposals.venueId)}
        AND ${venueBillingDetails.vatBasis} IN ('included', 'added')
        AND ${latestQuote("totalMinor")} IS NOT NULL
        AND COALESCE((${latestQuote("vat")})::jsonb ->> 'basis', 'not_registered') = 'not_registered')`,
    // When one of its links that open was last opened since it was last sent.
    // The team reads it through the preview, which never stamps; a link itself
    // can be opened by anyone it reaches, so this says the link was opened, not
    // by whom, and an open before the latest send does not count for it. Nor
    // does one of a link that is closed: a link made since has not been opened.
    linkOpenedAt: sql<string | null>`(
      SELECT to_char(max(${proposalShareTokens.lastViewedAt}) AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
      FROM ${proposalShareTokens}
      WHERE ${proposalShareTokens.proposalId} = ${outerColumn(proposals.id)}
        AND ${LINK_OPENS}
        AND ${proposalShareTokens.lastViewedAt} >= ${lastSentAt})`,
    lastSentAt: sql<string | null>`to_char(${lastSentAt} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`,
    // Whether any of its links is the kind that records being opened; one sent
    // only with the older share code has none.
    hasLink: sql<boolean>`EXISTS (SELECT 1 FROM ${proposalShareTokens} WHERE ${proposalShareTokens.proposalId} = ${outerColumn(proposals.id)})`,
    // How many of its links open, by the links alone, how many were closed (by
    // the venue, POST /:id/close-links, or by an erasure of the person), and how
    // many were ever made: no link is taken off, so that number only grows.
    openLinks: sql<number>`(SELECT count(*)::int FROM ${proposalShareTokens} WHERE ${proposalShareTokens.proposalId} = ${outerColumn(proposals.id)} AND ${LINK_OPENS})`,
    closedLinks: sql<number>`(SELECT count(${proposalShareTokens.revokedAt})::int FROM ${proposalShareTokens} WHERE ${proposalShareTokens.proposalId} = ${outerColumn(proposals.id)})`,
    madeLinks: sql<number>`(SELECT count(*)::int FROM ${proposalShareTokens} WHERE ${proposalShareTokens.proposalId} = ${outerColumn(proposals.id)})`,
    // Whether a link to it is shown the proposal where it stands, as presentedStatus decides it.
    linkOpen: sql<boolean>`(${outerColumn(proposals.status)} IN ('sent', 'changes_requested', 'accepted', 'declined', 'expired')
      OR (${outerColumn(proposals.status)} = 'archived' AND COALESCE((
        SELECT ${proposalStatusHistory.fromStatus} FROM ${proposalStatusHistory}
        WHERE ${proposalStatusHistory.proposalId} = ${outerColumn(proposals.id)} AND ${proposalStatusHistory.toStatus} = 'archived'
        ORDER BY ${proposalStatusHistory.createdAt} DESC LIMIT 1) = 'accepted', false)))`,
  })
    .from(proposals)
    .leftJoin(opportunities, and(
      eq(opportunities.id, proposals.opportunityId),
      eq(opportunities.venueId, proposals.venueId),
      isNull(opportunities.deletedAt),
    ))
    .leftJoin(contacts, and(
      eq(contacts.id, opportunities.primaryContactId),
      eq(contacts.venueId, proposals.venueId),
      isNull(contacts.deletedAt),
    ))
    .leftJoin(enquiries, and(eq(enquiries.id, enquiryId), eq(enquiries.venueId, proposals.venueId)));
}

/** The row as the desk is given it, its client read as a contract's is (services/proposal-client.ts): by name only where they gave one. */
function deskRow({ clientContact, clientEnquiry, ...row }: Awaited<ReturnType<typeof selectDeskProposals>>[number]) {
  const { name, recordId } = clientOf(clientContact ?? undefined, clientEnquiry ?? undefined);
  return { ...row, clientName: name, clientRecordId: recordId };
}

/**
 * The Proposals desk's groups (roadmap X1), in the order a booker works them:
 * what the client sent back first, then their own drafts, then what is with
 * the client, then what was accepted, then what is closed.
 */
const DESK_GROUPS = {
  waiting: ["changes_requested"],
  drafts: ["draft"],
  with_client: ["sent"],
  accepted: ["accepted"],
  closed: ["declined", "withdrawn", "expired", "archived"],
} as const satisfies Record<string, readonly string[]>;
type DeskGroup = keyof typeof DESK_GROUPS;
const DESK_GROUP_NAMES = Object.keys(DESK_GROUPS) as [DeskGroup, ...DeskGroup[]];

const DeskQuery = z.object({
  group: z.enum(DESK_GROUP_NAMES).optional(),
  /** Only the accepted ones whose deposit is still to come (services/desk-deposits.ts). */
  deposit: z.literal("to_come").optional(),
  /** Only the accepted ones whose agreement nobody has signed (services/desk-agreements.ts). */
  agreement: z.literal("unsigned").optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});

const VersionParam = z.object({
  id: z.uuid(),
  version: z.coerce.number().int().positive(),
});

// Staff replies are claim-guarded (VenueReplyBodySchema), so what the venue
// tells a client is SAFE by construction. The client's own words are not: a
// question reaches the team as they wrote it (CreateProposalCommentSchema).
const StaffCommentBody = z.object({ body: VenueReplyBodySchema });

// Client-facing label for venue-team replies. A reply is recorded as the
// staff's own (author_type) and presents to the client under a single team
// identity.
const STAFF_REPLY_AUTHOR_NAME = "Venue team";

function boundedLifecycleSummary(summary: string): string {
  const trimmed = summary.trim();
  if (trimmed.length === 0) return "Proposal changed.";
  return trimmed.length <= 800 ? trimmed : `${trimmed.slice(0, 797)}...`;
}

/** Project a stored comment row into the staff timeline shape, with the
 *  author recorded when it was written. */
function toStaffCommentView(row: {
  id: string;
  kind: string;
  authorName: string | null;
  body: string;
  isClientVisible: boolean;
  authorType: ProposalCommentAuthorType;
  createdAt: Date;
}): {
  id: string;
  kind: string;
  authorType: ProposalCommentAuthorType;
  authorName: string | null;
  body: string;
  isClientVisible: boolean;
  createdAt: Date;
} {
  return {
    id: row.id,
    kind: row.kind,
    authorType: row.authorType,
    authorName: row.authorName,
    body: row.body,
    isClientVisible: row.isClientVisible,
    createdAt: row.createdAt,
  };
}


type ProposalRow = typeof proposals.$inferSelect;

/**
 * A proposal's move moves its deal (services/deal-stage-from-proposal.ts):
 * sent to Proposal sent, changes asked for to Negotiation, accepted or
 * declined to won or lost. Like an announcement, a deal that cannot be moved
 * never fails the proposal's own change; it is logged. A busy minute delays
 * it rather than dropping it, and it never holds the answer past the
 * request's own time (db/connection-wait.ts).
 */
async function moveDealFor(
  db: Database,
  proposal: ProposalRow,
  toStatus: string,
  actorUserId: string | null,
  logger: FastifyBaseLogger,
): Promise<void> {
  await besideTheRequest(async () => {
    try {
      // A send names the version sent; an answer, the version it was given on.
      const version = toStatus === "sent" ? proposal.currentVersion : sentVersionOf(proposal) ?? proposal.currentVersion;
      await moveDealWithProposal(db, { ...proposal, currentVersion: version }, toStatus, actorUserId);
    } catch (error) {
      logger.warn({ err: error, proposalId: proposal.id, toStatus }, "The deal did not move with its proposal");
    }
  });
}

/**
 * Announce a proposal change to the people who need to know.
 *
 * EVERY call site invokes this AFTER its business write has committed, and the
 * whole body is failure-isolated: an announcement is downstream of the record,
 * never a condition of it. That matters concretely because the audience
 * vocabulary and the database disagree across a deploy boundary —
 * `COMMERCIAL_AUDIENCE_ROLES` grows to include `sales` the moment the roles
 * lane widens `USER_ROLES`, while the deployed CHECK constraints
 * (`event_plan_changes_audience_json_check` and
 * `event_plan_notifications_role_check`, migration 0042) still admit only the
 * original seven values until migration 0073 (the inventory lane's vocabulary
 * migration) widens them to ten. In that window every insert here raises
 * SQLSTATE 23514. Unwrapped, that turned a staff member saving a proposal
 * version into a 500.
 *
 * The long-term answer is the migration, not a narrower audience: this code
 * must not run against a database without 0073. The isolation below keeps the
 * failure proportionate meanwhile — and is correct in general, since no
 * announcement should ever be able to fail a save.
 */
async function recordProposalLifecycleChange(
  db: Database,
  proposal: ProposalRow,
  input: LifecycleChangeInput,
): Promise<void> {
  const act = input.clientAct;
  // Every announcement is written in one transaction that first holds the
  // proposal FOR KEY SHARE: the house order, the proposal before the event
  // and layout that the change's foreign keys take. That waits only on a
  // writer holding the proposal FOR UPDATE, as an erasure of the person does
  // from early in its pass until it commits, so the two never wait on each
  // other. Read again under that lock: a title the erasure has reworded since
  // is announced as it now reads, and a client's act it has erased (what they
  // wrote deleted, or without their name) is not copied at all. That is asked
  // of what they wrote and not of their link: links that the venue closed in the
  // same moment (POST /:id/close-links) take back nothing that is on record, and
  // the team is told of it. A client's answer on someone else's proposal that commits
  // after an erasure's reads is outside that erasure: it counts as made after
  // it. A busy minute delays the announcement rather than dropping it, and it
  // never holds the answer past the request's own time (db/connection-wait.ts).
  await besideTheRequest(async () => {
    try {
      await db.transaction(async (tx) => {
        const [held] = await tx.select({ id: proposals.id, title: proposals.title }).from(proposals)
          .where(eq(proposals.id, proposal.id)).for("key share");
        if (act !== undefined && !(await stillAsWritten(tx, act.written))) return;
        const title = held?.title ?? proposal.title;
        const now = (text: string): string => (title === proposal.title || proposal.title === "" ? text : text.split(proposal.title).join(title));
        await announceProposalChange(tx, { ...proposal, title }, { ...input, title: now(input.title), summary: now(input.summary) });
      });
    } catch (err) {
      input.logger.error({
        event: "proposal.lifecycle_announcement_failed",
        proposalId: proposal.id,
        venueId: proposal.venueId,
        configurationId: proposal.configurationId,
        sourceKind: input.sourceKind,
        sourceId: input.sourceId,
        lost: "all of it: the proposal could not be held and read again",
        err,
      }, "proposal change committed but its announcement could not be written");
    }
  });
}

interface LifecycleChangeInput {
  readonly actorUserId: string | null;
  readonly actorRole: EventPlanAudienceRole;
  readonly actorLabel: string;
  readonly sourceKind: "proposal" | "proposal_comment" | "proposal_response";
  readonly sourceId: string;
  readonly title: string;
  readonly summary: string;
  readonly affectedSurfaces: readonly EventPlanChangeSurface[];
  readonly includeHallkeeperWhenHandoffExists: boolean;
  readonly logger: FastifyBaseLogger;
  /** A client's act through their link, read again before it is copied. */
  readonly clientAct?: ClientAct;
}

interface ClientAct {
  /** The comment the act wrote: their words, or an acceptance's note. */
  readonly written: Pick<typeof proposalComments.$inferSelect, "id" | "authorName" | "authorEmail" | "body">;
}

/** The comment still reads as the client wrote it. An erasure deletes it on
 *  their own proposal, and takes their name and address out of it on
 *  someone else's. */
async function stillAsWritten(tx: ProposalTransaction, written: ClientAct["written"]): Promise<boolean> {
  const [row] = await tx.select({ authorName: proposalComments.authorName, authorEmail: proposalComments.authorEmail, body: proposalComments.body })
    .from(proposalComments).where(eq(proposalComments.id, written.id)).limit(1);
  return row !== undefined && row.authorName === written.authorName && row.authorEmail === written.authorEmail
    && row.body === written.body;
}

/** The copies: the event's change and notices, or the team's notices. Each
 *  write keeps a transaction (a savepoint inside a client's copy) of its
 *  own, so one that fails loses only itself. */
async function announceProposalChange(
  db: Database | ProposalTransaction,
  proposal: ProposalRow,
  input: LifecycleChangeInput,
): Promise<void> {
  // What was being written when it failed, so the log says what was lost.
  let writing = "all of it: the proposal's event could not be read";
  try {
    const context = await proposalEventContext(db, proposal.id);

    // The proposal's own event, never one found through its plan. None (a
    // draft made from a plan alone, or one the join has listed for a person)
    // means no operational change feed to write to, but for a CLIENT action it
    // must not mean silence either: the team is told instead.
    //
    // Only client-originated changes raise it: a staff member saving a version
    // or moving a status does not need telling what they just did.
    if (context === null) {
      if (input.sourceKind === "proposal") return;
      writing = "the team's notices";
      await db.transaction((notices) => notifyCommercialTeam(notices, {
        venueId: proposal.venueId,
        title: input.title,
        body: input.summary,
        severity: input.sourceKind === "proposal_response" ? "attention" : "info",
        actionPath: proposalDeskPath(proposal.id),
      }));
      return;
    }

    // The team's bell rings when a client acts, never for the team's own
    // changes: those are kept on the event, and ring only for the hallkeeper
    // of a plan already handed over, who has to acknowledge them.
    //
    // The event's notices are only ever shown to roles that read internal
    // events. A role that works the pipeline but does not (sales) is told of
    // a client's answer below without the event, as on a proposal with none.
    const clientActed = input.sourceKind !== "proposal";
    const eventReaders = COMMERCIAL_AUDIENCE_ROLES.filter((role) => roleReadsInternalEvents(role));
    const outsideEvents = COMMERCIAL_AUDIENCE_ROLES.filter((role) => !roleReadsInternalEvents(role));
    const notifyHallkeeper = input.includeHallkeeperWhenHandoffExists && context.handoffPackId !== null;
    writing = "all of it: the event's change, its notices and any copy for roles that do not read events";
    await recordEventPlanChange(db, {
      eventId: context.eventId,
      venueId: context.venueId,
      configurationId: proposal.configurationId,
      proposalId: proposal.id,
      handoffPackId: context.handoffPackId,
      actorUserId: input.actorUserId,
      actorRole: input.actorRole,
      actorLabel: input.actorLabel,
      sourceKind: input.sourceKind,
      sourceId: input.sourceId,
      title: input.title,
      summary: input.summary,
      affectedSurfaces: [...input.affectedSurfaces],
      // Every change is for the commercial audience that reads events (staff,
      // venue admin, manager); the hallkeeper is added only when there is a
      // handoff pack to disturb.
      audienceRoles: notifyHallkeeper
        ? [...eventReaders, "hallkeeper"]
        : [...eventReaders],
      ...(clientActed ? {} : { noticeRoles: notifyHallkeeper ? ["hallkeeper"] : [] }),
      // A client's answer is one the team acts on, with an event or without
      // one, and is marked the same (the notice above).
      riskLevel: notifyHallkeeper || input.sourceKind === "proposal_response" ? "attention" : "info",
      requiresHallkeeperAcknowledgement: notifyHallkeeper,
      // The hallkeeper is taken to the event it disturbs; otherwise everyone
      // is taken to the proposal itself.
      actionPath: notifyHallkeeper ? `/ops/events/${context.eventId}` : proposalDeskPath(proposal.id),
    });

    if (clientActed && outsideEvents.length > 0) {
      writing = "only the copy for roles that do not read events; the event's change and notices were written";
      await db.transaction((notices) => notifyVenueRoles(notices, {
        venueId: proposal.venueId,
        title: input.title,
        body: input.summary,
        severity: input.sourceKind === "proposal_response" ? "attention" : "info",
        actionPath: proposalDeskPath(proposal.id),
        audienceRoles: outsideEvents,
      }));
    }
  } catch (err) {
    // Loud, with the ids needed to find the row that went unannounced, and
    // then swallowed: the business write is already committed and is the
    // record of truth. A reviewer seeing `proposal.lifecycle_announcement_failed`
    // in production should suspect a missing migration first.
    input.logger.error({
      event: "proposal.lifecycle_announcement_failed",
      proposalId: proposal.id,
      venueId: proposal.venueId,
      configurationId: proposal.configurationId,
      sourceKind: input.sourceKind,
      sourceId: input.sourceId,
      lost: writing,
      // `err`, not `err.message`: the logger's error serializer drops the
      // query parameters a drizzle failure's message carries.
      err,
    }, "proposal change committed but its announcement could not be written");
  }
}

function hashShareToken(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

function generateShareToken(): string {
  return randomBytes(32).toString("base64url");
}

/** A refused set of links, as the routes answer it. */
function linkRefusalBody(refusal: ProposalLinkRefusal) {
  return refusal.field === undefined
    ? { error: refusal.error, code: refusal.code }
    : { error: refusal.error, code: refusal.code, details: { field: refusal.field } };
}

export async function proposalRoutes(
  server: FastifyInstance,
  opts: { db: Database },
): Promise<void> {
  const { db } = opts;

  // GET /proposals — authenticated, role-filtered, paginated
  server.get("/", { preHandler: [authenticate] }, async (request, reply) => {
    const query = ListQuery.safeParse(request.query);
    if (!query.success) {
      return reply.status(400).send({ error: "Invalid query", code: "VALIDATION_ERROR", details: query.error.issues });
    }

    const user = request.user;
    const whereConditions = [isNull(proposals.deletedAt)];

    if (query.data.status !== undefined) {
      whereConditions.push(eq(proposals.status, query.data.status));
    }

    // The venue's commercial roles see the venue's proposals, and a platform
    // admin every venue's. This must match the create and change gates below,
    // or a role could manage a proposal it cannot find in its own list. Anyone
    // else is refused, as on opening one: a proposal carries money, and who
    // made it grants nothing.
    if (isPlatformAdmin(user)) {
      // Every venue but a test one.
      whereConditions.push(outsideTestVenues(proposals.venueId));
    } else if (user.venueId !== null && canManageCommercial(user, user.venueId)) {
      whereConditions.push(eq(proposals.venueId, user.venueId));
    } else {
      return reply.status(403).send({ error: "Only the venue commercial team can view proposals", code: "FORBIDDEN" });
    }

    const where = and(...whereConditions);

    const [countResult] = await db.select({ count: sql<number>`count(*)::int` })
      .from(proposals)
      .where(where);
    const total = countResult?.count ?? 0;

    // Newest first with a total order (see enquiries.ts): `createdAt` ties are
    // broken by id so limit/offset paging cannot repeat or drop a row.
    const rows = await db.select()
      .from(proposals)
      .where(where)
      .limit(query.data.limit)
      .offset(query.data.offset)
      .orderBy(desc(proposals.createdAt), desc(proposals.id));

    return paginate(rows, total, { limit: query.data.limit, offset: query.data.offset });
  });

  // GET /proposals/desk — the Proposals desk's ledger (roadmap X1): grouped
  // as a booker works them, each row with who it is for, their event's date
  // and guests, and what its latest version comes to, and a count of every
  // status over the whole list, not the page. The same people see the same
  // proposals as GET /proposals.
  server.get("/desk", { preHandler: [authenticate] }, async (request, reply) => {
    const query = DeskQuery.safeParse(request.query);
    if (!query.success) {
      return reply.status(400).send({ error: "Invalid query", code: "VALIDATION_ERROR", details: query.error.issues });
    }

    const user = request.user;
    const scope = [isNull(proposals.deletedAt)];
    if (isPlatformAdmin(user)) {
      // Every venue but a test one.
      scope.push(outsideTestVenues(proposals.venueId));
    } else if (user.venueId !== null && canManageCommercial(user, user.venueId)) {
      scope.push(eq(proposals.venueId, user.venueId));
    } else {
      return reply.status(403).send({ error: "Only the venue commercial team can view proposals", code: "FORBIDDEN" });
    }
    const where = and(...scope);
    const deposits = await acceptedDeposits(db, where);
    const toCome = [...deposits].flatMap(([id, deposit]) => (deposit.toCome ? [id] : []));
    const agreements = await acceptedAgreements(db, where);
    const unsigned = [...agreements].flatMap(([id, agreement]) => (agreement.toSign ? [id] : []));
    const listed = and(
      where,
      query.data.group === undefined ? undefined : inArray(proposals.status, [...DESK_GROUPS[query.data.group]]),
      query.data.deposit === undefined ? undefined : inArray(proposals.id, toCome),
      query.data.agreement === undefined ? undefined : inArray(proposals.id, unsigned),
    );

    const statusRows = await db.select({ status: proposals.status, count: sql<number>`count(*)::int` })
      .from(proposals).where(where).groupBy(proposals.status);
    const [countRow] = await db.select({ count: sql<number>`count(*)::int` }).from(proposals).where(listed);

    const rank = sql`CASE
      WHEN ${proposals.status} = 'changes_requested' THEN 0
      WHEN ${proposals.status} = 'draft' THEN 1
      WHEN ${proposals.status} = 'sent' THEN 2
      WHEN ${proposals.status} = 'accepted' THEN 3
      ELSE 4 END`;
    const rows = await selectDeskProposals(db)
      .where(listed)
      .orderBy(sql`${rank}`, desc(proposals.updatedAt), desc(proposals.id))
      .limit(query.data.limit)
      .offset(query.data.offset);

    const statusCounts: Record<string, number> = {};
    for (const row of statusRows) statusCounts[row.status] = row.count;
    return {
      data: rows.map((row) => ({ ...deskRow(row), deposit: deposits.get(row.id) ?? null, agreement: agreements.get(row.id) ?? null })),
      meta: { total: countRow?.count ?? 0, limit: query.data.limit, offset: query.data.offset },
      statusCounts,
      // How many accepted ones have their deposit still to come, over the whole list.
      depositsToCome: toCome.length,
      // How many accepted ones have an agreement that nobody has signed, over the whole list.
      agreementsUnsigned: unsigned.length,
    };
  });

  // POST /proposals — venue staff/admin or platform admin creates a draft
  server.post("/", { preHandler: [authenticate] }, async (request, reply) => {
    const parsed = CreateProposalBody.safeParse(request.body);
    if (!parsed.success) {
      return reply.status(400).send({ error: "Validation failed", code: "VALIDATION_ERROR", details: parsed.error.issues });
    }

    if (!canManageCommercial(request.user, parsed.data.venueId)) {
      return reply.status(403).send({ error: "Only venue staff or admin can create proposals for this venue", code: "FORBIDDEN" });
    }
    if (!(await venueStands(db, request.user, parsed.data.venueId))) return reply.status(404).send(VENUE_NOT_FOUND);

    // The deal, the enquiry it came from and that enquiry's layout, worked
    // out here and checked against each other and the venue.
    const linked = await resolveProposalLinks(db, parsed.data.venueId, parsed.data);
    if (!linked.ok) return reply.status(linked.status).send(linkRefusalBody(linked));

    // Made with its event: its deal's, else its enquiry's, in one transaction
    // (services/proposal-event.ts). From a plan alone it has none until sent.
    const proposal = await db.transaction(async (tx) => {
      await holdProposalEnquiries(tx, [linked.links.enquiryId], parsed.data.venueId);
      const [row] = await tx.insert(proposals).values({
        venueId: parsed.data.venueId,
        ...linked.links,
        title: parsed.data.title,
        status: "draft",
        currentVersion: 0,
        createdBy: request.user.id,
      }).returning();
      if (row === undefined) throw new Error("proposal insert returned no row");
      return { ...row, eventId: await ensureProposalEvent(tx, row, request.user.id) };
    }).catch((error: unknown) => retryAfterLockConflict(error, request.log));
    if (proposal === "retry") return reply.status(409).send(RETRY_ANSWER);

    return reply.status(201).send({ data: proposal });
  });

  // GET /proposals/:id — the venue's commercial roles
  server.get("/:id", { preHandler: [authenticate] }, async (request, reply) => {
    const params = IdParam.safeParse(request.params);
    if (!params.success) {
      return reply.status(400).send({ error: "Invalid ID", code: "VALIDATION_ERROR" });
    }

    const [proposal] = await db.select().from(proposals)
      .where(and(eq(proposals.id, params.data.id), isNull(proposals.deletedAt)))
      .limit(1);
    if (proposal === undefined) {
      return reply.status(404).send({ error: "Proposal not found", code: "NOT_FOUND" });
    }
    if (!canManageCommercial(request.user, proposal.venueId)) {
      return reply.status(403).send({ error: "Insufficient permissions", code: "FORBIDDEN" });
    }

    // With who it is for and what its latest version comes to, as its row on
    // the desk says, for a proposal opened from its address.
    const [withFacts] = await selectDeskProposals(db).where(eq(proposals.id, proposal.id)).limit(1);
    return { data: withFacts === undefined ? proposal : deskRow(withFacts) };
  });

  // GET /proposals/:id/preview — the proposal exactly as its client would
  // read it, for the venue team (roadmap X1). Never counted as the client
  // opening it: no link is used and nothing is stamped.
  server.get("/:id/preview", { preHandler: [authenticate] }, async (request, reply) => {
    const params = IdParam.safeParse(request.params);
    if (!params.success) {
      return reply.status(400).send({ error: "Invalid ID", code: "VALIDATION_ERROR" });
    }
    const [proposal] = await db.select().from(proposals)
      .where(and(eq(proposals.id, params.data.id), isNull(proposals.deletedAt)))
      .limit(1);
    if (proposal === undefined) {
      return reply.status(404).send({ error: "Proposal not found", code: "NOT_FOUND" });
    }
    // The venue's commercial team, as for sending it: prices are theirs to
    // read, not a hallkeeper's, and a colleague's proposal is the team's.
    if (!canManageCommercial(request.user, proposal.venueId)) {
      return reply.status(403).send({ error: "Insufficient permissions", code: "FORBIDDEN" });
    }
    if (proposal.currentVersion < 1) {
      return reply.status(422).send({ error: "Save a version before previewing it", code: "PROPOSAL_HAS_NO_VERSION" });
    }
    // The latest version saved, as the client will see it once sent, beside
    // the version the client's link shows now and whether it still opens. The
    // sent version reads as the client's link presents it; a later one has
    // no standing of its own yet.
    const presented = await presentedStatus(db, proposal);
    const sent = proposal.sentVersion === proposal.currentVersion;
    const clientSafe = await buildClientSafeProposal(db, proposal, {
      version: proposal.currentVersion, status: sent ? presented ?? proposal.status : proposal.status,
    });
    if (clientSafe === null) {
      request.log.error({ proposalId: proposal.id }, "stored proposal payload failed client-safe build");
      return reply.status(422).send({ error: "Save a version before previewing it", code: "PROPOSAL_HAS_NO_VERSION" });
    }
    return { data: {
      ...clientSafe,
      accepted: sent ? clientSafe.accepted : null,
      sentVersion: proposal.sentVersion,
      linkOpen: presented !== null && !(await everyLinkClosed(db, proposal.id)),
    } };
  });

  // PATCH /proposals/:id — staff/admin while editable (draft / changes_requested)
  server.patch("/:id", { preHandler: [authenticate] }, async (request, reply) => {
    const params = IdParam.safeParse(request.params);
    if (!params.success) {
      return reply.status(400).send({ error: "Invalid ID", code: "VALIDATION_ERROR" });
    }
    const parsed = UpdateProposalBody.safeParse(request.body);
    if (!parsed.success) {
      return reply.status(400).send({ error: "Validation failed", code: "VALIDATION_ERROR", details: parsed.error.issues });
    }

    const [proposal] = await db.select().from(proposals)
      .where(and(eq(proposals.id, params.data.id), isNull(proposals.deletedAt)))
      .limit(1);
    if (proposal === undefined) {
      return reply.status(404).send({ error: "Proposal not found", code: "NOT_FOUND" });
    }
    if (!canManageCommercial(request.user, proposal.venueId)) {
      return reply.status(403).send({ error: "Insufficient permissions", code: "FORBIDDEN" });
    }
    // A change made from a screen that showed it elsewhere is not made, even
    // by a platform admin, who may change a proposal in any status.
    if (parsed.data.expectedStatus !== undefined && parsed.data.expectedStatus !== proposal.status) {
      return reply.status(409).send(STATUS_CHANGED);
    }
    if (!isPlatformAdmin(request.user) && !isProposalEditable(proposal.status as ProposalStatus)) {
      return reply.status(422).send({ error: "Proposal is not editable in its current status", code: "NOT_EDITABLE" });
    }

    // One transaction on the held row, only from the status it was judged
    // editable in: a move that lands first (a colleague's send, say) stands,
    // and nothing is changed under it. Links sent are laid over those the held
    // row has and checked together; a title alone reads and changes none of
    // them. The proposal's event moves with its deal or enquiry
    // (services/proposal-event.ts).
    const outcome = await db.transaction(async (tx) => {
      const held = await holdProposal(tx, params.data.id);
      if (held?.status !== proposal.status) return "changed" as const;
      const title = parsed.data.title ?? held.title;
      const linkRequest = patchLinkRequest(parsed.data, held);
      if (linkRequest === null) {
        const [row] = await tx.update(proposals).set({ title, updatedAt: new Date() }).where(eq(proposals.id, held.id)).returning();
        if (row === undefined) throw new Error("proposal update returned no row");
        return { held, row };
      }
      const linked = await resolveProposalLinks(tx, held.venueId, linkRequest);
      if (!linked.ok) return linked;
      await holdProposalEnquiries(tx, [held.enquiryId, linked.links.enquiryId], held.venueId);
      const eventId = held.eventId === null ? null
        : await eventAfterEdit(tx, { ...held, eventId: held.eventId }, { ...held, ...linked.links, title }, request.user.id);
      const [row] = await tx.update(proposals)
        .set({ ...linked.links, eventId, title, updatedAt: new Date() })
        .where(eq(proposals.id, held.id))
        .returning();
      if (row === undefined) throw new Error("proposal update returned no row");
      return { held, row: { ...row, eventId: await settleEditedProposal(tx, row, held, request.user.id) } };
    }).catch((error: unknown) => {
      if (error instanceof ProposalEventFixed) return "fixed" as const;
      return retryAfterLockConflict(error, request.log);
    });
    if (outcome === "retry") return reply.status(409).send(RETRY_ANSWER);
    if (outcome === "changed") return reply.status(409).send(STATUS_CHANGED);
    if (outcome === "fixed") return reply.status(409).send(PROPOSAL_EVENT_FIXED);
    if ("ok" in outcome) return reply.status(outcome.status).send(linkRefusalBody(outcome));
    const { held, row: updated } = outcome;

    // The layout was touched when one was sent, or when the links worked out
    // to another.
    const layoutTouched = parsed.data.configurationId !== undefined || updated.configurationId !== held.configurationId;
    const affectedSurfaces = new Set<EventPlanChangeSurface>(["proposal"]);
    if (layoutTouched) affectedSurfaces.add("layout");
    await recordProposalLifecycleChange(db, updated, {
      actorUserId: request.user.id,
      actorRole: toEventPlanAudienceRole(request.user.role),
      actorLabel: request.user.email,
      sourceKind: "proposal",
      sourceId: updated.id,
      title: "Proposal updated",
      summary: `${updated.title} was updated by the venue team.`,
      affectedSurfaces: [...affectedSurfaces],
      includeHallkeeperWhenHandoffExists: layoutTouched,
      logger: request.log,
    });

    return { data: updated };
  });

  // DELETE /proposals/:id — soft delete; accepted proposals are locked (platform admin may override)
  server.delete("/:id", { preHandler: [authenticate] }, async (request, reply) => {
    const params = IdParam.safeParse(request.params);
    if (!params.success) {
      return reply.status(400).send({ error: "Invalid ID", code: "VALIDATION_ERROR" });
    }

    // The lock and the delete are one transaction on the held row (release
    // audit proposals-2): an accepted proposal archived first is still the
    // commercial record its acceptance made, and a client accepting while
    // this runs either lands first (and locks it) or waits for the delete.
    const outcome = await db.transaction(async (tx) => {
      const proposal = await holdProposal(tx, params.data.id);
      if (proposal === undefined) return "not_found" as const;
      if (!canManageCommercial(request.user, proposal.venueId)) return "forbidden" as const;
      if (!isPlatformAdmin(request.user) && await everAccepted(tx, proposal)) return "locked" as const;
      // The platform admin's override deletes an accepted proposal only as
      // any move out of accepted is made: with nothing due on it.
      const due = proposal.status === "accepted" ? await acceptedDue(tx, proposal.id) : null;
      if (due !== null) return { due };
      // Money the venue wrote down on it is read nowhere else: nobody deletes that.
      if ((await recordedPayments(tx, [proposal.id])).some(({ takenBackBy }) => takenBackBy === null)) return "paid" as const;
      await tx.update(proposals)
        .set({ deletedAt: new Date(), updatedAt: new Date() })
        .where(and(eq(proposals.id, proposal.id), isNull(proposals.deletedAt)));
      return "deleted" as const;
    });
    if (outcome === "not_found") return reply.status(404).send({ error: "Proposal not found", code: "NOT_FOUND" });
    if (outcome === "forbidden") return reply.status(403).send({ error: "Insufficient permissions", code: "FORBIDDEN" });
    if (outcome === "locked") {
      return reply.status(422).send({ error: "Accepted proposals are a commercial record and cannot be deleted", code: "PROPOSAL_ACCEPTED_LOCKED" });
    }
    if (outcome === "paid") {
      return reply.status(409).send({ error: "Payments are recorded on this proposal, so it cannot be deleted.", code: "PROPOSAL_HAS_PAYMENTS" });
    }
    if (outcome !== "deleted") return reply.status(409).send(dueRefusal(outcome.due));

    return reply.status(204).send();
  });

  // POST /proposals/:id/transition — state machine + history
  server.post("/:id/transition", { preHandler: [authenticate] }, async (request, reply) => {
    const params = IdParam.safeParse(request.params);
    if (!params.success) {
      return reply.status(400).send({ error: "Invalid ID", code: "VALIDATION_ERROR" });
    }
    const parsed = TransitionBody.safeParse(request.body);
    if (!parsed.success) {
      return reply.status(400).send({ error: "Validation failed", code: "VALIDATION_ERROR", details: parsed.error.issues });
    }

    const [proposal] = await db.select().from(proposals)
      .where(and(eq(proposals.id, params.data.id), isNull(proposals.deletedAt)))
      .limit(1);
    if (proposal === undefined) {
      return reply.status(404).send({ error: "Proposal not found", code: "NOT_FOUND" });
    }
    if (!canManageCommercial(request.user, proposal.venueId)) {
      return reply.status(403).send({ error: "Insufficient permissions", code: "FORBIDDEN" });
    }
    // A move made from a screen that showed it elsewhere is not made, even by
    // an administrator, who may move it from any status: a withdrawal would
    // take the acceptance a client has given since.
    if (parsed.data.expectedStatus !== undefined && parsed.data.expectedStatus !== proposal.status) {
      return reply.status(409).send(STATUS_CHANGED);
    }
    if (!canTransitionProposal(proposal.status, parsed.data.status, request.user.role)) {
      return reply.status(422).send({
        error: `Cannot transition from '${proposal.status}' to '${parsed.data.status}' with role '${request.user.role}'`,
        code: "INVALID_TRANSITION",
      });
    }

    // A proposal with no content cannot be sent to a client.
    if (parsed.data.status === "sent" && proposal.currentVersion < 1) {
      return reply.status(422).send({
        error: "Proposal has no version snapshot — create a version before sending",
        code: "PROPOSAL_HAS_NO_VERSION",
      });
    }

    const now = new Date();
    const updateData: Record<string, unknown> = {
      status: parsed.data.status,
      updatedAt: now,
    };

    // sent_at coherence (DB CHECK proposals_sent_status_coherent): entering
    // "sent" stamps the send time; an admin-override jump into any other
    // post-send status backfills it so the row stays constraint-valid.
    if (parsed.data.status === "sent") {
      updateData["sentAt"] = now;
    } else if (
      proposal.sentAt === null &&
      (PROPOSAL_STATUSES_REQUIRING_SENT_AT as readonly string[]).includes(parsed.data.status)
    ) {
      updateData["sentAt"] = now;
    }

    const fromStatus = proposal.status;
    // The move and its history commit together, and only from the status read
    // above: a client's answer that landed since then stands.
    const outcome = await db.transaction(async (tx) => {
      const held = await holdProposal(tx, params.data.id);
      // Only from where it was read, and never into where it already is: a
      // second press that reads the first one's move (another tab, an answer
      // that was lost) is told it changed, and moves nothing again.
      if (held?.status !== fromStatus || held.status === parsed.data.status) return null;
      // An answer recorded for the client names the version they were sent, and
      // is taken only while the proposal is still with them: their own, given
      // on the link since the page was read, stands, even against an
      // administrator, who may make any other move.
      if (parsed.data.version !== undefined && ANSWERED_STATUSES.includes(parsed.data.status)) {
        if (held.status !== "sent") return null;
        if (parsed.data.version !== sentVersionOf(held)) return "version" as const;
      }
      // An accepted proposal leaves accepted (archived, or moved anywhere by
      // the admin's override) only with nothing due on it, read under the
      // hold the deposit and contract routes take before adding either.
      const due = held.status === "accepted" && parsed.data.status !== "accepted" ? await acceptedDue(tx, held.id) : null;
      // The one way past, for a signature alone: the archive asked for again
      // naming the version left unsigned. Its history row, written below in
      // this transaction, records which version, with who and when; if that
      // row cannot be written, nothing is archived.
      const unsignedNote = due !== null && due.contractVersion !== null && archivesUnsigned(due, parsed.data.status, parsed.data.unsignedContractVersionId)
        ? archivedUnsignedNote(due.contractVersion) : null;
      if (due !== null && unsignedNote === null) return { due };
      // This path takes no name, so no earlier acceptance's name stands (POST /:id/acceptance takes one).
      if (parsed.data.status === "accepted") {
        const { agreement } = await acceptHeld(tx, held, {
          acceptedName: null, by: request.user, note: parsed.data.note ?? null, byHand: null, logger: request.log,
        });
        const [accepted] = await selectDeskProposals(tx).where(eq(proposals.id, params.data.id)).limit(1);
        if (accepted === undefined) throw new Error("an accepted proposal could not be read again");
        return { proposal: deskRow(accepted), agreement };
      }
      // A send shows the client the version held here.
      // An answer is on the version the link shows, recorded if it was not.
      const answer = ANSWERED_STATUSES.includes(parsed.data.status) ? { sentVersion: sentVersionOf(held) } : {};
      const moved = parsed.data.status === "sent" ? { ...updateData, sentVersion: held.currentVersion } : { ...updateData, ...answer };
      const [row] = await tx.update(proposals)
        .set(moved)
        .where(eq(proposals.id, params.data.id))
        .returning();
      if (row === undefined) throw new Error("proposal update returned no row");
      await tx.insert(proposalStatusHistory).values({
        proposalId: params.data.id,
        fromStatus,
        toStatus: parsed.data.status,
        changedBy: request.user.id,
        note: unsignedNote ?? parsed.data.note ?? null,
        createdAt: WHILE_IT_IS_HELD,
      });
      if (parsed.data.status === "sent") await stampSendAsFirstReply(tx, row, request.user);
      // Sent, or marked by an admin as answered without a send: the client has
      // it, so it has an event from now, when it had none.
      if (isSentProposalStatus(row.status)) await ensureProposalEvent(tx, row, request.user.id);
      // Answered as its row on the desk now reads, read with the move: the
      // figure that stands and whether the client's link opens change with it.
      const [withFacts] = await selectDeskProposals(tx).where(eq(proposals.id, params.data.id)).limit(1);
      return { proposal: withFacts === undefined ? row : deskRow(withFacts), agreement: null };
    });
    if (outcome === null) return reply.status(409).send(STATUS_CHANGED);
    if (outcome === "version") return reply.status(409).send(VERSION_CHANGED);
    if (outcome.due !== undefined) return reply.status(409).send(dueRefusal(outcome.due));
    const { proposal: updated, agreement } = outcome;

    await moveDealFor(db, updated, parsed.data.status, request.user.id, request.log);
    await recordProposalLifecycleChange(db, updated, {
      actorUserId: request.user.id,
      actorRole: toEventPlanAudienceRole(request.user.role),
      actorLabel: request.user.email,
      sourceKind: "proposal",
      sourceId: updated.id,
      title: "Proposal status changed",
      summary: `${updated.title} moved from ${fromStatus} to ${parsed.data.status}.${agreement === null ? "" : ` ${agreementNoticeWords(agreement)}`}`,
      affectedSurfaces: ["proposal"],
      includeHallkeeperWhenHandoffExists: parsed.data.status === "changes_requested",
      logger: request.log,
    });
    if (parsed.data.status === "accepted") await besideTheRequest(() => tellReadyBookings(db, updated.id, request.log));

    return { data: updated };
  });

  // POST /proposals/:id/acceptance — the client accepted by phone, by email, on paper or in person, and the venue
  // writes it down (T-1115): who, how and on which day, on the version that was sent. A route of its own beside
  // /transition, so that an API from before it answers that it has none and never drops the name in silence. Its own 404
  // has a code of its own, since NOT_FOUND is how such an API says that it has no such route.
  server.post("/:id/acceptance", { preHandler: [authenticate] }, async (request, reply) => {
    const params = IdParam.safeParse(request.params);
    if (!params.success) return reply.status(400).send({ error: "Invalid ID", code: "VALIDATION_ERROR" });
    const parsed = RecordAcceptanceSchema.safeParse(request.body ?? {});
    if (!parsed.success) return reply.status(400).send({ error: "Validation failed", code: "VALIDATION_ERROR", details: parsed.error.issues });
    const { version, clientRecordId, acceptedBy, how, acceptedOn, note } = parsed.data;

    const outcome = await db.transaction(async (tx) => {
      const contactId = await holdProposalContact(tx, params.data.id);
      const held = await holdProposal(tx, params.data.id);
      // Another venue's people are told that there is nothing here.
      if (held === undefined) return "not_found" as const;
      if (!canManageCommercial(request.user, held.venueId)) return request.user.venueId === held.venueId ? "forbidden" as const : "not_found" as const;
      const read = async () => {
        const [row] = await selectDeskProposals(tx).where(eq(proposals.id, held.id)).limit(1);
        if (row === undefined) throw new Error("an accepted proposal could not be read again");
        return deskRow(row);
      };
      if (held.status !== "sent") {
        // The same press sent again after its answer was lost is answered as the first was. One with another note is
        // not the same: its words are not on record, and the page that sent them must not hear that they are.
        const [last] = held.status !== "accepted" ? [] : await tx.select().from(proposalStatusHistory)
          .where(and(eq(proposalStatusHistory.proposalId, held.id), eq(proposalStatusHistory.toStatus, "accepted")))
          .orderBy(desc(proposalStatusHistory.createdAt)).limit(1);
        const same = last !== undefined && last.changedBy === request.user.id && last.acceptedHow === how && last.acceptedOn === acceptedOn
          && last.note === note && held.acceptedName === acceptedBy && held.sentVersion === version;
        return same ? { proposal: await read(), agreement: null } : "changed" as const;
      }
      if (version !== sentVersionOf(held)) return "version" as const;
      // About the client the form was opened on, who stays the proposal's until this is written.
      const client = await heldProposalClient(tx, held, contactId);
      if (client.recordId !== clientRecordId) return "client" as const;
      if (!client.held) return "retry" as const;
      const { today } = await venueCalendar(tx, held.venueId);
      if (acceptedOn > today) return "ahead" as const;
      const { agreement } = await acceptHeld(tx, held, { acceptedName: acceptedBy, by: request.user, note, byHand: { how, on: acceptedOn }, logger: request.log });
      return { proposal: await read(), agreement };
    }).catch((error: unknown) => retryAfterLockConflict(error, request.log));
    if (outcome === "retry") return reply.status(409).send(RETRY_ANSWER);
    if (outcome === "not_found") return reply.status(404).send({ error: "Proposal not found", code: "PROPOSAL_NOT_FOUND" });
    if (outcome === "forbidden") return reply.status(403).send({ error: "Insufficient permissions", code: "FORBIDDEN" });
    if (outcome === "changed") return reply.status(409).send(STATUS_CHANGED);
    if (outcome === "version") return reply.status(409).send(VERSION_CHANGED);
    if (outcome === "client") return reply.status(409).send(CLIENT_CHANGED);
    if (outcome === "ahead") return reply.status(422).send({ error: "That day is still to come. Nothing was recorded.", code: "ACCEPTED_ON_AHEAD" });
    if (outcome.agreement === null) return { data: outcome.proposal };

    await moveDealFor(db, outcome.proposal, "accepted", request.user.id, request.log);
    await recordProposalLifecycleChange(db, outcome.proposal, {
      actorUserId: request.user.id,
      actorRole: toEventPlanAudienceRole(request.user.role),
      actorLabel: request.user.email,
      sourceKind: "proposal",
      sourceId: outcome.proposal.id,
      // Who accepted is on the proposal; a notice is read in more places than its record.
      title: "Proposal accepted, recorded by the venue",
      summary: boundedLifecycleSummary(`${outcome.proposal.title}, version ${String(version)}: accepted ${ACCEPTED_HOW_WORDS[how]}. ${agreementNoticeWords(outcome.agreement)}`),
      affectedSurfaces: ["proposal"],
      includeHallkeeperWhenHandoffExists: false,
      logger: request.log,
    });
    await besideTheRequest(() => tellReadyBookings(db, outcome.proposal.id, request.log));
    return { data: outcome.proposal };
  });

  // GET /proposals/:id/history — status change history
  server.get("/:id/history", { preHandler: [authenticate] }, async (request, reply) => {
    const params = IdParam.safeParse(request.params);
    if (!params.success) {
      return reply.status(400).send({ error: "Invalid ID", code: "VALIDATION_ERROR" });
    }

    const [proposal] = await db.select().from(proposals)
      .where(and(eq(proposals.id, params.data.id), isNull(proposals.deletedAt)))
      .limit(1);
    if (proposal === undefined) {
      return reply.status(404).send({ error: "Proposal not found", code: "NOT_FOUND" });
    }
    if (!canManageCommercial(request.user, proposal.venueId)) {
      return reply.status(403).send({ error: "Insufficient permissions", code: "FORBIDDEN" });
    }

    // Each move with the name of the person at the venue who made it (null
    // for the client's own acts and the expiry sweep): only the venue's
    // commercial team reaches this route, never the client's link. An
    // account closed since keeps its name on the record.
    const history = await db.select({
      ...getTableColumns(proposalStatusHistory),
      changedByName: sql<string | null>`COALESCE(NULLIF(btrim(${users.displayName}), ''), NULLIF(btrim(${users.name}), ''))`,
    })
      .from(proposalStatusHistory)
      .leftJoin(users, eq(users.id, proposalStatusHistory.changedBy))
      .where(eq(proposalStatusHistory.proposalId, params.data.id))
      .orderBy(proposalStatusHistory.createdAt);

    return { data: history };
  });

  // GET /proposals/:id/comments — the conversation thread (staff view).
  //
  // Returns BOTH client posts (made through the share link) and staff
  // replies, in chronological order, so the dashboard timeline shows the
  // conversation, each with the author recorded when it was written: the
  // whole of it, or on a thread past 200 its newest 200.
  server.get("/:id/comments", { preHandler: [authenticate] }, async (request, reply) => {
    const params = IdParam.safeParse(request.params);
    if (!params.success) {
      return reply.status(400).send({ error: "Invalid ID", code: "VALIDATION_ERROR" });
    }

    const [proposal] = await db.select().from(proposals)
      .where(and(eq(proposals.id, params.data.id), isNull(proposals.deletedAt)))
      .limit(1);
    if (proposal === undefined) {
      return reply.status(404).send({ error: "Proposal not found", code: "NOT_FOUND" });
    }
    if (!canManageCommercial(request.user, proposal.venueId)) {
      return reply.status(403).send({ error: "Insufficient permissions", code: "FORBIDDEN" });
    }

    // The newest two hundred, read in order: on a longer thread the oldest
    // are the ones left out, never the client's latest words.
    const newest = await db.select({
      id: proposalComments.id,
      kind: proposalComments.kind,
      authorName: proposalComments.authorName,
      body: proposalComments.body,
      isClientVisible: proposalComments.isClientVisible,
      authorType: proposalComments.authorType,
      createdAt: proposalComments.createdAt,
    }).from(proposalComments)
      .where(eq(proposalComments.proposalId, params.data.id))
      .orderBy(desc(proposalComments.createdAt))
      .limit(200);

    return { data: newest.reverse().map(toStaffCommentView) };
  });

  // POST /proposals/:id/comments — staff reply to the client conversation.
  //
  // Claim-guarded (VenueReplyBodySchema) because the reply is the venue's
  // words, shown to the client. Recorded as the staff's, with no link, and
  // client-visible so it appears on the share-link page.
  server.post("/:id/comments", { preHandler: [authenticate] }, async (request, reply) => {
    const params = IdParam.safeParse(request.params);
    if (!params.success) {
      return reply.status(400).send({ error: "Invalid ID", code: "VALIDATION_ERROR" });
    }
    const parsed = StaffCommentBody.safeParse(request.body);
    if (!parsed.success) {
      return reply.status(400).send({ error: "Validation failed", code: "VALIDATION_ERROR", details: parsed.error.issues });
    }

    const [proposal] = await db.select().from(proposals)
      .where(and(eq(proposals.id, params.data.id), isNull(proposals.deletedAt)))
      .limit(1);
    if (proposal === undefined) {
      return reply.status(404).send({ error: "Proposal not found", code: "NOT_FOUND" });
    }
    if (!canManageCommercial(request.user, proposal.venueId)) {
      return reply.status(403).send({ error: "Insufficient permissions", code: "FORBIDDEN" });
    }

    const [comment] = await db.insert(proposalComments).values({
      proposalId: proposal.id,
      shareTokenId: null,
      kind: "comment",
      authorName: STAFF_REPLY_AUTHOR_NAME,
      authorEmail: null,
      body: parsed.data.body,
      isClientVisible: true,
      authorType: "staff",
    }).returning();
    if (comment === undefined) {
      throw new Error("proposal comment insert returned no row");
    }

    return reply.status(201).send({ data: toStaffCommentView(comment) });
  });

  // GET /proposals/:id/available-transitions — role-aware next statuses
  server.get("/:id/available-transitions", { preHandler: [authenticate] }, async (request, reply) => {
    const params = IdParam.safeParse(request.params);
    if (!params.success) {
      return reply.status(400).send({ error: "Invalid ID", code: "VALIDATION_ERROR" });
    }

    const [proposal] = await db.select().from(proposals)
      .where(and(eq(proposals.id, params.data.id), isNull(proposals.deletedAt)))
      .limit(1);
    if (proposal === undefined) {
      return reply.status(404).send({ error: "Proposal not found", code: "NOT_FOUND" });
    }
    if (!canManageCommercial(request.user, proposal.venueId)) {
      return reply.status(403).send({ error: "Insufficient permissions", code: "FORBIDDEN" });
    }

    return { data: getAvailableProposalTransitions(proposal.status, request.user.role) };
  });

  // POST /proposals/:id/share-token — create a hashed client-share capability
  server.post("/:id/share-token", { preHandler: [authenticate] }, async (request, reply) => {
    const params = IdParam.safeParse(request.params);
    if (!params.success) {
      return reply.status(400).send({ error: "Invalid ID", code: "VALIDATION_ERROR" });
    }
    const confirmed = ReadVersion.safeParse(request.body ?? {});
    if (!confirmed.success) {
      return reply.status(400).send({ error: "Validation failed", code: "VALIDATION_ERROR", details: confirmed.error.issues });
    }

    const [proposal] = await db.select().from(proposals)
      .where(and(eq(proposals.id, params.data.id), isNull(proposals.deletedAt)))
      .limit(1);
    if (proposal === undefined) {
      return reply.status(404).send({ error: "Proposal not found", code: "NOT_FOUND" });
    }
    if (!canManageCommercial(request.user, proposal.venueId)) {
      return reply.status(403).send({ error: "Insufficient permissions", code: "FORBIDDEN" });
    }
    if (proposal.currentVersion < 1) {
      return reply.status(422).send({
        error: "Create a proposal version before generating a client share link",
        code: "PROPOSAL_HAS_NO_VERSION",
      });
    }

    let token = generateShareToken();
    let tokenHash = hashShareToken(token);
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const [existing] = await db.select({ id: proposalShareTokens.id })
        .from(proposalShareTokens)
        .where(eq(proposalShareTokens.tokenHash, tokenHash))
        .limit(1);
      if (existing === undefined) break;
      token = generateShareToken();
      tokenHash = hashShareToken(token);
    }

    const now = new Date();
    const result = await db.transaction(async (tx) => {
      // Sending moves the status; it moves only from the one read above, and
      // sends only the version the booker was asked about.
      const held = await holdProposal(tx, proposal.id);
      if (held?.status !== proposal.status) return "status" as const;
      if (confirmed.data.version !== undefined && confirmed.data.version !== held.currentVersion) return "version" as const;
      const [shareToken] = await tx.insert(proposalShareTokens).values({
        proposalId: proposal.id,
        tokenHash,
        tokenPrefix: token.slice(0, 8),
        createdBy: request.user.id,
        createdAt: WHILE_IT_IS_HELD,
      }).returning();
      if (shareToken === undefined) throw new Error("proposal share token insert returned no row");

      // What the client's link shows from now: the version held here. A
      // proposal already answered keeps showing the version that was.
      const answered = !["draft", "sent", "changes_requested"].includes(proposal.status);
      const updateData: Record<string, unknown> = answered
        ? { updatedAt: now }
        : { updatedAt: now, sentVersion: held.currentVersion };
      let toStatus = proposal.status;
      if (proposal.status === "draft" || proposal.status === "changes_requested") {
        toStatus = "sent";
        updateData["status"] = "sent";
        // Each send is stamped, so "sent 2 days ago" and "opened since"
        // speak of the latest one.
        updateData["sentAt"] = now;
      } else if (proposal.status === "sent" && sentVersionOf(held) !== held.currentVersion) {
        // A new link on a proposal already out sends a version saved since:
        // that too is a send.
        updateData["sentAt"] = now;
      }

      const [updated] = await tx.update(proposals)
        .set(updateData)
        .where(eq(proposals.id, proposal.id))
        .returning();
      if (updated === undefined) throw new Error("proposal update returned no row");

      if (toStatus !== proposal.status) {
        await tx.insert(proposalStatusHistory).values({
          proposalId: proposal.id,
          fromStatus: proposal.status,
          toStatus,
          changedBy: request.user.id,
          note: "Client share link generated",
          createdAt: WHILE_IT_IS_HELD,
        });
      }
      // The desk sends by link: a send here is the same reply /transition
      // records (proposals-1).
      if (updateData["sentAt"] !== undefined) await stampSendAsFirstReply(tx, updated, request.user);
      // And it gives the proposal its event, as /transition does.
      if (isSentProposalStatus(updated.status)) await ensureProposalEvent(tx, updated, request.user.id);

      // Answered as its row on the desk now reads, the send included.
      const [withFacts] = await selectDeskProposals(tx).where(eq(proposals.id, proposal.id)).limit(1);
      return { shareToken, proposal: withFacts === undefined ? updated : deskRow(withFacts) };
    });
    if (result === "status") return reply.status(409).send(STATUS_CHANGED);
    if (result === "version") return reply.status(409).send(VERSION_CHANGED);
    if (result.proposal.status !== proposal.status) {
      await moveDealFor(db, result.proposal, result.proposal.status, request.user.id, request.log);
      // The change feed hears of a send by link as of one by /transition.
      await recordProposalLifecycleChange(db, result.proposal, {
        actorUserId: request.user.id,
        actorRole: toEventPlanAudienceRole(request.user.role),
        actorLabel: request.user.email,
        sourceKind: "proposal",
        sourceId: result.proposal.id,
        title: "Proposal status changed",
        summary: `${result.proposal.title} moved from ${proposal.status} to ${result.proposal.status}.`,
        affectedSurfaces: ["proposal"],
        includeHallkeeperWhenHandoffExists: false,
        logger: request.log,
      });
    }

    return reply.status(201).send({
      data: {
        token,
        shareUrl: `/proposal-share/${token}`,
        tokenPrefix: result.shareToken.tokenPrefix,
        proposal: result.proposal,
      },
    });
  });

  // POST /proposals/:id/close-links — every link to it that opens is closed (T-NNN). Whoever holds one then reads what
  // somebody with a link that never was reads; the proposal stays where it stands, and a link made afterwards opens. With
  // `madeLinks`, the number that the page showed, one made since closes nothing: whoever pressed did not see it. Its own
  // 404 has a code of its own, since NOT_FOUND is how an API from before it says that it has no such route.
  server.post("/:id/close-links", { preHandler: [authenticate] }, async (request, reply) => {
    const params = IdParam.safeParse(request.params);
    if (!params.success) return reply.status(400).send({ error: "Invalid ID", code: "VALIDATION_ERROR" });
    const seen = LinksSeen.safeParse(request.body ?? {});
    if (!seen.success) return reply.status(400).send({ error: "Validation failed", code: "VALIDATION_ERROR", details: seen.error.issues });
    const seenLinks = seen.data.madeLinks;

    const outcome = await db.transaction(async (tx) => {
      // The hold that making a link takes, and whatever a client sends from one: a link being made in this moment counts
      // as made, and what a client was sending is kept before their link is closed, or not at all.
      const held = await holdProposal(tx, params.data.id);
      // Another venue's people are told that there is nothing here.
      if (held === undefined) return "not_found" as const;
      if (!canManageCommercial(request.user, held.venueId)) return request.user.venueId === held.venueId ? "forbidden" as const : "not_found" as const;
      const [links] = await tx.select({ made: sql<number>`count(*)::int`, open: sql<number>`(count(*) FILTER (WHERE ${LINK_OPENS}))::int` })
        .from(proposalShareTokens).where(eq(proposalShareTokens.proposalId, held.id));
      // Every closing takes all there are, so while any opens, one that was made since does.
      if (seenLinks !== undefined && links !== undefined && links.made > seenLinks && links.open > 0) return "made_since" as const;
      const closed = await tx.update(proposalShareTokens).set({ revokedAt: new Date() })
        .where(and(eq(proposalShareTokens.proposalId, held.id), LINK_OPENS))
        .returning({ id: proposalShareTokens.id });
      if (closed.length > 0) {
        await tx.insert(generalAuditLog).values({
          actorUserId: request.user.id,
          action: "proposal.links_closed",
          targetType: "proposal",
          targetId: held.id,
          summary: `Closed ${String(closed.length)} ${closed.length === 1 ? "link" : "links"} to a proposal.`,
          metadata: { venueId: held.venueId, links: closed.length },
        });
      }
      const [row] = await selectDeskProposals(tx).where(eq(proposals.id, held.id)).limit(1);
      if (row === undefined) throw new Error("a proposal whose links were closed could not be read again");
      return { closed: closed.length, proposal: row };
    }).catch((error: unknown) => retryAfterLockConflict(error, request.log));
    if (outcome === "retry") return reply.status(409).send(RETRY_ANSWER);
    if (outcome === "not_found") return reply.status(404).send({ error: "Proposal not found", code: "PROPOSAL_NOT_FOUND" });
    if (outcome === "forbidden") return reply.status(403).send({ error: "Insufficient permissions", code: "FORBIDDEN" });
    if (outcome === "made_since") {
      return reply.status(409).send({ error: "A new link to this proposal has been made since. Nothing was closed.", code: "LINK_MADE_SINCE" });
    }
    return { data: outcome };
  });

  // POST /proposals/:id/versions — immutable content snapshot (claim-guarded)
  server.post("/:id/versions", { preHandler: [authenticate] }, async (request, reply) => {
    const params = IdParam.safeParse(request.params);
    if (!params.success) {
      return reply.status(400).send({ error: "Invalid ID", code: "VALIDATION_ERROR" });
    }
    const parsed = ProposalVersionContentSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.status(400).send({ error: "Validation failed", code: "VALIDATION_ERROR", details: parsed.error.issues });
    }
    const basis = VersionBasisQuery.safeParse(request.query);
    if (!basis.success) {
      return reply.status(400).send({ error: "Invalid query", code: "VALIDATION_ERROR", details: basis.error.issues });
    }
    const basedOn = basis.data.basedOn;
    const checked = basis.data.basis;

    const [proposal] = await db.select().from(proposals)
      .where(and(eq(proposals.id, params.data.id), isNull(proposals.deletedAt)))
      .limit(1);
    if (proposal === undefined) {
      return reply.status(404).send({ error: "Proposal not found", code: "NOT_FOUND" });
    }
    if (!canManageCommercial(request.user, proposal.venueId)) {
      return reply.status(403).send({ error: "Insufficient permissions", code: "FORBIDDEN" });
    }
    if (!isPlatformAdmin(request.user) && !isProposalEditable(proposal.status as ProposalStatus)) {
      return reply.status(422).send({ error: "Proposal content is frozen in its current status", code: "NOT_EDITABLE" });
    }
    // A quote's VAT is worked out and held to what the venue charges where the
    // quote is written (services/quote-money.ts), and read from there below. One
    // that names no quote brings figures nobody checked, so it is refused whole:
    // saved without them, its client could be told too little.
    if (parsed.data.quote?.vat !== undefined && parsed.data.quote.quoteId === null) return reply.status(422).send(QUOTE_VAT_REFUSED);
    // The total of a quote that says nothing of VAT is the sum of its lines,
    // and the schema already holds the subtotal to the lines. What one with VAT
    // comes to, the schema holds whole.
    if (parsed.data.quote !== null && parsed.data.quote.vat === undefined && parsed.data.quote.totalMinor !== parsed.data.quote.subtotalMinor) {
      return reply.status(422).send(QUOTE_MISMATCH);
    }
    // Written from a version already followed by another: said as that, not
    // as a change to what it takes, and before the layout is drawn for it.
    // (Checked again under the lock below.)
    if (basedOn !== undefined && proposal.currentVersion !== basedOn) return reply.status(409).send(VERSION_CHANGED);

    // The layout is the proposal's own, drawn by the server as it stands
    // (T-427 phase 7): the layout, its revision and its drawing are never the
    // browser's. With no layout linked the version has no drawing at all.
    // Hashed with the rest of the payload, so it is part of the version. The
    // event it is for, as the venue holds it now, is frozen with it: a later
    // change to the deal never rewrites what a client was sent or accepted.
    // Server-authoritative; anything sent is ignored.
    const { layoutSnapshot: _sentSnapshot, ...content } = parsed.data;
    const taken = await takenAtSave(db, proposal);
    let payload: ProposalVersionPayload = { ...content, configurationId: proposal.configurationId, layoutRevision: null };
    if (taken.layoutSnapshot !== undefined) payload = { ...payload, layoutSnapshot: taken.layoutSnapshot };
    payload = { ...payload, facts: taken.facts };
    // A room whose size is withheld (the Trades Hall Reception Room; Blake's
    // decision of 5 December 2026) gets no room line, whatever was sent: an
    // editor tab from before a deploy, or any other client, cannot state it.
    if (taken.roomSizeWithheld === true) payload = { ...payload, roomSummary: null };
    // Checked before it was sent, it takes only what the check saw.
    if (checked !== undefined && checked !== nextVersionBasis(proposal.currentVersion, proposal, taken)) {
      return reply.status(409).send(TAKEN_CHANGED);
    }

    // The head and snapshot commit together. Lock before rechecking editability
    // so a delayed request cannot create content after the proposal is frozen.
    const result = await db.transaction(async (tx) => {
      const [current] = await tx.select().from(proposals)
        .where(and(eq(proposals.id, params.data.id), isNull(proposals.deletedAt)))
        .for("update");
      if (current === undefined) return "PROPOSAL_NOT_FOUND" as const;
      if (!canManageCommercial(request.user, current.venueId)) return "PROPOSAL_FORBIDDEN" as const;
      if (!isPlatformAdmin(request.user) && !isProposalEditable(current.status as ProposalStatus)) {
        return "PROPOSAL_NOT_EDITABLE" as const;
      }
      // The prepared version must still be the proposal's: its layout, and the
      // deal and enquiry its facts were read from.
      if (current.configurationId !== proposal.configurationId
        || current.opportunityId !== proposal.opportunityId
        || current.enquiryId !== proposal.enquiryId) return "PROPOSAL_CHANGED" as const;
      // Written from a version since followed by another: saving it on top
      // would replace a colleague's version without either of them knowing.
      // A checked save was checked against the version read above.
      if (basedOn !== undefined && current.currentVersion !== basedOn) return "VERSION_CHANGED" as const;
      if (checked !== undefined && current.currentVersion !== proposal.currentVersion) return "VERSION_CHANGED" as const;
      // Its payments are due by the event's day, and the client reads both: the
      // day is read again and held, so that they are of one day.
      const [sentSchedule, eventDate] = [payload.schedule, taken.facts.eventDate];
      if (sentSchedule !== undefined && await holdEventDay(tx, current) !== eventDate) return "TAKEN_CHANGED" as const;

      // A quote named by id is written as this proposal's quote is stored,
      // never as it was sent, like the layout and the facts beside it: what
      // the client accepts, pays a deposit on and signs is read from here.
      // One with no id (a share, a hand-made version) keeps its own lines.
      const sentQuoteId = payload.quote?.quoteId ?? null;
      const storedQuote = sentQuoteId === null ? null : await storedQuoteSnapshot(tx, sentQuoteId, current);
      if (storedQuote === "QUOTE_MISMATCH" || storedQuote === "QUOTE_VAT_NOT_WHOLE") return storedQuote;
      let saved: ProposalVersionPayload = storedQuote === null ? payload : { ...payload, quote: storedQuote };
      // The stored lines are what the client will read, so they are held to
      // the same guard as the lines sent.
      if (findClaimInQuoteOrIncluded(saved) !== null) return "QUOTE_CLAIM" as const;
      if (sentSchedule !== undefined && saved.quote !== null) {
        const held = heldSchedule(sentSchedule, saved.quote.totalMinor, eventDate, (await venueCalendar(tx, current.venueId)).today);
        if (held.is === "another day") return "TAKEN_CHANGED" as const;
        if (held.is === "refused") return held;
        saved = { ...saved, schedule: held.schedule };
      }
      const sourceHash = proposalVersionPayloadDigest(saved);

      const [claimed] = await tx.update(proposals)
        .set({ currentVersion: sql`${proposals.currentVersion} + 1`, updatedAt: new Date() })
        .where(eq(proposals.id, current.id))
        .returning({ version: proposals.currentVersion });
      if (claimed === undefined) throw new Error("Proposal version allocation returned no row");

      const [version] = await tx.insert(proposalVersions).values({
        proposalId: current.id,
        version: claimed.version,
        payload: saved,
        sourceHash,
        createdBy: request.user.id,
        createdAt: WHILE_IT_IS_HELD,
      }).returning();
      if (version === undefined) throw new Error("Proposal version insert returned no row");

      // A deal with no value yet takes the total of the first quote a saved
      // version carries (roadmap X1), as the quote is stored, never the figure
      // sent; a value already set is the booker's and stays.
      if (storedQuote !== null && current.opportunityId !== null) {
        await tx.update(opportunities)
          .set({ estimatedValueMinor: storedQuote.totalMinor, updatedAt: new Date() })
          .where(and(
            eq(opportunities.id, current.opportunityId),
            eq(opportunities.venueId, current.venueId),
            isNull(opportunities.deletedAt),
            eq(opportunities.estimatedValueMinor, 0),
            eq(opportunities.currency, storedQuote.currency),
          ));
      }
      return { version };
    });

    if (result === "PROPOSAL_NOT_FOUND") {
      return reply.status(404).send({ error: "Proposal not found", code: "NOT_FOUND" });
    }
    if (result === "PROPOSAL_FORBIDDEN") {
      return reply.status(403).send({ error: "Insufficient permissions", code: "FORBIDDEN" });
    }
    if (result === "PROPOSAL_NOT_EDITABLE") {
      return reply.status(422).send({ error: "Proposal content is frozen in its current status", code: "NOT_EDITABLE" });
    }
    if (result === "PROPOSAL_CHANGED") {
      return reply.status(409).send({ error: "The proposal's links changed; reload before saving a version", code: "REVISION_CONFLICT" });
    }
    if (result === "VERSION_CHANGED") return reply.status(409).send(VERSION_CHANGED);
    if (result === "TAKEN_CHANGED") return reply.status(409).send(TAKEN_CHANGED);
    if (result === "QUOTE_MISMATCH") return reply.status(422).send(QUOTE_MISMATCH);
    if (result === "QUOTE_VAT_NOT_WHOLE") return reply.status(422).send(VAT_NOT_WHOLE);
    if (result === "QUOTE_CLAIM") {
      return reply.status(422).send({ error: "A line of the quote makes a claim the venue cannot support. Reword it and save again.", code: "UNSUPPORTED_CLAIM" });
    }
    if ("is" in result) return reply.status(result.status).send(result.body);
    const { version } = result;

    if (version !== undefined) {
      await recordProposalLifecycleChange(db, proposal, {
        actorUserId: request.user.id,
        actorRole: toEventPlanAudienceRole(request.user.role),
        actorLabel: request.user.email,
        sourceKind: "proposal",
        sourceId: version.id,
        title: "Proposal version created",
        summary: `Version ${String(version.version)} of ${proposal.title} was created for client review.`,
        affectedSurfaces: payload.layoutSnapshot === undefined || payload.layoutSnapshot === null
          ? ["proposal", "pricing"]
          : ["proposal", "pricing", "layout"],
        includeHallkeeperWhenHandoffExists: false,
        logger: request.log,
      });
    }

    return reply.status(201).send({ data: version });
  });

  // GET /proposals/:id/versions/latest — newest snapshot
  server.get("/:id/versions/latest", { preHandler: [authenticate] }, async (request, reply) => {
    const params = IdParam.safeParse(request.params);
    if (!params.success) {
      return reply.status(400).send({ error: "Invalid ID", code: "VALIDATION_ERROR" });
    }

    const [proposal] = await db.select().from(proposals)
      .where(and(eq(proposals.id, params.data.id), isNull(proposals.deletedAt)))
      .limit(1);
    if (proposal === undefined) {
      return reply.status(404).send({ error: "Proposal not found", code: "NOT_FOUND" });
    }
    if (!canManageCommercial(request.user, proposal.venueId)) {
      return reply.status(403).send({ error: "Insufficient permissions", code: "FORBIDDEN" });
    }

    const [version] = await db.select().from(proposalVersions)
      .where(and(
        eq(proposalVersions.proposalId, params.data.id),
        eq(proposalVersions.version, proposal.currentVersion),
      ))
      .limit(1);
    if (version === undefined) {
      return reply.status(404).send({ error: "Proposal has no versions yet", code: "NOT_FOUND" });
    }

    return { data: version };
  });

  // GET /proposals/:id/versions/next — what a version saved now would take
  // from the proposal that the latest does not show its client: the layout's
  // drawing and the event's facts (roadmap X1, the composer's check). Its
  // `basis` holds a save to exactly what was checked, the first one too.
  server.get("/:id/versions/next", { preHandler: [authenticate] }, async (request, reply) => {
    const params = IdParam.safeParse(request.params);
    if (!params.success) {
      return reply.status(400).send({ error: "Invalid ID", code: "VALIDATION_ERROR" });
    }
    const [proposal] = await db.select().from(proposals)
      .where(and(eq(proposals.id, params.data.id), isNull(proposals.deletedAt)))
      .limit(1);
    if (proposal === undefined) {
      return reply.status(404).send({ error: "Proposal not found", code: "NOT_FOUND" });
    }
    if (!canManageCommercial(request.user, proposal.venueId)) {
      return reply.status(403).send({ error: "Insufficient permissions", code: "FORBIDDEN" });
    }
    if (!isPlatformAdmin(request.user) && !isProposalEditable(proposal.status as ProposalStatus)) {
      return reply.status(422).send({ error: "Proposal content is frozen in its current status", code: "NOT_EDITABLE" });
    }
    const [latest] = proposal.currentVersion < 1 ? [] : await db.select().from(proposalVersions)
      .where(and(eq(proposalVersions.proposalId, proposal.id), eq(proposalVersions.version, proposal.currentVersion)))
      .limit(1);
    if (latest === undefined && proposal.currentVersion > 0) {
      return reply.status(404).send({ error: "The latest version is missing", code: "NOT_FOUND" });
    }
    const saved = latest === undefined ? null : ProposalVersionPayloadSchema.safeParse(latest.payload);
    if (saved?.success === false) {
      return reply.status(422).send({ error: "The latest version cannot be read", code: "VERSION_UNREADABLE" });
    }

    const taken = await takenAtSave(db, proposal);
    // Against the drawing the client's page shows for the latest version.
    const shows = latest !== undefined && canRenderPersistedLayout(latest.coordinateSpace) ? (saved?.data.layoutSnapshot ?? null) : null;
    const next: ProposalNextVersion = {
      basedOn: proposal.currentVersion,
      layout: layoutChange(shows, taken.layoutSnapshot),
      facts: { saved: saved?.data.facts ?? null, now: taken.facts },
      basis: nextVersionBasis(proposal.currentVersion, proposal, taken),
    };
    return { data: next };
  });

  // GET /proposals/:id/event — the event the proposal is for, as a version
  // saved now would take it, and its room's id: what the composer matches
  // templates and orders the price list by, before any version exists.
  // Nothing is stamped or changed.
  server.get("/:id/event", { preHandler: [authenticate] }, async (request, reply) => {
    const params = IdParam.safeParse(request.params);
    if (!params.success) {
      return reply.status(400).send({ error: "Invalid ID", code: "VALIDATION_ERROR" });
    }
    const [proposal] = await db.select().from(proposals)
      .where(and(eq(proposals.id, params.data.id), isNull(proposals.deletedAt)))
      .limit(1);
    if (proposal === undefined) {
      return reply.status(404).send({ error: "Proposal not found", code: "NOT_FOUND" });
    }
    if (!canManageCommercial(request.user, proposal.venueId)) {
      return reply.status(403).send({ error: "Insufficient permissions", code: "FORBIDDEN" });
    }
    const event: ProposalEvent = await clientEvent(db, proposal);
    return { data: event };
  });

  // GET /proposals/:id/versions/:version — specific snapshot
  server.get("/:id/versions/:version", { preHandler: [authenticate] }, async (request, reply) => {
    const params = VersionParam.safeParse(request.params);
    if (!params.success) {
      return reply.status(400).send({ error: "Invalid parameters", code: "VALIDATION_ERROR" });
    }

    const [proposal] = await db.select().from(proposals)
      .where(and(eq(proposals.id, params.data.id), isNull(proposals.deletedAt)))
      .limit(1);
    if (proposal === undefined) {
      return reply.status(404).send({ error: "Proposal not found", code: "NOT_FOUND" });
    }
    if (!canManageCommercial(request.user, proposal.venueId)) {
      return reply.status(403).send({ error: "Insufficient permissions", code: "FORBIDDEN" });
    }

    const [version] = await db.select().from(proposalVersions)
      .where(and(
        eq(proposalVersions.proposalId, params.data.id),
        eq(proposalVersions.version, params.data.version),
      ))
      .limit(1);
    if (version === undefined) {
      return reply.status(404).send({ error: "Version not found", code: "NOT_FOUND" });
    }

    return { data: version };
  });
}

// ---------------------------------------------------------------------------
// Public share-link route — registered under /public.
//
// No auth: the share code IS the capability. Only client-visible statuses
// resolve (drafts and withdrawn/archived proposals 404 — indistinguishable
// from a code that never existed). The response is the CLIENT-SAFE shape:
// payload content only, no internal IDs, no layout references, no internal
// status vocabulary beyond what the client themselves can act on.
// ---------------------------------------------------------------------------

/** The statuses a proposal takes when it is answered, by the client or for them. */
const ANSWERED_STATUSES: readonly string[] = ["accepted", "declined", "expired", "changes_requested"];

const CLIENT_VISIBLE_STATUSES: readonly string[] = [
  "sent",
  "changes_requested",
  "accepted",
  "declined",
  "expired",
];

const ShareCodeParam = z.object({ shareCode: ShortCodeSchema });

// ---------------------------------------------------------------------------
// Legacy share-code retirement
//
// `/proposal/:shareCode` predates the share-token page. A share code is a six
// character string printed in an email and never expires, while a share token
// is 32 random bytes, hashed at rest, mintable and revocable per recipient —
// so the token page is the one a client link should use.
//
// Retirement is a thirty-day window, not a switch: links already in clients'
// inboxes keep working until the sunset, and every response says so in its
// headers. After the sunset the code path answers 410 GONE with plain English
// telling the client to ask the venue for a current link, rather than the
// 404 that would read as "your proposal was deleted".
//
// The staff dashboard stopped handing out share-code URLs in the same change;
// `POST /proposals/:id/share-token` has always returned `/proposal-share/…`.
// ---------------------------------------------------------------------------

const DEFAULT_LEGACY_SHARE_CODE_SUNSET = "2026-10-18T00:00:00.000Z";

/** The instant the legacy share-code path stops serving. Overridable so the
 *  window can be extended without a deploy if clients are still on old links. */
export function legacyShareCodeSunset(): Date {
  const configured = (process.env["LEGACY_PROPOSAL_SHARE_CODE_SUNSET"] ?? "").trim();
  if (configured !== "") {
    const parsed = new Date(configured);
    if (!Number.isNaN(parsed.getTime())) return parsed;
  }
  return new Date(DEFAULT_LEGACY_SHARE_CODE_SUNSET);
}

/**
 * Marks a legacy share-code response as deprecated and, once past the sunset,
 * answers 410. Returns true when the caller should stop.
 */
function refuseRetiredShareCode(reply: FastifyReply): boolean {
  const sunset = legacyShareCodeSunset();
  reply.header("Deprecation", "true");
  reply.header("Sunset", sunset.toUTCString());
  reply.header("Link", '</proposal-share/>; rel="successor-version"');
  if (Date.now() < sunset.getTime()) return false;
  void reply.status(410).send({
    error: "This proposal link has been retired. Ask the venue team for your current link.",
    code: "SHARE_CODE_RETIRED",
  });
  return true;
}
const ShareTokenParam = z.object({
  token: z.string().min(32).max(96).regex(/^[A-Za-z0-9_-]+$/),
});

type ShareTokenRecord = typeof proposalShareTokens.$inferSelect;
type ProposalRecord = typeof proposals.$inferSelect;
type ProposalTransaction = Parameters<Parameters<Database["transaction"]>[0]>[0];

/**
 * A proposal sent is a reply Venviewer itself sends: the first reply to the
 * enquiry it answers, unless an earlier one is recorded (migration 0100). Run
 * inside the send's own transaction, by /transition and by a client link that
 * sends it (release audit proposals-1). Another venue's enquiry is never
 * stamped (stampFirstResponse keeps to the proposal's venue).
 */
async function stampSendAsFirstReply(tx: ProposalTransaction, proposal: ProposalRecord, user: JwtUser): Promise<void> {
  const enquiryId = await enquiryAnsweredByProposal(tx, proposal);
  if (enquiryId === null) return;
  await stampFirstResponse(tx, {
    enquiryId,
    venueId: proposal.venueId,
    at: "now",
    // A Venviewer operator who sends it for the venue is not its team.
    byUserId: isVenueCommercialMember(user, proposal.venueId) ? user.id : null,
    channel: "proposal",
  });
}

/** Whether a proposal is, or ever was, accepted: archiving keeps the record
 *  an acceptance made, so the delete lock follows it (proposals-2). */
async function everAccepted(tx: ProposalTransaction, proposal: ProposalRecord): Promise<boolean> {
  if (proposal.status === "accepted") return true;
  const [accepted] = await tx.select({ id: proposalStatusHistory.id }).from(proposalStatusHistory)
    .where(and(eq(proposalStatusHistory.proposalId, proposal.id), eq(proposalStatusHistory.toStatus, "accepted")))
    .limit(1);
  return accepted !== undefined;
}

/** "retry" for a write PostgreSQL rolled back whole for a lock conflict, to be answered RETRY_ANSWER; any other error is
 *  thrown on. */
function retryAfterLockConflict(error: unknown, logger: FastifyBaseLogger): "retry" {
  const pgCode = lockConflictOf(error);
  if (pgCode === null) throw error;
  logger.warn({ event: "proposals.write.retry", pgCode }, "proposal write met a lock conflict");
  return "retry";
}

/**
 * The proposal's row, held until the transaction ends. Every move of a
 * proposal's status takes it first and compares it with the status the
 * request read, so an answer or a move that committed in between is never
 * written over: a client accepting while the team withdraws, or two presses
 * of Accept at once.
 */
async function holdProposal(tx: ProposalTransaction, id: string): Promise<ProposalRecord | undefined> {
  const [row] = await tx.select().from(proposals)
    .where(and(eq(proposals.id, id), isNull(proposals.deletedAt)))
    .for("update");
  return row;
}

/**
 * The time of a row that says a version was saved, sent or accepted. The
 * table's own is the start of the transaction, which may have waited for somebody
 * else's: which version was with the client as they accepted is told by this order
 * (lastAccepted in services/schedule-standing.ts).
 */
const WHILE_IT_IS_HELD = sql`clock_timestamp()`;

const ACCEPTED_HOW_WORDS: Readonly<Record<AcceptedByHandWay, string>> = { phone: "by phone", email: "by email", paper: "on paper", in_person: "in person" };

/**
 * The one writer of "accepted" (T-1115), for a proposal the caller holds and
 * has found may be accepted: the client's page, the link from before it, the
 * team's own move, and an acceptance the team writes down. The acceptance is
 * on the version the link shows, recorded if it was not. Its history line
 * commits with it, and says how the venue heard of it where the venue wrote it
 * down. The agreement is prepared from the venue's terms in the same
 * transaction, and never at the cost of the acceptance (prepareOnAcceptance).
 */
async function acceptHeld(tx: ProposalTransaction, held: ProposalRecord, acceptance: {
  /** Who accepted, as they gave it or the venue wrote it down; null where nobody said. */
  readonly acceptedName: string | null;
  /** The colleague who made the move; null for the client. */
  readonly by: Pick<JwtUser, "id" | "email"> | null;
  readonly note: string | null;
  readonly byHand: { readonly how: AcceptedByHandWay; readonly on: string } | null;
  readonly logger: FastifyBaseLogger;
}): Promise<{ readonly accepted: ProposalRecord; readonly agreement: AgreementOnAcceptance }> {
  const { by, byHand, logger } = acceptance;
  const now = new Date();
  const [accepted] = await tx.update(proposals)
    // Accepted by an administrator's word without a send: the row must say when it left the draft.
    .set({ status: "accepted", acceptedName: acceptance.acceptedName, sentVersion: sentVersionOf(held), sentAt: held.sentAt ?? now, updatedAt: now })
    .where(eq(proposals.id, held.id))
    .returning();
  if (accepted === undefined) throw new Error("proposal update returned no row");
  await tx.insert(proposalStatusHistory).values({
    proposalId: held.id,
    fromStatus: held.status,
    toStatus: "accepted",
    changedBy: by?.id ?? null,
    note: acceptance.note,
    acceptedHow: byHand?.how ?? null,
    acceptedOn: byHand?.on ?? null,
    createdAt: WHILE_IT_IS_HELD,
  });
  // Marked by an admin as answered without a send: the client has it, so it has an event from now, when it had none.
  if (by !== null) await ensureProposalEvent(tx, accepted, by.id);
  const agreement = await prepareOnAcceptance(tx, accepted, by === null ? null : { id: by.id, label: by.email }, (err) => {
    logger.error({ event: "contract.not_prepared_on_acceptance", proposalId: held.id, err }, "the proposal is accepted, and its agreement could not be prepared");
  });
  return { accepted, agreement };
}

/** Whether links were made for it and none of them opens any more. One that was
 *  sent without a link, by the older share code or marked as sent, has none to close. */
async function everyLinkClosed(db: Database, proposalId: string): Promise<boolean> {
  const [links] = await db.select({ made: sql<number>`count(*)::int`, open: sql<number>`(count(*) FILTER (WHERE ${LINK_OPENS}))::int` })
    .from(proposalShareTokens)
    .where(eq(proposalShareTokens.proposalId, proposalId));
  return links !== undefined && links.made > 0 && links.open === 0;
}

/** Whether the client's link still opens the proposal, read again under the
 *  proposal's lock. The venue closes its links under that lock (POST
 *  /:id/close-links), and an erasure revokes the person's in the same
 *  transaction as it takes their words (services/people-erasure.ts), so an
 *  answer that waited on either is refused instead of written after it. */
export async function linkStillOpen(tx: ProposalTransaction | Database, tokenId: string): Promise<boolean> {
  const [token] = await tx.select({ revokedAt: proposalShareTokens.revokedAt }).from(proposalShareTokens)
    .where(eq(proposalShareTokens.id, tokenId))
    .limit(1);
  return token !== undefined && token.revokedAt === null;
}

const STATUS_CHANGED = {
  error: "The proposal changed while this was on its way. Reload it to see where it stands.",
  code: "PROPOSAL_STATUS_CHANGED",
} as const;

/** An acceptance written down on a form that was opened on another client than the proposal has. */
const CLIENT_CHANGED = {
  error: "Who this proposal is for has changed since this was opened, so nothing was recorded. Look at it again.",
  code: "PROPOSAL_CLIENT_CHANGED",
} as const;

/** An accepted proposal kept accepted while a deposit or a signature is due: what is due goes in the details. */
function dueRefusal(due: AcceptedDueDetails): { readonly error: string; readonly code: typeof ACCEPTED_DUE_CODE; readonly details: AcceptedDueDetails } {
  return { error: "A deposit or a contract signature is still due on this accepted proposal.", code: ACCEPTED_DUE_CODE, details: due };
}

/** A message sent under an id that another message holds. The page picks a new one. */
const MESSAGE_ID_TAKEN = {
  error: "This message could not be kept under the id it was sent with. Nothing was sent. Please send it again.",
  code: "MESSAGE_ID_TAKEN",
} as const;

type ProposalCommentRecord = typeof proposalComments.$inferSelect;

/** A message as its sender is answered, the first time and when it is sent again. */
function sentMessage(comment: ProposalCommentRecord): Pick<ProposalCommentRecord, "kind" | "authorName" | "body" | "createdAt"> {
  return { kind: comment.kind, authorName: comment.authorName, body: comment.body, createdAt: comment.createdAt };
}

/**
 * What an id already holds: nothing, this very message (the same words, of the
 * same kind, on the same proposal through the same link), or something else.
 */
async function heldUnderMessageId(
  tx: ProposalTransaction | Database,
  messageId: string,
  sent: Pick<ProposalCommentRecord, "proposalId" | "shareTokenId" | "kind" | "body">,
): Promise<{ readonly is: "free" } | { readonly is: "this message"; readonly comment: ProposalCommentRecord } | { readonly is: "another" }> {
  const [comment] = await tx.select().from(proposalComments).where(eq(proposalComments.id, messageId)).limit(1);
  if (comment === undefined) return { is: "free" };
  return comment.proposalId === sent.proposalId && comment.shareTokenId === sent.shareTokenId && comment.authorType === "client"
    && comment.kind === sent.kind && comment.body === sent.body
    ? { is: "this message", comment } : { is: "another" };
}

const VERSION_CHANGED = {
  error: "A newer version was saved or sent after this was read. Reload it to see it.",
  code: "PROPOSAL_VERSION_CHANGED",
} as const;

/** A checked save whose layout or event changed after the check: the version
 *  would carry something the composer did not say. */
const TAKEN_CHANGED = {
  error: "The layout or the event changed after this was checked, so the version was not saved. Check it again.",
  code: "REVISION_CONFLICT",
} as const;

/** A version's quote that is not this proposal's own live quote, or whose
 *  total is not the sum of its lines (audit api-proposals-money-1). */
const QUOTE_MISMATCH = {
  error: "The quote is not this proposal's own, or its total is not the sum of its lines, so the version was not saved.",
  code: "QUOTE_MISMATCH",
} as const;

/** A version sent with VAT on figures that name no saved quote. */
const QUOTE_VAT_REFUSED = {
  error: "A version takes its VAT from a saved quote, and this one names none. Nothing was saved.",
  code: "QUOTE_VAT_NOT_TAKEN",
} as const;

/** A client's yes from a page that did not show them when the payments are due:
 *  one from before it could, or the link that never does. */
const SCHEDULE_NOT_SHOWN = {
  error: "This proposal says when payments are due, and this page did not show it. Reload the page to read it, then accept.",
  code: "SCHEDULE_NOT_SHOWN",
} as const;

/**
 * The quote a version names, as stored: this proposal's own, at its venue,
 * live (not superseded, declined or expired) and not deleted, with its lines
 * in their order. Its row is held (FOR SHARE) so a line added meanwhile is in
 * both the lines and the totals or in neither.
 * It says of its VAT what its rows say, and not a word where they say nothing.
 * Where there is no such quote, or its rows do not make a valid snapshot, the
 * code of the refusal that says which: its VAT, or anything else about it.
 */
async function storedQuoteSnapshot(tx: ProposalTransaction, quoteId: string, proposal: ProposalRecord): Promise<QuoteSnapshot | "QUOTE_MISMATCH" | "QUOTE_VAT_NOT_WHOLE"> {
  const [quote] = await tx.select({
    id: quotes.id, currency: quotes.currency, subtotalMinor: quotes.subtotalMinor, totalMinor: quotes.totalMinor,
    vatBasis: quotes.vatBasis, vatMinor: quotes.vatMinor,
  }).from(quotes)
    .where(and(eq(quotes.id, quoteId), eq(quotes.proposalId, proposal.id), eq(quotes.venueId, proposal.venueId),
      inArray(quotes.status, [...LIVE_QUOTE_STATUSES]), isNull(quotes.deletedAt)))
    .for("share");
  if (quote === undefined) return "QUOTE_MISMATCH";
  const lines = await tx.select({
    description: quoteLineItems.description, quantity: quoteLineItems.quantity,
    unitAmountMinor: quoteLineItems.unitAmountMinor, lineTotalMinor: quoteLineItems.lineTotalMinor,
    vatTreatment: quoteLineItems.vatTreatment, vatRateBp: quoteLineItems.vatRateBp, vatMinor: quoteLineItems.vatMinor,
  }).from(quoteLineItems)
    .where(eq(quoteLineItems.quoteId, quote.id))
    .orderBy(quoteLineItems.sortOrder, quoteLineItems.id);
  const snapshot = QuoteSnapshotSchema.safeParse({
    quoteId: quote.id, currency: quote.currency, subtotalMinor: quote.subtotalMinor, totalMinor: quote.totalMinor,
    lineItems: lines.map(({ vatTreatment, vatRateBp, vatMinor, ...line }) =>
      (vatTreatment === null ? line : { ...line, vat: { treatment: vatTreatment, rateBasisPoints: vatRateBp, vatMinor } })),
    ...(quote.vatBasis === null ? {} : { vat: { basis: quote.vatBasis, vatMinor: quote.vatMinor } }),
  });
  if (snapshot.success) return snapshot.data;
  const ofVat = snapshot.error.issues.some(({ path }) => path.includes("vat") || (quote.vatBasis !== null && path[0] === "totalMinor"));
  return ofVat ? "QUOTE_VAT_NOT_WHOLE" : "QUOTE_MISMATCH";
}

/** The version a person read when they acted: the booker confirming a send,
 *  the client answering. Optional, so a page from before it still works.
 *  `scheduleShown` is said by a page that drew the version's payments. */
const ReadVersion = z.object({ version: z.number().int().positive().optional(), scheduleShown: z.literal(true).optional() });

/** Whether the version a client is answering agrees payments: asked of what is
 *  stored, so no way of reading a version lets a yes past what is in it. */
async function agreesPayments(tx: ProposalTransaction, held: ProposalRecord): Promise<boolean> {
  const version = sentVersionOf(held);
  if (version === null) return false;
  const [stored] = await tx.select({ agreed: sql<boolean>`(${proposalVersions.payload} -> 'schedule') is not null` }).from(proposalVersions)
    .where(and(eq(proposalVersions.proposalId, held.id), eq(proposalVersions.version, version)))
    .limit(1);
  return stored?.agreed === true;
}

const NO_FACTS: ProposalFacts = { eventDate: null, guestCount: null, occasion: null, roomName: null, roomSlug: null };

/** The quote as a client's page is sent it: its lines and totals, without the venue's own record's id. */
function clientQuote(quote: ProposalVersionPayload["quote"]): ProposalVersionPayload["quote"] {
  return quote === null ? null : { ...quote, quoteId: null };
}

interface ClientSafeProposalPayload {
  readonly title: string;
  readonly status: string;
  readonly sentAt: Date | null;
  readonly venueName: string | null;
  /** For the venue's own room photographs and the printed address. */
  readonly venueSlug: string | null;
  readonly venueAddress: string | null;
  /** When the version shown was saved. */
  readonly preparedAt: Date;
  readonly facts: ProposalFacts;
  /** Who accepted it on their page, by the name they gave, and when. `recorded` is there only for an acceptance the
   *  venue wrote down (T-1115): in whose name, how and on which day they gave it, and when it was written. `by` is then
   *  nobody, so that a page from before `recorded` puts no name to a press that nobody made. */
  readonly accepted: {
    readonly by: string | null;
    readonly at: Date;
    readonly recorded?: { readonly by: string | null; readonly how: AcceptedByHandWay; readonly on: string; readonly at: Date };
  } | null;
  readonly clientMessage: string | null;
  readonly capacityNote: string | null;
  readonly roomSummary: string | null;
  readonly layoutSummary: string | null;
  readonly packageSummary: readonly string[];
  readonly quote: ProposalVersionPayload["quote"];
  /** Yes where the client is an organisation and the quote has VAT in it: they want the sum before it too. Never who they are. */
  readonly saysBeforeVat?: true;
  /** When it is to be paid. There only where the version says it. */
  readonly schedule?: Schedule;
  /** The event's day as it stands now, and nothing else of the event: a
   *  payment kept without a day is counted from it. There only beside a schedule. */
  readonly eventDay?: string | null;
  readonly layoutSnapshot: ProposalVersionPayload["layoutSnapshot"];
  readonly version: number;
  readonly comments: readonly {
    readonly kind: string;
    readonly authorName: string | null;
    readonly body: string;
    readonly createdAt: Date;
    /** Who wrote it, as recorded when it was written. */
    readonly from: "venue" | "client";
  }[];
}

/**
 * The status a client's link presents. An accepted proposal the team has
 * since archived still reads as accepted: the client accepted it, and the
 * archive is the venue's own filing. Anything else not visible to a client
 * resolves to nothing.
 */
async function presentedStatus(db: Database, proposal: ProposalRecord): Promise<string | null> {
  if (CLIENT_VISIBLE_STATUSES.includes(proposal.status)) return proposal.status;
  return await readsAsAccepted(db, proposal) ? "accepted" : null;
}

export async function resolveProposalShareToken(
  db: Database,
  token: string,
): Promise<{ shareToken: ShareTokenRecord; proposal: ProposalRecord; presented: string } | null> {
  const tokenHash = hashShareToken(token);
  const [shareToken] = await db.select().from(proposalShareTokens)
    .where(eq(proposalShareTokens.tokenHash, tokenHash))
    .limit(1);
  if (shareToken === undefined) return null;
  if (shareToken.revokedAt !== null) return null;
  if (shareToken.expiresAt !== null && shareToken.expiresAt < new Date()) return null;

  const [proposal] = await db.select().from(proposals)
    .where(and(eq(proposals.id, shareToken.proposalId), isNull(proposals.deletedAt)))
    .limit(1);
  if (proposal === undefined) return null;
  const presented = await presentedStatus(db, proposal);
  return presented === null ? null : { shareToken, proposal, presented };
}

/** The version a client's link shows: the one last sent. A version saved
 *  since is the team's draft until it is sent. A proposal answered before
 *  any version was saved was shown none. */
export function sentVersionOf(proposal: Pick<ProposalRecord, "sentVersion" | "currentVersion" | "status">): number | null {
  if (proposal.sentVersion !== null) return proposal.sentVersion;
  return proposal.status === "sent" && proposal.currentVersion >= 1 ? proposal.currentVersion : null;
}

/** Whether the deal is kept for an organisation, not a household or nobody. */
async function isForAnOrganisation(db: Database, proposal: ProposalRecord): Promise<boolean> {
  if (proposal.opportunityId === null) return false;
  const [account] = await db.select({ kind: clientAccounts.kind }).from(opportunities)
    .innerJoin(clientAccounts, and(eq(clientAccounts.id, opportunities.clientAccountId), eq(clientAccounts.venueId, opportunities.venueId)))
    .where(and(eq(opportunities.id, proposal.opportunityId), eq(opportunities.venueId, proposal.venueId), isNull(opportunities.deletedAt), isNull(clientAccounts.deletedAt)))
    .limit(1);
  return account?.kind === "organisation";
}

async function buildClientSafeProposal(
  db: Database,
  proposal: ProposalRecord,
  options: { readonly version: number; readonly status: string },
): Promise<ClientSafeProposalPayload | null> {
  const [version] = await db.select().from(proposalVersions)
    .where(and(
      eq(proposalVersions.proposalId, proposal.id),
      eq(proposalVersions.version, options.version),
    ))
    .limit(1);
  if (version === undefined) return null;

  const payload = ProposalVersionPayloadSchema.safeParse(version.payload);
  if (!payload.success) return null;

  const [venue] = await db.select({ name: venues.name, slug: venues.slug, address: venues.address }).from(venues)
    .where(eq(venues.id, proposal.venueId))
    .limit(1);

  // The newest hundred, read in order: a long thread keeps its latest words.
  const newest = await db.select({
    kind: proposalComments.kind,
    authorName: proposalComments.authorName,
    body: proposalComments.body,
    createdAt: proposalComments.createdAt,
    authorType: proposalComments.authorType,
  }).from(proposalComments)
    .where(and(eq(proposalComments.proposalId, proposal.id), eq(proposalComments.isClientVisible, true)))
    .orderBy(desc(proposalComments.createdAt))
    .limit(100);
  const comments = newest.reverse().map(({ authorType, ...comment }) => ({
    ...comment, from: authorType === "staff" ? "venue" as const : "client" as const,
  }));

  // Accepted: when, and the name given with the acceptance itself. One the
  // venue wrote down says so, and never who at the venue did; its day is the
  // one the client gave it on, at noon, which is that day wherever it is read.
  const [acceptance] = options.status !== "accepted" ? [] : await db.select({
    at: proposalStatusHistory.createdAt, how: proposalStatusHistory.acceptedHow, on: proposalStatusHistory.acceptedOn,
  })
    .from(proposalStatusHistory)
    .where(and(eq(proposalStatusHistory.proposalId, proposal.id), eq(proposalStatusHistory.toStatus, "accepted")))
    .orderBy(desc(proposalStatusHistory.createdAt))
    .limit(1);

  return {
    title: payload.data.title,
    status: options.status,
    sentAt: proposal.sentAt,
    venueName: venue?.name ?? null,
    venueSlug: venue?.slug ?? null,
    venueAddress: venue?.address ?? null,
    preparedAt: version.createdAt,
    // As the venue held them when the version was saved; a version from
    // before facts were kept reads them as they are now, naming the room of
    // the layout it carried, so a layout left out since changes nothing here.
    facts: payload.data.facts ?? await factsOfAnOlderVersion(db, payload.data.configurationId === null
      ? proposal : { ...proposal, configurationId: payload.data.configurationId }),
    accepted: acceptance === undefined ? null
      : acceptance.how === null || acceptance.on === null ? { by: proposal.acceptedName, at: acceptance.at }
      : {
        by: null, at: new Date(`${acceptance.on}T12:00:00Z`),
        recorded: { by: proposal.acceptedName, how: acceptance.how, on: acceptance.on, at: acceptance.at },
      },
    clientMessage: payload.data.clientMessage,
    capacityNote: payload.data.capacityNote,
    roomSummary: payload.data.roomSummary ?? null,
    layoutSummary: payload.data.layoutSummary ?? null,
    packageSummary: payload.data.packageSummary ?? [],
    quote: clientQuote(payload.data.quote),
    ...((payload.data.quote?.vat?.vatMinor ?? 0) > 0 && await isForAnOrganisation(db, proposal) ? { saysBeforeVat: true as const } : {}),
    ...(payload.data.schedule === undefined ? {} : { schedule: payload.data.schedule, eventDay: (await clientFacts(db, proposal)).eventDate }),
    layoutSnapshot: canRenderPersistedLayout(version.coordinateSpace)
      ? (payload.data.layoutSnapshot ?? null)
      : null,
    version: version.version,
    comments,
  };
}

export async function publicProposalRoutes(
  server: FastifyInstance,
  opts: { db: Database },
): Promise<void> {
  const { db } = opts;

  // GET /public/proposals/:shareCode — client-safe proposal view (LEGACY,
  // retiring; see legacyShareCodeSunset)
  server.get("/proposals/:shareCode", async (request, reply) => {
    if (refuseRetiredShareCode(reply)) return reply;
    const params = ShareCodeParam.safeParse(request.params);
    if (!params.success) {
      return reply.status(400).send({ error: "Invalid share code", code: "VALIDATION_ERROR" });
    }

    const [proposal] = await db.select().from(proposals)
      .where(and(eq(proposals.shareCode, params.data.shareCode), isNull(proposals.deletedAt)))
      .limit(1);
    const presented = proposal === undefined ? null : await presentedStatus(db, proposal);
    if (proposal === undefined || presented === null) {
      return reply.status(404).send({ error: "Proposal not found", code: "NOT_FOUND" });
    }

    // The version the client was sent, never a draft saved since.
    const shown = sentVersionOf(proposal);
    const [version] = shown === null ? [] : await db.select().from(proposalVersions)
      .where(and(
        eq(proposalVersions.proposalId, proposal.id),
        eq(proposalVersions.version, shown),
      ))
      .limit(1);
    if (version === undefined) {
      return reply.status(404).send({ error: "Proposal not found", code: "NOT_FOUND" });
    }

    const [venue] = await db.select({ name: venues.name, slug: venues.slug, address: venues.address }).from(venues)
      .where(eq(venues.id, proposal.venueId))
      .limit(1);

    const payload = ProposalVersionPayloadSchema.safeParse(version.payload);
    if (!payload.success) {
      // A stored payload that no longer parses is an internal integrity
      // problem — never leak partial content to a client surface.
      request.log.error({ proposalId: proposal.id, version: version.version }, "stored proposal version payload failed validation");
      return reply.status(404).send({ error: "Proposal not found", code: "NOT_FOUND" });
    }

    return {
      data: {
        title: payload.data.title,
        status: presented,
        sentAt: proposal.sentAt,
        venueName: venue?.name ?? null,
        venueSlug: venue?.slug ?? null,
        venueAddress: venue?.address ?? null,
        preparedAt: version.createdAt,
        // A six-character code is not a link to trust with the event's
        // particulars; the share-token page tells them.
        facts: NO_FACTS,
        accepted: null,
        clientMessage: payload.data.clientMessage,
        capacityNote: payload.data.capacityNote,
        roomSummary: payload.data.roomSummary ?? null,
        layoutSummary: payload.data.layoutSummary ?? null,
        packageSummary: payload.data.packageSummary ?? [],
        // No word here of when it is to be paid: a page on this older link has
        // then shown none, and a yes from it to a version that says it is refused.
        quote: clientQuote(payload.data.quote),
        layoutSnapshot: canRenderPersistedLayout(version.coordinateSpace)
          ? (payload.data.layoutSnapshot ?? null)
          : null,
        version: version.version,
      },
    };
  });

  // POST /public/proposals/:shareCode/respond — client accept / request changes.
  //
  // The share code is the capability; the response runs the SAME state
  // machine as the authenticated transition route, under the "client" role
  // (sent → accepted | changes_requested only). History rows record
  // changedBy: null — an anonymous share-link response. A note travels into
  // proposal_status_history where venue staff read it via /:id/history.
  server.post("/proposals/:shareCode/respond", async (request, reply) => {
    if (refuseRetiredShareCode(reply)) return reply;
    const params = ShareCodeParam.safeParse(request.params);
    if (!params.success) {
      return reply.status(400).send({ error: "Invalid share code", code: "VALIDATION_ERROR" });
    }
    const parsed = RespondBody.safeParse(request.body);
    if (!parsed.success) {
      return reply.status(400).send({ error: "Validation failed", code: "VALIDATION_ERROR", details: parsed.error.issues });
    }

    const [proposal] = await db.select().from(proposals)
      .where(and(eq(proposals.shareCode, params.data.shareCode), isNull(proposals.deletedAt)))
      .limit(1);
    if (proposal === undefined || !CLIENT_VISIBLE_STATUSES.includes(proposal.status)) {
      return reply.status(404).send({ error: "Proposal not found", code: "NOT_FOUND" });
    }

    const toStatus = RESPOND_ACTION_TO_STATUS[parsed.data.action];
    if (!canTransitionProposal(proposal.status, toStatus, "client")) {
      return reply.status(422).send({
        error: "This proposal is not awaiting a response",
        code: "INVALID_TRANSITION",
      });
    }

    const fromStatus = proposal.status;
    // The answer and its history commit together, and only while the
    // proposal still stands as it was read, on the version the client read.
    const outcome = await db.transaction(async (tx) => {
      const held = await holdProposal(tx, proposal.id);
      if (held === undefined || held.status !== fromStatus) return "changed" as const;
      if (parsed.data.version !== undefined && parsed.data.version !== sentVersionOf(held)) return "version" as const;
      if (toStatus === "accepted") {
        if (parsed.data.scheduleShown !== true && await agreesPayments(tx, held)) return "unseen" as const;
        // This path takes no name, so no earlier acceptance's name stands.
        const { accepted, agreement } = await acceptHeld(tx, held, { acceptedName: null, by: null, note: parsed.data.note ?? null, byHand: null, logger: request.log });
        return { status: accepted.status, sentVersion: accepted.sentVersion, agreement };
      }
      const [row] = await tx.update(proposals)
        // The answer is on the version the link shows, recorded if it was not.
        .set({ status: toStatus, sentVersion: sentVersionOf(held), updatedAt: new Date() })
        .where(eq(proposals.id, proposal.id))
        .returning({ status: proposals.status, sentVersion: proposals.sentVersion });
      await tx.insert(proposalStatusHistory).values({
        proposalId: proposal.id,
        fromStatus,
        toStatus,
        changedBy: null,
        note: parsed.data.note ?? null,
      });
      return row === undefined ? "changed" as const : { ...row, agreement: null };
    });
    if (outcome === "changed") return reply.status(409).send(STATUS_CHANGED);
    if (outcome === "version") return reply.status(409).send(VERSION_CHANGED);
    if (outcome === "unseen") return reply.status(409).send(SCHEDULE_NOT_SHOWN);
    const updated = outcome;
    await moveDealFor(db, proposal, toStatus, null, request.log);

    // This path takes no name.
    const notice = clientAnswerNotice({
      act: toStatus === "accepted" ? "accepted" : "changes",
      proposalTitle: proposal.title,
      version: updated.sentVersion,
      name: null,
      words: parsed.data.note,
      agreement: updated.agreement === null ? null : agreementNoticeWords(updated.agreement),
    });
    await recordProposalLifecycleChange(db, proposal, {
      actorUserId: null,
      actorRole: "client",
      actorLabel: notice.actorLabel,
      sourceKind: "proposal_response",
      sourceId: proposal.id,
      title: notice.title,
      summary: boundedLifecycleSummary(notice.summary),
      affectedSurfaces: toStatus === "accepted" ? ["proposal"] : ["proposal", "comments"],
      includeHallkeeperWhenHandoffExists: toStatus === "changes_requested",
      logger: request.log,
    });
    if (toStatus === "accepted") await besideTheRequest(() => tellReadyBookings(db, proposal.id, request.log));

    return { data: { status: updated.status } };
  });
}

export async function proposalShareRoutes(
  server: FastifyInstance,
  opts: { db: Database },
): Promise<void> {
  const { db } = opts;

  server.get("/:token", async (request, reply) => {
    const params = ShareTokenParam.safeParse(request.params);
    if (!params.success) {
      return reply.status(400).send({ error: "Invalid share token", code: "VALIDATION_ERROR" });
    }

    const resolved = await resolveProposalShareToken(db, params.data.token);
    if (resolved === null) {
      return reply.status(404).send({ error: "Proposal not found", code: "NOT_FOUND" });
    }

    // Answered before any version was saved: there is nothing it was shown.
    const shown = sentVersionOf(resolved.proposal);
    if (shown === null) {
      return reply.status(404).send({ error: "Proposal not found", code: "NOT_FOUND" });
    }
    const clientSafe = await buildClientSafeProposal(db, resolved.proposal, {
      version: shown, status: resolved.presented,
    });
    if (clientSafe === null) {
      request.log.error({ proposalId: resolved.proposal.id }, "stored proposal payload failed client-safe build");
      return reply.status(404).send({ error: "Proposal not found", code: "NOT_FOUND" });
    }

    // A visit, counted once per PROPOSAL_VIEW_VISIT_GAP_MINUTES (0100). A
    // measure, never the page: if counting fails the client still reads it.
    try {
      await countProposalView(db, resolved.shareToken.id);
    } catch (err) {
      request.log.error({ event: "proposal.view_count_failed", proposalId: resolved.proposal.id, err }, "proposal view not counted");
    }

    return { data: clientSafe };
  });

  // POST /proposal-share/:token/engagement — a moment on the proposal's page
  // (a 30-second walk of the twin from it), attached to this proposal and
  // nothing about the reader (migration 0100). Only for a link that opens a
  // proposal shown to its client. The same moment within the repeat window is
  // one, so a reload or a retry adds nothing. Answers 404 until
  // ENQUIRY_FUNNEL_BROWSER_SIGNALS is "on", which waits for the privacy notice
  // (see funnelBrowserSignalsEnabled).
  server.post("/:token/engagement", {
    config: { rateLimit: { max: 30, timeWindow: "1 hour" } },
  }, async (request, reply) => {
    // Off until the privacy page describes it: then there is nothing here.
    if (!funnelBrowserSignalsEnabled()) {
      return reply.status(404).send({ error: "Not found", code: "NOT_FOUND" });
    }
    const params = ShareTokenParam.safeParse(request.params);
    if (!params.success) {
      return reply.status(400).send({ error: "Invalid share token", code: "VALIDATION_ERROR" });
    }
    const parsed = RecordProposalEngagementSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.status(400).send({ error: "Validation failed", code: "VALIDATION_ERROR", details: parsed.error.issues });
    }
    const resolved = await resolveProposalShareToken(db, params.data.token);
    if (resolved === null || sentVersionOf(resolved.proposal) === null) {
      return reply.status(404).send({ error: "Proposal not found", code: "NOT_FOUND" });
    }
    const recorded = await recordProposalEngagement(db, {
      venueId: resolved.proposal.venueId,
      proposalId: resolved.proposal.id,
      kind: parsed.data.kind,
    });
    return { data: { recorded } };
  });

  // POST /proposal-share/:token/comment — a question, or a request for changes.
  // A page that loses the answer cannot tell whether its message landed, so it
  // sends an id of its own with it (messageId, the row's id): the same message
  // sent again under it is answered as the first was, kept once, and told to
  // the team once. Each message is a row and a notice for the team, so a
  // connection has its own hourly allowance, far above a couple's own use.
  server.post("/:token/comment", {
    config: { rateLimit: { max: 60, timeWindow: "1 hour" } },
  }, async (request, reply) => {
    const params = ShareTokenParam.safeParse(request.params);
    if (!params.success) {
      return reply.status(400).send({ error: "Invalid share token", code: "VALIDATION_ERROR" });
    }
    const parsed = CreateProposalCommentSchema.extend(ReadVersion.shape).safeParse(request.body);
    if (!parsed.success) {
      return reply.status(400).send({ error: "Validation failed", code: "VALIDATION_ERROR", details: parsed.error.issues });
    }
    // An acceptance is written only by accepting (POST /:token/approve), so
    // nobody holding a link can put a name to an acceptance with a comment.
    if (parsed.data.kind === "approval_note") {
      return reply.status(400).send({ error: "Accept the proposal to approve it", code: "VALIDATION_ERROR" });
    }

    const resolved = await resolveProposalShareToken(db, params.data.token);
    if (resolved === null) {
      return reply.status(404).send({ error: "Proposal not found", code: "NOT_FOUND" });
    }
    const kind = parsed.data.kind;
    const { messageId } = parsed.data;
    const sent = { proposalId: resolved.proposal.id, shareTokenId: resolved.shareToken.id, kind, body: parsed.data.body };
    // Asked before where the proposal stands: a message already kept is there,
    // whatever has happened to the proposal since.
    if (messageId !== undefined) {
      const held = await heldUnderMessageId(db, messageId, sent);
      if (held.is === "this message") return reply.status(200).send({ data: sentMessage(held.comment) });
      if (held.is === "another") return reply.status(409).send(MESSAGE_ID_TAKEN);
    }
    if (resolved.proposal.status !== "sent" && resolved.proposal.status !== "changes_requested") {
      return reply.status(422).send({ error: "This proposal is not awaiting comments", code: "NOT_AWAITING_RESPONSE" });
    }

    const read = resolved.proposal.status;
    const result = await db.transaction(async (tx) => {
      // Held first: nothing is kept against a proposal withdrawn since the
      // read. A second request for changes at once is kept as it would have
      // been a moment later, without moving the proposal again.
      const held = await holdProposal(tx, resolved.proposal.id);
      if (!(await linkStillOpen(tx, resolved.shareToken.id))) return "gone" as const;
      // The same message at the same moment waited here for the first to commit.
      if (messageId !== undefined) {
        const now = await heldUnderMessageId(tx, messageId, sent);
        if (now.is === "this message") return { again: now.comment };
        if (now.is === "another") return "taken" as const;
      }
      const current = held?.status ?? null;
      if (current !== read && !(kind === "request_changes" && read === "sent" && current === "changes_requested")) {
        return "changed" as const;
      }
      // A change request is about the version the client read: one made on a
      // version since replaced is refused, whether or not changes were
      // already asked for on the newer one.
      if (kind === "request_changes" && held !== undefined
        && parsed.data.version !== undefined && parsed.data.version !== sentVersionOf(held)) {
        return "version" as const;
      }
      const [comment] = await tx.insert(proposalComments).values({
        ...(messageId === undefined ? {} : { id: messageId }),
        ...sent,
        authorName: parsed.data.authorName ?? null,
        authorEmail: parsed.data.authorEmail ?? null,
        isClientVisible: true,
        authorType: "client",
      }).onConflictDoNothing({ target: proposalComments.id }).returning();
      if (comment === undefined) {
        // Another proposal's message took the id between the look and the insert: no lock is shared with it.
        if (messageId !== undefined) return "taken" as const;
        throw new Error("proposal comment insert returned no row");
      }

      const moves = kind === "request_changes" && current === "sent";
      if (moves) {
        await tx.update(proposals)
          // On the version the link shows, recorded if it was not.
          .set({ status: "changes_requested", sentVersion: held === undefined ? null : sentVersionOf(held), updatedAt: new Date() })
          .where(eq(proposals.id, resolved.proposal.id));
        await tx.insert(proposalStatusHistory).values({
          proposalId: resolved.proposal.id,
          fromStatus: "sent",
          toStatus: "changes_requested",
          changedBy: null,
          note: parsed.data.body,
        });
      }

      // A question is never refused. It names the version the client was
      // reading when their link has shown it, else the one the link shows.
      const shows = held === undefined ? null : sentVersionOf(held);
      const reading = parsed.data.version;
      const version = kind === "comment" && reading !== undefined && shows !== null && reading <= shows ? reading : shows;
      return { comment, moved: moves, version };
    });
    if (result === "gone") return reply.status(404).send({ error: "Proposal not found", code: "NOT_FOUND" });
    if (result === "changed") return reply.status(409).send(STATUS_CHANGED);
    if (result === "version") return reply.status(409).send(VERSION_CHANGED);
    if (result === "taken") return reply.status(409).send(MESSAGE_ID_TAKEN);
    if (result.again !== undefined) return reply.status(200).send({ data: sentMessage(result.again) });
    const { comment } = result;
    if (result.moved) {
      await moveDealFor(db, resolved.proposal, "changes_requested", null, request.log);
    }

    const notice = clientAnswerNotice({
      act: kind === "request_changes" ? "changes" : "comment",
      proposalTitle: resolved.proposal.title,
      version: result.version,
      name: comment.authorName,
      words: comment.body,
    });
    await recordProposalLifecycleChange(db, resolved.proposal, {
      clientAct: { written: comment },
      actorUserId: null,
      actorRole: "client",
      actorLabel: notice.actorLabel,
      sourceKind: "proposal_comment",
      sourceId: comment.id,
      title: notice.title,
      summary: boundedLifecycleSummary(notice.summary),
      affectedSurfaces: kind === "request_changes" ? ["proposal", "comments"] : ["comments"],
      includeHallkeeperWhenHandoffExists: kind === "request_changes",
      logger: request.log,
    });

    return reply.status(201).send({ data: sentMessage(comment) });
  });

  // Accepting is recorded once however often it is asked, so its allowance only bounds the asking.
  server.post("/:token/approve", {
    config: { rateLimit: { max: 30, timeWindow: "1 hour" } },
  }, async (request, reply) => {
    const params = ShareTokenParam.safeParse(request.params);
    if (!params.success) {
      return reply.status(400).send({ error: "Invalid share token", code: "VALIDATION_ERROR" });
    }
    // zod 4 applies a default inside .partial(); an unsent kind stays unsent.
    const parsed = CreateProposalCommentSchema.partial({ body: true, kind: true })
      .extend({ kind: CreateProposalCommentSchema.shape.kind.unwrap().optional(), ...ReadVersion.shape })
      .safeParse(request.body ?? {});
    if (!parsed.success) {
      return reply.status(400).send({ error: "Validation failed", code: "VALIDATION_ERROR", details: parsed.error.issues });
    }

    const resolved = await resolveProposalShareToken(db, params.data.token);
    if (resolved === null) {
      return reply.status(404).send({ error: "Proposal not found", code: "NOT_FOUND" });
    }
    // Only the version the client read: a newer one sent since is theirs to
    // read before it can be accepted, even when someone has accepted it.
    const read = parsed.data.version;
    if (resolved.presented === "accepted") {
      if (read !== undefined && read !== sentVersionOf(resolved.proposal)) return reply.status(409).send(VERSION_CHANGED);
      return { data: { status: "accepted", already: true } };
    }
    if (!canTransitionProposal(resolved.proposal.status, "accepted", "client")) {
      return reply.status(422).send({ error: "This proposal is not awaiting approval", code: "NOT_AWAITING_RESPONSE" });
    }

    const outcome = await db.transaction(async (tx) => {
      // Held first. A second press of Accept on the same version that
      // arrives with the first is answered as the first was, and recorded
      // once; anything else that landed since the read (a withdrawal) stands.
      const held = await holdProposal(tx, resolved.proposal.id);
      if (held === undefined) return "changed" as const;
      if (!(await linkStillOpen(tx, resolved.shareToken.id))) return "gone" as const;
      if (read !== undefined && read !== sentVersionOf(held)) return "version" as const;
      if (held.status === "accepted") return "already" as const;
      if (held.status !== resolved.proposal.status) return "changed" as const;
      if (parsed.data.scheduleShown !== true && await agreesPayments(tx, held)) return "unseen" as const;
      const name = parsed.data.authorName?.trim() ?? "";
      const { agreement } = await acceptHeld(tx, held, {
        acceptedName: name === "" ? null : name, by: null, note: parsed.data.body ?? "Client approved via share link", byHand: null, logger: request.log,
      });
      const [note] = await tx.insert(proposalComments).values({
        proposalId: resolved.proposal.id,
        shareTokenId: resolved.shareToken.id,
        kind: "approval_note",
        authorName: parsed.data.authorName ?? null,
        authorEmail: parsed.data.authorEmail ?? null,
        body: parsed.data.body ?? "Client approved the proposal.",
        isClientVisible: true,
        authorType: "client",
      }).returning();
      if (note === undefined) throw new Error("proposal comment insert returned no row");
      return { accepted: sentVersionOf(held), note, agreement };
    });
    if (outcome === "already") return { data: { status: "accepted", already: true } };
    if (outcome === "gone") return reply.status(404).send({ error: "Proposal not found", code: "NOT_FOUND" });
    if (outcome === "changed") return reply.status(409).send(STATUS_CHANGED);
    if (outcome === "version") return reply.status(409).send(VERSION_CHANGED);
    if (outcome === "unseen") return reply.status(409).send(SCHEDULE_NOT_SHOWN);
    await moveDealFor(db, resolved.proposal, "accepted", null, request.log);

    // Only what the client wrote: the note kept without one is not their words.
    const notice = clientAnswerNotice({
      act: "accepted",
      proposalTitle: resolved.proposal.title,
      version: outcome.accepted,
      name: parsed.data.authorName,
      words: parsed.data.body,
      agreement: agreementNoticeWords(outcome.agreement),
    });
    await recordProposalLifecycleChange(db, resolved.proposal, {
      clientAct: { written: outcome.note },
      actorUserId: null,
      actorRole: "client",
      actorLabel: notice.actorLabel,
      sourceKind: "proposal_response",
      sourceId: resolved.proposal.id,
      title: notice.title,
      summary: boundedLifecycleSummary(notice.summary),
      affectedSurfaces: ["proposal"],
      includeHallkeeperWhenHandoffExists: false,
      logger: request.log,
    });
    await besideTheRequest(() => tellReadyBookings(db, resolved.proposal.id, request.log));

    return { data: { status: "accepted" } };
  });
}

const RespondBody = z.object({
  action: z.enum(["accept", "request_changes"]),
  note: z.string().max(1000).nullable().optional(),
}).extend(ReadVersion.shape);

const RESPOND_ACTION_TO_STATUS: Record<"accept" | "request_changes", ProposalStatus> = {
  accept: "accepted",
  request_changes: "changes_requested",
};
