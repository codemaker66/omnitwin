import { expect, test, type Locator, type Page, type Route } from "@playwright/test";
import { OPPORTUNITY_STAGE_TRANSITIONS, type OpportunityStage, type DepositRequestView, type ProposalEvent, type ProposalTemplate } from "@omnitwin/types";
import type { PipelineOpportunity, StageMove } from "../src/api/crm.js";
import type { DeskProposal, ProposalHistoryEntry, StaffProposalVersion } from "../src/api/proposals.js";
import { unreadableText } from "./support/readability.js";

// Pictures of the money boxes (T-1043), route-mocked, at phone and desktop size. Every name is made up.
const OUT = process.env.LAB_OUT ?? "test-results";
const HOST = "http://localhost:3001";
const RULE = "A comma is for thousands, as in 2,800. The pence come after a point, as in 42.50.";
const json = (route: Route, data: unknown, status = 200): Promise<void> => route.fulfill({ status, json: { data } });

const pipeline = (() => {
//

const API = "http://localhost:3001";
const VENUE_ID = "00000000-0000-4000-8000-000000009601";
const STAFF_ID = "00000000-0000-4000-8000-000000009691";
const HENDERSON = "00000000-0000-4000-8000-000000009611";
const MERCHANTS = "00000000-0000-4000-8000-000000009612";
const GALA = "00000000-0000-4000-8000-000000009613";
/** 10:00 in Glasgow on Tuesday 6 October 2026. */
const NOW = new Date("2026-10-06T09:00:00.000Z");

const VENUE = {
  id: VENUE_ID, name: "Trades Hall Glasgow", slug: "trades-hall", address: "85 Glassford Street",
  logoUrl: null, brandColour: null, timezone: "Europe/London", spaces: [],
};

interface Emulator {
  readonly deals: Map<string, PipelineOpportunity>;
  readonly history: Map<string, StageMove[]>;
  readonly moves: string[];
}

function deal(id: string, title: string, stage: OpportunityStage, due: string | null, extra: Partial<PipelineOpportunity> = {}): PipelineOpportunity {
  return {
    id, venueId: VENUE_ID, clientAccountId: null, primaryContactId: null, sourceEnquiryId: null, ownerUserId: STAFF_ID,
    title, stage, eventType: "wedding", preferredDate: "2027-06-05", guestCount: 160, estimatedValueMinor: 1_840_000, currency: "GBP",
    nextAction: "Chase their answer on the proposal", nextActionDueAt: due, createdAt: "2026-09-01T09:00:00.000Z",
    updatedAt: "2026-09-30T09:00:00.000Z", closedAt: null, deletedAt: null, contactName: "Ailsa Henderson", ...extra,
  };
}

const CLOSED = new Set<string>(["won", "lost"]);

/** As the API's "?order=due": open by due date (none last), then closed, newest closed first. */
function ordered(deals: Iterable<PipelineOpportunity>): PipelineOpportunity[] {
  return [...deals].filter((row) => row.stage !== "archived").sort((a, b) => {
    const closedA = CLOSED.has(a.stage);
    const closedB = CLOSED.has(b.stage);
    if (closedA !== closedB) return closedA ? 1 : -1;
    if (closedA) return Date.parse(b.closedAt ?? "") - Date.parse(a.closedAt ?? "");
    const dueA = a.nextActionDueAt === null ? Infinity : Date.parse(a.nextActionDueAt);
    const dueB = b.nextActionDueAt === null ? Infinity : Date.parse(b.nextActionDueAt);
    return dueA - dueB;
  });
}

async function openDesk(page: Page, width = 1440, height = 900): Promise<Emulator> {
  await page.setViewportSize({ width, height });
  await page.clock.setFixedTime(NOW);
  await page.addInitScript(({ venueId, staffId }) => {
    Object.defineProperty(window, "__OMNITWIN_E2E__", { value: true, writable: false });
    Object.defineProperty(window, "__OMNITWIN_SEED_USER__", {
      value: { id: staffId, email: "catherine@pipeline.test", role: "staff", platformRole: "none", venueId, name: "Catherine Tait" },
      writable: false,
    });
  }, { venueId: VENUE_ID, staffId: STAFF_ID });

  const emulator: Emulator = {
    deals: new Map([
      [HENDERSON, deal(HENDERSON, "Henderson wedding", "proposal_sent", "2026-10-02T11:00:00.000Z")],
      [MERCHANTS, deal(MERCHANTS, "Merchants' dinner", "qualified", "2026-10-06T14:00:00.000Z",
        { eventType: "dinner", preferredDate: "2026-11-20", guestCount: 90, estimatedValueMinor: 620_000, contactName: "Iain Robertson",
          nextAction: "Draft the proposal" })],
      [GALA, deal(GALA, "Spring gala", "new", null,
        { eventType: "gala", preferredDate: null, guestCount: null, estimatedValueMinor: 0, contactName: null, nextAction: "Confirm the date" })],
    ]),
    // Before today, the client asked for changes on the Hendersons' first
    // version, and Catherine sent the second: a move nobody at the venue made
    // sits beside one she did.
    history: new Map([[HENDERSON, [
      { id: "00000000-0000-4000-8000-00000000c001", fromStage: "proposal_sent", toStage: "negotiation",
        note: "The client asked for changes to the proposal (version 1).", changedByName: null, createdAt: "2026-09-24T15:00:00.000Z" },
      { id: "00000000-0000-4000-8000-00000000c002", fromStage: "negotiation", toStage: "proposal_sent",
        note: "The proposal (version 2) was sent.", changedByName: "Catherine Tait", createdAt: "2026-09-26T10:00:00.000Z" },
    ]]]),
    moves: [],
  };
  // The Merchants' dinner was quoted at more than its estimate.
  const quotes = new Map([[MERCHANTS, {
    id: "00000000-0000-4000-8000-00000000b001", name: "Merchants' dinner proposal quote", status: "draft", currency: "GBP",
    totalMinor: 645_000, createdAt: "2026-10-05T16:00:00.000Z",
  }]]);

  const summary = (stage: string | null): Record<string, unknown> => {
    const all = [...emulator.deals.values()];
    const rows = ordered(all).filter((row) => stage === null || row.stage === stage);
    const count = (name: string): number => all.filter((row) => row.stage === name).length;
    const value = (name: string): number => all.filter((row) => row.stage === name).reduce((sum, row) => sum + row.estimatedValueMinor, 0);
    const stages = ["new", "qualified", "proposal_drafting", "proposal_sent", "negotiation", "won", "lost", "archived"];
    const open = all.filter((row) => !CLOSED.has(row.stage) && row.stage !== "archived");
    const day = (iso: string): string => new Date(iso).toLocaleDateString("en-CA", { timeZone: "Europe/London" });
    const today = day(NOW.toISOString());
    return {
      opportunities: rows,
      todayTasks: [],
      stageCounts: Object.fromEntries(stages.map((name) => [name, count(name)])),
      stageValues: Object.fromEntries(stages.map((name) => [name, value(name)])),
      due: {
        overdue: open.filter((row) => row.nextActionDueAt !== null && day(row.nextActionDueAt) < today).length,
        today: open.filter((row) => row.nextActionDueAt !== null && day(row.nextActionDueAt) === today).length,
      },
      pipelineValueMinor: open.reduce((sum, row) => sum + row.estimatedValueMinor, 0),
      currency: "GBP",
      page: { total: rows.length, limit: 50, offset: 0, taskTotal: 0, taskLimit: 50, taskOffset: 0 },
    };
  };

  await page.route(`${API}/**`, (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname;
    if (path === "/crm/pipeline") {
      void route.fulfill({ json: { data: summary(url.searchParams.get("stage")) } });
      return;
    }
    const match = /^\/opportunities\/([0-9a-f-]{36})$/u.exec(path);
    const current = match === null ? undefined : emulator.deals.get(match[1] ?? "");
    if (match !== null && current !== undefined) {
      const id = current.id;
      if (request.method() === "GET") {
        void route.fulfill({ json: { data: {
          opportunity: current, activities: [], tasks: [], proposals: [],
          history: [...(emulator.history.get(id) ?? [])].reverse(), contact: null, room: "Grand Hall",
          latestQuote: quotes.get(id) ?? null,
        } } });
        return;
      }
      if (request.method() === "PATCH") {
        const body = request.postDataJSON() as { stage?: OpportunityStage; note?: string | null; estimatedValueMinor?: number };
        const to = body.stage;
        if (to !== undefined && to !== current.stage) {
          if (!OPPORTUNITY_STAGE_TRANSITIONS[current.stage as OpportunityStage].includes(to)) {
            void route.fulfill({ status: 422, json: { error: `Cannot transition opportunity from ${current.stage} to ${to}`, code: "INVALID_TRANSITION" } });
            return;
          }
          if (CLOSED.has(to) && (body.note ?? "").trim() === "") {
            void route.fulfill({ status: 422, json: { error: "Say why the deal was won or lost.", code: "REASON_REQUIRED" } });
            return;
          }
          emulator.moves.push(`${to}|${body.note ?? ""}`);
          const moves = emulator.history.get(id) ?? [];
          moves.push({ id: `${id.slice(0, -4)}a${String(moves.length).padStart(3, "0")}`, fromStage: current.stage, toStage: to,
            note: body.note ?? null, changedByName: "Catherine Tait", createdAt: NOW.toISOString() });
          emulator.history.set(id, moves);
        }
        const next: PipelineOpportunity = {
          ...current,
          ...(to === undefined ? {} : { stage: to, closedAt: CLOSED.has(to) ? NOW.toISOString() : current.closedAt }),
          ...(body.estimatedValueMinor === undefined ? {} : { estimatedValueMinor: body.estimatedValueMinor }),
          updatedAt: NOW.toISOString(),
        };
        emulator.deals.set(id, next);
        const { contactName: _contactName, ...opportunity } = next;
        void route.fulfill({ json: { data: opportunity } });
        return;
      }
    }
    if (path === `/venues/${VENUE_ID}` || path === "/venues") {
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

function dealRow(page: Page, title: string) {
  return page.locator(`button[data-deal-id][aria-label^="${title},"]`);
}

function groups(page: Page): Promise<string[]> {
  return page.locator(".enq-group").evaluateAll((headings) => headings.map((heading) => heading.firstChild?.textContent ?? ""));
}
  return { openDesk, dealRow, deal, HENDERSON, MERCHANTS };
})();

const proposals = (() => {
//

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
        // by whether each carries a layout.
        const facts = { eventDate: current.eventDate, guestCount: current.guestCount, occasion: current.eventType, roomName: "Grand Hall", roomSlug: "grand-hall" };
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

function proposalRow(page: Page, title: string) {
  return page.locator(`button[data-proposal-id][aria-label^="${title},"]`);
}

function groups(page: Page): Promise<string[]> {
  return page.locator(".enq-group").evaluateAll((headings) => headings.map((heading) => heading.firstChild?.textContent ?? ""));
}
  return { openDesk, CRAWFORD, MERCHANTS, ROBERTSON, GALA };
})();

const SIZES = [["390", 390, 844], ["1440", 1440, 1000]] as const;

async function shot(page: Page, root: Locator, name: string, size: string): Promise<void> {
  await root.scrollIntoViewIfNeeded();
  await page.evaluate(async () => {
    await Promise.all(document.getAnimations().filter((one) => one.effect?.getComputedTiming().iterations !== Infinity).map((one) => one.finished.catch(() => undefined)));
  });
  await page.screenshot({ path: `${OUT}/${name}-${size}.png` });
}
/** The words the field itself points at, and that they are on the screen. */
async function marked(field: Locator, words: string): Promise<void> {
  await expect(field).toHaveAttribute("aria-invalid", "true");
  await expect(field).toHaveAccessibleDescription(words);
}
async function standsClear(page: Page): Promise<void> {
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
}

for (const [size, width, height] of SIZES) {
  test(`a new deal, a comma for pence, and an answer that never came, ${size}`, async ({ page }) => {
    const { deals } = await pipeline.openDesk(page, width, height);
    const sent: { id: string; title: string; estimatedValueMinor: number; guestCount: number | null; preferredDate: string | null }[] = [];
    await page.route(`${HOST}/opportunities`, (route) => {
      const body = route.request().postDataJSON() as (typeof sent)[number];
      sent.push(body);
      if (sent.length === 1) return route.abort("connectionreset");
      const first = sent[0] ?? body;
      const { contactName: _name, ...opened } = pipeline.deal(first.id, first.title, "new", null, { estimatedValueMinor: first.estimatedValueMinor, guestCount: first.guestCount, preferredDate: first.preferredDate, eventType: null });
      // The first press had opened it: it is in the list that is read next.
      deals.set(first.id, { ...opened, contactName: null });
      return json(route, { opportunity: opened, task: null, alreadyOpened: true });
    });
    await page.goto("/dashboard?view=pipeline");
    await page.getByRole("button", { name: "New deal" }).click();
    const form = page.getByRole("form", { name: "A new deal" });
    await form.getByLabel("What it is").fill("Burns supper");
    const value = form.getByLabel("Estimated value, £");
    await value.pressSequentially("42,50");
    await expect(value).toHaveAttribute("aria-invalid", "false");
    await value.press("Tab");
    await marked(value, `Enter the value in pounds, like 18,400 or 18,400.50. ${RULE}`);
    await shot(page, form, "a-deal-comma-for-pence", size);
    await form.getByRole("button", { name: "Open the deal" }).click();
    await expect(value).toBeFocused();
    expect(sent).toHaveLength(0);
    await value.fill("18,400");
    await expect(value).toHaveAttribute("aria-invalid", "false");
    await form.getByRole("button", { name: "Open the deal" }).click();
    await expect(form.getByRole("alert")).toContainText("No answer came, so the deal may have been opened.");
    await shot(page, form, "b-deal-no-answer", size);
    await form.getByLabel("Guests").fill("180");
    await form.getByRole("button", { name: "Open the deal" }).click();
    await expect(page.getByText("What you typed since is not in it: 180 guests.")).toBeVisible();
    expect(sent.map((one) => one.id)).toEqual([sent[0]?.id, sent[0]?.id]);
    expect(sent[0]?.estimatedValueMinor).toBe(1_840_000);
    await shot(page, page.locator("body"), "c-deal-already-opened", size);
    await standsClear(page);
  });

  test(`a deal's value, in pounds and in another currency, ${size}`, async ({ page }) => {
    const { deals } = await pipeline.openDesk(page, width, height);
    const merchants = deals.get(pipeline.MERCHANTS);
    if (merchants !== undefined) deals.set(pipeline.MERCHANTS, { ...merchants, currency: "EUR" });
    await page.goto(`/dashboard?view=pipeline&opportunity=${pipeline.HENDERSON}`);
    await page.getByRole("button", { name: "Change the value" }).click();
    const pounds = page.getByLabel("Estimated value, in pounds");
    await pounds.fill("18,40");
    await page.getByRole("button", { name: "Save the value" }).click();
    await expect(pounds).toHaveAttribute("aria-invalid", "true");
    await shot(page, pounds, "d-deal-value", size);
    // On the first deal of the list "Previous" cannot be pressed, and a control that is off is not held to the contrast rule.
    expect((await unreadableText(page, ".enq-panel", "the deal")).filter((one) => !/"(Previous|Next)"/u.test(one))).toEqual([]);
    await page.goto(`/dashboard?view=pipeline&opportunity=${pipeline.MERCHANTS}`);
    await page.getByRole("button", { name: "Change the value" }).click();
    await expect(page.getByLabel("Estimated value, in EUR")).toBeVisible();
    await shot(page, page.getByLabel("Estimated value, in EUR"), "e-deal-value-in-euros", size);
    await standsClear(page);
  });

  test(`a first version held to its event, and a price with a comma for pence, ${size}`, async ({ page }) => {
    await proposals.openDesk(page, width, height);
    let guests = 100;
    const facts = (): Record<string, unknown> => ({ eventDate: "2027-06-05", guestCount: guests, occasion: "wedding", roomName: "Grand Hall", roomSlug: "grand-hall" });
    await page.route(`${HOST}/proposals/${proposals.ROBERTSON}/versions/next`, (route) =>
      json(route, { basedOn: 0, layout: "none", facts: { saved: null, now: facts() }, basis: String(guests).padStart(64, "0") }));
    await page.goto(`/dashboard?view=proposals&proposal=${proposals.ROBERTSON}`);
    const start = page.getByTestId("composer-start");
    await expect(start).toHaveText("The first version.");
    await page.getByTestId("composer-message").fill("Thank you for coming to see the hall.");
    await page.getByRole("button", { name: "Add a line" }).click();
    await page.getByLabel("Line 1 description").fill("Dinner");
    const price = page.getByTestId("quote-price-0");
    await price.fill("42,50");
    await price.press("Tab");
    await expect(price).toHaveAttribute("aria-invalid", "true");
    await shot(page, price, "f-quote-line", size);
    await price.fill("42.50");
    guests = 120;
    await page.goto(`/dashboard?view=proposals&proposal=${proposals.CRAWFORD}`);
    await expect(page.getByRole("heading", { level: 2, name: "Crawford wedding proposal" })).toBeVisible();
    if (width < 500) await page.goto(`/dashboard?view=proposals&proposal=${proposals.ROBERTSON}`);
    await standsClear(page);
  });

  test(`what is said of a sent proposal, and a deposit with a comma for pence, ${size}`, async ({ page }) => {
    await proposals.openDesk(page, width, height, { accepted: true });
    await page.goto(`/dashboard?view=proposals&proposal=${proposals.MERCHANTS}`);
    const words = page.getByTestId("share-link-unavailable");
    await expect(words).toHaveText("It is with the client. Their link cannot be shown again here; issue a new one if they need it. Any link they have keeps working.");
    const [above, below] = [await words.boundingBox(), await page.getByTestId("send-open").boundingBox()];
    expect((below?.y ?? 0) - ((above?.y ?? 0) + (above?.height ?? 0))).toBeGreaterThanOrEqual(12);
    await shot(page, words, "g-next-step", size);
    await page.goto(`/dashboard?view=proposals&proposal=${proposals.GALA}`);
    const deposit = page.getByTestId("deposit-panel");
    await deposit.getByLabel(/amount/iu).first().click();
    const amount = deposit.locator("input[inputmode=decimal]").last();
    await amount.fill("62,50");
    await amount.press("Tab");
    await expect(amount).toHaveAttribute("aria-invalid", "true");
    await shot(page, deposit, "h-deposit", size);
    await standsClear(page);
  });

  test(`the price list, another venue's price and the older panel, ${size}`, async ({ page }) => {
    await proposals.openDesk(page, width, height);
    const VENUE = "00000000-0000-4000-8000-000000009701", RATE = "bbbbbbbb-0000-4000-8000-000000000001", HALL = "aaaaaaaa-0000-4000-8000-000000000001", RIVAL = "aaaaaaaa-1111-4111-8111-000000000001";
    await page.addInitScript((venueId) => {
      const seeded = { id: "00000000-0000-4000-8000-000000009791", email: "callum@prices.test", role: "admin", platformRole: "admin", venueId, name: "Callum Reid" };
      const define = Object.defineProperty;
      // The desk's own seed is a colleague in staff; prices are set by an admin.
      Object.defineProperty = ((target: object, key: PropertyKey, what: PropertyDescriptor) =>
        define(target, key, key === "__OMNITWIN_SEED_USER__" ? { ...what, value: seeded } : what)) as typeof Object.defineProperty;
      define(window, "__OMNITWIN_SEED_USER__", { value: seeded, writable: false, configurable: true });
    }, VENUE);
    const rule = { id: RATE, venueId: VENUE, spaceId: HALL, name: "Grand Hall — Evening", type: "flat_rate", amount: "2800.00", currency: "GBP", minHours: null, minGuests: null, tiers: null,
      dayOfWeekModifiers: null, seasonalModifiers: null, appliesFrom: "19:00:00", appliesUntil: "00:30:00", isActive: true, validFrom: null, validTo: null,
      createdAt: "2026-01-05T10:00:00.000Z", updatedAt: "2026-10-01T13:32:00.000Z", deletedAt: null };
    const room = { id: HALL, venueId: VENUE, name: "Grand Hall", slug: "grand-hall", widthM: "21", lengthM: "10.5", heightM: "7", floorPlanOutline: [], description: null, meshUrl: null, thumbnailUrl: null, sortOrder: 0 };
    const venue = { id: VENUE, name: "Trades Hall Glasgow", slug: "trades-hall", address: "85 Glassford Street", logoUrl: null, brandColour: null, timezone: "Europe/London" };
    await page.route(`${HOST}/venues/${VENUE}`, (route) => json(route, { ...venue, spaces: [room] }));
    await page.route(`${HOST}/venues/${VENUE}/pricing`, (route) => json(route, [rule]));
    await page.route(`${HOST}/venues/${VENUE}/pricing-desk`, (route) => json(route, { venue: { id: VENUE, name: venue.name, timezone: venue.timezone }, rooms: [{ id: HALL, name: "Grand Hall" }], rules: [{ ...rule, history: [] }], retired: [], setters: ["Callum Reid"], canSetPrices: true }));
    await page.route(`${HOST}/venues/${VENUE}/pricing-desk/advice`, (route) => json(route, { computedAt: "2026-10-06T08:00:00.000Z", timezone: "Europe/London", from: "2026-10-07", through: "2028-04-06", recordsBegin: null, bookings: 0, basis: { bookings: 0, enquiries: 0, acceptedQuoteLines: 0 }, conversion: null, checked: 0, rateHolds: 0, tooLittleHistory: 0, dismissed: 0, total: 0, items: [] }));
    await page.route(/\/competitors?(-watch)?$/u, (route) => json(route, { today: "2026-10-06", timezone: "Europe/London", limit: 12, suggestedSetOffered: false, competitors: [{
      id: RIVAL, name: "Another Hall", website: "https://hall.example", pricePageUrl: "https://hall.example/prices", tier: "primary", reason: "The nearest hall of the same size.",
      reviewDueOn: "2027-04-06", reviewDue: false, reviewedAt: null, reviewedByName: null, addedAt: "2026-10-01T09:00:00.000Z", addedByName: "Callum Reid",
      pageCheck: { allowedAt: null, allowedByName: null, checkedAt: null, outcome: null, httpStatus: null, nextCheckAfter: null, changedAt: null }, captures: [], losses: { count: 0, recent: [] } }] }));
    await page.goto("/dashboard?view=pricing");
    await page.getByRole("button", { name: "Add a rate" }).first().click();
    const form = page.locator("form").filter({ hasText: "Name, as the price list shows it" });
    await form.getByLabel("Name, as the price list shows it").fill("Piper");
    const amount = form.locator("input[inputmode=decimal]").first();
    await amount.fill("42,50");
    await amount.press("Tab");
    await expect(form.getByRole("alert")).toContainText("A comma is for thousands");
    await shot(page, amount, "i-rate", size);
    await standsClear(page);
    await page.goto("/dashboard?view=pricing");
    await page.getByRole("button", { name: /Another Hall/u }).first().click();
    await page.getByRole("button", { name: "Record a figure" }).click();
    const theirs = page.getByLabel("Price, £");
    await theirs.fill("130,00");
    await theirs.press("Tab");
    await expect(theirs).toHaveAttribute("aria-invalid", "true");
    await shot(page, theirs, "j-another-venues-price", size);
    await standsClear(page);
    await page.goto("/dashboard?view=admin");
    await page.getByRole("button", { name: /Trades Hall Glasgow/u }).first().click();
    const older = page.locator("label.admin-panel-field").filter({ hasText: /Amount|£/u }).locator("input").first();
    await older.scrollIntoViewIfNeeded();
    await older.fill("42,50");
    await older.press("Tab");
    await expect(older).toHaveAttribute("aria-invalid", "true");
    await shot(page, older, "k-older-panel", size);
    await standsClear(page);
  });
}

for (const [size, width, height] of SIZES) {
  test(`an event's budget, ${size}`, async ({ page }) => {
    await proposals.openDesk(page, width, height);
    const VENUE = "00000000-0000-4000-8000-000000009701", HALL = "aaaaaaaa-0000-4000-8000-000000000001";
    const outline = [{ x: 0, y: 0 }, { x: 21, y: 0 }, { x: 21, y: 10.5 }, { x: 0, y: 10.5 }];
    const venue = { id: VENUE, name: "Trades Hall Glasgow", slug: "trades-hall", address: "85 Glassford Street", logoUrl: null, brandColour: null };
    await page.route(`${HOST}/venues/${VENUE}`, (route) => json(route, { ...venue, spaces: [{ id: HALL, venueId: VENUE, name: "Grand Hall", slug: "grand-hall", widthM: "21.00", lengthM: "10.50", heightM: "7.00", floorPlanOutline: outline }] }));
    await page.route(`${HOST}/event-architect/brief-drafts/status*`, (route) => json(route, { configured: false, provider: null, model: null, disabledReason: "Off." }));
    await page.goto("/event-architect");
    const budget = page.getByLabel(/Budget in GBP/u);
    await budget.fill("2,50");
    await budget.press("Tab");
    await expect(budget).toHaveAttribute("aria-invalid", "true");
    await shot(page, budget, "l-event-budget", size);
    await standsClear(page);
  });
}

test("a number field, as the older panel's was, loses the comma without a word", async ({ page }) => {
  await page.setContent("<label>Amount <input type=number step=0.01></label>");
  const field = page.getByLabel("Amount");
  await field.focus();
  await page.keyboard.type("42,50");
  console.log(`NUMBER FIELD after typing 42,50: ${JSON.stringify(await field.evaluate((input: HTMLInputElement) => [input.value, input.validity.badInput]))}`);
});
