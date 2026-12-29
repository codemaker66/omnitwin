import { expect, test, type Page } from "@playwright/test";
import type { DepositRequestView, ProposalEvent, ProposalTemplate } from "@omnitwin/types";
import type { DeskProposal, ProposalHistoryEntry, StaffProposalVersion } from "../src/api/proposals.js";
import { AROUND_THE_DAY, ONE_PAYMENT, PRICE, THREE_PAYMENTS, THREE_UNDATED } from "../src/test/agreed-payments.js";
import { readPdfPages, squashed } from "./support/pdf-text.js";
import { unreadableText } from "./support/readability.js";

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

interface Emulator {
  readonly proposals: Map<string, DeskProposal>;
  readonly versions: Map<string, StaffProposalVersion[]>;
  readonly history: Map<string, ProposalHistoryEntry[]>;
  readonly quotes: { readonly lines: number; readonly totalMinor: number }[];
  readonly links: string[];
  /** Each move asked for, as sent. While `losesAnswers`, a move is made and
   *  its answer never arrives, as when the connection drops on the way back. */
  readonly moves: { readonly id: string; readonly body: unknown }[];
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
    losesAnswers: false,
    prices: [...(world.prices ?? [])],
    templates: new Map((world.templates ?? []).map((template) => [template.id, template])),
    removedTemplates: new Set(),
    ai: world.ai === undefined ? null : [...world.ai],
    aiAsks: [],
    deposits: new Map(),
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
    const all = [...emulator.proposals.values()];
    const group = url.searchParams.get("group");
    const listed = all
      .filter((row) => group === null || (GROUPS[group] ?? []).includes(row.status))
      .sort((a, b) => (RANK[a.status] ?? 4) - (RANK[b.status] ?? 4) || Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
    const statusCounts: Record<string, number> = {};
    for (const row of all) statusCounts[row.status] = (statusCounts[row.status] ?? 0) + 1;
    const limit = Number(url.searchParams.get("limit") ?? "50");
    const offset = Number(url.searchParams.get("offset") ?? "0");
    return { data: listed.slice(offset, offset + limit), meta: { total: listed.length, limit, offset }, statusCounts };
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
      // No contract prepared on the desk here; the client's email is held.
      if (rest === "/contract" && method === "GET") {
        void route.fulfill({ json: { data: { acceptedVersion: current.sentVersion, clientEmail: "ada@example.test", versions: [] } } });
        return;
      }
      // Deposits as the routes keep them: one in force, figured from the
      // accepted version's total (a half penny rounding up), withdrawn while unpaid.
      if (rest === "/deposit" && method === "GET") {
        void route.fulfill({ json: { data: { availability: "test", requests: emulator.deposits.get(id) ?? [] } } });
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


// Pictures of when a quote is to be paid: the client's page with three payments, one, a day that has passed, an event without a
// day, one that got its day after the yes, a page left open past midnight, and after a refused yes; the agreement; the desk; at 390 and 1440, and on paper. Every name and figure is made up.
// Put beside the browser stories (packages/web/e2e/) to run; LAB_OUT names the folder.
const OUT = process.env.LAB_OUT ?? "test-results";
const CLIENT_TOKEN = "clientPaymentsToken_0123456789abcdefghijklmnopqrstu";
const FACTS = { eventDate: "2027-06-05", guestCount: 110, occasion: "wedding", roomName: "Grand Hall", roomSlug: "grand-hall" };

/** Several desks lie on a sheet drawn as a ::before, which the reading of what is behind a text
 *  passes over: for as long as it reads, the element has its sheet's colour. */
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

async function look(page: Page, name: string, width: number, part: string, scope = part): Promise<void> {
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  await page.locator(part).first().scrollIntoViewIfNeeded();
  await page.evaluate(() => Promise.all(document.getAnimations()
    .filter((one) => one.effect?.getComputedTiming().endTime !== Infinity).map((one) => one.finished.catch(() => undefined))).then(() => undefined));
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${OUT}/${name}-${String(width)}.png` });
  await page.locator(scope).first().screenshot({ path: `${OUT}/${name}-close-${String(width)}.png` });
  expect.soft(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), `${name} at ${String(width)} is not wider than the screen`).toBeLessThanOrEqual(1);
  await sheets(page, true);
  const unreadable = await unreadableText(page, scope, `${name} at ${String(width)}`);
  await sheets(page, false);
  expect.soft(unreadable).toEqual([]);
}

const MARCH = "2027-03-03T12:00:00.000Z";
const VERSION = "Version 1 comes to £12,889.80. ";
/** Each state: what is agreed, the day the page is opened, what must stand under the total, and what beside the decision. */
const STATES = [
  { name: "a-three", schedule: THREE_PAYMENTS, at: MARCH, under: ["Deposit, on acceptance £3,222.45", "Second payment, by 6 April 2027 £6,444.90", "Balance, by 22 May 2027 £3,222.45"],
    note: null, beside: "£3,222.45 is due on acceptance, £6,444.90 by 6 April 2027 and £3,222.45 by 22 May 2027." },
  { name: "b-one", schedule: ONE_PAYMENT, at: MARCH, under: ["Payment in full, by 29 April 2027 £12,889.80"], note: null, beside: "All of it is due by 29 April 2027." },
  { name: "c-passed", schedule: THREE_PAYMENTS, at: "2027-04-10T12:00:00.000Z", under: ["Deposit, on acceptance £3,222.45", "Second payment, by 6 April 2027 £6,444.90", "Balance, by 22 May 2027 £3,222.45"],
    note: "One of these days has passed. If you accept now, that payment is due on acceptance.",
    beside: "£3,222.45 is due on acceptance. £6,444.90 is due on acceptance too: its day, 6 April 2027, has passed. £3,222.45 is due by 22 May 2027." },
  { name: "d-no-day", schedule: THREE_UNDATED, at: MARCH, under: ["Deposit, on acceptance £3,222.45", "Second payment, 60 days before your event £6,444.90", "Balance, 14 days before your event £3,222.45"],
    note: "The day is counted once your event has a date.",
    beside: "£3,222.45 is due on acceptance, £6,444.90 is due 60 days before your event and £3,222.45 is due 14 days before your event." },
  { name: "e-around-the-day", schedule: AROUND_THE_DAY, at: MARCH, under: ["First payment, by 31 March 2027 £6,444.90", "Second payment, on the day of the event, 5 June 2027 £3,222.45", "Balance, by 19 June 2027 £3,222.45"],
    note: null, beside: "£6,444.90 is due by 31 March 2027, £3,222.45 on the day of the event, 5 June 2027 and £3,222.45 by 19 June 2027." },
] as const;

const SHARED = {
  title: "Crawford wedding", status: "sent", sentAt: "2027-03-01T10:00:00.000Z", venueName: "Trades Hall Glasgow", venueSlug: "trades-hall-glasgow",
  venueAddress: "85 Glassford Street, Glasgow G1 1UH", preparedAt: "2027-03-01T09:30:00.000Z", facts: FACTS, accepted: null,
  clientMessage: "Thank you for coming to see the hall.", capacityNote: null, version: 1, sentVersion: 1, linkOpen: true, comments: [], quote: PRICE,
};
const contractOf = (schedule: unknown, preparedAt: string) => ({
  schemaVersion: "venviewer.contract.v1", contractVersion: 1, preparedAt,
  venue: { name: "Trades Hall Glasgow", address: "85 Glassford Street, Glasgow G1 1UH" }, client: { name: "Elaine Crawford", email: "elaine@example.test" },
  proposal: { title: "Crawford wedding", version: 1, versionHash: "b".repeat(64) }, event: FACTS, quote: PRICE, ...(schedule === null ? {} : { schedule }), terms: "1. The date is held once the deposit is paid.",
});

/** The client's link, answering with whatever stands in `now` when it is asked. */
async function serve(page: Page): Promise<{ answer: Record<string, unknown>; contract: unknown; refuses: boolean; sent: unknown[] }> {
  const now = { answer: SHARED as Record<string, unknown>, contract: null as unknown, refuses: false, sent: [] as unknown[] };
  const share = `${API}/proposal-share/${CLIENT_TOKEN}`;
  await page.route(share, (route) => { void route.fulfill({ json: { data: now.answer } }); });
  await page.route(`${share}/deposit`, (route) => { void route.fulfill({ status: 404, json: { error: "Not found", code: "NOT_FOUND" } }); });
  await page.route(`${share}/payments`, (route) => { void route.fulfill({ json: { data: { currency: "GBP", receivedMinor: 0, givenBackMinor: 0, payments: [] } } }); });
  await page.route(`${share}/contract`, (route) => {
    void route.fulfill({ json: { data: { consentStatement: "I have read this contract and agree to its terms.",
      contract: now.contract === null ? null : { version: 1, documentHash: "c".repeat(64), signature: null, signable: true, document: now.contract } } } });
  });
  await page.route(`${share}/approve`, (route) => {
    now.sent.push(route.request().postDataJSON());
    void route.fulfill(now.refuses ? { status: 409, json: { error: "Not shown", code: "SCHEDULE_NOT_SHOWN" } } : { json: { data: { status: "accepted" } } });
  });
  return now;
}

/** Each amount ends where those of the quote do, and stays in one piece beside its words. */
async function lined(page: Page, name: string): Promise<void> {
  const laid = await page.evaluate(() => {
    const right = (one: Element | null): number => Math.round(one?.getBoundingClientRect().right ?? 0);
    const amounts = [...document.querySelectorAll(".pd-payments li > :last-child")];
    return { total: right(document.querySelector(".pd-total strong")), column: right(document.querySelector(".pd-quote tbody td:last-child")), amounts: amounts.map(right), lines: amounts.map((one) => one.getClientRects().length) };
  });
  console.log(`${name}: the total ends at ${String(laid.total)}, the quote's column at ${String(laid.column)}, the payments at ${laid.amounts.join(", ")}`);
  expect.soft(new Set(laid.amounts).size, `${name}: one edge for all the amounts`).toBe(1);
  expect.soft(laid.lines.every((n) => n === 1), `${name}: no amount is broken in two`).toBe(true);
}

for (const width of [390, 1440]) {
  const height = width < 500 ? 844 : 1000;

  test(`the client's page says when the quote is to be paid, at ${String(width)}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    const now = await serve(page);
    for (const { name, schedule, at, under, note, beside } of STATES) {
      await page.clock.setFixedTime(new Date(at));
      now.answer = { ...SHARED, schedule, ...(name === "d-no-day" ? { facts: { ...FACTS, eventDate: null }, eventDay: null } : { eventDay: FACTS.eventDate }) };
      await page.goto(`/proposal-share/${CLIENT_TOKEN}`);
      const payments = page.getByTestId("schedule-payments");
      await expect(payments.getByRole("listitem")).toHaveText([...under]);
      if (note === null) await expect(payments.locator("p")).toHaveCount(0);
      else await expect(payments.locator("p")).toHaveText(note);
      await expect(page.locator(".pd-decision__what")).toHaveText(`${VERSION}${beside}`);
      await lined(page, `${name} at ${String(width)}`);
      await look(page, `client-${name}`, width, ".pd-quote");
      await look(page, `client-${name}-decision`, width, "[data-testid=proposal-decision]");
    }
    // Without payments, as today.
    now.answer = SHARED;
    await page.goto(`/proposal-share/${CLIENT_TOKEN}`);
    await expect(page.getByTestId("proposal-total")).toBeVisible();
    await expect(page.getByTestId("schedule-payments")).toHaveCount(0);
    await expect(page.locator(".pd-decision__what")).toHaveText(VERSION.trim());
    await look(page, "client-f-none", width, ".pd-quote");
  });

  test(`a yes from a page that had not shown them is refused, and then goes through, at ${String(width)}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.clock.setFixedTime(new Date(MARCH));
    const now = await serve(page);
    now.refuses = true;
    await page.goto(`/proposal-share/${CLIENT_TOKEN}`);
    const name = page.getByLabel("Your name");
    await name.fill("Elaine Crawford");
    // Still not there when it is read again; then there.
    for (const [state, schedule, words] of [
      ["g-cannot-show", undefined, "This proposal says when payments are due, and this page cannot show it. Nothing has been accepted. Reload the page to read it, or ask the venue team if it is still not there."],
      ["h-shown-now", THREE_PAYMENTS, "This page had not shown you when payments are due. It does now, above; what you typed is still here."],
    ] as const) {
      now.answer = { ...SHARED, ...(schedule === undefined ? {} : { schedule }) };
      await page.getByRole("button", { name: "Accept version 1" }).click();
      await expect(page.getByTestId("proposal-decision").getByRole("alert")).toHaveText(words);
      await expect(name).toHaveValue("Elaine Crawford");
      await look(page, `client-${state}`, width, "[data-testid=proposal-decision]");
    }
    now.refuses = false;
    now.answer = { ...SHARED, schedule: THREE_PAYMENTS, status: "accepted", accepted: { by: "Elaine Crawford", at: MARCH } };
    now.contract = contractOf(THREE_PAYMENTS, MARCH);
    await page.getByRole("button", { name: "Accept version 1" }).click();
    await expect(page.getByTestId("contract-document")).toContainText("Second payment, by 6 April 2027: £6,444.90");
    expect(now.sent.map((body) => (body as { scheduleShown?: true }).scheduleShown)).toEqual([undefined, undefined, true]);
    await look(page, "client-i-accepted", width, ".pd-quote");
    await look(page, "agreement-a-three", width, "[data-testid=contract-document]");
  });

  test(`the agreement and the desk say it in the same words, at ${String(width)}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.clock.setFixedTime(new Date(MARCH));
    const now = await serve(page);
    now.answer = { ...SHARED, schedule: AROUND_THE_DAY, status: "accepted", accepted: { by: "Elaine Crawford", at: "2027-04-02T12:00:00.000Z" } };
    now.contract = contractOf(AROUND_THE_DAY, "2027-04-02T12:00:00.000Z");
    await page.goto(`/proposal-share/${CLIENT_TOKEN}`);
    await expect(page.getByTestId("agreed-payments")).toContainText("A payment whose day had passed when the proposal was accepted, on 2 April 2027, became due that day.");
    await look(page, "agreement-b-passed", width, "[data-testid=contract-document]");
    now.contract = contractOf(null, MARCH);
    await page.goto(`/proposal-share/${CLIENT_TOKEN}`);
    await expect(page.getByTestId("contract-document")).toBeVisible();
    await expect(page.getByTestId("agreed-payments")).toHaveCount(0);
    await look(page, "agreement-c-none", width, "[data-testid=contract-document]");
  });

  test(`an event that got its day after the yes, and an agreement prepared later, at ${String(width)}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.clock.setFixedTime(new Date("2027-04-20T12:00:00.000Z"));
    const now = await serve(page);
    // Given by phone on the 2nd, written down on the 9th, the agreement prepared on the 19th.
    now.answer = { ...SHARED, facts: { ...FACTS, eventDate: null }, eventDay: "2027-06-05", schedule: THREE_UNDATED, status: "accepted",
      accepted: { by: "Elaine Crawford", at: "2027-04-02T11:00:00.000Z", recorded: { by: "Catherine Tait", how: "phone", on: "2027-04-02", at: "2027-04-09T09:00:00.000Z" } } };
    now.contract = contractOf(THREE_UNDATED, "2027-04-19T09:00:00.000Z");
    await page.goto(`/proposal-share/${CLIENT_TOKEN}`);
    const late = "A payment whose day had passed by 9 April 2027, when the acceptance was recorded, became due that day.";
    const payments = page.getByTestId("schedule-payments");
    await expect(payments.getByRole("listitem")).toHaveText(["Deposit, on acceptance £3,222.45", "Second payment, by 6 April 2027 £6,444.90", "Balance, by 22 May 2027 £3,222.45"]);
    await expect(payments.locator("p")).toHaveText(late);
    const agreed = page.getByTestId("agreed-payments");
    await expect(agreed).toContainText("Second payment, by 6 April 2027: £6,444.90");
    await expect(agreed.locator("p")).toHaveText(late);
    await expect(page.locator("body")).not.toContainText("once your event has a date");
    await lined(page, `j-day-after-the-yes at ${String(width)}`);
    await look(page, "client-j-day-after-the-yes", width, ".pd-quote");
    await look(page, "agreement-d-prepared-later", width, "[data-testid=contract-document]");
    // The day goes away again.
    now.answer = { ...now.answer, eventDay: null };
    await page.goto(`/proposal-share/${CLIENT_TOKEN}`);
    await expect(payments.locator("p")).toHaveText("The day is counted once your event has a date.");
    await expect(agreed.locator("p")).toHaveText("The day is counted once the event has a date.");
  });

  test(`a page left open past the venue's midnight, at ${String(width)}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    const now = await serve(page);
    now.answer = { ...SHARED, eventDay: FACTS.eventDate, schedule: THREE_PAYMENTS };
    // Two minutes before the end of 6 April in Glasgow, the second payment's day.
    await page.clock.install({ time: new Date("2027-04-06T22:58:00.000Z") });
    await page.goto(`/proposal-share/${CLIENT_TOKEN}`);
    const beside = page.locator(".pd-decision__what"), decision = page.getByTestId("proposal-decision"), name = page.getByLabel("Your name");
    await expect(beside).toHaveText(`${VERSION}£3,222.45 is due on acceptance, £6,444.90 by 6 April 2027 and £3,222.45 by 22 May 2027.`);
    await name.fill("Elaine Crawford");
    // Shown: it turns by itself, under the total and beside the decision together, and says so.
    await page.clock.fastForward("03:00");
    await expect(decision.getByRole("status").first()).toContainText("A payment's day passed while this page was open.");
    await expect(beside).toContainText("£6,444.90 is due on acceptance too: its day, 6 April 2027, has passed.");
    await expect(page.getByTestId("schedule-payments").locator("p")).toHaveText("One of these days has passed. If you accept now, that payment is due on acceptance.");
    await expect(name).toHaveValue("Elaine Crawford");
    await look(page, "client-k-midnight", width, "[data-testid=proposal-decision]");
    expect(now.sent).toEqual([]);
  });

  test(`a yes pressed before the page has noticed the new day, at ${String(width)}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    const now = await serve(page);
    now.answer = { ...SHARED, eventDay: FACTS.eventDate, schedule: THREE_PAYMENTS };
    // The clock stands still for the page's timers, as on a laptop that slept through midnight.
    await page.clock.setFixedTime(new Date("2027-04-06T12:00:00.000Z"));
    await page.goto(`/proposal-share/${CLIENT_TOKEN}`);
    const accept = page.getByRole("button", { name: "Accept version 1" }), name = page.getByLabel("Your name"), held = page.getByTestId("yes-held");
    await name.fill("Elaine Crawford");
    await page.clock.setFixedTime(new Date("2027-04-07T12:00:00.000Z"));
    await accept.dblclick();
    await expect(held).toContainText("so your answer was not sent");
    await expect(page.locator(".pd-decision__what")).toContainText("its day, 6 April 2027, has passed");
    await expect(name).toHaveValue("Elaine Crawford");
    expect(now.sent).toEqual([]);
    await look(page, "client-l-yes-held", width, "[data-testid=proposal-decision]");
    // The sentence is where the eyes are: on the screen with the button that was pressed.
    await accept.scrollIntoViewIfNeeded();
    await expect(held).toBeInViewport();
    await page.waitForTimeout(1_100);
    now.answer = { ...now.answer, status: "accepted", accepted: { by: "Elaine Crawford", at: "2027-04-07T12:00:00.000Z" } };
    await accept.click();
    await expect.poll(() => now.sent.length).toBe(1);
    await expect(page.getByTestId("schedule-payments").locator("p")).toHaveText("A payment whose day had passed when the proposal was accepted, on 7 April 2027, became due that day.");
  });

  test(`the desk says when the latest quote is to be paid, at ${String(width)}`, async ({ page }) => {
    const emulator = await openDesk(page, width, height, { accepted: true });
    const merchants = emulator.proposals.get(MERCHANTS);
    if (merchants === undefined) throw new Error("no proposal");
    const passed = "If the client accepts now, that payment is due on acceptance.";
    for (const [name, schedule, at, words, eventDate, status] of [
      ["a-three", THREE_PAYMENTS, MARCH, "Second payment, by 6 April 2027 £6,444.90", "2027-06-05", "sent"],
      ["b-passed", THREE_PAYMENTS, "2027-04-10T12:00:00.000Z", passed, "2027-06-05", "sent"],
      ["c-no-day", THREE_UNDATED, MARCH, "Balance, 14 days before the event £3,222.45", null, "sent"],
      ["d-day-since", THREE_UNDATED, MARCH, "Balance, by 22 May 2027 £3,222.45", "2027-06-05", "sent"],
      ["e-changes-asked-for", THREE_PAYMENTS, "2027-04-10T12:00:00.000Z", "Second payment, by 6 April 2027 £6,444.90", "2027-06-05", "changes_requested"],
    ] as const) {
      emulator.proposals.set(MERCHANTS, { ...merchants, sentVersion: 1, latestTotalMinor: PRICE.totalMinor, latestCurrency: "GBP", eventDate, status });
      await page.clock.setFixedTime(new Date(at));
      emulator.versions.set(MERCHANTS, [version(MERCHANTS, 1, { title: "Merchants' dinner proposal", quote: PRICE, schedule })]);
      await page.goto(`/dashboard?view=proposals&proposal=${MERCHANTS}`);
      const section = page.locator("section:has(> .pr-quote-table)");
      await expect(section.getByTestId("schedule-payments")).toContainText(words);
      await expect(section.getByText(passed)).toHaveCount(name === "b-passed" ? 1 : 0);
      await look(page, `desk-${name}`, width, "section:has(> .pr-quote-table)");
    }
    await page.route(`${API}/proposals/${GALA}/contract`, (route) => {
      void route.fulfill({ json: { data: { acceptedVersion: 1, clientEmail: "elaine@example.test", versions: [{ id: "00000000-0000-4000-8000-00000000d101", version: 1, proposalVersion: 1,
        createdByLabel: "Catherine Tait", createdAt: MARCH, document: contractOf(AROUND_THE_DAY, "2027-04-02T12:00:00.000Z"), documentHash: "c".repeat(64), signature: null }] } } });
    });
    emulator.history.set(GALA, [{ id: "00000000-0000-4000-8000-00000000d201", proposalId: GALA, fromStatus: "sent", toStatus: "accepted", changedBy: null, note: null, createdAt: "2027-04-01T12:00:00.000Z" }]);
    await page.goto(`/dashboard?view=proposals&proposal=${GALA}`);
    const text = page.getByTestId("contract-text-1");
    await text.locator("summary").click();
    await expect(text).toContainText("Second payment, on the day of the event, 5 June 2027: £3,222.45");
    await expect(text).toContainText("A payment whose day had passed when the proposal was accepted, on 1 April 2027, became due that day.");
    await look(page, "desk-agreement", width, "[data-testid=contract-text-1]");
  });
}

test("on paper the total and its payments are on one page, however long the quote is", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.clock.setFixedTime(new Date(MARCH));
  const now = await serve(page);
  for (const lines of [2, 8, 12, 14, 16, 18, 20, 22, 24, 28, 34, 60]) {
    // The first line takes what the made-up others leave of the same total.
    const others = Array.from({ length: lines - 1 }, (_, at) => ({ description: `Item ${String(at + 2)} of the evening`, quantity: 1, unitAmountMinor: 1_000, lineTotalMinor: 1_000 }));
    const first = PRICE.totalMinor - others.length * 1_000;
    now.answer = { ...SHARED, schedule: THREE_PAYMENTS, quote: { ...PRICE, lineItems: [{ description: "Grand Hall hire", quantity: 1, unitAmountMinor: first, lineTotalMinor: first }, ...others] } };
    await page.goto(`/proposal-share/${CLIENT_TOKEN}`);
    await expect(page.getByTestId("schedule-payments")).toBeVisible();
    const pdf = await page.pdf({ format: "A4", printBackground: true, path: `${OUT}/paper-${String(lines)}-lines.pdf` });
    const on = (words: string): number => readPdfPages(pdf).findIndex((sheet) => squashed(sheet.text).includes(words.replace(/\s+/gu, "")));
    const [total, ...payments] = ["£12,889.80", "Deposit, on acceptance", "Second payment, by 6 April 2027", "Balance, by 22 May 2027"].map(on);
    console.log(`${String(lines)} lines: the total on page ${String((total ?? -1) + 1)}, the payments on ${payments.map((one) => one + 1).join(", ")}`);
    expect.soft(total, `${String(lines)} lines: the total is there`).toBeGreaterThanOrEqual(0);
    expect.soft(payments, `${String(lines)} lines: one page`).toEqual([total, total, total]);
  }
});
