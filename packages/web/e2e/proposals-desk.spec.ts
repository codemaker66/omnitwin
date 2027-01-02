import { expect, test, type Page } from "@playwright/test";
import {
  RecordPaymentSchema, RecordSignatureSchema, ReversePaymentSchema, WithdrawSignatureSchema, agreementStands, depositDue, depositStandsAt, paymentTotals, quoteMoney,
  type DepositRequestView, type DeskAgreement, type DeskDeposit, type PaymentMovement, type ProposalAgreement, type ProposalEvent, type ProposalTemplate,
  type CreateQuote, type ProposalBillTo, type RecordedPayment, type RecordedSignature, type StaffContractVersion, type StaffContractView, type VenueVat,
} from "@omnitwin/types";
import type { DeskProposal, ProposalHistoryEntry, StaffProposalVersion } from "../src/api/proposals.js";
import { WHOLE, answerOf, invoiceOf, quoteOf } from "../src/test/invoices.js";
import {
  collectAccessibilityAudit,
  expectAccessibilityAuditClean,
  watchPageProblems,
} from "./support/accessibility-audit.js";

// ---------------------------------------------------------------------------
// E2E: the Proposals desk (roadmap X1).
//
// The proposals API is emulated in memory as the real routes behave: the
// ledger is ordered as GET /proposals/desk orders it (what the client sent
// back, drafts, with the client, accepted, closed; newest change first in
// each) with every status counted over the whole list; a quote's totals are
// worked out from its lines in whole pence, with the VAT that a save says of
// them once the venue has said how its prices stand; a new version takes the
// next number; and making a link sends a draft or a proposal the client asked to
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
  /** How the venue's prices stand with VAT; null while nobody has said. */
  vat: VenueVat | null;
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
  /** Where a row's money stands, said outright: what is due of agreed payments the API works out itself. */
  readonly standing: Map<string, DeskDeposit>;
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
        clientName: "Ada Client", eventDate: "2026-12-05", guestCount: 180, eventType: "gala", sentAt: "2026-10-01T10:00:00.000Z",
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
    vat: null,
    templates: new Map((world.templates ?? []).map((template) => [template.id, template])),
    removedTemplates: new Set(),
    ai: world.ai === undefined ? null : [...world.ai],
    aiAsks: [],
    deposits: new Map(),
    payments: new Map(),
    paymentKeys: [],
    standing: new Map(),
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
    const said = emulator.standing.get(row.id);
    if (said !== undefined) return said;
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
    if (path === `/venues/${VENUE_ID}/payment-plan`) {
      void route.fulfill({ json: { data: { parts: null, revision: 0, updatedAt: null, updatedBy: null } } });
      return;
    }
    if (path === `/venues/${VENUE_ID}/billing-details`) {
      void route.fulfill({ json: { data: {
        legalName: null, billingAddress: null, companyNumber: null, billContact: null, vat: emulator.vat, revision: 0, updatedAt: null, updatedBy: null,
      } } });
      return;
    }
    if (path === "/quotes" && method === "POST") {
      const body = request.postDataJSON() as Pick<CreateQuote, "lineItems" | "vat">;
      // Exact, as the API's money engine: whole pence times whole quantities.
      const money = quoteMoney(body.vat?.basis ?? "not_registered", body.lineItems.map((line) => ({
        lineTotalMinor: line.quantity * line.unitAmountMinor, treatment: line.vatTreatment ?? "outside",
      })), "2026-10-06");
      const lineItems = body.lineItems.map((line, index) => ({
        id: `00000000-0000-4000-8000-0000000e${String(index).padStart(4, "0")}`, quoteId: "00000000-0000-4000-8000-00000000e999",
        pricingRuleId: null, description: line.description, quantity: line.quantity, unitAmountMinor: line.unitAmountMinor,
        lineTotalMinor: line.quantity * line.unitAmountMinor, sortOrder: index,
        vatTreatment: line.vatTreatment ?? null, vatRateBp: money.lineVat?.[index]?.rateBasisPoints ?? null, vatMinor: money.lineVat?.[index]?.vatMinor ?? null,
      }));
      emulator.quotes.push({ lines: lineItems.length, totalMinor: money.totalMinor });
      void route.fulfill({ status: 201, json: { data: {
        id: "00000000-0000-4000-8000-00000000e999", venueId: VENUE_ID, opportunityId: null, proposalId: null, enquiryId: null, spaceId: null,
        name: "Quote", status: "draft", currency: "GBP", subtotalMinor: money.subtotalMinor, totalMinor: money.totalMinor,
        vatBasis: body.vat?.basis ?? null, vatMinor: body.vat === undefined ? null : money.vatMinor, validUntil: null, supersededByQuoteId: null,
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
      // Nobody has said yet whom to invoice.
      if (rest === "/bill-to" && method === "GET") {
        const accepted = current.status === "accepted";
        const nobodyYet: ProposalBillTo = {
          name: null, address: null, reference: null, revision: 0, givenBy: null, updatedAt: null, acceptedName: null, asks: accepted, updatedBy: null, clearedAt: null, known: null, mayChange: accepted,
        };
        void route.fulfill({ json: { data: nobodyYet } });
        return;
      }
      if (rest === "/payments" && method === "GET") {
        const payments = emulator.payments.get(id) ?? [];
        void route.fulfill({ json: { data: {
          today: NOW.toISOString().slice(0, 10), open: current.status === "accepted", acceptedTotalMinor: current.latestTotalMinor ?? 0, currency: "GBP",
          ...paymentTotals(movementsOf(id, null)), payments,
          ...(current.status === "accepted" ? { invoices: [{ part: 1, name: null, amountMinor: current.latestTotalMinor ?? 0 }] } : {}),
        } } });
        return;
      }
      // No payments are agreed, so the one invoice asks for its day; then it is worked out as the API does it. Nothing of it is kept.
      if (rest === "/invoices" && method === "GET") {
        const quote = quoteOf("included", [["Everything for the evening", 1, current.latestTotalMinor ?? 0]]);
        void route.fulfill({ json: { data: answerOf(invoiceOf(WHOLE, {
          today: NOW.toISOString().slice(0, 10), accepted: { version: 1, title: current.title, quote, schedule: undefined, recordedOn: "2026-10-03" }, event: { day: "2026-12-05", goingAhead: true },
          dueOn: new URL(request.url()).searchParams.get("dueOn"),
        })) } });
        return;
      }
      if (rest === "/payments" && method === "POST") {
        const { confirmed: _yes, returnOf: named, ...body } = RecordPaymentSchema.parse(request.postDataJSON());
        emulator.paymentKeys.push(request.headers()["idempotency-key"] ?? "none");
        const payments = emulator.payments.get(id) ?? [];
        // Of money given back, the payment that it was, said whole as the API says it.
        const was = payments.find((one) => one.id === named?.id);
        const made: RecordedPayment = {
          id: `00000000-0000-4000-8000-0000000a${String(payments.length + 1).padStart(4, "0")}`, ...body, currency: "GBP", wordsRemoved: false,
          recordedBy: "Catherine Tait", recordedAt: NOW.toISOString(), takenBack: null,
          ...(named === undefined || was === undefined ? {} : { returnOf: { ...named, amountMinor: was.amountMinor, method: was.method, paidOn: was.paidOn } }),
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
      void route.fulfill({ json: { data: emulator.prices, vat: emulator.vat } });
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

test.describe("Proposals desk", () => {
  test("a booker answers the client who asked for changes: the next version starts from the last and is sent after asking", async ({ page }) => {
    const emulator = await openDesk(page);
    await page.goto("/dashboard?view=proposals");
    await expect(page.getByRole("main")).toHaveAccessibleName("Proposals");
    await expect(page.getByTestId("proposals-summary"))
      .toHaveText("1 client asked for changes, and 1 draft is yours to finish. 1 proposal is with a client.");
    await expect.poll(() => groups(page)).toEqual(["Waiting on you", "Drafts", "With the client"]);

    // The first row is the tab stop; Enter opens it.
    const crawford = proposalRow(page, "Crawford wedding proposal");
    await expect(crawford).toHaveAttribute("tabindex", "0");
    await crawford.focus();
    await page.keyboard.press("Enter");
    const panel = page.getByRole("region", { name: "Crawford wedding proposal" });
    await expect(panel.getByRole("heading", { level: 2, name: "Crawford wedding proposal" })).toBeFocused();
    await expect(page).toHaveURL(new RegExp(`[?&]proposal=${CRAWFORD}`, "u"));
    await expect(panel.getByText("The client asked for changes.")).toBeVisible();
    await expect(panel.getByText("Could the dinner be a little less per head?")).toBeVisible();

    // Version 2 starts from version 1: nothing is typed again.
    const composer = panel.getByTestId("composer");
    await expect(composer.getByTestId("composer-message")).toHaveValue("Planning-grade proposal for your wedding on 5 June.");
    await expect(composer.getByTestId("quote-price-1")).toHaveValue("87.50");
    await composer.getByTestId("quote-price-1").fill("82.50");
    await expect(composer.getByTestId("composer-start")).toHaveText("Starts from version 1. Changed: the quote from £18,400 to £17,600.");
    await composer.getByRole("button", { name: "Save version 2" }).click();
    await expect.poll(() => emulator.quotes).toEqual([{ lines: 2, totalMinor: 1_760_000 }]);
    await expect(composer.getByTestId("composer-start")).toHaveText("Starts from version 2. Nothing is changed from it yet.");
    await expect(panel.getByTestId("latest-quote-total")).toHaveText("£17,600.00");

    // Sending asks first, in place, and names who it goes to.
    await panel.getByRole("button", { name: "Send to the client…" }).click();
    await expect(panel.getByText("Send version 2 to Elaine Crawford?")).toBeVisible();
    expect(emulator.links).toEqual([]);
    await panel.getByRole("button", { name: "Make the link" }).click();
    await expect(panel.getByTestId("share-link")).toHaveText(new RegExp(`/proposal-share/${TOKEN}$`, "u"));
    await expect(panel.getByText("With the client", { exact: true }).first()).toBeVisible();
    await expect.poll(() => groups(page)).toEqual(["Drafts", "With the client"]);

    // They ring to accept it: recorded from the keyboard for the version they
    // were sent, with who said so, how and when. The answer is lost on its way
    // back, and the desk asks whose acceptance stands rather than call it a
    // failure or claim another's.
    emulator.losesAnswers = true;
    await panel.getByRole("button", { name: "Record their answer…" }).focus();
    await page.keyboard.press("Enter");
    const answer = panel.getByRole("group", { name: "What did Elaine Crawford say to version 2?" });
    await expect(answer.getByText("What did Elaine Crawford say to version 2?")).toBeFocused();
    await expect(answer.getByRole("button", { name: "Record it" })).toBeDisabled();
    await page.keyboard.press("Tab");
    await page.keyboard.press("Space");
    await expect(answer.getByRole("radio", { name: "They accept it" })).toBeChecked();
    await expect(answer.getByTestId("answer-consequence")).toContainText("Version 2 is marked accepted, and their link says that the venue recorded it, with this name, way and day.");
    await page.keyboard.press("Tab");
    await expect(answer.getByRole("textbox", { name: "Who accepted it" })).toBeFocused();
    await expect(answer.getByRole("textbox", { name: "Who accepted it" })).toHaveValue("Elaine Crawford");
    await page.keyboard.press("Tab");
    await page.keyboard.press("Space");
    await expect(answer.getByRole("radio", { name: "By phone" })).toBeChecked();
    await expect(answer.getByLabel("The day they accepted")).toHaveValue("2026-10-06");
    await answer.getByRole("textbox", { name: "Note for the team, if one helps" }).focus();
    await page.keyboard.type("Rang on Tuesday morning.");
    await page.keyboard.press("Tab");
    await expect(answer.getByRole("button", { name: "Record that Elaine Crawford accepted version 2 by phone on 6 October" })).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(panel.getByText("Accepted", { exact: true }).first()).toBeVisible();
    await expect(panel.getByRole("heading", { level: 2, name: "Crawford wedding proposal" })).toBeFocused();
    await expect(panel.getByRole("alert")).toHaveCount(0);
    const written = { id: CRAWFORD, body: { version: 2, clientRecordId: null, acceptedBy: "Elaine Crawford", how: "phone", acceptedOn: "2026-10-06", note: "Rang on Tuesday morning." } };
    expect(emulator.acceptances).toEqual([written, written]);
    expect(emulator.moves).toEqual([]);
    await expect(panel.getByText("Accepted by phone on 6 October 2026, recorded by Catherine Tait.")).toBeVisible();
    await expect.poll(() => groups(page)).toEqual(["Drafts", "With the client", "Accepted"]);
  });

  test("the open proposal survives a reload through its address, and the desk reads cleanly with it open", async ({ page }) => {
    await openDesk(page);
    await page.emulateMedia({ reducedMotion: "reduce" });
    const problems = watchPageProblems(page);
    await page.goto(`/dashboard?view=proposals&proposal=${MERCHANTS}`);
    const panel = page.getByRole("region", { name: "Merchants' dinner proposal" });
    await expect(panel.getByRole("heading", { level: 2, name: "Merchants' dinner proposal" })).toBeVisible();
    await page.reload();
    await expect(panel.getByRole("heading", { level: 2, name: "Merchants' dinner proposal" })).toBeVisible();
    await expect(proposalRow(page, "Merchants' dinner proposal")).toHaveAttribute("aria-current", "true");
    // With the client already: a new link is offered, and why none shows.
    await expect(panel.getByRole("button", { name: "Issue a new link…" })).toBeVisible();
    await expect(panel.getByTestId("share-link-unavailable")).toBeVisible();

    const result = await collectAccessibilityAudit(page, {
      name: "proposals desk with a proposal open", path: "/dashboard?view=proposals", problems, maxFocusSteps: 16,
    });
    expectAccessibilityAuditClean(result);
  });

  test("on an accepted proposal the booker asks for a deposit from the accepted quote, sees it waiting, and withdraws it (Plan 19 L5)", async ({ page }) => {
    // Then it comes in by bank transfer: from the list of those with none on
    // record, choosing the row opens the form filled in, and one more press
    // writes it down. A record that was wrong is taken back, and stays. The
    // contract they signed on paper is written down in the same two presses.
    const emulator = await openDesk(page, 1440, 900, { accepted: true });
    await page.emulateMedia({ reducedMotion: "reduce" });
    const problems = watchPageProblems(page);
    await page.goto(`/dashboard?view=proposals&proposal=${GALA}`);
    const panel = page.getByRole("region", { name: "Autumn gala proposal" });
    const deposit = panel.getByTestId("deposit-panel");
    await expect(deposit.getByRole("heading", { level: 3, name: "Deposit" })).toBeVisible();
    await expect(deposit.getByTestId("deposit-test-mode")).toContainText("Stripe test mode: no real money moves.");

    await deposit.getByLabel("Percentage", { exact: true }).fill("25");
    await expect(deposit.getByText("Comes to £625.00 of the £2,500.00 accepted in version 1.")).toBeVisible();
    await deposit.getByRole("button", { name: "Ask for £625.00" }).click();
    await expect(deposit.getByTestId("deposit-asked")).toHaveText("£625.00, 25% of version 1's £2,500.00");
    await expect(deposit.getByTestId("deposit-state")).toHaveText("Waiting for the client. They have not opened the payment page.");
    expect(emulator.deposits.get(GALA)?.[0]).toMatchObject({ basis: "percent", percentBasisPoints: 2_500, amountMinor: 62_500 });

    const result = await collectAccessibilityAudit(page, {
      name: "proposals desk with a deposit asked for", path: `/dashboard?view=proposals&proposal=${GALA}`, problems, maxFocusSteps: 16,
    });
    expectAccessibilityAuditClean(result);

    // The deposit came by bank transfer. Nothing is typed.
    await page.getByRole("button", { name: "Deposit not on record, 1" }).click();
    await expect(page).toHaveURL(/deposit=to_come/u);
    await expect(proposalRow(page, "Crawford wedding proposal")).toHaveCount(0);
    await expect(proposalRow(page, "Autumn gala proposal")).toContainText("£625 deposit due");
    await proposalRow(page, "Autumn gala proposal").click();
    const payments = panel.getByTestId("recorded-payments");
    const record = payments.getByRole("button", { name: "Record £625.00 received" });
    await expect(record).toBeVisible();
    await record.click();
    await expect(payments.getByTestId("payment-said")).toHaveText("£625.00 received is on record.");
    await expect(deposit.getByTestId("deposit-state")).toHaveText("Paid: £625.00 received by bank transfer on Tue 6 Oct 2026.");
    await expect(deposit.getByRole("button", { name: "Withdraw the request" })).toHaveCount(0);
    await expect(page.getByRole("heading", { name: "No deposit is missing" })).toBeVisible();
    expect(emulator.payments.get(GALA)).toHaveLength(1);
    expect(emulator.paymentKeys[0]).toMatch(/^[0-9a-f-]{36}$/u);

    // It was written on the wrong booking: taken back, it counts for nothing and still shows.
    await payments.getByRole("button", { name: /^Take this record back:/u }).click();
    await payments.getByRole("radio", { name: "It belongs to another booking" }).check();
    await payments.getByRole("button", { name: "Take the record back" }).click();
    await expect(deposit.getByTestId("deposit-state")).toHaveText("Waiting for the client. They have not opened the payment page.");
    await expect(payments.getByRole("listitem")).toContainText("£625.00 received");

    // What the whole of it comes to on an invoice, read from the keyboard: no payments are agreed, so it asks for one day.
    const invoices = panel.getByTestId("invoices");
    await expect(invoices.getByRole("heading", { level: 4, name: "Whom to invoice" })).toBeVisible();
    await invoices.getByRole("button", { name: "See the paper: The whole booking" }).press("Enter");
    await expect(invoices.getByRole("heading", { level: 4, name: "The whole booking: the invoice, worked out" })).toBeFocused();
    await expect(invoices.getByTestId("invoice-refused")).toHaveText("No payments were agreed in version 1. Say by when this is to be paid.");
    await invoices.getByLabel("To be paid by").fill("2026-10-20");
    const paper = invoices.getByTestId("invoice-paper");
    await expect(paper).toContainText("Not issued.");
    await expect(paper).toContainText("To pay £2,500.00, by 20 October 2026");
    const paperAudit = await collectAccessibilityAudit(page, {
      name: "proposals desk with an invoice worked out", path: `/dashboard?view=proposals&proposal=${GALA}`, problems, maxFocusSteps: 16,
    });
    expectAccessibilityAuditClean(paperAudit);
    await invoices.getByRole("button", { name: "Close: The whole booking" }).last().press("Enter");
    await expect(invoices.getByRole("button", { name: "See the paper: The whole booking" })).toBeFocused();
    await expect(paper).toHaveCount(0);

    await deposit.getByRole("button", { name: "Withdraw the request" }).click();
    await expect(deposit.getByLabel("Percentage", { exact: true })).toBeVisible();
    await expect(deposit.getByText("Earlier requests (1)")).toBeVisible();

    // A colleague asks for it anew while a payment is being typed, and the read that says so is slow: the form ticks
    // nothing for somebody who was never shown the deposit, and asks what the money was for before it sends anything.
    const withdrawn = emulator.deposits.get(GALA) ?? [];
    const again = withdrawn.slice(0, 1).map((one) => ({ ...one, id: "00000000-0000-4000-8000-0000000d0009", cancelledAt: null }));
    let answer = (): void => undefined;
    const slow = new Promise<void>((done) => { answer = done; });
    await page.route(`${API}/proposals/${GALA}/deposit`, async (route) => { await slow; await route.fallback(); });
    await payments.getByRole("button", { name: "Record a payment" }).click();
    await payments.getByTestId("payment-amount").fill("625");
    emulator.deposits.set(GALA, [...again, ...withdrawn]);
    answer();
    const forDeposit = payments.getByRole("radio", { name: "The deposit of £625.00" });
    await expect(forDeposit).not.toBeChecked();
    await expect(payments.getByRole("radio", { name: "Something else on this booking" })).not.toBeChecked();
    await record.click();
    await expect(payments.getByRole("alert")).toHaveText("Say what this money was for.");
    await forDeposit.check();
    await record.click();
    await expect(deposit.getByTestId("deposit-state")).toHaveText("Paid: £625.00 received by bank transfer on Tue 6 Oct 2026.");

    // The signed contract came in the post: from those not signed, the row opens the form with nothing left to type.
    await page.getByRole("button", { name: "Agreement not signed, 1" }).click();
    await expect(page).toHaveURL(/agreement=unsigned/u);
    await expect(page).not.toHaveURL(/deposit=/u);
    await expect(proposalRow(page, "Crawford wedding proposal")).toHaveCount(0);
    await expect(proposalRow(page, "Autumn gala proposal")).toContainText("agreement waiting for the client");
    await proposalRow(page, "Autumn gala proposal").click();
    const signatures = panel.getByTestId("recorded-signatures");
    await expect(signatures.getByTestId("signature-consequence")).toBeVisible();
    const formAudit = await collectAccessibilityAudit(page, {
      name: "proposals desk with a signature being recorded", path: `/dashboard?view=proposals&proposal=${GALA}&agreement=unsigned`, problems, maxFocusSteps: 16,
    });
    expectAccessibilityAuditClean(formAudit);
    await signatures.getByRole("button", { name: "Record it as signed on paper on 6 October by Ada Client" }).click();
    await expect(signatures.getByTestId("signature-said")).toHaveText("It is on record.");
    await expect(panel.getByTestId("contract-signature")).toHaveText("Signed on paper on 6 October by Ada Client, recorded by the venue.");
    await expect(page.getByRole("heading", { name: "No agreement is waiting to be signed" })).toBeVisible();
    expect(emulator.signatures).toHaveLength(1);
    expect(emulator.signatureKeys[0]).toMatch(/^[0-9a-f-]{36}$/u);

    // It was somebody else's: taken back, it stays in the list and the contract waits again.
    await signatures.getByRole("button", { name: /^Take this signature back:/u }).click();
    await signatures.getByRole("radio", { name: "It belongs to another agreement" }).check();
    await signatures.getByRole("button", { name: "Take the signature back" }).click();
    await expect(signatures.getByRole("listitem")).toContainText("Taken back by Catherine Tait");
    await expect(proposalRow(page, "Autumn gala proposal")).toContainText("agreement waiting for the client");

    // On a phone the same form fits the width, and its button is a full touch target.
    await page.setViewportSize({ width: 390, height: 844 });
    await signatures.getByRole("button", { name: "Record a signature" }).click();
    const record390 = signatures.getByRole("button", { name: "Record it as signed on paper on 6 October by Ada Client" });
    await expect(record390).toBeVisible();
    expect((await record390.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);

    // More of what they agreed has come due since. The row says all of it, by itself and with the proposal open beside
    // the list (from 1180 px): no word of it is cut at any width, while the facts above it may be.
    emulator.standing.set(GALA, {
      state: "requested", amountMinor: 322_245, heldMinor: 100_050, currency: "GBP", toCome: true,
      first: { name: "Deposit", amountMinor: 322_245, on: "acceptance", days: null, dueOn: "2026-03-03", dayKept: true, heldMinor: 100_050, state: "due", today: "2026-10-06" },
      dueSince: { minor: 788_980, day: "2026-04-06", sinceMinor: 466_735, today: "2026-10-06" },
    });
    const money = "£1,000.50 of £3,222.45 deposit received, £2,221.95 due since 3 March · £7,889.80 due, £4,667.35 of it since 6 April";
    const row = proposalRow(page, "Autumn gala proposal");
    for (const [width, height, open] of [[1440, 900, true], [1280, 800, true], [1440, 900, false], [1024, 768, false], [390, 844, false], [320, 640, false]] as const) {
      await page.setViewportSize({ width, height });
      if (width === 1440) await page.goto(`/dashboard?view=proposals${open ? `&proposal=${GALA}` : ""}`);
      await expect(row).toContainText(money);
      await expect(row).toHaveAccessibleName(/, 180 guests, £2,500, agreement waiting for the client, £1,000\.50 of £3,222\.45 deposit received, £2,221\.95 due since 3 March, £7,889\.80 due, £4,667\.35 of it since 6 April, /u);
      const at = `at ${String(width)} px, ${open ? "beside the proposal" : "by itself"}`;
      const cut = await row.locator("span", { hasText: "£7,889.80 due" }).last().evaluate((line) => {
        const within = line.closest("button")?.getBoundingClientRect();
        const words = document.createRange();
        words.selectNodeContents(line);
        return {
          over: line.scrollWidth - line.clientWidth,
          outside: [...words.getClientRects()].filter((box) => within === undefined || box.left < within.left || box.right > within.right || box.top < within.top || box.bottom > within.bottom).length,
        };
      });
      expect(cut.over, at).toBeLessThanOrEqual(0);
      expect(cut.outside, at).toBe(0);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), at).toBeLessThanOrEqual(0);
    }
  });

  test("Preview as the client shows the latest version as the client's page draws it, and no client route is called", async ({ page }) => {
    await openDesk(page);
    const clientCalls: string[] = [];
    page.on("request", (request) => {
      if (/\/proposal-share\/|\/public\/proposals\//u.test(request.url())) clientCalls.push(request.url());
    });
    await page.goto("/dashboard?view=proposals");
    await proposalRow(page, "Crawford wedding proposal").click();
    const link = page.getByTestId("preview-link");
    // A tab of its own, so a version being written in the desk is never lost.
    await expect(link).toHaveAttribute("target", "_blank");
    const href = await link.getAttribute("href");
    expect(href).toBe(`/proposal-preview/${CRAWFORD}`);

    await page.goto(href ?? "");
    await expect(page.getByRole("heading", { level: 1, name: "Crawford wedding proposal" })).toBeVisible();
    await expect(page.getByTestId("preview-band")).toContainText("Preview of version 1, as the client sees it.");
    await expect(page.getByTestId("preview-band")).toContainText("This is the version the client's link shows.");
    await expect(page.getByTestId("proposal-facts")).toContainText("Saturday 5 June 2027");
    await expect(page.getByTestId("proposal-total")).toContainText("£18,400.00");
    await expect(page.getByTestId("preview-decision").getByRole("button")).toHaveCount(0);
    await expect(page).toHaveTitle("Preview — Crawford wedding proposal — Trades Hall Glasgow — version 1");
    expect(clientCalls).toEqual([]);
  });

  test("the proposal says which layout goes out, across the panel, on a desk and on a phone", async ({ page }) => {
    const emulator = await openDesk(page);
    const crawford = emulator.proposals.get(CRAWFORD);
    if (crawford === undefined) throw new Error("Missing the Crawford fixture");
    const theirs = "00000000-0000-4000-8000-00000000c0f1";
    emulator.proposals.set(CRAWFORD, {
      ...crawford, configurationId: theirs, layoutRoomName: "Grand Hall", layoutFromEnquiry: true,
      enquiryLayoutId: theirs, enquiryLayoutRoomName: "Grand Hall",
    });
    // Version 1 was saved carrying their layout.
    const [saved] = emulator.versions.get(CRAWFORD) ?? [];
    if (saved === undefined) throw new Error("Missing the Crawford version");
    emulator.versions.set(CRAWFORD, [{ ...saved, payload: { ...saved.payload, configurationId: theirs } }]);
    await page.goto(`/dashboard?view=proposals&proposal=${CRAWFORD}`);
    const panel = page.getByRole("region", { name: "Crawford wedding proposal" });
    const layout = panel.getByTestId("proposal-layout");
    await expect(layout).toHaveText("Their own, Grand Hall");
    await expect(panel.getByTestId("composer-layout"))
      .toHaveText("Their layout is taken as it stands when you save. Once the version is saved, Preview as the client shows it as they will see it.");
    // It reads across the panel, under the other facts, not squeezed into a column.
    const [fact, facts] = await layout.evaluate((dd) => [
      dd.parentElement?.getBoundingClientRect().width ?? 0, dd.closest("dl")?.getBoundingClientRect().width ?? 1,
    ]);
    expect(fact / facts).toBeGreaterThan(0.9);
    await page.screenshot({ path: test.info().outputPath("proposal-layout-desk.png") });

    // Staff may leave their layout out of the versions saved from now, and
    // include it again (A10), from the keyboard, where focus stays; the facts, the
    // composer and a line on the version Send shares say which goes out.
    const choice = panel.getByTestId("layout-choice");
    await expect(choice).toHaveText("Leave their layout out");
    await expect(panel.getByTestId("layout-saved")).toHaveCount(0);
    await choice.focus();
    await page.keyboard.press("Enter");
    await expect(layout).toHaveText("None");
    await expect(choice).toHaveText("Include their Grand Hall layout");
    await expect(choice).toBeFocused();
    await expect(panel.getByTestId("composer-layout")).toHaveCount(0);
    await expect(panel.getByTestId("layout-saved"))
      .toHaveText("Version 1, the one Send shares, still shows their layout. Save version 2 to send it without.");
    await expect(panel.getByRole("status").filter({ hasText: "Their Grand Hall layout is left out of the versions you save from now." }))
      .toHaveCount(1);
    expect(emulator.proposals.get(CRAWFORD)?.configurationId).toBeNull();
    await page.screenshot({ path: test.info().outputPath("proposal-layout-left-out.png") });
    await page.keyboard.press("Enter");
    await expect(layout).toHaveText("Their own, Grand Hall");
    await expect(choice).toHaveText("Leave their layout out");
    await expect(choice).toBeFocused();
    await expect(panel.getByTestId("layout-saved")).toHaveCount(0);
    expect(emulator.proposals.get(CRAWFORD)?.configurationId).toBe(theirs);

    await page.setViewportSize({ width: 390, height: 844 });
    // The desk becomes one column when the page hears the new width, a moment
    // after it is set: measure once the proposal has replaced the ledger.
    await expect(panel.getByRole("button", { name: "Back to proposals" })).toBeVisible();
    await expect(layout).toBeVisible();
    await expect(choice).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
    await page.screenshot({ path: test.info().outputPath("proposal-layout-phone.png"), fullPage: true });
  });

  test("a price from the venue's list becomes a quote line priced for the event, from the keyboard, on a desk and on a phone", async ({ page }) => {
    const room = (id: string, name: string, slug: string): Record<string, unknown> => ({
      id, venueId: VENUE_ID, name, slug, widthM: "30", lengthM: "15", heightM: "10", floorPlanOutline: [],
    });
    const price = (id: string, spaceId: string | null, name: string, type: string, amount: string): Record<string, unknown> => ({
      id, venueId: VENUE_ID, spaceId, name, type, amount, currency: "GBP", minHours: null, minGuests: null, tiers: null,
      dayOfWeekModifiers: null, seasonalModifiers: null, isActive: true, validFrom: null, validTo: null,
    });
    const GRAND_HALL = "00000000-0000-4000-8000-00000000c001";
    const SALOON = "00000000-0000-4000-8000-00000000c002";
    const emulator = await openDesk(page, 1440, 900, {
      rooms: [room(GRAND_HALL, "Grand Hall", "grand-hall"), room(SALOON, "Saloon", "saloon")],
      prices: [
        price("00000000-0000-4000-8000-00000000b001", GRAND_HALL, "Grand Hall — Evening Event (19:00–00:30)", "flat_rate", "2400.00"),
        price("00000000-0000-4000-8000-00000000b002", SALOON, "Saloon — Evening Event (19:00–00:30)", "flat_rate", "900.00"),
        price("00000000-0000-4000-8000-00000000b003", null, "Exclusive Use of Full Venue", "flat_rate", "2500.00"),
        price("00000000-0000-4000-8000-00000000b004", null, "Drinks reception", "per_head", "12.50"),
      ],
    });
    await page.emulateMedia({ reducedMotion: "reduce" });
    const problems = watchPageProblems(page);
    await page.goto(`/dashboard?view=proposals&proposal=${CRAWFORD}`);
    const panel = page.getByRole("region", { name: "Crawford wedding proposal" });
    const composer = panel.getByTestId("composer");
    await expect(composer.getByTestId("quote-price-1")).toHaveValue("87.50");

    // The list opens from the keyboard: the event's room first, then any room's.
    const toggle = composer.getByRole("button", { name: "Add from price list" });
    await toggle.focus();
    await page.keyboard.press("Enter");
    await expect(toggle).toHaveAttribute("aria-expanded", "true");
    const list = composer.getByRole("region", { name: "Price list" });
    await expect(list.locator(".pr-prices__heading")).toHaveText(["Grand Hall", "Venue-wide"]);
    await expect(list.getByRole("button", { name: /^Saloon/u })).toHaveCount(0);

    // Each pick is a line, said, and the list stays for the next.
    const evening = list.getByRole("button", { name: /^Grand Hall — Evening Event/u });
    await evening.focus();
    await page.keyboard.press("Enter");
    await expect(composer.getByTestId("quote-desc-2")).toHaveValue("Grand Hall — Evening Event (19:00–00:30)");
    await expect(composer.getByTestId("quote-qty-2")).toHaveValue("1");
    await expect(composer.getByTestId("quote-price-2")).toHaveValue("2400");
    await expect(list.getByRole("status").filter({ hasText: "Added" })).toHaveText("Added Grand Hall — Evening Event (19:00–00:30) at £2,400 as line 3.");
    await expect(evening).toBeFocused();
    const drinks = list.getByRole("button", { name: /^Drinks reception/u });
    await expect(drinks).toContainText("£12.50 a head");
    await drinks.focus();
    await page.keyboard.press("Enter");
    // A price a head is for the event's 160 guests; nothing is typed again.
    await expect(composer.getByTestId("quote-qty-3")).toHaveValue("160");
    await expect(composer.getByTestId("quote-price-3")).toHaveValue("12.50");
    await expect(list.getByRole("status").filter({ hasText: "Added" })).toHaveText("Added Drinks reception at £12.50 a head for 160 guests as line 4.");

    // Other rooms' prices wait behind their own button.
    const others = list.getByRole("button", { name: "Other rooms' prices" });
    await others.click();
    await expect(others).toHaveAttribute("aria-expanded", "true");
    await expect(list.locator(".pr-prices__heading")).toHaveText(["Grand Hall", "Venue-wide", "Saloon"]);

    // Read cleanly with the list open: contrast, names, focus and motion.
    const result = await collectAccessibilityAudit(page, {
      name: "proposals desk with the price list open", path: `/dashboard?view=proposals&proposal=${CRAWFORD}`, problems, maxFocusSteps: 16,
    });
    expectAccessibilityAuditClean(result);

    // Escape closes the list and nothing else; focus goes back to its button.
    await list.getByRole("button", { name: /^Exclusive Use of Full Venue/u }).focus();
    await page.keyboard.press("Escape");
    await expect(list).toHaveCount(0);
    await expect(toggle).toBeFocused();
    await expect(panel.getByRole("heading", { level: 2, name: "Crawford wedding proposal" })).toBeVisible();
    // And from its button, opened again (read afresh) and closed at once.
    await page.keyboard.press("Enter");
    await expect(list.getByRole("button", { name: /^Grand Hall — Evening Event/u })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(list).toHaveCount(0);
    await expect(toggle).toBeFocused();
    await expect(panel.getByRole("heading", { level: 2, name: "Crawford wedding proposal" })).toBeVisible();

    await expect(composer.getByTestId("composer-start")).toHaveText("Starts from version 1. Changed: the quote from £18,400 to £22,800.");
    await composer.getByRole("button", { name: "Save version 2" }).click();
    await expect.poll(() => emulator.quotes).toEqual([{ lines: 4, totalMinor: 2_280_000 }]);
    // Saved and read again: the form that saved makes way for the next, and a list opened in it goes with it.
    await expect(composer.getByTestId("composer-start")).toHaveText("Starts from version 2. Nothing is changed from it yet.");

    // On a phone each price sits under its name, and nothing scrolls sideways.
    for (const width of [390, 320]) {
      await page.setViewportSize({ width, height: 844 });
      if (await list.count() === 0) await toggle.click();
      const first = list.getByRole("button", { name: /^Grand Hall — Evening Event/u });
      await expect(first).toBeVisible();
      const name = await first.locator(".pr-price__name").boundingBox();
      const figure = await first.locator(".pr-price__figure").boundingBox();
      if (name === null || figure === null) throw new Error("expected the price's name and figure on screen");
      expect(figure.y, `at ${String(width)} px`).toBeGreaterThanOrEqual(name.y + name.height - 1);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), `at ${String(width)} px`)
        .toBeLessThanOrEqual(0);
    }

    // The venue has since said that it is registered for VAT, and that its
    // prices are before it: the list, each line and the total say so, and the
    // prices of version 2, which said nothing of VAT, are asked after.
    emulator.vat = { basis: "added", number: "GB123456789", usualTreatment: "standard", wholeBookingOccasions: [] };
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`/dashboard?view=proposals&proposal=${CRAWFORD}`);
    await expect(composer.getByTestId("quote-total")).toHaveText("Comes to £27,360.00: £22,800.00 and £4,560.00 VAT.");
    await expect(composer.getByTestId("composer-start")).toContainText(
      "This version changes the quote from £22,800.00 to £27,360.00: VAT is stated for the first time. If a price already has VAT in it, write it without.");
    await toggle.click();
    await expect(list.getByText("Prices are before VAT, 20% unless a price says otherwise.")).toBeVisible();
    await list.getByRole("button", { name: "Done" }).click();
    const stands = composer.getByTestId("quote-vat-0");
    await expect(stands).toHaveText("20% VAT");
    await stands.focus();
    await page.keyboard.press("Enter");
    const answers = composer.getByRole("group", { name: "How line 1 stands with VAT" });
    await answers.getByRole("button", { name: "Exempt from VAT" }).focus();
    await page.keyboard.press("Enter");
    await expect(answers).toHaveCount(0);
    await expect(stands).toBeFocused();
    await expect(composer.getByTestId("quote-total")).toHaveText("Comes to £26,480.00: £22,800.00 and £3,680.00 VAT.");
    // In its longest word it stands under the line's fields, inside the line
    // and in one piece, on a phone and in the panel beside the list.
    for (const width of [1440, 1280, 390, 320]) {
      await page.setViewportSize({ width, height: 900 });
      await expect(stands).toHaveText("Exempt from VAT");
      await expect(async () => {
        const [word, line, remove] = await Promise.all([
          stands.boundingBox(), composer.locator(".pr-line").first().boundingBox(), composer.getByRole("button", { name: "Remove quote line 1" }).boundingBox(),
        ]);
        if (word === null || line === null || remove === null) throw new Error("expected the line and its buttons on screen");
        expect(word.y, `at ${String(width)} px`).toBeGreaterThanOrEqual(remove.y + remove.height - 1);
        expect(word.x, `at ${String(width)} px`).toBeGreaterThanOrEqual(line.x - 1);
        expect(word.x + word.width, `at ${String(width)} px`).toBeLessThanOrEqual(line.x + line.width + 1);
        expect(word.height, `at ${String(width)} px`).toBeLessThanOrEqual(remove.height + 1);
      }).toPass({ timeout: 5_000 });
      expect(await stands.evaluate((button) => button.scrollWidth - button.clientWidth), `at ${String(width)} px`).toBeLessThanOrEqual(0);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), `at ${String(width)} px`)
        .toBeLessThanOrEqual(0);
    }

    // When that total is to be paid, from the keyboard: two presses and four
    // fields, and the rows, fields and buttons in the order they are read.
    await page.setViewportSize({ width: 1440, height: 900 });
    const payments = composer.getByRole("group", { name: "Payments" });
    await payments.getByRole("button", { name: "Say when payments are due" }).focus();
    await page.keyboard.press("Enter");
    await expect(payments.getByLabel("Deposit, how much")).toBeFocused();
    await page.keyboard.type("25");
    await expect(payments.getByTestId("pays-0-comes")).toHaveText("£6,620.00");
    await payments.getByRole("button", { name: "Add a payment" }).focus();
    await page.keyboard.press("Enter");
    await expect(payments.getByLabel("Second payment, how much")).toBeFocused();
    await page.keyboard.type("50");
    const walked: (string | null)[] = [];
    for (const typed of ["", "", "60", "", "", "14", "", ""]) {
      await page.keyboard.press("Tab");
      walked.push(await page.evaluate(() => document.activeElement?.getAttribute("aria-label") ?? document.activeElement?.textContent ?? null));
      if (typed !== "") await page.keyboard.type(typed);
    }
    expect(walked).toEqual([
      "Second payment, percent or pounds", "Second payment, when", "Second payment, how many days before the event", "Remove second payment",
      "Balance, when", "Balance, how many days before the event", "Add a payment", "Leave payments out",
    ]);
    await expect(payments.getByTestId("pays-1-comes")).toHaveText("£13,240.00 by 6 April 2027");
    await expect(payments.getByTestId("pays-2-comes")).toHaveText("£6,620.00 by 22 May 2027");
    // Every field and button is as high as a finger, in one piece and inside the panel, and nothing scrolls sideways.
    for (const width of [1440, 1280, 390, 320]) {
      await page.setViewportSize({ width, height: 844 });
      await expect(async () => {
        const block = await payments.boundingBox();
        if (block === null) throw new Error("expected the payments on screen");
        for (const control of await payments.locator("input, select, button").all()) {
          const [box, cut] = [await control.boundingBox(), await control.evaluate((one) => one.scrollWidth - one.clientWidth)];
          if (box === null) throw new Error("expected every field on screen");
          expect(Math.round(box.height), `at ${String(width)} px`).toBeGreaterThanOrEqual(44);
          expect(box.x, `at ${String(width)} px`).toBeGreaterThanOrEqual(block.x - 1);
          expect(box.x + box.width, `at ${String(width)} px`).toBeLessThanOrEqual(block.x + block.width + 1);
          expect(cut, `at ${String(width)} px`).toBeLessThanOrEqual(0);
        }
        expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), `at ${String(width)} px`).toBeLessThanOrEqual(0);
      }).toPass({ timeout: 5_000 });
    }
    await composer.getByRole("button", { name: "Save version 3" }).click();
    await expect.poll(() => emulator.quotes.at(-1)).toEqual({ lines: 4, totalMinor: 2_648_000 });
    await expect(composer.getByTestId("composer-start")).toHaveText("Starts from version 3. Nothing is changed from it yet.");
    expect(emulator.versions.get(CRAWFORD)?.at(-1)?.payload.schedule?.parts.map(({ amountMinor, dueOn }) => [amountMinor, dueOn]))
      .toEqual([[662_000, null], [1_324_000, "2027-04-06"], [662_000, "2027-05-22"]]);
  });

  test("a proposal kept as a template starts the next, priced from the list as it stands, from the keyboard, on a desk and on a phone", async ({ page }) => {
    const GRAND_HALL = "00000000-0000-4000-8000-00000000c001";
    const HALL = "00000000-0000-4000-8000-00000000b001";
    const DINNER = "00000000-0000-4000-8000-00000000b002";
    const BAR = "00000000-0000-4000-8000-00000000b003";
    const price = (id: string, spaceId: string | null, name: string, type: string, amount: string, extra: Record<string, unknown> = {}): Record<string, unknown> => ({
      id, venueId: VENUE_ID, spaceId, name, type, amount, currency: "GBP", minHours: null, minGuests: null, tiers: null,
      dayOfWeekModifiers: null, seasonalModifiers: null, isActive: true, validFrom: null, validTo: null, ...extra,
    });
    const inGrandHall = (eventDate: string, guestCount: number): ProposalEvent => ({
      facts: { eventDate, guestCount, occasion: "wedding", roomName: "Grand Hall", roomSlug: "grand-hall" }, spaceId: GRAND_HALL,
    });
    const emulator = await openDesk(page, 1440, 900, {
      rooms: [{ id: GRAND_HALL, venueId: VENUE_ID, name: "Grand Hall", slug: "grand-hall", widthM: "30", lengthM: "15", heightM: "10", floorPlanOutline: [] }],
      prices: [
        price(HALL, GRAND_HALL, "Grand Hall — Evening Event", "flat_rate", "2400.00"),
        price(DINNER, null, "Dinner", "per_head", "65.00"),
        price(BAR, null, "Late bar", "per_hour", "180.00", { minHours: 3 }),
      ],
      events: { [CRAWFORD]: inGrandHall("2027-06-05", 160), [ROBERTSON]: inGrandHall("2027-07-10", 120) },
    });
    await page.emulateMedia({ reducedMotion: "reduce" });
    const problems = watchPageProblems(page);
    await page.goto(`/dashboard?view=proposals&proposal=${CRAWFORD}`);
    const composer = page.getByRole("region", { name: "Crawford wedding proposal" }).getByTestId("composer");
    await expect(composer.getByTestId("quote-price-1")).toHaveValue("87.50");

    // Crawford's quote, from the price list and one typed line.
    await composer.getByRole("button", { name: "Remove quote line 2" }).click();
    await composer.getByRole("button", { name: "Remove quote line 1" }).click();
    await composer.getByRole("button", { name: "Add from price list" }).click();
    const prices = composer.getByRole("region", { name: "Price list" });
    await prices.getByRole("button", { name: /^Grand Hall — Evening Event/u }).click();
    await prices.getByRole("button", { name: /^Dinner/u }).click();
    await prices.getByRole("button", { name: /^Late bar/u }).click();
    await composer.getByTestId("quote-qty-2").fill("4");
    await prices.getByRole("button", { name: "Done" }).click();
    await composer.getByTestId("add-quote-line").click();
    await composer.getByTestId("quote-desc-3").fill("Piper");
    await composer.getByTestId("quote-price-3").fill("250");
    await composer.getByTestId("composer-message").fill("Thank you for thinking of the Grand Hall.");

    // Kept as a template, from the keyboard: named for the event's room and occasion.
    const keep = composer.getByRole("button", { name: "Save as template" });
    await keep.focus();
    await page.keyboard.press("Enter");
    const form = composer.getByTestId("template-save");
    await expect(form.getByLabel("Name")).toHaveValue("Grand Hall wedding");
    await expect(form.getByLabel("Room")).toHaveValue(GRAND_HALL);
    await expect(form.getByLabel("Occasion")).toHaveValue("wedding");
    await expect(form.getByTestId("template-kept")).toContainText(
      "From the price list, priced each time it is used: Grand Hall — Evening Event; Dinner, for the event's guests; Late bar, 4 hours.");
    await expect(form.getByTestId("template-kept")).toContainText("Typed, with the price entered each time: Piper.");
    await page.screenshot({ path: test.info().outputPath("template-save-desk.png") });
    await form.getByRole("button", { name: "Save template" }).focus();
    await page.keyboard.press("Enter");
    await expect(composer.getByTestId("template-save-said")).toHaveText("Saved the template Grand Hall wedding.");
    await expect(keep).toBeFocused();
    expect([...emulator.templates.values()].map((template) => template.lines.map((line) => line.kind))).toEqual([
      ["price_list", "price_list", "price_list", "typed"],
    ]);

    // The list changes: the hall costs more and the late bar is withdrawn.
    emulator.prices = [price(HALL, GRAND_HALL, "Grand Hall — Evening Event", "flat_rate", "2600.00"), price(DINNER, null, "Dinner", "per_head", "65.00")];

    // The spring gala's first version starts from it.
    await page.goto(`/dashboard?view=proposals&proposal=${ROBERTSON}`);
    const gala = page.getByRole("region", { name: "Spring gala proposal" }).getByTestId("composer");
    const start = gala.getByRole("button", { name: "Start from a template" });
    await start.focus();
    await page.keyboard.press("Enter");
    const templates = gala.getByRole("region", { name: "Templates" });
    await expect(templates.locator(".pr-prices__heading")).toHaveText(["For this event"]);
    await expect(templates.locator(".pr-template").first()).toContainText("Grand Hall · Wedding");
    const audit = await collectAccessibilityAudit(page, {
      name: "proposals desk with the templates open", path: `/dashboard?view=proposals&proposal=${ROBERTSON}`, problems, maxFocusSteps: 16,
    });
    expectAccessibilityAuditClean(audit);
    await templates.getByRole("button", { name: "Use Grand Hall wedding" }).focus();
    await page.keyboard.press("Enter");

    // Priced as the list stands, for this event's 120 guests; what could not be used is said.
    await expect(gala.getByTestId("composer-message")).toHaveValue("Thank you for thinking of the Grand Hall.");
    await expect(gala.getByTestId("quote-desc-0")).toHaveValue("Grand Hall — Evening Event");
    await expect(gala.getByTestId("quote-price-0")).toHaveValue("2600");
    await expect(gala.getByTestId("quote-qty-1")).toHaveValue("120");
    await expect(gala.getByTestId("quote-desc-2")).toHaveValue("Piper");
    const said = gala.getByTestId("template-said");
    await expect(said).toContainText("Started from Grand Hall wedding: the message and 3 of its 4 lines.");
    await expect(said).toContainText("No longer on the price list: Late bar.");
    await expect(said).toContainText("Enter the price for Piper (line 3).");
    await expect(gala.getByTestId("quote-price-2")).toBeFocused();
    await page.screenshot({ path: test.info().outputPath("template-started-desk.png") });
    await page.keyboard.type("250");
    await gala.getByRole("button", { name: "Save version 1" }).click();
    await expect.poll(() => emulator.quotes).toEqual([{ lines: 3, totalMinor: 1_065_000 }]);

    // On a phone the templates fit, and nothing scrolls sideways.
    await page.goto(`/dashboard?view=proposals&proposal=${ROBERTSON}`);
    for (const width of [390, 320]) {
      await page.setViewportSize({ width, height: 844 });
      const again = page.getByRole("region", { name: "Spring gala proposal" }).getByTestId("composer");
      const toggle = again.getByRole("button", { name: "Start from a template" });
      if (await toggle.getAttribute("aria-expanded") !== "true") await toggle.click();
      await expect(again.getByRole("button", { name: "Use Grand Hall wedding" })).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), `at ${String(width)} px`)
        .toBeLessThanOrEqual(0);
      await page.screenshot({ path: test.info().outputPath(`templates-phone-${String(width)}.png`), fullPage: true });
    }
  });

  test("a template over words already written adds only what is new or keeps them to copy, and a removed one comes back with Undo", async ({ page }) => {
    const GRAND_HALL = "00000000-0000-4000-8000-00000000c001";
    const DINNER = "00000000-0000-4000-8000-00000000b002";
    const WEDDING = "00000000-0000-4000-8000-0000000f0001";
    const emulator = await openDesk(page, 1440, 900, {
      rooms: [{ id: GRAND_HALL, venueId: VENUE_ID, name: "Grand Hall", slug: "grand-hall", widthM: "30", lengthM: "15", heightM: "10", floorPlanOutline: [] }],
      prices: [{
        id: DINNER, venueId: VENUE_ID, spaceId: null, name: "Dinner", type: "per_head", amount: "65.00", currency: "GBP", minHours: null,
        minGuests: null, tiers: null, dayOfWeekModifiers: null, seasonalModifiers: null, isActive: true, validFrom: null, validTo: null,
      }],
      templates: [{
        id: WEDDING, venueId: VENUE_ID, spaceId: GRAND_HALL, roomName: "Grand Hall", roomListed: true, occasion: "wedding", name: "Grand Hall wedding",
        message: "Thank you for thinking of the Grand Hall.",
        lines: [{ kind: "price_list", pricingRuleId: DINNER, name: "Dinner", ruleType: "per_head", quantity: null }, { kind: "typed", description: "Piper", quantity: 1 }],
        readable: true, createdAt: "2026-10-01T09:00:00.000Z", updatedAt: "2026-10-01T09:00:00.000Z", updatedByName: "Anna Reid",
      }],
      events: { [CRAWFORD]: { facts: { eventDate: "2027-06-05", guestCount: 160, occasion: "wedding", roomName: "Grand Hall", roomSlug: "grand-hall" }, spaceId: GRAND_HALL } },
    });
    await page.emulateMedia({ reducedMotion: "reduce" });
    const problems = watchPageProblems(page);
    await page.goto(`/dashboard?view=proposals&proposal=${CRAWFORD}`);
    const panel = page.getByRole("region", { name: "Crawford wedding proposal" });
    const composer = panel.getByTestId("composer");
    await expect(composer.getByTestId("quote-price-1")).toHaveValue("87.50");
    const start = composer.getByRole("button", { name: "Start from a template" });
    const templates = composer.getByRole("region", { name: "Templates" });

    // Over the words carried from version 1, it asks first. Escape takes back
    // the question, then closes the list, and focus returns to its button.
    await start.click();
    await expect(templates.getByTestId(`template-${WEDDING}`)).toContainText("Saved by Anna Reid");
    // From the keyboard, focus goes to the question, so it is heard.
    await templates.getByRole("button", { name: "Use Grand Hall wedding" }).focus();
    await page.keyboard.press("Enter");
    const choice = templates.getByTestId("template-choice");
    await expect(choice.getByTestId("template-question")).toBeFocused();
    await expect(choice.getByRole("button", { name: "Replace them" })).toBeVisible();
    await expect(choice.getByRole("button", { name: "Add its lines" })).toBeVisible();
    const audit = await collectAccessibilityAudit(page, {
      name: "proposals desk asking before a template replaces words", path: `/dashboard?view=proposals&proposal=${CRAWFORD}`, problems, maxFocusSteps: 16,
    });
    expectAccessibilityAuditClean(audit);
    await choice.scrollIntoViewIfNeeded();
    await page.screenshot({ path: test.info().outputPath("template-choice-desk.png") });
    await choice.getByRole("button", { name: "Replace them" }).focus();
    await page.keyboard.press("Escape");
    await expect(choice).toHaveCount(0);
    await expect(templates).toBeVisible();
    await templates.getByRole("button", { name: "Use Grand Hall wedding" }).focus();
    await page.keyboard.press("Escape");
    await expect(templates).toHaveCount(0);
    await expect(start).toBeFocused();

    // Adding its lines keeps the message and every line there, and skips the dinner already quoted.
    await start.click();
    await templates.getByRole("button", { name: "Use Grand Hall wedding" }).click();
    await templates.getByRole("button", { name: "Add its lines" }).click();
    await expect(composer.getByTestId("quote-desc-2")).toHaveValue("Piper");
    await expect(composer.getByTestId("quote-price-1")).toHaveValue("87.50");
    await expect(composer.getByTestId("template-said")).toContainText("Added 1 of Grand Hall wedding's 2 lines.");
    await expect(composer.getByTestId("template-said")).toContainText("Already in the quote, so not added again: Dinner.");
    await expect(composer.getByTestId("quote-price-2")).toBeFocused();

    // Replacing them keeps what was written to copy, beside a composer the template starts.
    await start.click();
    await templates.getByRole("button", { name: "Use Grand Hall wedding" }).click();
    await templates.getByRole("button", { name: "Replace them" }).click();
    const fresh = panel.getByTestId("composer");
    await expect(fresh.getByTestId("composer-message")).toHaveValue("Thank you for thinking of the Grand Hall.");
    await expect(fresh.getByTestId("quote-desc-0")).toHaveValue("Dinner");
    await expect(fresh.getByTestId("quote-price-0")).toHaveValue("65");
    await expect(fresh.getByTestId("quote-qty-0")).toHaveValue("160");
    await expect(fresh.getByTestId("quote-desc-1")).toHaveValue("Piper");
    const kept = panel.getByTestId("kept-version");
    await expect(kept.getByTestId("kept-version-why")).toHaveText("You started from Grand Hall wedding.");
    await expect(kept).toContainText("Grand Hall hire · 1 × £4400");
    await expect(fresh.getByTestId("quote-price-1")).toBeFocused();
    await page.screenshot({ path: test.info().outputPath("template-replaced-desk.png"), fullPage: true });

    // Removed for everyone at the venue, then back with Undo.
    await fresh.getByRole("button", { name: "Start from a template" }).click();
    const list = fresh.getByRole("region", { name: "Templates" });
    await list.getByRole("button", { name: "Remove Grand Hall wedding" }).click();
    await expect(list.getByTestId("templates-said")).toHaveText("Removed Grand Hall wedding for everyone at the venue.");
    await expect(list.getByTestId("templates-empty")).toBeVisible();
    expect(emulator.removedTemplates.has(WEDDING)).toBe(true);
    await list.getByRole("button", { name: "Undo" }).click();
    await expect(list.getByTestId("templates-said")).toHaveText("Grand Hall wedding is back.");
    await expect(list.getByRole("button", { name: "Use Grand Hall wedding" })).toBeVisible();
    expect(emulator.removedTemplates.has(WEDDING)).toBe(false);

    // On a phone the question fits, and nothing scrolls sideways.
    for (const width of [390, 320]) {
      await page.setViewportSize({ width, height: 844 });
      await list.getByRole("button", { name: "Use Grand Hall wedding" }).click();
      await expect(list.getByTestId("template-choice")).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), `at ${String(width)} px`)
        .toBeLessThanOrEqual(0);
      await page.screenshot({ path: test.info().outputPath(`template-choice-phone-${String(width)}.png`), fullPage: true });
      await list.getByRole("button", { name: "Cancel" }).click();
    }
  });

  test("an AI draft becomes the message only once used and read through, from the keyboard, on a desk and on a phone", async ({ page }) => {
    const WORDS = "Dear Iain, thank you for thinking of Trades Hall for the spring gala. We would be glad to welcome your guests.";
    const emulator = await openDesk(page, 1440, 900, {
      ai: [WORDS, WORDS, WORDS],
      events: { [ROBERTSON]: { facts: { eventDate: "2027-04-17", guestCount: 220, occasion: "gala", roomName: null, roomSlug: null }, spaceId: null } },
    });
    await page.emulateMedia({ reducedMotion: "reduce" });
    const problems = watchPageProblems(page);
    await page.goto(`/dashboard?view=proposals&proposal=${ROBERTSON}`);
    const composer = page.getByRole("region", { name: "Spring gala proposal" }).getByTestId("composer");
    const message = composer.getByTestId("composer-message");

    // Drafted from the keyboard, from the proposal alone, and shown apart from the message.
    const ask = composer.getByRole("button", { name: "Draft the message with AI" });
    await ask.focus();
    await page.keyboard.press("Enter");
    const draft = composer.getByRole("region", { name: "AI draft of the message" });
    await expect(draft.getByRole("textbox", { name: "AI draft of the message" })).toHaveValue(WORDS);
    await expect(draft.locator(".pr-ai__heading")).toBeFocused();
    await expect(draft.getByTestId("ai-draft-from")).toHaveText("Written by AI from the event's details. Not checked.");
    await expect(message).toHaveValue("");
    expect(emulator.aiAsks).toEqual([{ id: ROBERTSON, body: {} }]);
    const audit = await collectAccessibilityAudit(page, {
      name: "proposals desk with an AI draft", path: `/dashboard?view=proposals&proposal=${ROBERTSON}`, problems, maxFocusSteps: 16,
    });
    expectAccessibilityAuditClean(audit);
    await page.screenshot({ path: test.info().outputPath("ai-draft-desk.png") });

    // Used, it is the message, marked until it is read through; Save waits for that.
    await draft.getByRole("button", { name: "Use as the message" }).focus();
    await page.keyboard.press("Enter");
    await expect(message).toHaveValue(WORDS);
    await expect(message).toBeFocused();
    const marker = composer.getByTestId("ai-unread");
    await expect(marker).toContainText("AI wording, not yet read through.");
    const save = composer.getByRole("button", { name: "Save version 1" });
    await save.focus();
    await page.keyboard.press("Enter");
    const read = composer.getByRole("button", { name: "I have read it" });
    await expect(read).toBeFocused();
    await expect(composer.getByTestId("ai-said")).toHaveText("Read the AI wording through first, then press I have read it.");
    expect(emulator.versions.get(ROBERTSON)).toBeUndefined();
    await page.screenshot({ path: test.info().outputPath("ai-draft-unread-desk.png") });
    await page.keyboard.press("Enter");
    await expect(marker).toHaveCount(0);
    await expect(message).toBeFocused();
    await save.focus();
    await page.keyboard.press("Enter");
    await expect.poll(() => emulator.versions.get(ROBERTSON)?.map((saved) => saved.payload.clientMessage)).toEqual([WORDS]);

    // On a phone the draft fits, and nothing scrolls sideways.
    for (const width of [390, 320]) {
      await page.setViewportSize({ width, height: 844 });
      await page.goto(`/dashboard?view=proposals&proposal=${ROBERTSON}`);
      const again = page.getByRole("region", { name: "Spring gala proposal" }).getByTestId("composer");
      await again.getByRole("button", { name: "Draft the message with AI" }).click();
      const block = again.getByRole("region", { name: "AI draft of the message" });
      await expect(block.getByRole("button", { name: "Use as the message" })).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), `at ${String(width)} px`)
        .toBeLessThanOrEqual(0);
      await page.screenshot({ path: test.info().outputPath(`ai-draft-phone-${String(width)}.png`), fullPage: true });
    }
  });

  test("with no AI provider nothing about AI shows; with one, a draft over words written keeps them to copy, and AI that goes away leaves the message", async ({ page }) => {
    const WORDS = "Dear Elaine, thank you for your note. A later finish is possible, and the dinner can be priced again.";
    const OWN = "Dear Elaine, a later finish is possible.";
    const emulator = await openDesk(page);
    await page.emulateMedia({ reducedMotion: "reduce" });
    const path = `/dashboard?view=proposals&proposal=${CRAWFORD}`;
    const region = page.getByRole("region", { name: "Crawford wedding proposal" });
    const composer = region.getByTestId("composer");
    const message = composer.getByTestId("composer-message");

    // No provider: the status is asked once, and nothing about AI is offered.
    let status = page.waitForResponse((response) => new URL(response.url()).pathname === "/ai/status");
    await page.goto(path);
    await status;
    await expect(message).toHaveValue("Planning-grade proposal for your wedding on 5 June.");
    await expect(composer.getByTestId("ai-draft")).toHaveCount(0);
    await expect(region.getByText(/\bAI\b/u)).toHaveCount(0);

    // A provider: a draft that fails says so and is drafted again.
    emulator.ai = [502, WORDS, 503];
    status = page.waitForResponse((response) => new URL(response.url()).pathname === "/ai/status");
    await page.goto(path);
    await status;
    await message.fill(OWN);
    await composer.getByRole("button", { name: "Draft the message with AI" }).click();
    await expect(composer.getByTestId("ai-draft-failed")).toHaveText("The draft could not be written. The message is unchanged.");
    await expect(message).toHaveValue(OWN);
    await expect(composer.getByTestId("ai-draft-retry")).toBeFocused();
    await page.keyboard.press("Enter");
    const draft = composer.getByRole("region", { name: "AI draft of the message" });
    await expect(draft.getByRole("textbox")).toHaveValue(WORDS);

    // Used over words written here, it starts a new composer and keeps them to copy.
    await draft.getByRole("button", { name: "Use as the message" }).click();
    await expect(message).toHaveValue(WORDS);
    const kept = region.getByTestId("kept-version");
    await expect(kept.getByTestId("kept-version-why")).toHaveText("Kept when you used the AI draft.");
    await expect(kept).toContainText(OWN);
    await expect(composer.getByTestId("quote-desc-0")).toHaveValue("Grand Hall hire");
    await expect(composer.getByTestId("ai-unread")).toContainText("AI wording, not yet read through.");
    await page.screenshot({ path: test.info().outputPath("ai-draft-kept-desk.png"), fullPage: true });

    // AI goes away: its control goes with it, and the message stays as it is.
    await composer.getByRole("button", { name: "Draft the message with AI" }).click();
    await expect(composer.getByTestId("ai-draft-gone")).toHaveText("AI drafts are not available now. The message is unchanged.");
    await expect(composer.getByRole("button", { name: "Draft the message with AI" })).toHaveCount(0);
    await expect(message).toHaveValue(WORDS);
    expect(emulator.aiAsks.map((asked) => [asked.id, asked.body])).toEqual([[CRAWFORD, {}], [CRAWFORD, {}], [CRAWFORD, {}]]);
  });

  test("on a phone the proposal replaces the ledger, Back to proposals returns to it, and nothing scrolls sideways", async ({ page }) => {
    await openDesk(page, 390, 844);
    await page.goto("/dashboard?view=proposals");
    // The ledger fits too: "Version 1, changed yesterday" wraps beneath its
    // status rather than running past the edge.
    await expect(proposalRow(page, "Crawford wedding proposal")).toContainText("Version 1, changed yesterday");
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
    // And no row's status line passes its own row, here or at 320 px, where
    // the page's gutter would hide a smaller overrun from the scroll check.
    for (const width of [390, 320]) {
      await page.setViewportSize({ width, height: 844 });
      const past = await page.$$eval(".enq-row", (rows) => Math.max(0, ...rows.map((row) => {
        const bound = row.getBoundingClientRect().right;
        return Math.max(0, ...[...row.querySelectorAll(".enq-row__side, .enq-row__side *")].map((part) => part.getBoundingClientRect().right - bound));
      })));
      expect(past, `at ${String(width)} px`).toBeLessThanOrEqual(0.5);
    }
    await page.setViewportSize({ width: 390, height: 844 });
    await proposalRow(page, "Spring gala proposal").click();
    await expect(page.getByRole("heading", { level: 2, name: "Spring gala proposal" })).toBeFocused();
    await expect(page.getByRole("heading", { level: 1, name: "Proposals" })).toHaveCount(0);
    await expect(page.getByText("Write the first version below, then send it.")).toBeVisible();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(0);
    await page.getByRole("button", { name: "Back to proposals" }).click();
    await expect(proposalRow(page, "Spring gala proposal")).toBeFocused();

    // An answer given by phone is recorded here too, down to the narrowest.
    await proposalRow(page, "Merchants' dinner proposal").click();
    await page.getByRole("button", { name: "Mark it accepted…" }).click();
    await expect(page.getByRole("radio", { name: "They accept it" })).toBeChecked();
    for (const width of [390, 320]) {
      await page.setViewportSize({ width, height: 844 });
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), `at ${String(width)} px`).toBeLessThanOrEqual(0);
    }
    await page.getByRole("button", { name: "Record their answer…" }).click();
    await page.getByRole("radio", { name: "They want changes" }).check();
    await expect(page.getByTestId("answer-consequence")).toContainText("their link shows version 1, on hold");
    for (const width of [390, 320]) {
      await page.setViewportSize({ width, height: 844 });
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), `at ${String(width)} px`).toBeLessThanOrEqual(0);
    }

    // Left before the venue's server has answered, it is said on the next one, whole, under the header.
    let letGo: () => void = () => undefined;
    const held = new Promise<void>((resolve) => { letGo = resolve; });
    await page.route(new RegExp(`/proposals/${MERCHANTS}/transition$`, "u"), async (route) => { await held; await route.abort("connectionreset"); });
    await page.getByTestId("answer-save").click();
    await page.getByRole("button", { name: "Back to proposals" }).click();
    await proposalRow(page, "Spring gala proposal").click();
    await expect(page.getByRole("heading", { level: 2, name: "Spring gala proposal" })).toBeFocused();
    letGo();
    const strip = page.getByTestId("failed-elsewhere");
    await expect(strip).toContainText("the last step on “Merchants' dinner proposal”");
    for (const width of [320, 1440, 390]) {
      await page.setViewportSize({ width, height: 844 });
      await page.evaluate(() => { window.scrollTo(0, document.documentElement.scrollHeight); });
      const header = await page.locator(".dashboard-layout-header").boundingBox();
      await expect.poll(async () => (await strip.boundingBox())?.y ?? 0, { message: `at ${String(width)} px` })
        .toBeGreaterThanOrEqual((header?.y ?? 0) + (header?.height ?? 844));
      await expect(strip).toBeInViewport({ ratio: 1 });
    }
  });
});
