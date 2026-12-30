import { expect, test, type Page } from "@playwright/test";
import {
  RecordPaymentSchema, RecordSignatureSchema, ReversePaymentSchema, WithdrawSignatureSchema, agreementStands, depositDue, depositStandsAt, paymentTotals,
  type DepositRequestView, type DeskAgreement, type DeskDeposit, type PaymentMovement, type ProposalAgreement, type ProposalEvent, type ProposalTemplate,
  type RecordedPayment, type RecordedSignature, type StaffContractVersion, type StaffContractView,
} from "@omnitwin/types";
import type { DeskProposal, ProposalHistoryEntry, StaffProposalVersion } from "../src/api/proposals.js";
import { unreadableText } from "./support/readability.js";

test.use({ deviceScaleFactor: 2, locale: "en-GB", launchOptions: { args: ["--lang=en-GB"] } });

/** The moment as the owner is to see it: a window that holds the whole form, and put back as it was. */
async function show(page: Page, name: string, width: number, at: string | null, tall: number, block: "start" | "center" | "end" | "only" = "start", phone = 844): Promise<void> {
  if (width !== 390 && width !== 1440) return;
  const was = page.viewportSize();
  await page.setViewportSize({ width, height: width < 500 ? phone : tall });
  await page.waitForTimeout(600);
  const file = `${process.env["LAB_OUT"] ?? "test-results"}/${name}-${String(width)}.png`;
  if (at !== null && block === "only") {
    // A picture of a part taller than the window catches the hidden link of the page's head in its middle.
    await page.addStyleTag({ content: ".dashboard-layout-skip:not(:focus) { visibility: hidden !important; }" });
    await page.locator(at).first().screenshot({ path: file, animations: "disabled" });
    if (was !== null) await page.setViewportSize(was);
    return;
  }
  if (at !== null) await page.locator(at).first().evaluate((one, where) => { one.scrollIntoView({ block: where, behavior: "instant" }); }, block === "only" ? "start" : block);
  await page.waitForTimeout(500);
  await page.screenshot({ path: file });
  if (was !== null) await page.setViewportSize(was);
}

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
    venue: { name: "Trades Hall Glasgow", address: "85 Glassford Street" }, client: { name: "Alasdair Gemmell", email: "alasdair@example.test" },
    proposal: { title: "Autumn gala proposal", version: 1, versionHash: "a".repeat(64) },
    event: { eventDate: "2026-12-05", guestCount: 180, occasion: "gala", roomName: null, roomSlug: null }, quote: null,
    terms: "1. A deposit of 25% of the hire fee is due within 14 days.",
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
        clientName: "Isobel Crawford", eventDate: "2027-06-05", guestCount: 160, eventType: "wedding", updatedAt: "2026-10-05T15:00:00.000Z",
        latestTotalMinor: 1_840_000, latestCurrency: "GBP", sentAt: "2026-09-29T10:00:00.000Z", sentVersion: 1,
      })],
      [MERCHANTS, proposal(MERCHANTS, "Merchants' dinner proposal", "sent", {
        clientName: "Iain Robertson", eventDate: "2026-11-20", guestCount: 90, eventType: "dinner", sentAt: "2026-10-02T11:00:00.000Z",
        updatedAt: "2026-10-02T11:00:00.000Z",
      })],
      [ROBERTSON, proposal(ROBERTSON, "Spring gala proposal", "draft", { currentVersion: 0, updatedAt: "2026-10-04T09:00:00.000Z" })],
      ...(world.accepted === true ? [[GALA, proposal(GALA, "Autumn gala proposal", "accepted", {
        clientName: "Alasdair Gemmell", eventDate: "2026-12-05", guestCount: 180, eventType: "gala", sentAt: "2026-10-01T10:00:00.000Z",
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
    acceptedVersion: row.sentVersion, clientEmail: "alasdair@example.test", versions: row.id === GALA ? [GALA_CONTRACT] : [],
  });
  const agreementView = (row: DeskProposal): ProposalAgreement => {
    const agreement = agreementOf(row);
    return {
      today: NOW.toISOString().slice(0, 10), agreement, venueTerms: GALA_CONTRACT.document.terms, recorded: [...emulator.signatures],
      toRecord: agreement?.toSign === true ? { contractVersion: GALA_CONTRACT.version, documentHash: GALA_CONTRACT.documentHash, signerName: "Alasdair Gemmell" } : null,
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
        const body = request.postDataJSON() as { version: number; acceptedBy: string; how: string; acceptedOn: string; note: string | null };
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



// ---- T-NNN, looked at: from here on this lab's own scenes; what stands above is the spec's own stand-in server. ----
const OUT = process.env["LAB_OUT"] ?? "test-results";
// The venue's own language, so a date field reads as it does for the people who use it.
test.use({ locale: "en-GB" });
/** The buttons that wait here with a look of ours. Every other button that cannot be pressed keeps the look it had. */
const OUR_WAITING = ".agreement-terms button, [data-testid='recorded-signatures'] button, [data-testid='contract-panel'] button, [data-testid='answer-form'] button";
/** The faint words, without those of buttons that cannot be pressed and are not ours: Next, with no proposal after the one open, has the
 *  desk's own look for that (.enq-back:disabled), and this change leaves it. Such a button is told from a faint one by its own state. */
async function faintWords(page: Page, part: string, state: string): Promise<string[]> {
  await page.evaluate((ours) => {
    for (const button of document.querySelectorAll<HTMLElement>("button:disabled, button[aria-disabled='true']")) {
      if (!button.matches(ours) && !button.hasAttribute("aria-hidden")) { button.setAttribute("aria-hidden", "true"); button.dataset["passedOver"] = ""; }
    }
  }, OUR_WAITING);
  const faint = await unreadableText(page, part, state);
  await page.evaluate(() => {
    for (const button of document.querySelectorAll<HTMLElement>("[data-passed-over]")) { button.removeAttribute("aria-hidden"); delete button.dataset["passedOver"]; }
  });
  return faint;
}
async function sheets(page: Page, laid: boolean): Promise<void> {
  await page.evaluate((lay) => {
    for (const element of document.querySelectorAll<HTMLElement>("body *")) {
      if (!lay) { if (element.dataset["sheet"] !== undefined) { element.style.backgroundColor = ""; delete element.dataset["sheet"]; } continue; }
      if (element.style.backgroundColor !== "") continue;
      for (const part of ["::before", "::after"]) {
        const drawn = getComputedStyle(element, part), box = element.getBoundingClientRect();
        if (drawn.content === "none" || drawn.position !== "absolute" || /rgba\(0, 0, 0, 0\)|transparent/u.test(drawn.backgroundColor)) continue;
        if (Number.parseFloat(drawn.width) < box.width * 0.9 || Number.parseFloat(drawn.height) < box.height * 0.9 || box.width === 0) continue;
        element.style.backgroundColor = drawn.backgroundColor;
        element.dataset["sheet"] = "";
      }
    }
  }, laid);
}
/** The place as a person has it before them, the whole part it stands in, and what is too faint, too small to press or too wide there. */
async function look(page: Page, name: string, width: number, part: string, at?: string): Promise<void> {
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  if (at !== undefined) await page.locator(at).first().evaluate((element) => { element.scrollIntoView({ block: "center", behavior: "instant" }); });
  await page.evaluate(() => Promise.all(document.getAnimations()
    .filter((one) => one.effect?.getComputedTiming().endTime !== Infinity).map((one) => one.finished.catch(() => undefined))).then(() => undefined));
  await page.screenshot({ path: `${OUT}/${name}-${String(width)}.png` });
  // A part taller than the screen is taken with what lies above the screen, where the link to skip to the workspace waits for the keyboard:
  // nobody sees it there (it is in none of the pictures of the screen itself), so it is left out of the part's.
  await page.locator(part).first().screenshot({ path: `${OUT}/${name}-${String(width)}-part.png`, style: ".dashboard-layout-skip:not(:focus) { visibility: hidden !important; }" });
  await sheets(page, true);
  const faint = await faintWords(page, part, `${name} at ${String(width)}`);
  await sheets(page, false);
  expect.soft(faint, `${name} at ${String(width)}: every word can be read`).toEqual([]);
  if (width < 600) {
    const small = await page.locator(`${part} button:visible, ${part} label:has(input[type=radio]):visible, ${part} input:not([type=radio]):visible, ${part} textarea:visible`).evaluateAll((all) => all
      .map((one) => ({ what: (one.textContent ?? "").trim().slice(0, 40) || one.getAttribute("data-testid"), height: Math.round(one.getBoundingClientRect().height) })).filter((one) => one.height < 44));
    if (small.length > 0) console.log(`SMALL ${name} ${JSON.stringify(small)}`);
  }
  expect.soft(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), `${name} at ${String(width)}: nothing runs off the side`).toBeLessThanOrEqual(1);
}


const SIGNED = "[data-testid='recorded-signatures']", CONTRACT = "[data-testid='contract-panel']", ANSWER = "[data-testid='answer-form']";
const AGREEMENT = `${API}/proposals/${GALA}/agreement`, SIGNATURE = `${API}/proposals/${GALA}/contract/signature`;
const signatures = (page: Page) => page.getByTestId("recorded-signatures");
const PRESS = "Record it as signed on paper on 6 October by Alasdair Gemmell";
const signature = (n: number, extra: Partial<RecordedSignature> = {}): RecordedSignature => ({
  id: `00000000-0000-4000-8000-0000000b${String(n).padStart(4, "0")}`, contractVersion: 1, signerName: "Alasdair Gemmell", how: "paper", signedOn: "2026-10-05",
  note: null, noteRemoved: false, recordedBy: "Catherine Tait", recordedAt: "2026-10-05T14:20:00.000Z", takenBack: null, ...extra,
});

for (const width of [390, 1440]) {
  const height = width < 600 ? 844 : 900;

  test.describe(`the desk at ${String(width)}`, () => {
    test.setTimeout(180_000);

    test("a from the list of those not signed to the signature written down, with nothing typed", async ({ page }) => {
      const emulator = await openDesk(page, width, height, { accepted: true });
      await page.goto("/dashboard?view=proposals&agreement=unsigned");
      await expect(proposalRow(page, "Autumn gala proposal")).toContainText("agreement waiting for the client");
      await look(page, "a-list", width, "main");
      await proposalRow(page, "Autumn gala proposal").click();
      await expect(signatures(page).getByRole("button", { name: PRESS })).toBeVisible();
      await expect(signatures(page).getByRole("heading", { name: "Record a signature on version 1" })).toBeFocused();
      await page.screenshot({ path: `${OUT}/a-opened-${String(width)}.png` });
      await look(page, "a-form", width, SIGNED, "[data-testid='signature-form']");
await show(page, "signature-form", width, "[data-testid='signature-form']", 1000, "start", 1180);
      await signatures(page).getByRole("button", { name: PRESS }).click();
      await expect(page.getByTestId("signature-said")).toHaveText("It is on record.");
      await expect(page.getByTestId("contract-signature")).toHaveText("Signed on paper on 6 October by Alasdair Gemmell, recorded by the venue.");
      await look(page, "a-recorded", width, SIGNED, SIGNED);
      await look(page, "a-contract-signed", width, CONTRACT, CONTRACT);
      expect(emulator.signatures).toHaveLength(1);
    });

    test("b no answer, then a colleague's press in the same moment, then sent again and on record", async ({ page }) => {
      const emulator = await openDesk(page, width, height, { accepted: true });
      let press = 0;
      const keys = new Set<string>();
      await page.route(SIGNATURE, (route) => {
        press += 1;
        keys.add(route.request().headers()["idempotency-key"] ?? "none");
        if (press === 1) void route.abort("connectionreset");
        else if (press === 2) void route.fulfill({ status: 409, json: { error: "Someone else changed this at the same moment. Please try again.", code: "RETRY" } });
        else void route.fallback();
      });
      await page.goto(`/dashboard?view=proposals&proposal=${GALA}`);
      await page.getByTestId("record-signature").click();
      await page.getByTestId("signature-confirm").click();
      await expect(page.getByTestId("signature-unheard")).toBeVisible();
      await look(page, "b-no-answer", width, SIGNED, "[data-testid='signature-unheard']");
      await page.getByTestId("signature-again").click();
      await expect(page.getByTestId("signature-unheard")).toContainText("Just now: Someone else changed this at the same moment.");
      await look(page, "b-no-answer-still", width, SIGNED, "[data-testid='signature-unheard']");
      await page.getByTestId("signature-again").click();
      await expect(page.getByTestId("signature-said")).toContainText("It is on record");
      expect(keys.size).toBe(1);
      expect(emulator.signatures).toHaveLength(1);
    });

    test("c a missing name is said in its field, a refusal at the foot, and a press on its way holds the form", async ({ page }) => {
      await openDesk(page, width, height, { accepted: true });
      let press = 0;
      await page.route(SIGNATURE, (route) => {
        press += 1;
        // The second one is never answered.
        if (press === 1) void route.fulfill({ status: 422, json: { error: "That day is still to come. Nothing was recorded.", code: "SIGNED_ON_AHEAD", details: { today: "2026-10-05" } } });
      });
      await page.goto(`/dashboard?view=proposals&proposal=${GALA}`);
      await page.getByTestId("record-signature").click();
      const name = page.getByTestId("signature-name");
      await name.fill(" ");
      await page.getByTestId("signature-confirm").click();
      await expect(name).toBeFocused();
      await look(page, "c-name", width, SIGNED, "[data-testid='signature-name']");
      await name.fill("Alexandrina Featherstonehaugh-Colquhoun of the Incorporation of Bonnetmakers and Dyers");
      await signatures(page).getByRole("radio", { name: "By phone" }).check();
      await page.getByTestId("signature-note").fill("Rang at noon to say yes to the version of 3 October; the signed copy follows by post.");
      await look(page, "c-long-name", width, SIGNED, "[data-testid='signature-confirm']");
      await page.getByTestId("signature-confirm").click();
      await expect(page.getByTestId("signature-refused")).toBeVisible();
      await look(page, "c-refused", width, SIGNED, "[data-testid='signature-refused']");
      await page.getByTestId("signature-confirm").click();
      await expect(page.getByTestId("signature-confirm")).toHaveText("Recording…");
      await look(page, "c-on-its-way", width, SIGNED, "[data-testid='signature-confirm']");
    });

    test("d a record taken back, only with a reason, and every kind of line", async ({ page }) => {
      const emulator = await openDesk(page, width, height, { accepted: true });
      emulator.signatures = [
        signature(3),
        signature(2, { how: "email", signedOn: "2026-10-04", noteRemoved: true, takenBack: { reason: "wrong_day", note: null, noteRemoved: false, by: "Morven Kerr", at: "2026-10-05T09:02:00.000Z" } }),
        signature(1, { how: "phone", signedOn: "2025-12-29", note: "Rang from the office on Glassford Street.", takenBack: { reason: "other", note: "They had the draft in front of them, not the contract.", noteRemoved: false, by: "Catherine Tait", at: "2026-10-03T15:40:00.000Z" } }),
      ];
      await page.goto(`/dashboard?view=proposals&proposal=${GALA}`);
      await expect(signatures(page).getByRole("listitem")).toHaveCount(3);
      await look(page, "d-lines", width, SIGNED, SIGNED);
      await signatures(page).getByRole("button", { name: /^Take this signature back:/u }).click();
      await signatures(page).getByRole("button", { name: "Take the signature back" }).click();
      await look(page, "d-no-reason", width, SIGNED, "[data-testid='signature-take-back-form']");
      await signatures(page).getByRole("radio", { name: "It belongs to another agreement" }).check();
      await look(page, "d-take-back", width, SIGNED, "[data-testid='signature-take-back-consequence']");
      await signatures(page).getByRole("button", { name: "Take the signature back" }).click();
      await expect(page.getByTestId("signature-said")).toContainText("The contract is unsigned again.");
      await look(page, "d-taken-back", width, SIGNED, SIGNED);
      // The proposal stays open. On a narrow screen it stands in the list's place, so the list is gone back to.
      await expect(page.getByRole("heading", { level: 2, name: "Autumn gala proposal" })).toBeVisible();
      if (width < 600) await page.getByRole("button", { name: "Back to proposals" }).click();
      await expect(proposalRow(page, "Autumn gala proposal")).toContainText("agreement waiting for the client");
    });

    test("e no contract yet: the venue keeps no terms, or keeps them and one press prepares it", async ({ page }) => {
      await openDesk(page, width, height, { accepted: true });
      const none = (why: string): DeskAgreement => ({ state: "not_prepared", why, version: null, onLink: false, signerName: null, signedOn: null, how: null, toSign: why !== "no_terms" });
      let view: ProposalAgreement = { today: "2026-10-06", agreement: none("no_terms"), toRecord: null, venueTerms: null, recorded: [] };
      await page.route(`${API}/proposals/${GALA}/contract`, (route) => { void route.fulfill({ json: { data: { acceptedVersion: 1, clientEmail: "alasdair@example.test", versions: [] } } }); });
      await page.route(AGREEMENT, (route) => { void route.fulfill({ json: { data: view } }); });
      await page.goto(`/dashboard?view=proposals&proposal=${GALA}`);
      await expect(page.getByTestId("contract-why")).toContainText("the venue keeps no terms of its own");
      await look(page, "e-no-terms", width, CONTRACT, "[data-testid='contract-why']");
      view = { ...view, agreement: none("not_yet"), venueTerms: "1. A deposit of 25% of the hire fee is due within 14 days.\n2. The Grand Hall is available from 10:00 on the day.\n3. Music ends at midnight." };
      await page.reload();
      await expect(page.getByTestId("contract-why")).toContainText("starts from the venue's own terms");
      await look(page, "e-one-press", width, CONTRACT, "[data-testid='contract-why']");
    });

    test("f what the venue recorded cannot be read, and nothing is called unsigned", async ({ page }) => {
      await openDesk(page, width, height, { accepted: true });
      await page.route(AGREEMENT, (route) => { void route.fulfill({ status: 503, json: { error: "Please try again in a moment", code: "UNAVAILABLE" } }); });
      await page.goto(`/dashboard?view=proposals&proposal=${GALA}`);
      await expect(page.getByTestId("agreement-unread").first()).toBeVisible({ timeout: 30_000 });
      await expect(page.getByTestId("contract-signature")).toHaveText("The client has not signed it on their link.");
      await look(page, "f-unread", width, CONTRACT, CONTRACT);
    });

    test("g Mark it accepted: what is missing is said, then the button says who, how and when", async ({ page }) => {
      const emulator = await openDesk(page, width, height);
      const sent = emulator.proposals.get(MERCHANTS);
      if (sent !== undefined) emulator.proposals.set(MERCHANTS, { ...sent, sentVersion: 1 });
      await page.goto(`/dashboard?view=proposals&proposal=${MERCHANTS}`);
      await page.getByTestId("accept-open").click();
      await expect(page.getByTestId("acceptance-name")).toHaveValue("Iain Robertson");
      await look(page, "g-opened", width, ANSWER, ANSWER);
      await page.getByTestId("answer-save").click();
      await expect(page.getByTestId("acceptance-fault")).toHaveText("Choose how they told you.");
      await look(page, "g-no-way", width, ANSWER, "[data-testid='acceptance-fault']");
      await page.getByTestId("answer-form").getByRole("radio", { name: "In person" }).check();
      await page.getByTestId("acceptance-day").fill("2026-10-03");
      await expect(page.getByTestId("answer-save")).toHaveText("Record that Iain Robertson accepted version 1 in person on 3 October");
      await look(page, "g-ready", width, ANSWER, "[data-testid='answer-save']");
      emulator.losesAnswers = true;
      await page.getByTestId("answer-save").click();
      const line = page.getByText("Accepted in person on 3 October 2026, recorded by Catherine Tait.");
      await expect(line).toBeVisible();
      // The answer was lost: asked again, the server said whose acceptance stands, and nothing was written twice.
      expect(emulator.acceptances).toHaveLength(2);
      await line.scrollIntoViewIfNeeded();
      await page.screenshot({ path: `${OUT}/g-history-${String(width)}.png` });
    });

    test("h the client had accepted on their link in the same moment", async ({ page }) => {
      const emulator = await openDesk(page, width, height);
      const sent = emulator.proposals.get(MERCHANTS);
      if (sent !== undefined) emulator.proposals.set(MERCHANTS, { ...sent, sentVersion: 1 });
      await page.goto(`/dashboard?view=proposals&proposal=${MERCHANTS}`);
      await page.getByTestId("accept-open").click();
      await page.getByTestId("answer-form").getByRole("radio", { name: "By phone" }).check();
      const now = emulator.proposals.get(MERCHANTS);
      if (now !== undefined) emulator.proposals.set(MERCHANTS, { ...now, status: "accepted", updatedAt: NOW.toISOString() });
      await page.getByTestId("answer-save").click();
      await expect(page.getByRole("alert").first()).toBeVisible();
      // Accepted, it is the last of the list: Next has nowhere to go, which is why it is faint.
      if (width >= 600) await expect(page.getByRole("button", { name: "Next", exact: true })).toBeDisabled();
      await look(page, "h-they-accepted-first", width, "main", "[role='alert']");
      expect(emulator.acceptances).toHaveLength(1);
    });
  });

  // ---- Venue settings, by a stand-in of its own: the person is a manager here. ----
  test.describe(`Venue settings at ${String(width)}`, () => {
    test.setTimeout(120_000);
    const TERMS = "[data-testid='contract-terms-settings']";
    const WORDS = "1. A deposit of 25% of the hire fee is due within 14 days.\n2. The balance is due 28 days before the event.\n3. The Grand Hall is available from 10:00 on the day.\n4. Music ends at midnight, and guests leave by 00:30.";
    interface Kept { readonly terms: string | null; readonly revision: number; readonly updatedAt: string | null; readonly updatedBy: string | null }
    const NONE: Kept = { terms: null, revision: 0, updatedAt: null, updatedBy: null };
    const kept = (terms: string, revision: number, updatedBy: string): Kept => ({ terms, revision, updatedBy, updatedAt: "2026-10-05T13:05:00.000Z" });

    const openSettings = async (page: Page, role: string, terms: { now: Kept; readable: boolean; save: (body: { terms: string | null; revision: number }) => { status: number; json: unknown } | null }): Promise<void> => {
      await page.setViewportSize({ width, height });
      await page.clock.setFixedTime(NOW);
      await page.addInitScript(({ venueId, staffId, as }) => {
        Object.defineProperty(window, "__OMNITWIN_E2E__", { value: true, writable: false });
        Object.defineProperty(window, "__OMNITWIN_SEED_USER__", { value: { id: staffId, email: "catherine@proposals.test", role: as, platformRole: "none", venueId, name: "Catherine Tait" }, writable: false });
      }, { venueId: VENUE_ID, staffId: STAFF_ID, as: role });
      await page.route(`${API}/**`, (route) => {
        const { pathname } = new URL(route.request().url());
        if (pathname === `/venues/${VENUE_ID}/contract-terms`) {
          if (route.request().method() === "PUT") {
            const answer = terms.save(route.request().postDataJSON() as { terms: string | null; revision: number });
            if (answer === null) void route.abort("connectionreset"); else void route.fulfill(answer);
          } else void route.fulfill(terms.readable ? { json: { data: terms.now } } : { status: 503, json: { error: "Not now", code: "UNAVAILABLE" } });
        } else if (pathname === `/venues/${VENUE_ID}` || pathname === "/venues") void route.fulfill({ json: { data: pathname === "/venues" ? [VENUE] : VENUE } });
        else if (pathname === `/venues/${VENUE_ID}/turnaround-rules`) void route.fulfill({ json: { data: { rules: [], rooms: [], eventTypes: [] } } });
        else if (pathname === `/venues/${VENUE_ID}/forward-book`) void route.fulfill({ json: { data: { rooms: [] } } });
        else if (pathname === "/notifications/unread-count") void route.fulfill({ json: { data: { unread: 0 } } });
        else if (pathname.startsWith("/notifications")) void route.fulfill({ json: { data: [] } });
        else void route.fulfill({ status: 404, json: { error: `Not mocked: ${pathname}`, code: "NOT_FOUND" } });
      });
      await page.goto("/dashboard?view=settings");
      await expect(page.getByTestId("contract-terms-settings")).toBeVisible({ timeout: 20_000 });
    };

    test("i none kept, typed, saved, and what a save does said before the press", async ({ page }) => {
      const terms = { now: NONE, readable: true, save: (body: { terms: string | null; revision: number }) => {
        terms.now = kept(body.terms ?? "", body.revision + 1, "Catherine Tait");
        return { status: 200, json: { data: terms.now } };
      } };
      await openSettings(page, "manager", terms);
      await look(page, "i-none", width, TERMS, TERMS);
      await page.getByTestId("venue-terms").fill(WORDS);
      await look(page, "i-typed", width, TERMS, "[data-testid='venue-terms-does']");
      await page.getByTestId("venue-terms-save").click();
      await expect(page.getByText(/^Last saved by Catherine Tait/u)).toBeVisible();
      await look(page, "i-saved", width, TERMS, TERMS);
    });

    test("j a colleague saved first, and the person chooses", async ({ page }) => {
      const theirs = kept(WORDS.replace("midnight", "23:30"), 4, "Morven Kerr");
      await openSettings(page, "manager", { now: kept(WORDS, 3, "Morven Kerr"), readable: true, save: () => ({
        status: 409, json: { error: "The terms were changed after this page read them. Nothing was saved.", code: "CONTRACT_TERMS_CHANGED_SINCE_SEEN", details: theirs },
      }) });
      await page.getByTestId("venue-terms").fill(`${WORDS}\n5. Candles are allowed in glass holders.`);
      await page.getByTestId("venue-terms-save").click();
      await expect(page.getByTestId("saved-or-yours")).toBeVisible();
      await look(page, "j-saved-or-yours", width, TERMS, "[data-testid='saved-or-yours']");
    });

    test("k no answer, and the terms cannot be read again", async ({ page }) => {
      const terms = { now: kept(WORDS, 3, "Morven Kerr"), readable: true, save: () => { terms.readable = false; return null; } };
      await openSettings(page, "manager", terms);
      await page.getByTestId("venue-terms").fill(`${WORDS}\n5. Candles are allowed in glass holders.`);
      await page.getByTestId("venue-terms-save").click();
      await expect(page.locator(TERMS).getByRole("alert")).toContainText("We cannot tell whether that was saved", { timeout: 30_000 });
      await look(page, "k-cannot-tell", width, TERMS, `${TERMS} [role='alert']`);
    });

    test("l the rest of the team reads them; and terms that could not be read", async ({ page }) => {
      const terms = { now: kept(WORDS, 3, "Morven Kerr"), readable: true, save: () => null };
      await openSettings(page, "staff", terms);
      await expect(page.getByTestId("contract-terms-text")).toBeVisible();
      await look(page, "l-read-only", width, TERMS, TERMS);
      terms.readable = false;
      await page.reload();
      await expect(page.locator(TERMS).getByRole("alert")).toBeVisible({ timeout: 30_000 });
      await look(page, "l-not-read", width, TERMS, TERMS);
    });
  });

  // ---- The first screen after signing in. ----
  test(`m the first screen's line at ${String(width)}`, async ({ page }) => {
    test.setTimeout(120_000);
    await openDesk(page, width, height, { accepted: true });
    await page.route(`${API}/enquiries**`, (route) => { void route.fulfill({ json: { data: [], meta: { total: 0, limit: 20, offset: 0, order: "created_desc" } } }); });
    await page.route(`${API}/enquiries/reply-alarm**`, (route) => {
      void route.fulfill({ json: { data: { thresholdHours: 24, asOf: NOW.toISOString(), overdue: 0, longest: null, enquiries: [], nextDueAt: null } } });
    });
    await page.goto("/dashboard?view=enquiries");
    const line = page.getByTestId("agreements-not-signed");
    await expect(line).toHaveText("1 agreement not signed", { timeout: 20_000 });
    expect((await line.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
    await look(page, "m-first-screen", width, "[data-testid='what-waits']");
    await line.click();
    await expect(page).toHaveURL(/view=proposals&agreement=unsigned/u);
    await expect(proposalRow(page, "Autumn gala proposal")).toBeVisible();
  });

  // ---- The client's page. ----
  test.describe(`the client's page at ${String(width)}`, () => {
    test.use({ viewport: { width, height } });
    test.setTimeout(120_000);
    const LINK = "clientContractToken_0123456789abcdefghijklmnopqrstuv", SHARE = `${API}/proposal-share/${LINK}`, THEIRS = "[data-testid='client-contract']";
    const STATEMENT = "I have read this contract and agree to its terms. I understand that typing my name and pressing Sign is my electronic signature, and that it binds me as my handwritten signature would.";
    const facts = { eventDate: "2026-12-05", guestCount: 180, occasion: "gala", roomName: "Grand Hall", roomSlug: "grand-hall" };
    const quote = { quoteId: null, currency: "GBP", lineItems: [{ description: "Grand Hall hire", quantity: 1, unitAmountMinor: 250_000, lineTotalMinor: 250_000 }], subtotalMinor: 250_000, totalMinor: 250_000 };
    const paper = { ...GALA_CONTRACT.document, event: facts, quote, terms: "1. A deposit of 25% of the hire fee is due within 14 days.\n2. The balance is due 28 days before the event.\n3. Music ends at midnight, and guests leave by 00:30." };
    const contract = { version: 1, document: paper, documentHash: "7c1f0e5b92ad4836bb10c97de4f3a865217d90ce48fb63a1e05d7b2c8f94613e", signature: null, signable: true };
    const RECORD = { contractVersion: 1, signerName: "Alasdair Gemmell", how: "paper", signedOn: "2026-10-05" };

    const serveLink = async (page: Page, house: { shown: unknown; record: unknown; onSign?: () => void; accepted?: unknown; asks?: unknown }): Promise<void> => {
      await page.clock.setFixedTime(NOW);
      await page.route(`${API}/**`, (route) => { void route.fulfill({ status: 404, json: { error: "Not found", code: "NOT_FOUND" } }); });
      await page.route(SHARE, (route) => { void route.fulfill({ json: { data: {
        title: "Autumn gala proposal", status: "accepted", sentAt: "2026-10-01T10:00:00.000Z", venueName: "Trades Hall Glasgow", venueSlug: "trades-hall-glasgow",
        venueAddress: "85 Glassford Street, Glasgow G1 1UH", preparedAt: "2026-10-01T09:30:00.000Z", facts, accepted: house.accepted ?? { by: "Alasdair Gemmell", at: "2026-10-03T12:00:00.000Z" },
        clientMessage: null, capacityNote: null, quote, version: 1, comments: [],
      } } }); });
      await page.route(`${SHARE}/payments`, (route) => { void route.fulfill({ json: { data: { currency: "GBP", receivedMinor: 0, givenBackMinor: 0, payments: [] } } }); });
      if (house.asks !== undefined) await page.route(`${SHARE}/deposit`, (route) => { void route.fulfill({ json: { data: { mode: "test", payable: true, request: house.asks } } }); });
      await page.route(`${SHARE}/contract`, (route) => { void route.fulfill({ json: { data: { consentStatement: STATEMENT, contract: house.shown } } }); });
      await page.route(`${SHARE}/contract/record`, (route) => {
        void route.fulfill(house.record === "unread" ? { status: 503, json: { error: "Not now", code: "UNAVAILABLE" } } : { json: { data: { recorded: house.record } } });
      });
      await page.route(`${SHARE}/contract/sign`, (route) => {
        house.onSign?.();
        void route.fulfill({ status: 409, json: { error: "This contract can no longer be signed on this link. Please contact the venue team.", code: "CONTRACT_NOT_SIGNABLE" } });
      });
      await page.goto(`/proposal-share/${LINK}`);
      await expect(page.getByTestId("client-contract")).toBeVisible({ timeout: 20_000 });
    };

    test("n on record as signed on paper, on the screen and printed", async ({ page }) => {
      await serveLink(page, { shown: { ...contract, signable: false }, record: RECORD });
      await expect(page.getByTestId("contract-on-record")).toHaveText("The venue team has this version on record as signed on paper on 5 October 2026 by Alasdair Gemmell.");
      await expect(page.getByRole("button", { name: /^Sign version/u })).toHaveCount(0);
      await look(page, "n-on-record", width, THEIRS, "[data-testid='contract-on-record']");
      await page.emulateMedia({ media: "print" });
      await expect(page.getByTestId("contract-on-record")).toBeVisible();
      await page.locator(THEIRS).screenshot({ path: `${OUT}/n-printed-${String(width)}.png` });
    });

    test("o the venue wrote it down while the client was signing here", async ({ page }) => {
      const house: { shown: unknown; record: unknown; onSign?: () => void } = { shown: contract, record: null };
      house.onSign = () => { house.shown = { ...contract, signable: false }; house.record = { ...RECORD, how: "phone", signedOn: "2026-10-06" }; };
      await serveLink(page, house);
      await look(page, "o-to-sign", width, THEIRS, "[data-testid='contract-sign']");
await show(page, "client-signs", width, THEIRS, 1240, "start", 1320);
      await page.getByLabel("Your full name").fill("Alasdair Gemmell");
      await page.getByRole("checkbox", { name: STATEMENT }).check();
      await page.getByRole("button", { name: "Sign version 1" }).click();
      await expect(page.getByTestId("contract-on-record-note")).toContainText("nothing was signed here");
      await expect(page.getByTestId("contract-on-record")).toBeFocused();
      await look(page, "o-overtaken", width, THEIRS, "[data-testid='contract-on-record']");
    });

    test("p no email address for the client, and a record that could not be read", async ({ page }) => {
      const house = { shown: { ...contract, signable: false, document: { ...paper, client: { name: "Alasdair Gemmell", email: null } } } as unknown, record: null as unknown };
      await serveLink(page, house);
      await expect(page.getByTestId("contract-not-signable")).toContainText("names no email address for you");
      await look(page, "p-no-address", width, THEIRS, "[data-testid='contract-not-signable']");
      house.record = "unread";
      await page.reload();
      // Not read, the contract is not shown at all: its place says so, under its own name, and offers no signature.
      const contractPlace = page.getByRole("region", { name: "Your contract" });
      await expect(contractPlace.getByRole("alert")).toHaveText("The contract could not be loaded.", { timeout: 30_000 });
      await expect(contractPlace.getByRole("button", { name: "Try again" })).toBeVisible();
      await expect(contractPlace.getByRole("button", { name: /^Sign /u })).toHaveCount(0);
      await contractPlace.evaluate((element) => { element.setAttribute("data-look", "contract-not-read"); });
      await look(page, "p-not-read", width, "[data-look='contract-not-read']", "[data-look='contract-not-read']");
    });

    test("q the venue wrote their yes down: whose word it is, at the top, by the contract and the deposit, and printed", async ({ page }) => {
      const recorded = { by: "Alasdair Gemmell", how: "phone", on: "2026-10-03", at: "2026-10-05T09:30:00.000Z" };
      await serveLink(page, {
        shown: contract, record: null, accepted: { by: null, at: "2026-10-03T12:00:00.000Z", recorded },
        asks: { id: "8c6d4f7e-1d0b-4e37-9a38-7b1f2f0c9d11", state: "requested", basis: "percent", percentBasisPoints: 2_500, amountMinor: 62_500, currency: "GBP",
          quoteTotalMinor: 250_000, proposalVersion: 1, createdAt: "2026-10-05T10:00:00.000Z", cancelledAt: null, payments: [] },
      });
      const stands = "The venue recorded your acceptance on 5 October 2026, as Alasdair Gemmell gave it by phone on 3 October 2026. If that is not right, please tell the venue team.";
      await expect(page.getByTestId("proposal-standing")).toHaveText(stands);
      await expect(page.getByTestId("client-contract")).toContainText("for the proposal the venue recorded as accepted (version 1).");
      await expect(page.getByTestId("client-deposit")).toContainText("the venue recorded as accepted in version 1.");
      await look(page, "q-top", width, "[data-testid='proposal-standing']", "[data-testid='proposal-standing']");
      await look(page, "q-deposit", width, "[data-testid='client-deposit']", "[data-testid='client-deposit']");
      await page.emulateMedia({ media: "print" });
      const printed = page.locator(".pd-printed-decision");
      await expect(printed).toHaveText(stands);
      await printed.scrollIntoViewIfNeeded();
      await page.screenshot({ path: `${OUT}/q-printed-${String(width)}.png` });
    });

    test("r the client pressed Accept themselves: today's words", async ({ page }) => {
      await serveLink(page, { shown: contract, record: null });
      await expect(page.getByTestId("proposal-standing")).toHaveText("Accepted by Alasdair Gemmell on 3 October 2026.");
      await expect(page.getByTestId("client-contract")).toContainText("for the proposal you accepted (version 1).");
      await look(page, "r-top", width, "[data-testid='proposal-standing']", "[data-testid='proposal-standing']");
    });
  });
}
