import { StrictMode } from "react";
import { render, screen, waitFor, within, type RenderResult } from "@testing-library/react";
import { expect, vi } from "vitest";
import { ProposalVersionPayloadSchema, type ProposalEvent, type ProposalFacts, type ProposalTemplate, type ProposalTemplateLine, type ProposalVersionPayload } from "@omnitwin/types";
import type { PricingRule } from "../api/pricing.js";
import type { Space } from "../api/spaces.js";
import { ProposalsDesk } from "../components/dashboard/ProposalsDesk.js";
import type { ProposalArrival } from "../components/dashboard/proposals/start-from-enquiry.js";
import { answer, CATHERINE, DeskApi, freshPage, GALA, NOW, proposal, type Panel } from "./proposals-desk-api.js";

// ---------------------------------------------------------------------------
// The Proposals desk as "Write the proposal" on an enquiry opens it: a draft
// with nothing in it, the venue's templates and price list, and the event it
// is for, each answered as the API answers.
// ---------------------------------------------------------------------------

export const HALL = "00000000-0000-4000-8000-000000000011";
export const GARDEN = "00000000-0000-4000-8000-000000000012";
export const HIRE = "00000000-0000-4000-8000-0000000000c1";
export const DINNER_PRICE = "00000000-0000-4000-8000-0000000000c2";
const VENUE = "00000000-0000-4000-8000-000000000001";

export const FACTS: ProposalFacts = { eventDate: "2026-11-14", guestCount: 120, occasion: "wedding", roomName: "Assembly Hall", roomSlug: "assembly-hall" };

export function rule(over: Partial<PricingRule> & Pick<PricingRule, "id">): PricingRule {
  return {
    venueId: VENUE, spaceId: null, name: "Entry", type: "flat_rate", amount: "100.00", currency: "GBP", minHours: null, minGuests: null,
    tiers: null, dayOfWeekModifiers: null, seasonalModifiers: null, isActive: true, validFrom: null, validTo: null, ...over,
  };
}
const line = (pricingRuleId: string, name: string, ruleType: PricingRule["type"], quantity: number | null = null): ProposalTemplateLine =>
  ({ kind: "price_list", pricingRuleId, name, ruleType, quantity });
export const TYPED: ProposalTemplateLine = { kind: "typed", description: "Piper", quantity: 1 };

let made = 0;
export function template(over: Partial<ProposalTemplate> = {}): ProposalTemplate {
  made += 1;
  return {
    id: `00000000-0000-4000-8000-0000000f${String(made).padStart(4, "0")}`, venueId: VENUE, spaceId: HALL, roomName: "Assembly Hall", roomListed: true, occasion: "wedding",
    name: "Assembly Hall wedding", message: "Thank you for thinking of the Assembly Hall.",
    lines: [line(HIRE, "Assembly Hall hire", "flat_rate", 1), line(DINNER_PRICE, "Wedding breakfast", "per_head")],
    readable: true, createdAt: "2026-09-29T10:00:00.000Z", updatedAt: "2026-09-29T10:00:00.000Z", updatedByName: null, ...over,
  };
}

const room = (id: string, name: string, slug: string): Space =>
  ({ id, venueId: "v1", name, slug, widthM: "10", lengthM: "20", heightM: "7", floorPlanOutline: [] });

type Answers = () => Response | Promise<Response>;
/** What the page asks of a proposal that starts itself, by name. */
export type StartCall = "event" | "templates" | "prices" | "next" | "quote" | "save";

export class StartedApi extends DeskApi {
  templates: ProposalTemplate[] = [template()];
  rules: PricingRule[] = [
    rule({ id: HIRE, spaceId: HALL, name: "Assembly Hall hire", amount: "2400.00" }),
    rule({ id: DINNER_PRICE, name: "Wedding breakfast", type: "per_head", amount: "65.00" }),
  ];
  facts: ProposalFacts = FACTS;
  /** What the event's answer holds beside the facts and the room. */
  beside: Partial<Pick<ProposalEvent, "booked" | "askedBy">> = {};
  /** The latest version cannot be read. */
  unreadable = false;
  /** How one of the calls answers instead. */
  instead: Partial<Record<StartCall, Answers>> = {};
  saved: ProposalVersionPayload[] = [];

  private version(): Response {
    return answer({ data: {
      id: "version", proposalId: GALA, version: this.saved.length, sourceHash: "a".repeat(64), createdBy: CATHERINE.id, createdAt: NOW,
      payload: { ...this.saved.at(-1), facts: this.facts },
    } });
  }
  /** Keeps a version as the API does: the server's facts with the words that came. */
  keepVersion(body: unknown): Response {
    const payload = ProposalVersionPayloadSchema.parse(body);
    this.saved.push(payload);
    this.change(GALA, { currentVersion: this.saved.length, latestTotalMinor: payload.quote?.totalMinor ?? null, latestCurrency: payload.quote === null ? null : "GBP" });
    this.message = payload.clientMessage;
    return this.version();
  }

  protected override route(method: string, path: string, query: URLSearchParams, body: unknown): Response | Promise<Response> {
    const about = (end: string): boolean => path === `/proposals/${GALA}${end}`;
    if (path === "/venues/v1/spaces") return answer({ data: [room(HALL, "Assembly Hall", "assembly-hall"), room(GARDEN, "Garden Room", "garden-room")] });
    if (path === "/venues/v1/proposal-templates") return this.instead.templates?.() ?? answer({ data: this.templates });
    if (path === "/venues/v1/pricing") return this.instead.prices?.() ?? answer({ data: this.rules });
    if (about("/event")) return this.instead.event?.() ?? answer({ data: { facts: this.facts, spaceId: HALL, ...this.beside } });
    if (about("/versions/next")) return this.instead.next?.() ?? answer({ data: { basedOn: this.saved.length, layout: "same", facts: { saved: null, now: this.facts }, basis: "b".repeat(64) } });
    if (path === "/quotes" && method === "POST") return this.instead.quote?.() ?? this.quote(body as { lineItems: { description: string; quantity: number; unitAmountMinor: number }[] });
    if (about("/versions") && method === "POST") return this.instead.save?.() ?? this.keepVersion(body);
    if (about("/versions/latest") && this.unreadable) return answer({ error: "Something went wrong", code: "INTERNAL" }, 500);
    if (about("/versions/latest") && this.saved.length > 0) return this.version();
    return super.route(method, path, query, body);
  }

  private quote({ lineItems }: { lineItems: { description: string; quantity: number; unitAmountMinor: number }[] }): Response {
    const items = lineItems.map((item, at) => ({ id: `item-${String(at)}`, quoteId: "quote", pricingRuleId: null, sortOrder: at, ...item, lineTotalMinor: item.quantity * item.unitAmountMinor }));
    const total = items.reduce((sum, item) => sum + item.lineTotalMinor, 0);
    return answer({ data: {
      id: "00000000-0000-4000-8000-0000000000e9", venueId: "v1", opportunityId: null, proposalId: GALA, enquiryId: null, spaceId: null, name: "Quote", status: "draft",
      currency: "GBP", subtotalMinor: total, totalMinor: total, validUntil: null, supersededByQuoteId: null, notes: null, createdBy: CATHERINE.id,
      createdAt: NOW, updatedAt: NOW, deletedAt: null, lineItems: items,
    } }, 201);
  }
}

/** A page of its own for each case: the proposal has just been made, and nothing is in it. */
export function startedPage(): StartedApi {
  freshPage();
  const api = new StartedApi();
  api.change(GALA, { currentVersion: 0, eventDate: "2026-11-14", latestTotalMinor: null });
  vi.stubGlobal("fetch", api.fetch);
  return api;
}

/** The desk as the dashboard mounts it on the proposal: told once, and no more, that it comes from its enquiry. `twice`: on a development build,
 *  which runs every effect of a new page twice. */
export function land(arrival: Partial<ProposalArrival> | null = {}, onOpenDeal?: (id: string) => void, twice = false): RenderResult & { readonly taken: ReturnType<typeof vi.fn> } {
  const taken = vi.fn();
  const props = { proposalId: GALA, onOpenDeal };
  const told = arrival === null ? null : { proposalId: GALA, made: true, ...arrival };
  const view = render(<ProposalsDesk {...props} arrival={told} onArrivalTaken={taken} />, twice ? { wrapper: StrictMode } : {});
  view.rerender(<ProposalsDesk {...props} arrival={null} onArrivalTaken={taken} />);
  return { ...view, taken };
}

/** The proposal's own panel, once it is on screen. */
export async function panelOf(title = "Autumn gala"): Promise<Panel> {
  const heading = await screen.findByRole("heading", { level: 2, name: title });
  const section = heading.closest("section");
  if (section === null) throw new Error("No panel");
  return within(section);
}

/** Every read and save that is on its way has been answered. */
export async function settled(api: StartedApi): Promise<void> {
  let before = -1;
  await waitFor(() => {
    const now = api.asked.length;
    const same = now === before;
    before = now;
    expect(same).toBe(true);
  }, { interval: 60 });
}

export { proposal };
