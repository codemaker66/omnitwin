import { expect, test, type Page } from "@playwright/test";
import {
  RecordPaymentSchema, RecordSignatureSchema, ReversePaymentSchema, WithdrawSignatureSchema, agreementStands, depositDue, depositStandsAt, paymentTotals,
  type DepositRequestView, type DeskAgreement, type DeskDeposit, type PaymentMovement, type ProposalAgreement, type ProposalEvent, type ProposalTemplate,
  type RecordedPayment, type RecordedSignature, type StaffContractVersion, type StaffContractView,
} from "@omnitwin/types";
import type { DeskProposal, ProposalHistoryEntry, StaffProposalVersion } from "../src/api/proposals.js";
import {
  collectAccessibilityAudit,
  expectAccessibilityAuditClean,
  watchPageProblems,
} from "./support/accessibility-audit.js";

// ---------------------------------------------------------------------------
// E2E: the Proposals desk (roadmap X1).
//
// The proposals API is emulated in memory as the real routes behave: the
// list is ordered as GET /proposals/desk orders it (what the client sent
// back, drafts, with the client, accepted, closed; newest change first in
// each) with every status counted over the whole list; a quote's totals are
// worked out from its lines in whole pence; a new version takes the next
// number; and making a link sends a draft or a proposal the client asked to
// change. Nothing about a step is mocked per test.
// ---------------------------------------------------------------------------

const API = "http://localhost:3001";
const VENUE_ID = "00000000-0000-4000-8000-000000009701";
const STAFF_ID = "00000000-0000-4000-8000-000000009791";
const CRAWFORD = "00000000-0000-4000-8000-000000009711";
const MERCHANTS = "00000000-0000-4000-8000-000000009712";
const ROBERTSON = "00000000-0000-4000-8000-000000009713";
const GALA = "00000000-0000-4000-8000-000000009714";
const TOKEN = "proposals-desk-token";
/** 10:00 in Glasgow on Tuesday 6 October 2026. */
const NOW = new Date("2026-10-06T09:00:00.000Z");

const VENUE = {
  id: VENUE_ID, name: "Trades Hall Glasgow", slug: "trades-hall", address: "85 Glassford Street",
  logoUrl: null, brandColour: null, timezone: "Europe/London", spaces: [],
};

const RANK: Readonly<Record<string, number>> = { changes_requested: 0, draft: 1, sent: 2, accepted: 3 };
const GROUPS: Readonly<Record<string, readonly string[]>> = {
  waiting: ["changes_requested"], drafts: ["draft"], with_client: ["sent"], accepted: ["accepted"],
  closed: ["declined", "withdrawn", "expired", "archived"],
};

/** The accepted proposal's contract, prepared from the venue's own terms as the client accepted. */
const GALA_CONTRACT: StaffContractVersion = {
  id: "00000000-0000-4000-8000-00000000c101", version: 1, proposalVersion: 1, documentHash: "c".repeat(64), createdAt: "2026-10-03T12:00:00.000Z",
  createdByLabel: null, signature: null,
  document: {
    schemaVersion: "venviewer.contract.v1", contractVersion: 1, preparedAt: "2026-10-03T12:00:00.000Z",
    venue: { name: "Trades Hall Glasgow", address: "85 Glassford Street" }, client: { name: "Ada Client", email: "ada@example.test" },
    proposal: { title: "Autumn gala proposal", version: 1, versionHash: "a".repeat(64) },
    event: { eventDate: "2026-12-05", guestCount: 180, occasion: "gala", roomName: null, roomSlug: null }, quote: null,
    terms: "1. A deposit of 25% of the hire fee secures the date.",
  },
};

interface Emulator {
  readonly proposals: Map<string, DeskProposal>;
  readonly versions: Map<string, StaffProposalVersion[]>;
  readonly history: Map<string, ProposalHistoryEntry[]>;
  readonly quotes: { readonly lines: number; readonly totalMinor: number }[];
  readonly links: string[];
  /** Each move asked for, as sent. While `losesAnswers`, a move is made and
   *  its answer never arrives, as when the connection drops on the way back. */
  readonly moves: { readonly id: string; readonly body: unknown }[];
  /** Each acceptance written down for the client, as sent. The first answer
   *  is lost while `losesAnswers`, as when the connection drops once. */
  readonly acceptances: { readonly id: string; readonly body: unknown }[];
  losesAnswers: boolean;
  /** The venue's price list, as the pricing route answers it now. */
  prices: Record<string, unknown>[];
  /** The venue's templates, live and removed, as the templates route keeps them. */
  readonly templates: Map<string, ProposalTemplate>;
  readonly removedTemplates: Set<string>;
  /** With an AI provider configured, what each draft request answers in
   *  turn: its words, or an error status; null where none is configured. */
  ai: (string | number)[] | null;
  /** Each request for an AI draft of a proposal's message, as sent. */
  readonly aiAsks: { readonly id: string; readonly body: unknown }[];
  /** Deposit requests by proposal, newest first, as the deposit routes keep them. */
  readonly deposits: Map<string, DepositRequestView[]>;
  /** What the venue wrote down itself, by proposal, newest first; and the key each press came with. */
  readonly payments: Map<string, RecordedPayment[]>;
  readonly paymentKeys: string[];
  /** Signatures the venue wrote down on the accepted proposal's contract, newest first; and the key each press came with. */
  signatures: readonly RecordedSignature[];
  readonly signatureKeys: string[];
}

function proposal(id: string, title: string, status: string, extra: Partial<DeskProposal> = {}): DeskProposal {
  return {
    id, venueId: VENUE_ID, opportunityId: null, enquiryId: null, configurationId: null, title, status, currentVersion: 1,
    shareCode: null, sentAt: null, createdBy: STAFF_ID, createdAt: "2026-09-20T09:00:00.000Z", updatedAt: "2026-10-01T09:00:00.000Z",
    deletedAt: null, dealTitle: null, clientName: null, eventDate: null, guestCount: null, eventType: null,
    latestTotalMinor: null, latestCurrency: null, linkOpenedAt: null, sentVersion: null, lastSentAt: null, hasLink: true, linkOpen: true,
    ...extra,
  };
}

function version(proposalId: string, n: number, payload: Partial<StaffProposalVersion["payload"]>): StaffProposalVersion {
  return {
    id: `${proposalId.slice(0, -4)}f${String(n).padStart(3, "0")}`, proposalId, version: n, sourceHash: "a".repeat(64), createdBy: STAFF_ID,
    createdAt: "2026-09-28T10:00:00.000Z",
    payload: {
      schemaVersion: "venviewer.proposal-version.v1", title: "Proposal", clientMessage: null, configurationId: null, layoutRevision: null,
      capacityNote: null, quote: null, ...payload,
    },
  };
}

/** The venue's rooms, price list and templates, which most cases leave
 *  empty, and each proposal's event as the venue holds it. */
interface World {
  readonly rooms?: readonly Record<string, unknown>[];
  readonly prices?: readonly Record<string, unknown>[];
  readonly templates?: readonly ProposalTemplate[];
  readonly events?: Readonly<Record<string, ProposalEvent>>;
  /** An AI provider, and what each draft request answers in turn. */
  readonly ai?: readonly (string | number)[];
  /** An accepted proposal on the desk, with deposits on (Plan 19 L5, Stripe test mode). */
  readonly accepted?: boolean;
}

async function openDesk(page: Page, width = 1440, height = 900, world: World = {}): Promise<Emulator> {
  await page.setViewportSize({ width, height });
  await page.clock.setFixedTime(NOW);
  await page.addInitScript(({ venueId, staffId }) => {
    Object.defineProperty(window, "__OMNITWIN_E2E__", { value: true, writable: false });
    Object.defineProperty(window, "__OMNITWIN_SEED_USER__", {
      value: { id: staffId, email: "catherine@proposals.test", role: "staff", platformRole: "none", venueId, name: "Catherine Tait" },
      writable: false,
    });
  }, { venueId: VENUE_ID, staffId: STAFF_ID });

  const emulator: Emulator = {
    proposals: new Map([
      [CRAWFORD, proposal(CRAWFORD, "Crawford wedding proposal", "changes_requested", {
        clientName: "Elaine Crawford", eventDate: "2027-06-05", guestCount: 160, eventType: "wedding", updatedAt: "2026-10-05T15:00:00.000Z",
        latestTotalMinor: 1_840_000, latestCurrency: "GBP", sentAt: "2026-09-29T10:00:00.000Z", sentVersion: 1,
      })],
      [MERCHANTS, proposal(MERCHANTS, "Merchants' dinner proposal", "sent", {
        clientName: "Iain Robertson", eventDate: "2026-11-20", guestCount: 90, eventType: "dinner", sentAt: "2026-10-02T11:00:00.000Z",
        updatedAt: "2026-10-02T11:00:00.000Z",
      })],
      [ROBERTSON, proposal(ROBERTSON, "Spring gala proposal", "draft", { currentVersion: 0, updatedAt: "2026-10-04T09:00:00.000Z" })],
      ...(world.accepted === true ? [[GALA, proposal(GALA, "Autumn gala proposal", "accepted", {
        clientName: "Ada Client", eventDate: "2026-12-05", guestCount: 180, eventType: "gala", sentAt: "2026-10-01T10:00:00.000Z", eventId: "60000000-0000-4000-8000-000000000001",
        updatedAt: "2026-10-03T12:00:00.000Z", sentVersion: 1, latestTotalMinor: 250_000, latestCurrency: "GBP",
      })] as const] : []),
    ]),
    versions: new Map([
      [CRAWFORD, [version(CRAWFORD, 1, {
        title: "Crawford wedding proposal", clientMessage: "Planning-grade proposal for your wedding on 5 June.",
        quote: {
          quoteId: null, currency: "GBP", subtotalMinor: 1_840_000, totalMinor: 1_840_000,
          lineItems: [
            { description: "Grand Hall hire", quantity: 1, unitAmountMinor: 440_000, lineTotalMinor: 440_000 },
            { description: "Dinner", quantity: 160, unitAmountMinor: 8_750, lineTotalMinor: 1_400_000 },
          ],
        },
      })]],
      [MERCHANTS, [version(MERCHANTS, 1, { title: "Merchants' dinner proposal" })]],
      [GALA, [version(GALA, 1, { title: "Autumn gala proposal", quote: {
        quoteId: null, currency: "GBP", subtotalMinor: 250_000, totalMinor: 250_000,
        lineItems: [{ description: "Grand Hall hire", quantity: 1, unitAmountMinor: 250_000, lineTotalMinor: 250_000 }],
      } })]],
    ]),
    history: new Map([[CRAWFORD, [{
      id: "00000000-0000-4000-8000-00000000d001", proposalId: CRAWFORD, fromStatus: "sent", toStatus: "changes_requested", changedBy: null,
      note: "Could the dinner be a little less per head?", createdAt: "2026-10-05T15:00:00.000Z",
    }]]]),
    quotes: [],
    links: [],
    moves: [],
    acceptances: [],
    losesAnswers: false,
    prices: [...(world.prices ?? [])],
    templates: new Map((world.templates ?? []).map((template) => [template.id, template])),
    removedTemplates: new Set(),
    ai: world.ai === undefined ? null : [...world.ai],
    aiAsks: [],
    deposits: new Map(),
    payments: new Map(),
    paymentKeys: [],
    signatures: [],
    signatureKeys: [],
  };

  // Where the accepted proposal's contract stands, by the API's own rule.
  const agreementOf = (row: DeskProposal): DeskAgreement | null => {
    if (row.status !== "accepted") return null;
    const standing = emulator.signatures.find((signature) => signature.takenBack === null) ?? null;
    return agreementStands({ priced: true, termsKept: true, latest: { version: GALA_CONTRACT.version, forAcceptedVersion: true, onLink: true }, signature: standing });
  };
  const contractView = (row: DeskProposal): StaffContractView => ({
    acceptedVersion: row.sentVersion, clientEmail: "ada@example.test", versions: row.id === GALA ? [GALA_CONTRACT] : [],
  });
  const agreementView = (row: DeskProposal): ProposalAgreement => {
    const agreement = agreementOf(row);
    return {
      today: NOW.toISOString().slice(0, 10), agreement, venueTerms: GALA_CONTRACT.document.terms, recorded: [...emulator.signatures],
      toRecord: agreement?.toSign === true ? { contractVersion: GALA_CONTRACT.version, documentHash: GALA_CONTRACT.documentHash, signerName: "Ada Client" } : null,
    };
  };

  // Payments the venue took itself, as their routes keep them: one deposit
  // stands where Stripe's reports and these records put it.
  const movementsOf = (id: string, requestId: string | null): PaymentMovement[] => (emulator.payments.get(id) ?? [])
    .filter((payment) => requestId === null || payment.depositRequestId === requestId)
    .map((payment) => ({ direction: payment.direction, amountMinor: payment.amountMinor, takenBack: payment.takenBack !== null })).reverse();
  const depositsOf = (id: string): DepositRequestView[] => (emulator.deposits.get(id) ?? [])
    .map((one) => ({ ...one, state: depositStandsAt({ cancelled: one.cancelledAt !== null, amountMinor: one.amountMinor }, one.payments, movementsOf(id, one.id)) }));
  const deskDeposit = (row: DeskProposal): DeskDeposit | null => {
    if (row.status !== "accepted") return null;
    const asked = depositsOf(row.id).find((one) => one.cancelledAt === null);
    const { heldMinor } = paymentTotals(movementsOf(row.id, asked?.id ?? null));
    // No quote to take one from, and nothing held: its row says nothing of a deposit.
    if (asked === undefined && heldMinor <= 0 && (row.latestTotalMinor ?? 0) <= 0) return null;
    if (asked === undefined) return { state: "not_asked", amountMinor: null, heldMinor, currency: "GBP", toCome: heldMinor <= 0 };
    return { state: asked.state, amountMinor: asked.amountMinor, heldMinor, currency: "GBP", toCome: depositDue(asked) !== null };
  };

  // Templates as the route keeps them: one live template per name whatever
  // its case, a replace only from the moment it was read, removal undone
  // unless the name has been taken since.
  const templatesPath = `/venues/${VENUE_ID}/proposal-templates`;
  const liveTemplates = (): ProposalTemplate[] => [...emulator.templates.values()]
    .filter((template) => !emulator.removedTemplates.has(template.id))
    .sort((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()));
  const nameTaken = (name: string, except: string | null): ProposalTemplate | undefined =>
    liveTemplates().find((template) => template.id !== except && template.name.toLowerCase() === name.trim().toLowerCase());
  const keptTemplate = (id: string, body: Record<string, unknown>): ProposalTemplate => {
    const spaceId = typeof body["spaceId"] === "string" ? body["spaceId"] : null;
    const room = (world.rooms ?? []).find((candidate) => candidate["id"] === spaceId);
    return {
      id, venueId: VENUE_ID, spaceId, roomName: typeof room?.["name"] === "string" ? room["name"] : null, roomListed: true,
      occasion: typeof body["occasion"] === "string" ? body["occasion"].trim().toLowerCase() : null,
      name: String(body["name"]).trim(), message: typeof body["message"] === "string" ? body["message"] : "",
      lines: body["lines"] as ProposalTemplate["lines"], readable: true,
      createdAt: NOW.toISOString(), updatedAt: NOW.toISOString(), updatedByName: "Catherine Tait",
    };
  };

  const desk = (url: URL): Record<string, unknown> => {
    const all = [...emulator.proposals.values()].map((row) => ({ ...row, deposit: deskDeposit(row), agreement: agreementOf(row) }));
    const group = url.searchParams.get("group");
    const toCome = url.searchParams.get("deposit") === "to_come";
    const unsigned = url.searchParams.get("agreement") === "unsigned";
    const listed = all
      .filter((row) => (group === null || (GROUPS[group] ?? []).includes(row.status)) && (!toCome || row.deposit?.toCome === true)
        && (!unsigned || row.agreement?.toSign === true))
      .sort((a, b) => (RANK[a.status] ?? 4) - (RANK[b.status] ?? 4) || Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
    const statusCounts: Record<string, number> = {};
    for (const row of all) statusCounts[row.status] = (statusCounts[row.status] ?? 0) + 1;
    const limit = Number(url.searchParams.get("limit") ?? "50");
    const offset = Number(url.searchParams.get("offset") ?? "0");
    return {
      data: listed.slice(offset, offset + limit), meta: { total: listed.length, limit, offset }, statusCounts,
      depositsToCome: all.filter((row) => row.deposit?.toCome === true).length,
      agreementsUnsigned: all.filter((row) => row.agreement?.toSign === true).length,
    };
  };

  await page.route(`${API}/**`, (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname;
    const method = request.method();
    if (path === "/proposals/desk") {
      void route.fulfill({ json: desk(url) });
      return;
    }
    if (path === "/ai/status") {
      void route.fulfill({ json: { data: emulator.ai === null
        ? { configured: false, provider: null, model: null, disabledReason: "No AI provider is configured." }
        : { configured: true, provider: "anthropic", model: "claude-sonnet-5-5", disabledReason: null } } });
      return;
    }
    if (path === "/quotes" && method === "POST") {
      const body = request.postDataJSON() as { lineItems: { description: string; quantity: number; unitAmountMinor: number }[] };
      // Exact, as the API's money engine: whole pence times whole quantities.
      const lineItems = body.lineItems.map((line, index) => ({
        id: `00000000-0000-4000-8000-0000000e${String(index).padStart(4, "0")}`, quoteId: "00000000-0000-4000-8000-00000000e999",
        pricingRuleId: null, description: line.description, quantity: line.quantity, unitAmountMinor: line.unitAmountMinor,
        lineTotalMinor: line.quantity * line.unitAmountMinor, sortOrder: index,
      }));
      const total = lineItems.reduce((sum, line) => sum + line.lineTotalMinor, 0);
      emulator.quotes.push({ lines: lineItems.length, totalMinor: total });
      void route.fulfill({ status: 201, json: { data: {
        id: "00000000-0000-4000-8000-00000000e999", venueId: VENUE_ID, opportunityId: null, proposalId: null, enquiryId: null, spaceId: null,
        name: "Quote", status: "draft", currency: "GBP", subtotalMinor: total, totalMinor: total, validUntil: null, supersededByQuoteId: null,
        notes: null, createdBy: STAFF_ID, createdAt: NOW.toISOString(), updatedAt: NOW.toISOString(), deletedAt: null, lineItems,
      } } });
      return;
    }
    if (path === templatesPath && method === "GET") {
      void route.fulfill({ json: { data: liveTemplates() } });
      return;
    }
    if (path === templatesPath && method === "POST") {
      const body = request.postDataJSON() as Record<string, unknown>;
      const taken = nameTaken(String(body["name"]), null);
      if (taken !== undefined) {
        void route.fulfill({ status: 409, json: { error: "A template already has that name", code: "NAME_TAKEN", details: taken } });
        return;
      }
      const created = keptTemplate(`00000000-0000-4000-8000-0000000f${String(emulator.templates.size + 1).padStart(4, "0")}`, body);
      emulator.templates.set(created.id, created);
      void route.fulfill({ status: 201, json: { data: created } });
      return;
    }
    const templateMatch = /^\/venues\/[0-9a-f-]{36}\/proposal-templates\/([0-9a-f-]{36})(\/restore)?$/u.exec(path);
    if (templateMatch !== null) {
      const id = templateMatch[1] ?? "";
      const stored = emulator.templates.get(id);
      const live = stored !== undefined && !emulator.removedTemplates.has(id);
      if (templateMatch[2] === "/restore" && method === "POST") {
        const taken = stored === undefined ? undefined : nameTaken(stored.name, id);
        if (stored === undefined || live) {
          void route.fulfill({ status: 404, json: { error: "Template not found", code: "NOT_FOUND" } });
        } else if (taken !== undefined) {
          void route.fulfill({ status: 409, json: { error: "A template already has that name", code: "NAME_TAKEN", details: taken } });
        } else {
          emulator.removedTemplates.delete(id);
          void route.fulfill({ json: { data: stored } });
        }
        return;
      }
      if (!live) {
        void route.fulfill({ status: 404, json: { error: "Template not found", code: "NOT_FOUND" } });
        return;
      }
      if (method === "DELETE") {
        emulator.removedTemplates.add(id);
        void route.fulfill({ status: 204, body: "" });
        return;
      }
      if (method === "PATCH") {
        const body = request.postDataJSON() as Record<string, unknown>;
        if (body["expectedUpdatedAt"] !== stored.updatedAt) {
          void route.fulfill({ status: 409, json: { error: "Someone changed this template", code: "TEMPLATE_CHANGED", details: stored } });
          return;
        }
        const replaced = keptTemplate(id, body);
        emulator.templates.set(id, replaced);
        void route.fulfill({ json: { data: replaced } });
        return;
      }
    }
    const match = /^\/proposals\/([0-9a-f-]{36})(\/.*)?$/u.exec(path);
    const current = match === null ? undefined : emulator.proposals.get(match[1] ?? "");
    if (match !== null && current !== undefined) {
      const id = current.id;
      const rest = match[2] ?? "";
      if (rest === "" && method === "GET") {
        void route.fulfill({ json: { data: current } });
        return;
      }
      if (rest === "" && method === "PATCH") {
        // As the route: only where the screen showed it, while in hand, and a
        // layout named only if it is their enquiry's own (A10).
        const body = request.postDataJSON() as { configurationId?: string | null; expectedStatus?: string };
        const theirs = current.enquiryLayoutId ?? null;
        if (body.expectedStatus !== undefined && body.expectedStatus !== current.status) {
          void route.fulfill({ status: 409, json: { error: "The proposal changed", code: "PROPOSAL_STATUS_CHANGED" } });
          return;
        }
        if (current.status !== "draft" && current.status !== "changes_requested") {
          void route.fulfill({ status: 422, json: { error: "Proposal is not editable in its current status", code: "NOT_EDITABLE" } });
          return;
        }
        if (typeof body.configurationId === "string" && body.configurationId !== theirs) {
          void route.fulfill({ status: 422, json: { error: "That layout is not the one on their enquiry.", code: "LINK_MISMATCH" } });
          return;
        }
        const configurationId = body.configurationId === undefined ? current.configurationId : body.configurationId;
        const next: DeskProposal = {
          ...current, configurationId, layoutRoomName: configurationId === null ? null : current.enquiryLayoutRoomName ?? null,
          layoutFromEnquiry: configurationId !== null && configurationId === theirs, updatedAt: NOW.toISOString(),
        };
        emulator.proposals.set(id, next);
        void route.fulfill({ json: { data: next } });
        return;
      }
      if (rest === "/preview" && method === "GET") {
        // The latest saved version, as the client's page would draw it.
        const latest = (emulator.versions.get(id) ?? []).at(-1);
        if (latest === undefined) {
          void route.fulfill({ status: 422, json: { error: "No version", code: "PROPOSAL_HAS_NO_VERSION" } });
          return;
        }
        void route.fulfill({ json: { data: {
          title: latest.payload.title, status: current.status, sentAt: current.sentAt, venueName: "Trades Hall Glasgow",
          venueSlug: "trades-hall-glasgow", venueAddress: "85 Glassford Street, Glasgow G1 1UH", preparedAt: latest.createdAt,
          sentVersion: current.sentVersion, accepted: null,
          facts: { eventDate: current.eventDate, guestCount: current.guestCount, occasion: current.eventType, roomName: "Grand Hall", roomSlug: "grand-hall" },
          clientMessage: latest.payload.clientMessage, capacityNote: latest.payload.capacityNote, quote: latest.payload.quote, version: latest.version,
        } } });
        return;
      }
      if (rest === "/versions/next") {
        // What a save would take beside the words: the same facts, and the
        // drawing as the route finds it against the latest version's, here
        // by whether each carries a layout. The facts are the ones /event gives:
        // the server reads both from one place.
        const facts = world.events?.[id]?.facts
          ?? { eventDate: current.eventDate, guestCount: current.guestCount, occasion: current.eventType, roomName: "Grand Hall", roomSlug: "grand-hall" };
        // Before any version there is nothing saved to compare with.
        const latest = (emulator.versions.get(id) ?? []).at(-1);
        const saved = latest?.payload.configurationId ?? null;
        const now = current.configurationId;
        const layout = saved === null ? (now === null ? "none" : "added") : now === null ? "removed" : "same";
        void route.fulfill({ json: { data: {
          basedOn: current.currentVersion, layout, facts: { saved: latest === undefined ? null : facts, now: facts }, basis: "0".repeat(64),
        } } });
        return;
      }
      if (rest === "/versions/latest") {
        const latest = (emulator.versions.get(id) ?? []).at(-1);
        void route.fulfill(latest === undefined ? { status: 404, json: { error: "No version" } } : { json: { data: latest } });
        return;
      }
      if (rest === "/versions" && method === "POST") {
        const payload = request.postDataJSON() as StaffProposalVersion["payload"];
        const saved = { ...version(id, current.currentVersion + 1, payload), createdAt: NOW.toISOString() };
        emulator.versions.set(id, [...(emulator.versions.get(id) ?? []), saved]);
        emulator.proposals.set(id, {
          ...current, currentVersion: saved.version, updatedAt: NOW.toISOString(),
          latestTotalMinor: payload.quote?.totalMinor ?? null, latestCurrency: payload.quote === null ? null : "GBP",
        });
        void route.fulfill({ status: 201, json: { data: saved } });
        return;
      }
      if (rest === "/share-token" && method === "POST") {
        const sends = current.status === "draft" || current.status === "changes_requested";
        const next: DeskProposal = sends ? {
          ...current, status: "sent", sentVersion: current.currentVersion, sentAt: NOW.toISOString(), lastSentAt: NOW.toISOString(), updatedAt: NOW.toISOString(),
        } : current;
        emulator.proposals.set(id, next);
        emulator.links.push(id);
        if (sends) {
          emulator.history.set(id, [...(emulator.history.get(id) ?? []), {
            id: `00000000-0000-4000-8000-00000000d${String(emulator.links.length).padStart(3, "0")}`, proposalId: id,
            fromStatus: current.status, toStatus: "sent", changedBy: STAFF_ID, note: "Client share link generated", createdAt: NOW.toISOString(),
          }]);
        }
        void route.fulfill({ status: 201, json: { data: { token: TOKEN, shareUrl: `/proposal-share/${TOKEN}`, tokenPrefix: TOKEN.slice(0, 8), proposal: next } } });
        return;
      }
      if (rest === "/transition" && method === "POST") {
        // As the route: an answer recorded for the client only against the
        // version their link shows.
        const body = request.postDataJSON() as { status: string; note: string | null; version?: number };
        emulator.moves.push({ id, body });
        if (body.version !== undefined && body.version !== current.sentVersion) {
          void route.fulfill({ status: 409, json: { error: "Another version has been sent since", code: "PROPOSAL_VERSION_CHANGED" } });
          return;
        }
        const next: DeskProposal = { ...current, status: body.status, updatedAt: NOW.toISOString() };
        emulator.proposals.set(id, next);
        if (emulator.losesAnswers) void route.abort("connectionreset");
        else void route.fulfill({ json: { data: next } });
        return;
      }
      if (rest === "/acceptance" && method === "POST") {
        // As the route: the same press again is answered as the first was,
        // and an acceptance never falls on a version sent since.
        const body = request.postDataJSON() as { version: number; clientRecordId: string | null; acceptedBy: string; how: string; acceptedOn: string; note: string | null };
        const before = emulator.acceptances.at(-1);
        emulator.acceptances.push({ id, body });
        const again = before?.id === id && JSON.stringify(before.body) === JSON.stringify(body);
        if (current.status !== "sent" && !again) {
          void route.fulfill({ status: 409, json: { error: "The proposal has changed", code: "PROPOSAL_STATUS_CHANGED" } });
          return;
        }
        if (!again && body.version !== current.sentVersion) {
          void route.fulfill({ status: 409, json: { error: "Another version has been sent since", code: "PROPOSAL_VERSION_CHANGED" } });
          return;
        }
        const next: DeskProposal = { ...current, status: "accepted", updatedAt: NOW.toISOString() };
        emulator.proposals.set(id, next);
        if (!again) {
          emulator.history.set(id, [...(emulator.history.get(id) ?? []), {
            id: "00000000-0000-4000-8000-00000000dacc", proposalId: id, fromStatus: "sent", toStatus: "accepted", changedBy: STAFF_ID, changedByName: "Catherine Tait", note: body.note,
            createdAt: NOW.toISOString(), acceptedHow: body.how, acceptedOn: body.acceptedOn,
          }]);
        }
        if (emulator.losesAnswers) {
          emulator.losesAnswers = false;
          void route.abort("connectionreset");
        } else void route.fulfill({ json: { data: next } });
        return;
      }
      if (rest === "/message-draft" && method === "POST") {
        // As the route: only while the proposal is in hand, with a provider,
        // and with something to draw on; the draft is written from the
        // proposal, not the request, and says what it drew on.
        emulator.aiAsks.push({ id, body: request.postDataJSON() as unknown });
        if (current.status !== "draft" && current.status !== "changes_requested") {
          void route.fulfill({ status: 422, json: { error: "Proposal is not editable in its current status", code: "NOT_EDITABLE" } });
          return;
        }
        if (emulator.ai === null) {
          void route.fulfill({ status: 503, json: { error: "AI drafting is not available.", code: "AI_ASSISTANT_DISABLED" } });
          return;
        }
        const facts = world.events?.[id]?.facts ?? { eventDate: current.eventDate, guestCount: current.guestCount, occasion: current.eventType };
        const event = Object.values(facts).some((fact) => fact !== null);
        if (!event) {
          void route.fulfill({ status: 422, json: { error: "Nothing to draft from", code: "NOTHING_TO_DRAFT_FROM" } });
          return;
        }
        const answer = emulator.ai.shift() ?? 502;
        if (typeof answer === "number") {
          void route.fulfill({ status: answer, json: answer === 503
            ? { error: "AI drafting is not available.", code: "AI_ASSISTANT_DISABLED" }
            : { error: "The AI draft could not be written.", code: "AI_DRAFT_GENERATION_FAILED" } });
          return;
        }
        void route.fulfill({ json: { data: {
          draft: {
            schemaVersion: "ai_assistant.v0", useCase: "proposal_draft", title: "Proposal draft", body: answer, blockedUnsafeClaims: [],
            safeLanguageApplied: false, humanReviewRequired: true, provenance: "ai_generated", evidenceStatus: "unverified",
            sendState: "draft_only", generatedAt: NOW.toISOString(), digest: "d".repeat(64),
          },
          drewOn: { event, enquiry: false, clientWords: false },
        } } });
        return;
      }
      // The accepted one has its contract; the client's email is held. A
      // signature given away from their link is kept beside it.
      if (rest === "/contract" && method === "GET") {
        void route.fulfill({ json: { data: contractView(current) } });
        return;
      }
      if (rest === "/agreement" && method === "GET") {
        void route.fulfill({ json: { data: { ...agreementView(current), contract: contractView(current) } } });
        return;
      }
      if (rest === "/contract/signature" && method === "POST") {
        const { documentHash: _shown, ...body } = RecordSignatureSchema.parse(request.postDataJSON());
        emulator.signatureKeys.push(request.headers()["idempotency-key"] ?? "none");
        const made: RecordedSignature = {
          id: `00000000-0000-4000-8000-0000000b${String(emulator.signatures.length + 1).padStart(4, "0")}`, ...body, noteRemoved: false,
          recordedBy: "Catherine Tait", recordedAt: NOW.toISOString(), takenBack: null,
        };
        emulator.signatures = [made, ...emulator.signatures];
        void route.fulfill({ status: 201, json: { data: { signature: made, view: agreementView(current) } } });
        return;
      }
      const signatureBack = /^\/contract\/signature\/([0-9a-f-]{36})\/withdrawal$/u.exec(rest);
      if (signatureBack !== null && method === "POST") {
        const { reason, note } = WithdrawSignatureSchema.parse(request.postDataJSON());
        emulator.signatures = emulator.signatures.map((one) => one.id !== signatureBack[1] ? one
          : { ...one, takenBack: { reason, note, noteRemoved: false, by: "Catherine Tait", at: NOW.toISOString() } });
        void route.fulfill({ status: 201, json: { data: { signature: emulator.signatures.find((one) => one.id === signatureBack[1]), view: agreementView(current) } } });
        return;
      }
      // Deposits as the routes keep them: one in force, figured from the
      // accepted version's total (a half penny rounding up), withdrawn while unpaid.
      if (rest === "/deposit" && method === "GET") {
        void route.fulfill({ json: { data: { availability: "test", requests: depositsOf(id) } } });
        return;
      }
      if (rest === "/payments" && method === "GET") {
        const payments = emulator.payments.get(id) ?? [];
        void route.fulfill({ json: { data: {
          today: NOW.toISOString().slice(0, 10), open: current.status === "accepted", acceptedTotalMinor: current.latestTotalMinor ?? 0, currency: "GBP",
          ...paymentTotals(movementsOf(id, null)), payments,
        } } });
        return;
      }
      if (rest === "/payments" && method === "POST") {
        const { confirmed: _yes, ...body } = RecordPaymentSchema.parse(request.postDataJSON());
        emulator.paymentKeys.push(request.headers()["idempotency-key"] ?? "none");
        const payments = emulator.payments.get(id) ?? [];
        const made: RecordedPayment = {
          id: `00000000-0000-4000-8000-0000000a${String(payments.length + 1).padStart(4, "0")}`, ...body, currency: "GBP", wordsRemoved: false,
          recordedBy: "Catherine Tait", recordedAt: NOW.toISOString(), takenBack: null,
        };
        emulator.payments.set(id, [made, ...payments]);
        void route.fulfill({ status: 201, json: { data: { payment: made, cardPage: "none" } } });
        return;
      }
      const takenBack = /^\/payments\/([0-9a-f-]{36})\/reversal$/u.exec(rest);
      if (takenBack !== null && method === "POST") {
        const { reason, note } = ReversePaymentSchema.parse(request.postDataJSON());
        const payments = (emulator.payments.get(id) ?? []).map((one) => one.id !== takenBack[1] ? one
          : { ...one, takenBack: { reason, note, wordsRemoved: false, by: "Catherine Tait", at: NOW.toISOString() } });
        emulator.payments.set(id, payments);
        void route.fulfill({ status: 201, json: { data: { payment: payments.find((one) => one.id === takenBack[1]), cardPage: "none" } } });
        return;
      }
      if (rest === "/deposit" && method === "POST") {
        const body = request.postDataJSON() as { basis: "amount" | "percent"; amountMinor?: number; percentBasisPoints?: number };
        const total = current.latestTotalMinor ?? 0;
        const amountMinor = body.basis === "percent" ? Math.floor((total * (body.percentBasisPoints ?? 0) + 5_000) / 10_000) : body.amountMinor ?? 0;
        const made: DepositRequestView = {
          id: `00000000-0000-4000-8000-0000000d${String((emulator.deposits.get(id) ?? []).length + 1).padStart(4, "0")}`,
          state: "requested", basis: body.basis, percentBasisPoints: body.percentBasisPoints ?? null, amountMinor, currency: "GBP",
          quoteTotalMinor: total, proposalVersion: current.sentVersion ?? 1, createdAt: NOW.toISOString(), cancelledAt: null, payments: [],
        };
        emulator.deposits.set(id, [made, ...(emulator.deposits.get(id) ?? [])]);
        void route.fulfill({ status: 201, json: { data: made } });
        return;
      }
      const withdrawn = /^\/deposit\/([0-9a-f-]{36})\/cancel$/u.exec(rest);
      if (withdrawn !== null && method === "POST") {
        const requests = (emulator.deposits.get(id) ?? []).map((one) => one.id === withdrawn[1] ? { ...one, state: "cancelled" as const, cancelledAt: NOW.toISOString() } : one);
        emulator.deposits.set(id, requests);
        void route.fulfill({ json: { data: requests.find((one) => one.id === withdrawn[1]) } });
        return;
      }
      if (rest === "/history") {
        void route.fulfill({ json: { data: [...(emulator.history.get(id) ?? [])].reverse() } });
        return;
      }
      if (rest === "/comments") {
        void route.fulfill({ json: { data: [] } });
        return;
      }
      if (rest === "/event" && method === "GET") {
        const event: ProposalEvent = world.events?.[id] ?? {
          facts: { eventDate: current.eventDate, guestCount: current.guestCount, occasion: current.eventType, roomName: null, roomSlug: null },
          spaceId: null,
        };
        void route.fulfill({ json: { data: event } });
        return;
      }
    }
    if (path === `/venues/${VENUE_ID}/spaces`) {
      void route.fulfill({ json: { data: world.rooms ?? [] } });
    } else if (path === `/venues/${VENUE_ID}/pricing`) {
      void route.fulfill({ json: { data: emulator.prices } });
    } else if (path === `/venues/${VENUE_ID}` || path === "/venues") {
      void route.fulfill({ json: { data: path === "/venues" ? [VENUE] : VENUE } });
    } else if (path === "/notifications/unread-count") {
      void route.fulfill({ json: { data: { unread: 0 } } });
    } else if (path.startsWith("/notifications")) {
      void route.fulfill({ json: { data: [] } });
    } else {
      void route.fulfill({ status: 404, json: { error: `Not emulated: ${path}` } });
    }
  });
  return emulator;
}

function proposalRow(page: Page, title: string) {
  return page.locator(`button[data-proposal-id][aria-label^="${title},"]`);
}

function groups(page: Page): Promise<string[]> {
  return page.locator(".enq-group").evaluateAll((headings) => headings.map((heading) => heading.firstChild?.textContent ?? ""));
}

// The proposal's line that leads to "The client's own page", at the three widths. Every name is made up.
const OUT = process.env.LAB_OUT ?? "test-results";
test.use({ locale: "en-GB" });
for (const width of [320, 390, 1280]) {
  test(`the proposal's line at ${String(width)}`, async ({ page }) => {
    await openDesk(page, width, width < 500 ? 844 : 900, { accepted: true });
    await page.goto(`/dashboard?view=proposals&proposal=${GALA}`);
    const line = page.locator(".pr-client-page");
    await expect(line).toBeVisible({ timeout: 30_000 });
    await page.evaluate(() => document.fonts.ready.then(() => undefined));
    await line.scrollIntoViewIfNeeded();
    await page.evaluate(() => { const at = document.querySelector(".pr-client-page"); at?.scrollIntoView({ block: "center", behavior: "instant" }); });
    await page.waitForTimeout(700);
    await page.screenshot({ path: `${OUT}/50-proposal-line-${String(width)}.png` });
    await line.getByRole("link").focus();
    await page.screenshot({ path: `${OUT}/50-proposal-line-focus-${String(width)}.png` });
    expect.soft(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1);
    expect.soft(await line.getByRole("link").evaluate((one) => Math.round(one.getBoundingClientRect().height))).toBeGreaterThanOrEqual(width < 500 ? 44 : 24);
    await expect(line.getByRole("link")).toHaveAttribute("href", /#client-page$/u);
  });
}
