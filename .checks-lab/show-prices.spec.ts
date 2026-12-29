import { expect, test, type Page } from "@playwright/test";
import type { DepositRequestView, ProposalEvent, ProposalTemplate } from "@omnitwin/types";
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
        title: "Crawford wedding proposal", clientMessage: "Thank you for coming to see us. Here is the day as we spoke of it, with dinner and dancing in the Grand Hall.",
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


// Pictures of the guests guaranteed beside a price, at phone and desktop size. Every name and figure is made up.
const OUT = process.env.LAB_OUT ?? "test-results";
const CLIENT_TOKEN = "clientPricesToken_0123456789abcdefghijklmnopqrstuv";
const FACTS = { eventDate: "2027-06-05", guestCount: 160, occasion: "wedding", roomName: "Grand Hall", roomSlug: "grand-hall" };
const GRAND_HALL = "00000000-0000-4000-8000-00000000c001";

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

function quoted(quantity: number, unit = 8_750) {
  const dinner = quantity * unit;
  return { quoteId: null, currency: "GBP" as const, subtotalMinor: 440_000 + dinner, totalMinor: 440_000 + dinner, lineItems: [
    { description: "Grand Hall hire", quantity: 1, unitAmountMinor: 440_000, lineTotalMinor: 440_000 },
    { description: "Dinner", quantity, unitAmountMinor: unit, lineTotalMinor: dinner },
  ] };
}

for (const width of [390, 1440]) {
  const height = width < 500 ? 844 : 1000;

  test(`the desk writes the next quote for the number guaranteed, at ${String(width)}`, async ({ page }) => {
    const now = { ...FACTS, guestsGuaranteed: 140 };
    const emulator = await openDesk(page, width, height, {
      rooms: [{ id: GRAND_HALL, venueId: VENUE_ID, name: "Grand Hall", slug: "grand-hall", widthM: "21", lengthM: "10.5", heightM: "7", floorPlanOutline: [] }],
      prices: ([["4", "Drinks reception", "12.50"], ["5", "Dinner", "87.50"]] as const).map(([last, name, amount]) => ({
        id: `00000000-0000-4000-8000-00000000b00${last}`, venueId: VENUE_ID, spaceId: null, name, type: "per_head", amount, currency: "GBP",
        minHours: null, minGuests: null, tiers: null, dayOfWeekModifiers: null, seasonalModifiers: null, isActive: true, validFrom: null, validTo: null })),
      events: { [CRAWFORD]: { facts: now, spaceId: GRAND_HALL } },
    });
    const crawford = emulator.proposals.get(CRAWFORD);
    if (crawford === undefined) throw new Error("no Crawford proposal");
    emulator.proposals.set(CRAWFORD, { ...crawford, guestsGuaranteed: 140 });
    await page.route(`${API}/proposals/${CRAWFORD}/versions/next`, (route) => {
      void route.fulfill({ json: { data: { basedOn: 1, layout: "none", facts: { saved: FACTS, now }, basis: "0".repeat(64) } } });
    });
    await page.route(`${API}/venues/${VENUE_ID}/billing-details`, (route) => { void route.fulfill({ json: { data: { legalName: null, billingAddress: null, companyNumber: null, billContact: null, vat: null, revision: 0, updatedAt: null, updatedBy: null } } }); });
    await page.route(`${API}/venues/${VENUE_ID}/pricing**`, (route) => { void route.fulfill({ json: { data: emulator.prices, vat: null } }); });
    await page.goto("/dashboard?view=proposals");
    await expect(page.getByText("160 guests, 140 guaranteed").first()).toBeVisible();
    await look(page, "desk-list", width, "button[data-proposal-id]");
    await page.goto(`/dashboard?view=proposals&proposal=${CRAWFORD}`);
    const composer = page.getByTestId("composer");
    // Over the lines, what the list goes by; under them, once something of theirs stands on the list, those for another number.
    await expect(composer.getByTestId("priced-for")).toHaveText("The price list goes by the 140 guests guaranteed; 160 are expected.");
    await expect(composer.getByTestId("composer-start")).toContainText("the guest count from 160 to 160 expected, 140 guaranteed");
    await look(page, "desk-written-for-expected", width, "[data-testid=composer]");
    await composer.getByRole("button", { name: "Add from price list" }).click();
    await composer.getByRole("button", { name: /^Drinks reception/u }).click();
    await expect(composer.getByTestId("quote-qty-2")).toHaveValue("140");
    await expect(composer.getByTestId("other-numbers")).toHaveText("Not every line from the price list is for the 140 guaranteed: Dinner for 160.");
    await show(page, "price-desk", width, width < 500 ? "[data-testid=quote-desc-1]" : "[data-testid=priced-for]", 1240);
    await composer.getByTestId("quote-qty-2").fill("120");
    await expect(composer.getByTestId("other-numbers")).toHaveText("Not every line from the price list is for the 140 guaranteed: Dinner for 160 and Drinks reception for 120.");
    await look(page, "desk-written-for-guaranteed", width, "[data-testid=composer] [data-testid=other-numbers]", "[data-testid=composer]");
  });

  test(`the desk says a sent quote was for another number, at ${String(width)}`, async ({ page }) => {
    const emulator = await openDesk(page, width, height, { accepted: true });
    const facts = { ...FACTS, eventDate: "2026-11-20", guestCount: 90, occasion: "dinner" };
    const merchants = emulator.proposals.get(MERCHANTS), gala = emulator.proposals.get(GALA);
    if (merchants === undefined || gala === undefined) throw new Error("no proposal");
    emulator.proposals.set(MERCHANTS, { ...merchants, guestsGuaranteed: 85, sentVersion: 1, latestTotalMinor: 1_140_000, latestCurrency: "GBP" });
    emulator.versions.set(MERCHANTS, [version(MERCHANTS, 1, { title: "Merchants' dinner proposal", facts: { ...facts, guestsGuaranteed: 80 }, quote: quoted(80) })]);
    await page.goto(`/dashboard?view=proposals&proposal=${MERCHANTS}`);
    await expect(page.getByTestId("guaranteed-since")).toHaveText("85 guests are guaranteed now. This version was saved with 80, and stays as it was sent.");
    await look(page, "desk-sent", width, "[data-testid=guaranteed-since]", "section:has(> [data-testid=guaranteed-since]), div:has(> [data-testid=guaranteed-since])");

    const document = {
      schemaVersion: "venviewer.contract.v1", contractVersion: 1, preparedAt: "2026-10-04T10:00:00.000Z",
      venue: { name: "Trades Hall Glasgow", address: "85 Glassford Street" }, client: { name: "Ada Client", email: "ada@example.test" },
      proposal: { title: "Autumn gala proposal", version: 1, versionHash: "b".repeat(64) },
      event: { ...FACTS, eventDate: "2026-12-05", guestCount: 180, occasion: "gala", guestsGuaranteed: 150 }, quote: quoted(150), terms: "1. A deposit of 25% secures the date.",
    };
    await page.route(`${API}/proposals/${GALA}/contract`, (route) => {
      void route.fulfill({ json: { data: { acceptedVersion: 1, clientEmail: "ada@example.test", versions: [{ id: "00000000-0000-4000-8000-00000000d101", version: 1, proposalVersion: 1, createdByLabel: "Catherine Tait", createdAt: "2026-10-04T10:00:00.000Z",
        document, documentHash: "c".repeat(64), signature: null }] } } });
    });
    await page.goto(`/dashboard?view=proposals&proposal=${GALA}`);
    const text = page.getByTestId("contract-text-1");
    await text.locator("summary").click();
    await expect(text).toContainText("Dinner × 150: ");
    await look(page, "desk-contract", width, "[data-testid=contract-text-1]");
  });

  test(`the client reads which number the price is for, at ${String(width)}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    const shared = {
      title: "Crawford wedding, Grand Hall", status: "sent", sentAt: "2026-10-02T10:00:00.000Z", venueName: "Trades Hall Glasgow", venueSlug: "trades-hall-glasgow",
      venueAddress: "85 Glassford Street, Glasgow G1 1UH", preparedAt: "2026-10-02T09:30:00.000Z", facts: { ...FACTS, guestsGuaranteed: 140 }, accepted: null,
      clientMessage: "Dinner and drinks are priced for the 140 you have guaranteed.", capacityNote: null, quote: { ...quoted(140), subtotalMinor: 1_840_000, totalMinor: 1_840_000, lineItems: [...quoted(140).lineItems, { description: "Drinks reception", quantity: 140, unitAmountMinor: 1_250, lineTotalMinor: 175_000 }] }, version: 2, sentVersion: 2, linkOpen: true, comments: [],
    };
    let answer: Record<string, unknown> = shared;
    await page.route(`${API}/proposal-share/${CLIENT_TOKEN}`, (route) => { void route.fulfill({ json: { data: answer } }); });
    await page.route(`${API}/proposal-share/${CLIENT_TOKEN}/deposit`, (route) => { void route.fulfill({ status: 404, json: { error: "Not found", code: "NOT_FOUND" } }); });
    await page.route(`${API}/proposal-share/${CLIENT_TOKEN}/contract`, (route) => {
      void route.fulfill({ json: { data: { consentStatement: "I have read this contract and agree to its terms.", contract: { version: 1, documentHash: "7c1f0e5b92ad4836bb10c97de4f3a865217d90ce48fb63a1e05d7b2c8f94613e", signature: null, signable: true, document: {
        schemaVersion: "venviewer.contract.v1", contractVersion: 1, preparedAt: "2026-10-04T10:00:00.000Z", venue: { name: "Trades Hall Glasgow", address: "85 Glassford Street" },
        client: { name: "Elaine Crawford", email: "elaine@example.test" }, proposal: { title: "Crawford wedding, Grand Hall", version: 2, versionHash: "b".repeat(64) },
        event: { ...FACTS, guestsGuaranteed: 140 }, quote: quoted(140), terms: "1. A deposit of 25% secures the date." } } } } });
    });
    await page.goto(`/proposal-share/${CLIENT_TOKEN}`);
    await expect(page.getByTestId("proposal-facts")).toContainText("160 expected, 140 guaranteed");
    await look(page, "client-facts", width, "[data-testid=proposal-facts]");
    await page.getByText("Total", { exact: true }).first().scrollIntoViewIfNeeded();
    await page.screenshot({ path: `${OUT}/client-price-${String(width)}.png` });
await show(page, "price-client", width, "[data-testid=proposal-facts]", 1240);
    await page.emulateMedia({ media: "print" });
    await page.screenshot({ path: `${OUT}/client-print-${String(width)}.png`, fullPage: true });
    await page.emulateMedia({ media: "screen" });
    answer = { ...shared, status: "accepted", accepted: { by: "Elaine Crawford", at: "2026-10-03T12:00:00.000Z" } };
    await page.reload();
    await expect(page.getByTestId("contract-document")).toContainText("as quoted in version 2");
    await expect(page.getByTestId("contract-document")).toContainText("Dinner × 140: ");
    await look(page, "client-contract", width, "[data-testid=contract-document]");
  });
}
