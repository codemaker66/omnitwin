import { earlierPageOf, type SentEmail, type SentSupplierPass, type SupplierPassEmailed } from "@omnitwin/types";
import type { SupplierPassBoard, SupplierPassSummary } from "../../../api/supplier-coordination.js";

// The board and the passes that the tests of supplier passes start from. December, so the venue's clock
// (Europe/London) reads the same as UTC.
export const EVENT_ID = "00000000-0000-4000-8000-00000000e001";
export const HANDOFF_ID = "00000000-0000-4000-8000-00000000d001";
export const CATERER = "00000000-0000-4000-8000-000000005001";
export const BAND = "00000000-0000-4000-8000-000000005002";
export const INS_CATERER = "00000000-0000-4000-8000-000000006001";
export const INS_BAND = "00000000-0000-4000-8000-000000006002";
export const INS_NOTE = "00000000-0000-4000-8000-000000006003";
export const CATERER_PASS = "00000000-0000-4000-8000-000000007001";
export const NEW_PASS = "00000000-0000-4000-8000-000000007002";
export const ARRIVAL = "00000000-0000-4000-8000-000000008001";
export const MADE = "2026-12-01T14:02:00.000Z";
export const NOW = "2026-12-01T14:05:00.000Z";
export const MAKER = { name: "Isla Reid", phone: "0141 496 0100" } as const;

export function pass(overrides: Partial<SupplierPassSummary> = {}): SupplierPassSummary {
  // An API that says what became of an email says too what its supplier may have had of the pass: here, by its one link.
  const { emailed: byEmail, link } = overrides;
  const reached = byEmail === undefined ? {} : { reached: earlierPageOf({ emailed: byEmail?.email ?? null, handedOut: link !== null }) };
  return {
    id: CATERER_PASS, title: "Clyde Catering", supplierId: CATERER, supplierName: "Clyde Catering",
    contactName: "Rowan", contactEmail: "bookings@clyde.example", contactPhone: null,
    status: "issued", live: true, createdAt: MADE, issuedAt: MADE,
    expiresAt: "2026-12-12T23:00:00.000Z", expiryAssumed: false, revokedAt: null,
    builtFromCompiledAt: "2026-12-01T09:00:00.000Z", planChangedAt: null, madeBy: MAKER,
    items: [{ title: "Catering notes", arrivalWindow: null }],
    link: { tokenPrefix: "abcdefgh", createdAt: MADE, expiresAt: "2026-12-12T23:00:00.000Z", revokedAt: null, lastViewedAt: null },
    openedAt: null, acknowledgements: [], ...reached, ...overrides,
  };
}

/** An event on Saturday 5 December, with a caterer and a band on its plan. */
export function board(overrides: Partial<SupplierPassBoard> = {}): SupplierPassBoard {
  return {
    eventId: EVENT_ID, venueName: "Trades Hall Glasgow", venueAddress: "85 Glassford Street, Glasgow G1 1UH", venueTimeZone: "Europe/London",
    eventStartsAt: "2026-12-05T13:00:00.000Z", eventLastMomentAt: "2026-12-05T23:00:00.000Z", rooms: ["Grand Hall"],
    defaultExpiresAt: "2026-12-12T23:00:00.000Z", latestExpiresAt: "2027-01-04T23:00:00.000Z",
    canIssue: true, handoff: { id: HANDOFF_ID, compiledAt: "2026-12-01T09:00:00.000Z" }, issuer: MAKER,
    scope: [
      { instructionId: INS_CATERER, supplierId: CATERER, category: "catering", title: "Catering notes", detail: "Two sittings.", arrivalWindow: null },
      { instructionId: INS_BAND, supplierId: BAND, category: "music", title: "Band load-in", detail: "Use the service lift.", arrivalWindow: "15:00-15:30" },
      { instructionId: INS_NOTE, supplierId: null, category: "logistics", title: "Load-in access notes", detail: "Side door; clear the pavement by 08:30.", arrivalWindow: null },
    ],
    suppliers: [
      { id: CATERER, name: "Clyde Catering", category: "catering", contactName: "Rowan", email: "bookings@clyde.example", phone: null },
      { id: BAND, name: "The Ceilidh Collective", category: "music", contactName: "Ali", email: null, phone: "0141 496 0122" },
    ],
    passes: [], ...overrides,
  };
}

// --- Where passes go by email ----------------------------------------------------

export const EMAIL_ID = "00000000-0000-4000-8000-000000009001";
export const SENT_AT = "2026-12-01T14:05:00.000Z";
const SENT: SentEmail = { state: "sent", sentAt: SENT_AT, why: null, canSendAgain: false };

/** The email that carried a pass's newest link. */
export function emailed(email: Partial<SentEmail> = {}, over: Partial<SupplierPassEmailed> = {}): SupplierPassEmailed {
  return { id: EMAIL_ID, to: "bookings@clyde.example", sentByName: "Isla Reid", writtenAt: SENT_AT, email: { ...SENT, ...email }, ...over };
}

/** The same event on an API that emails passes, with the caterer on its Day Board. */
export function emailingBoard(overrides: Partial<SupplierPassBoard> = {}): SupplierPassBoard {
  return board({
    emailing: { refusal: null, testVenue: false, answersTo: "events@venue.test" },
    eventLines: { catering: [], arrivals: [{ id: ARRIVAL, supplierName: "Clyde Catering", category: "catering", arrivalWindow: "14:30, the side door" }] },
    ...overrides,
  });
}

/** What the API answers a press with. */
export function sentPass(email: Partial<SentEmail> = {}, over: Partial<SentSupplierPass> = {}): SentSupplierPass {
  return {
    packId: NEW_PASS, emailed: emailed(email), replay: false, closedEarlier: false,
    said: {
      venueName: "Trades Hall Glasgow", day: "Saturday 5 December", rooms: "Grand Hall",
      arrivals: [{ title: "Your arrival", window: "14:30, the side door" }],
      address: "85 Glassford Street, Glasgow G1 1UH", contact: MAKER, until: "Sat 12 Dec",
    },
    ...over,
  };
}
