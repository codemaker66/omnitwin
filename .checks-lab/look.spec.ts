import { expect, test, type Page, type Route } from "@playwright/test";
import {
  ProposalVersionPayloadSchema, SendProposalEmailSchema,
  type ProposalEmail, type ProposalEmails, type ProposalEvent, type ProposalFacts, type ProposalTemplate, type ProposalTemplateLine, type ProposalVersionPayload,
} from "@omnitwin/types";
import type { Opportunity } from "../src/api/crm.js";
import type { Enquiry } from "../src/api/enquiries.js";
import type { PricingRule } from "../src/api/pricing.js";
import type { DeskProposal } from "../src/api/proposals.js";
import { repliesAnswered } from "./support/enquiry-replies.js";
import { unreadableText } from "./support/readability.js";

// Pictures of "Write the proposal": the enquiry with its button in each state, the press at work and refused, and the Proposals desk as it is
// landed on (the question standing, several templates, none, a gap to fill, no answer), at 390 and 1440 px. Put beside the browser stories
// (packages/web/e2e/) to run; LAB_OUT names the folder. Every name, date and price is made up. Each picture is also read: nothing under 12 px
// or 4.5 to 1, no press lower than 44 px, nothing wider than the screen; and the button is in sight without scrolling wherever it is offered.
test.use({ locale: "en-GB", timezoneId: "Europe/London", launchOptions: { args: ["--lang=en-GB"] }, serviceWorkers: "block" });
const OUT = process.env["LAB_OUT"] ?? "test-results";
const API = "http://localhost:3001";
const WIDTHS = [390, 1440] as const;
const id = (n: number): string => `00000000-0000-4000-8000-${String(960_000 + n).padStart(12, "0")}`;
const [VENUE, HALL, GARDEN, ENQUIRY, DEAL, PROPOSAL, STAFF, HIRE, BREAKFAST, PIPER] = [id(1), id(2), id(3), id(4), id(5), id(6), id(7), id(8), id(9), id(10)];
const NOW = "2026-10-06T09:00:00.000Z";
const CLIENT = "Ailsa Renwick";
const EMAIL = "ailsa.renwick@example.test";
const FACTS: ProposalFacts = { eventDate: "2027-05-15", guestCount: 62, occasion: "wedding", roomName: "Garden Room", roomSlug: "garden-room" };

const enquiry = (state: string): Enquiry => ({
  id: ENQUIRY, venueId: VENUE, spaceId: GARDEN, configurationId: null, userId: null, guestEmail: EMAIL, guestPhone: "0141 496 0000", guestName: CLIENT, state, name: CLIENT, email: EMAIL,
  preferredDate: FACTS.eventDate, eventType: "wedding", estimatedGuests: 62, source: "walkthrough", roomChosen: true, createdAt: "2026-10-05T14:20:00.000Z", updatedAt: "2026-10-05T14:20:00.000Z",
  message: "Hello, we would love to have our wedding breakfast in the Garden Room on 15 May. There will be about 62 of us, and one of my aunts uses a wheelchair. Could you tell us what it would come to?",
});
const DEALT: Opportunity = {
  id: DEAL, venueId: VENUE, clientAccountId: null, primaryContactId: null, sourceEnquiryId: ENQUIRY, ownerUserId: STAFF, title: `Wedding — ${CLIENT}`, stage: "proposal_drafting", eventType: "wedding",
  preferredDate: FACTS.eventDate, guestCount: 62, estimatedValueMinor: 0, currency: "GBP", nextAction: "Send the proposal.", nextActionDueAt: null, createdAt: NOW, updatedAt: NOW, closedAt: null, deletedAt: null,
};
const drafted: DeskProposal = {
  id: PROPOSAL, venueId: VENUE, opportunityId: DEAL, enquiryId: ENQUIRY, configurationId: null, title: `Wedding — ${CLIENT} proposal`, status: "draft", currentVersion: 0, shareCode: null, sentAt: null,
  createdBy: STAFF, createdAt: NOW, updatedAt: NOW, deletedAt: null, dealTitle: DEALT.title, clientName: CLIENT, eventDate: FACTS.eventDate, guestCount: 62, eventType: "wedding",
  latestTotalMinor: null, latestCurrency: null, linkOpenedAt: null, sentVersion: null, lastSentAt: null, hasLink: false, linkOpen: false,
};

const rule = (over: Partial<PricingRule> & Pick<PricingRule, "id" | "name" | "amount">): PricingRule => ({
  venueId: VENUE, spaceId: null, type: "flat_rate", currency: "GBP", minHours: null, minGuests: null, tiers: null, dayOfWeekModifiers: null, seasonalModifiers: null, isActive: true, validFrom: null, validTo: null, ...over,
});
const PRICES = [rule({ id: HIRE, name: "Garden Room hire", amount: "600.00", spaceId: GARDEN }), rule({ id: BREAKFAST, name: "Wedding breakfast", amount: "48.75", type: "per_head" })];
const LINES: readonly ProposalTemplateLine[] = [
  { kind: "price_list", pricingRuleId: HIRE, name: "Garden Room hire", ruleType: "flat_rate", quantity: 1 }, { kind: "price_list", pricingRuleId: BREAKFAST, name: "Wedding breakfast", ruleType: "per_head", quantity: null },
];
let made = 0;
const template = (over: Partial<ProposalTemplate> = {}): ProposalTemplate => ({
  id: id(300 + (made += 1)), venueId: VENUE, spaceId: GARDEN, roomName: "Garden Room", roomListed: true, occasion: "wedding", name: "Garden Room wedding", readable: true, createdAt: NOW, updatedAt: NOW, updatedByName: "Catherine Tait",
  message: "Thank you for thinking of us for your wedding. The Garden Room is yours from ten in the morning, and the breakfast is served at the tables.", lines: [...LINES], ...over,
});
const SEVERAL = [
  template(), template({ name: "Garden Room wedding, evening guests too" }), template({ name: "Small wedding, Garden Room and terrace" }), template({ name: "Any wedding", spaceId: null, roomName: null }),
  template({ name: "Grand Hall ceilidh", spaceId: HALL, roomName: "Grand Hall", occasion: "ceilidh" }),
];

type Call = "press" | "event" | "templates" | "prices" | "save" | "emails";
type Instead = "waits" | "cut off" | "older server" | readonly [status: number, code: string, words: string];
interface House {
  state: string;
  templates: readonly ProposalTemplate[];
  /** The enquiry's deal has a proposal in hand already. */
  had: boolean;
  noAddress: boolean;
  letterGoes: boolean;
  /** What the event's page says beside the facts: where the Diary has them, and who asked. */
  beside: Pick<ProposalEvent, "booked" | "askedBy">;
  instead: Partial<Record<Call, Instead>>;
}

async function visit(page: Page, width: number, given: Partial<House>): Promise<House> {
  const house: House = { state: "approved", templates: [template()], had: false, noAddress: false, letterGoes: true, beside: {}, instead: {}, ...given };
  let row: DeskProposal = house.had ? { ...drafted, currentVersion: 1 } : drafted;
  let saved: ProposalVersionPayload | null = house.had ? ProposalVersionPayloadSchema.parse({
    schemaVersion: "venviewer.proposal-version.v1", title: drafted.title, clientMessage: "Thank you for coming to see us on Friday.", configurationId: null, layoutRevision: null, capacityNote: null,
    quote: { quoteId: null, currency: "GBP", subtotalMinor: 60_000, totalMinor: 60_000, lineItems: [{ description: "Garden Room hire", quantity: 1, unitAmountMinor: 60_000, lineTotalMinor: 60_000 }] },
  }) : null;
  let there = house.had;
  const letters: ProposalEmail[] = [];
  await page.setViewportSize({ width, height: width < 760 ? 844 : 900 });
  await page.clock.setFixedTime(new Date(NOW));
  await page.addInitScript(({ venueId, staffId }) => {
    Object.defineProperty(window, "__OMNITWIN_E2E__", { value: true, writable: false });
    Object.defineProperty(window, "__OMNITWIN_SEED_USER__", { value: { id: staffId, email: "saoirse@venue.test", role: "sales", platformRole: "none", venueId, name: "Saoirse Sales" }, writable: false });
  }, { venueId: VENUE, staffId: STAFF });

  const version = (): unknown => ({ id: id(20), proposalId: PROPOSAL, version: row.currentVersion, sourceHash: "a".repeat(64), createdBy: STAFF, createdAt: NOW, payload: { ...saved, facts: FACTS } });
  const emails = (): ProposalEmails => ({
    proposalId: PROPOSAL, status: row.status as ProposalEmails["status"], emails: letters, seen: letters.map((one) => one.id),
    sending: {
      refusal: house.noAddress ? { code: "NO_ADDRESS", error: "There is no email address for this client, so the proposal cannot be emailed. Add one to their deal or their enquiry." } : null, name: CLIENT, to: house.noAddress ? null : EMAIL, answersTo: "events@venue.test", testVenue: false, version: row.currentVersion,
      letter: row.currentVersion === 0 ? null : {
        subject: `Your proposal from Trades Hall Glasgow: ${row.title}`,
        paragraphs: ["Dear Ailsa,", saved?.clientMessage ?? "Here is our proposal for your wedding.", "Read your proposal", "You can also reply to this email. It reaches Trades Hall Glasgow."],
      },
    },
  });

  await page.route(`${API}/**`, async (route: Route): Promise<void> => {
    if (repliesAnswered(route)) return;
    const request = route.request(), { pathname } = new URL(request.url()), post = request.method() === "POST";
    const data = (value: unknown, status = 200): Promise<void> => route.fulfill({ status, json: { data: value } });
    /** Answers as this scene has it, or as the API does. */
    const by = async (call: Call, answers: () => Promise<void>): Promise<void> => {
      const instead = house.instead[call];
      if (instead === undefined) return answers();
      if (instead === "waits") return undefined;
      if (instead === "cut off") return route.abort("connectionreset");
      if (instead === "older server") return route.fulfill({ status: 404, json: { error: `Route ${request.method()} ${pathname} not found.`, code: "NOT_FOUND" } });
      return route.fulfill({ status: instead[0], json: { code: instead[1], error: instead[2] } });
    };
    const rooms = [{ id: HALL, name: "Grand Hall", slug: "grand-hall" }, { id: GARDEN, name: "Garden Room", slug: "garden-room" }].map((one) => ({ ...one, venueId: VENUE, widthM: "14", lengthM: "7", heightM: "4", floorPlanOutline: [] }));
    const venue = { id: VENUE, name: "Trades Hall Glasgow", slug: "trades-hall", address: "85 Glassford Street", logoUrl: null, brandColour: null, timezone: "Europe/London", spaces: rooms };
    switch (pathname) {
      case "/enquiries": return route.fulfill({ json: { data: [enquiry(house.state)], meta: { total: 1, limit: 20, offset: 0, order: "created_desc" } } });
      case `/enquiries/${ENQUIRY}`: return data(enquiry(house.state));
      case `/enquiries/${ENQUIRY}/history`: return data([]);
      case `/crm/from-enquiry/${ENQUIRY}/proposal`: return by("press", () => {
        const created = !there;
        there = true;
        return data({ proposal: row, opportunity: DEALT, created }, created ? 201 : 200);
      });
      case "/proposals/desk": return route.fulfill({ json: { data: there ? [row] : [], meta: { total: there ? 1 : 0, limit: 50, offset: 0 }, statusCounts: there ? { [row.status]: 1 } : {} } });
      case `/proposals/${PROPOSAL}`: return data(row);
      case `/proposals/${PROPOSAL}/history`: case `/proposals/${PROPOSAL}/comments`: return data([]);
      case `/proposals/${PROPOSAL}/event`: return by("event", () => data({ facts: FACTS, spaceId: GARDEN, ...house.beside }));
      case `/proposals/${PROPOSAL}/versions/next`: return data({ basedOn: row.currentVersion, layout: "none", facts: { saved: saved === null ? null : FACTS, now: FACTS }, basis: "b".repeat(64) });
      case `/proposals/${PROPOSAL}/versions/latest`: return saved === null ? route.fulfill({ status: 404, json: { error: "No version", code: "NOT_FOUND" } }) : data(version());
      case `/proposals/${PROPOSAL}/versions`: return by("save", () => {
        saved = ProposalVersionPayloadSchema.parse(request.postDataJSON());
        row = { ...row, currentVersion: row.currentVersion + 1, latestTotalMinor: saved.quote?.totalMinor ?? null, latestCurrency: saved.quote === null ? null : "GBP" };
        return data(version(), 201);
      });
      case `/proposals/${PROPOSAL}/emails`: {
        if (!post) return data(emails());
        return by("emails", () => {
          const press = SendProposalEmailSchema.parse(request.postDataJSON());
          const kept: ProposalEmail = {
            id: id(30), version: press.version, to: EMAIL, sentBy: { id: STAFF, name: "Saoirse Sales" }, writtenAt: NOW, openedAt: null,
            email: house.letterGoes ? { state: "sent", sentAt: NOW, why: null, canSendAgain: false } : { state: "going", sentAt: null, why: null, canSendAgain: false },
          };
          letters.unshift(kept);
          if (house.letterGoes) row = { ...row, status: "sent", sentVersion: press.version, sentAt: NOW, lastSentAt: NOW, hasLink: true, linkOpen: true };
          return data({ email: kept, replay: false, status: row.status, seen: letters.map((one) => one.id) }, 201);
        });
      }
      case "/quotes": {
        const { lineItems } = request.postDataJSON() as { lineItems: { description: string; quantity: number; unitAmountMinor: number }[] };
        const items = lineItems.map((line, at) => ({ id: id(40 + at), quoteId: id(39), pricingRuleId: null, sortOrder: at, ...line, lineTotalMinor: line.quantity * line.unitAmountMinor }));
        const total = items.reduce((sum, line) => sum + line.lineTotalMinor, 0);
        return data({
          id: id(39), venueId: VENUE, opportunityId: DEAL, proposalId: PROPOSAL, enquiryId: null, spaceId: null, name: "Quote", status: "draft", currency: "GBP", subtotalMinor: total, totalMinor: total, validUntil: null,
          supersededByQuoteId: null, notes: null, createdBy: STAFF, createdAt: NOW, updatedAt: NOW, deletedAt: null, lineItems: items,
        }, 201);
      }
      case `/venues/${VENUE}/proposal-templates`: return by("templates", () => data(house.templates));
      case `/venues/${VENUE}/pricing`: return by("prices", () => data(PRICES));
      case `/venues/${VENUE}/spaces`: return data(rooms);
      case `/venues/${VENUE}`: return data(venue);
      case "/venues": return data([venue]);
      case "/bookings": case "/notifications": return data([]);
      case "/notifications/unread-count": return data({ unread: 0 });
      case "/ai/status": return data({ configured: false, provider: null, model: null, disabledReason: "No AI provider is configured." });
      case "/calendar": return data({
        venueId: VENUE, range: { from: "2027-05-14T23:00:00.000Z", to: "2027-05-15T23:00:00.000Z" }, rooms: rooms.map(({ id: roomId, name, slug }, sortOrder) => ({ id: roomId, name, slug, sortOrder })), entries: [],
        conflicts: { conflicts: [], checks: { inkDoubleBook: { status: "checked" }, holdOverlap: { status: "checked" }, turnaround: { status: "checked", uncoveredPairCount: 0, detail: "Every gap is covered by a turnaround rule." } } },
        turnaroundRules: [], decisionsDue: { holds: [], total: 0 }, nextActionsDue: { holds: [], total: 0 }, contested: { dates: [], total: 0 },
      });
      default: return route.fulfill({ status: 404, json: { error: `Not mocked: ${pathname}`, code: "NOT_FOUND" } });
    }
  });
  await page.goto("/dashboard?view=enquiries");
  await page.getByRole("button", { name: new RegExp(`^${CLIENT},`, "u") }).click();
  await expect(page.getByRole("region", { name: CLIENT })).toBeVisible();
  return house;
}

/** The picture as the person has it, the whole page, and what is wrong with either. */
/** Lower than a finger, or greyed as they cannot be pressed, on the live version as well: not this change's. */
const STOOD_BEFORE = /^\s*(?:Previous|Next|Close (?:proposal|enquiry)|Back to (?:proposals|enquiries)|Read them again|Show less|ailsa\.renwick@|0141 )/u;
const GREYED_BEFORE = /button\.enq-back "(?:Previous|Next)"/u;
async function look(page: Page, name: string, width: number, scope: string): Promise<void> {
  await page.evaluate(() => document.fonts.ready);
  // The house glides to where the keyboard goes: the picture is of where it comes to rest.
  await page.evaluate(() => new Promise<void>((done) => {
    let still = 0, last = "";
    const drawn = (): void => {
      const now = [window.scrollY, ...[...document.querySelectorAll(".enq-panel")].map((one) => one.scrollTop)].join();
      still = now === last ? still + 1 : 0;
      last = now;
      if (still > 20) done(); else requestAnimationFrame(drawn);
    };
    drawn();
  }));
  await page.screenshot({ path: `${OUT}/${name}-${String(width)}-seen.png` });
  await page.screenshot({ path: `${OUT}/${name}-${String(width)}.png`, fullPage: true });
  const low = await page.locator(scope).locator("a:visible, button:visible, textarea:visible, input:visible, summary:visible").evaluateAll((all) => all
    .map((one) => [one.getAttribute("aria-label") ?? one.textContent ?? "", Math.round(one.getBoundingClientRect().height * 10) / 10] as const).filter(([, tall]) => tall > 1 && tall < 44).map(([words, tall]) => `${words}: ${String(tall)} px`));
  const wide = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect.soft(low.filter((one) => !STOOD_BEFORE.test(one)), `${name} at ${String(width)}: presses lower than a finger`).toEqual([]);
  expect.soft(wide, `${name} at ${String(width)}: wider than the screen by`).toBeLessThanOrEqual(0);
  expect.soft((await unreadableText(page, scope, `${name} at ${String(width)}`)).filter((one) => !GREYED_BEFORE.test(one))).toEqual([]);
  // The keyboard rests on something that is there: never on the page itself.
  expect.soft(await page.evaluate(() => document.activeElement?.tagName ?? "nothing"), `${name} at ${String(width)}: the keyboard`).not.toBe("BODY");
}

const button = (page: Page): ReturnType<Page["getByTestId"]> => page.getByTestId("write-proposal");
/** Inside the first screen, below nothing that covers it. */
async function inSight(page: Page, name: string): Promise<void> {
  const box = await button(page).boundingBox(), height = page.viewportSize()?.height ?? 0;
  expect.soft(box, `${name}: the button is there`).not.toBeNull();
  if (box !== null) expect.soft(box.y >= 0 && box.y + box.height <= height, `${name}: in sight without scrolling, at ${String(Math.round(box.y))} of ${String(height)}`).toBe(true);
}
const CLOSED = [422, "ENQUIRY_CLOSED", "The client has withdrawn this enquiry, so no proposal was started."] as const;
const OPEN_DEAL = [409, "EVENT_HAS_OPEN_DEAL", "An open or won deal already stands for this enquiry's event, or an open one is waiting for it. Close or archive that one first, or make this deal without the enquiry."] as const;

for (const width of WIDTHS) {
  test(`the enquiry at ${String(width)}`, async ({ context }) => {
    test.setTimeout(240_000);
    const scene = async (name: string, given: Partial<House>, act?: (page: Page, house: House) => Promise<void>): Promise<void> => {
      const page = await context.newPage();
      const house = await visit(page, width, given);
      await act?.(page, house);
      await look(page, name, width, ".enq-panel");
      await page.close();
    };
    for (const state of ["submitted", "under_review", "approved"]) await scene(`enquiry-${state}`, { state }, (page) => inSight(page, `${state} at ${String(width)}`));
    await scene("enquiry-making", { instead: { press: "waits" } }, async (page) => { await button(page).click(); await expect(button(page)).toHaveText("Making the proposal…"); });
    const refused: readonly (readonly [name: string, state: string, press: Instead, words: RegExp])[] = [
      ["no-answer", "submitted", "cut off", /^No clear answer came/u], ["older-server", "approved", "older server", /^This needs a moment/u],
      ["open-deal", "approved", OPEN_DEAL, /^An open or won deal already stands/u], ["sign-in-expired", "under_review", [401, "UNAUTHORIZED", "Sign in"], /^Your sign-in has expired/u],
    ];
    for (const [name, state, press, words] of refused) {
      await scene(`enquiry-${name}`, { state, instead: { press } }, async (page) => { await button(page).click(); await expect(page.getByTestId("write-proposal-failure")).toHaveText(words); });
    }
    await scene("enquiry-withdrawn-meanwhile", { state: "submitted", instead: { press: CLOSED } }, async (page, house) => {
      house.state = "withdrawn";
      await button(page).click();
      await expect(page.getByTestId("write-proposal-failure")).toHaveText(CLOSED[2]);
      await expect(button(page)).toHaveCount(0);
    });
  });

  test(`the proposal at ${String(width)}`, async ({ context }) => {
    test.setTimeout(300_000);
    const scene = async (name: string, given: Partial<House>, act: (page: Page, house: House) => Promise<void>): Promise<void> => {
      const page = await context.newPage();
      const house = await visit(page, width, given);
      await button(page).click();
      await expect(page).toHaveURL(new RegExp(`proposal=${PROPOSAL}`, "u"));
      await act(page, house);
      await look(page, name, width, ".enq-panel");
      await page.close();
    };
    const say = (page: Page, words: string | RegExp): Promise<void> => expect(page.locator(".enq-panel")).toContainText(words, { timeout: 30_000 });
    const question = (page: Page): Promise<void> => expect(page.getByTestId("send-glance")).toBeVisible({ timeout: 30_000 });
    await scene("landed-question", {}, async (page) => { await question(page); await say(page, "Nothing has gone to the client."); await expect(page.getByTestId("send-glance")).toContainText("£3,622.50"); });
    await scene("landed-sent", {}, async (page) => { await question(page); await page.getByRole("button", { name: "Send it by email" }).click(); await expect(page.getByTestId("email-question")).toHaveCount(0); });
    await scene("landed-letter-on-its-way", { letterGoes: false }, async (page) => { await question(page); await page.getByRole("button", { name: "Send it by email" }).click(); await expect(page.getByTestId("email-question")).toHaveCount(0); });
    await scene("landed-no-address", { noAddress: true }, question);
    await scene("landed-looking", { instead: { templates: "waits" } }, (page) => say(page, "Looking for the template that fits this event…"));
    await scene("landed-saving", { instead: { save: "waits" } }, (page) => say(page, "Saving version 1…"));
    await scene("landed-several", { templates: SEVERAL }, (page) => say(page, "Three templates fit this event best. Choose one."));
    await scene("landed-none-fits", { templates: SEVERAL.slice(-1) }, (page) => say(page, "No template fits this event, so the proposal starts blank."));
    await scene("landed-no-templates", { templates: [] }, (page) => say(page, "The venue has no templates yet"));
    await scene("landed-gap", { templates: [template({ lines: [...LINES, { kind: "price_list", pricingRuleId: PIPER, name: "Piper", ruleType: "flat_rate", quantity: 1 }] })] }, (page) => say(page, "Version 1 is not saved yet"));
    await scene("landed-had-one", { had: true }, (page) => say(page, "This enquiry already has a proposal. Here it is."));
    await scene("landed-event-not-read", { instead: { event: "cut off" } }, (page) => say(page, "The event's details could not be read"));
    await scene("landed-templates-not-read", { instead: { templates: "cut off" } }, (page) => say(page, "The templates could not be read"));
    await scene("landed-prices-not-read", { instead: { prices: "cut off" } }, (page) => say(page, "The price list could not be read"));
    await scene("landed-not-saved", { instead: { save: "cut off" } }, (page) => say(page, "we could not confirm whether version 1 saved"));
    await scene("landed-refused-save", { instead: { save: [422, "VALIDATION_ERROR", "This version cannot be saved."] } }, (page) => say(page, "but version 1 did not save"));
    await scene("landed-booked-elsewhere", { beside: { booked: [{ spaceId: HALL, roomName: "Grand Hall", day: "2027-05-22" }], askedBy: CLIENT } }, (page) => say(page, "In the Diary this client is booked for the Grand Hall on Saturday 22 May 2027."));
    await scene("landed-asked-by-another", { beside: { booked: [], askedBy: "Morag Sinclair" } }, async (page) => { await question(page); await say(page, "The enquiry is from Morag Sinclair"); });
    await scene("landed-message-gap", { templates: [template({ message: "Thank you for thinking of us. The Garden Room is yours from [TIME], and the breakfast is served at the tables." })] }, (page) => say(page, "The message still has something to fill in: [TIME]"));
  });
}
