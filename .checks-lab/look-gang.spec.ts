import { expect, test, type Locator, type Page } from "@playwright/test";
import {
  DecideGangwaysSchema, GANGWAY_REFUSALS, HallkeeperSheetV2Schema, SCOTTISH_GANGWAY_GUIDANCE, VALID_CONFIGURATION_REVIEW_TRANSITIONS, gangwaysHold, gangwaysHoldWords,
  type GangwayPlace, type GangwayPlaceDecision, type HallkeeperSheetV2, type ReviewGangways,
} from "@omnitwin/types";
import { unreadableOnPaper, unreadableText } from "./support/readability.js";

// Pictures of the tight gangways, at 390 and 1440 px wide: on the reviews desk with two dinners for 120, in every state
// somebody can meet; with one place, with none and with a layout that came without a list; then on the setup sheet, on
// the screen and on paper. Where the pieces stand is made for the pictures, and every width between them was measured by
// the planner's own code. NINE: twelve tables without a number, laid as if the hall's doors needed no clear floor, which
// the planner's "Lay out" does not do: nine places on three walls. ELEVEN: twelve numbered tables as somebody sets them
// down by hand, eleven places, four of them in the middle of the room. ("Lay out" for 120 sets ten tables of ten on
// today's page, five places in the middle, and nine in the new one, none.) Put beside the browser stories
// (packages/web/e2e/) to run; LAB_OUT names the folder. Every name is made up.
test.use({ locale: "en-GB", timezoneId: "Europe/London", launchOptions: { args: ["--lang=en-GB"] }, serviceWorkers: "block" });
const OUT = process.env["LAB_OUT"] ?? "test-results";
const API = "http://localhost:3001";
const id = (n: number): string => `00000000-0000-4000-8000-${String(980_000 + n).padStart(12, "0")}`;
const [VENUE, ROOM, LAYOUT, VERSION, ME, EVENT] = [id(1), id(2), id(3), id(4), id(5), id(6)];
const NOW = "2026-10-03T12:00:00.000Z";

const KINDS = [["Round Table (White Cloth)","table",1.83,1.83,"cylinder"],["Velvet Banquet Chair","chair",0.42,0.58,"box"]] as const;
const PIECES = [[0,-8.408,-3.136,0],[1,-8.408,-4.391,3.142],[1,-7.671,-4.151,2.513],[1,-7.215,-3.524,1.885],[1,-7.215,-2.748,1.257],[1,-7.671,-2.12,0.628],[1,-8.408,-1.881,0],[1,-9.146,-2.12,-0.628],[1,-9.602,-2.748,-1.257],[1,-9.602,-3.524,-1.885],[1,-9.146,-4.151,-2.513],[0,-4.204,-3.136,0],[1,-4.204,-4.391,3.142],[1,-3.466,-4.151,2.513],[1,-3.011,-3.524,1.885],[1,-3.011,-2.748,1.257],[1,-3.466,-2.12,0.628],[1,-4.204,-1.881,0],[1,-4.942,-2.12,-0.628],[1,-5.398,-2.748,-1.257],[1,-5.398,-3.524,-1.885],[1,-4.942,-4.151,-2.513],[0,0,-3.136,0],[1,0,-4.391,3.142],[1,0.738,-4.151,2.513],[1,1.194,-3.524,1.885],[1,1.194,-2.748,1.257],[1,0.738,-2.12,0.628],[1,0,-1.881,0],[1,-0.738,-2.12,-0.628],[1,-1.194,-2.748,-1.257],[1,-1.194,-3.524,-1.885],[1,-0.738,-4.151,-2.513],[0,4.204,-3.136,0],[1,4.204,-4.391,3.142],[1,4.942,-4.151,2.513],[1,5.398,-3.524,1.885],[1,5.398,-2.748,1.257],[1,4.942,-2.12,0.628],[1,4.204,-1.881,0],[1,3.466,-2.12,-0.628],[1,3.011,-2.748,-1.257],[1,3.011,-3.524,-1.885],[1,3.466,-4.151,-2.513],[0,8.408,-3.136,0],[1,8.408,-4.391,3.142],[1,9.146,-4.151,2.513],[1,9.602,-3.524,1.885],[1,9.602,-2.748,1.257],[1,9.146,-2.12,0.628],[1,8.408,-1.881,0],[1,7.671,-2.12,-0.628],[1,7.215,-2.748,-1.257],[1,7.215,-3.524,-1.885],[1,7.671,-4.151,-2.513],[0,-6.306,0,0],[1,-6.306,-1.255,3.142],[1,-5.569,-1.015,2.513],[1,-5.113,-0.388,1.885],[1,-5.113,0.388,1.257],[1,-5.569,1.015,0.628],[1,-6.306,1.255,0],[1,-7.044,1.015,-0.628],[1,-7.5,0.388,-1.257],[1,-7.5,-0.388,-1.885],[1,-7.044,-1.015,-2.513],[0,-2.102,0,0],[1,-2.102,-1.255,3.142],[1,-1.364,-1.015,2.513],[1,-0.908,-0.388,1.885],[1,-0.908,0.388,1.257],[1,-1.364,1.015,0.628],[1,-2.102,1.255,0],[1,-2.84,1.015,-0.628],[1,-3.296,0.388,-1.257],[1,-3.296,-0.388,-1.885],[1,-2.84,-1.015,-2.513],[0,2.102,0,0],[1,2.102,-1.255,3.142],[1,2.84,-1.015,2.513],[1,3.296,-0.388,1.885],[1,3.296,0.388,1.257],[1,2.84,1.015,0.628],[1,2.102,1.255,0],[1,1.364,1.015,-0.628],[1,0.908,0.388,-1.257],[1,0.908,-0.388,-1.885],[1,1.364,-1.015,-2.513],[0,6.306,0,0],[1,6.306,-1.255,3.142],[1,7.044,-1.015,2.513],[1,7.5,-0.388,1.885],[1,7.5,0.388,1.257],[1,7.044,1.015,0.628],[1,6.306,1.255,0],[1,5.569,1.015,-0.628],[1,5.113,0.388,-1.257],[1,5.113,-0.388,-1.885],[1,5.569,-1.015,-2.513],[0,-4.204,3.136,0],[1,-4.204,1.881,3.142],[1,-3.466,2.12,2.513],[1,-3.011,2.748,1.885],[1,-3.011,3.524,1.257],[1,-3.466,4.151,0.628],[1,-4.204,4.391,0],[1,-4.942,4.151,-0.628],[1,-5.398,3.524,-1.257],[1,-5.398,2.748,-1.885],[1,-4.942,2.12,-2.513],[0,0,3.136,0],[1,0,1.881,3.142],[1,0.738,2.12,2.513],[1,1.194,2.748,1.885],[1,1.194,3.524,1.257],[1,0.738,4.151,0.628],[1,0,4.391,0],[1,-0.738,4.151,-0.628],[1,-1.194,3.524,-1.257],[1,-1.194,2.748,-1.885],[1,-0.738,2.12,-2.513],[0,4.204,3.136,0],[1,4.204,1.881,3.142],[1,4.942,2.12,2.513],[1,5.398,2.748,1.885],[1,5.398,3.524,1.257],[1,4.942,4.151,0.628],[1,4.204,4.391,0],[1,3.466,4.151,-0.628],[1,3.011,3.524,-1.257],[1,3.011,2.748,-1.885],[1,3.466,2.12,-2.513]] as const;
const PLACES = [["gangway:zMin:g-1+wall:zMin",0.614,"the window wall","the round's chairs",[[-9.486,-5.295],[-7.33,-5.295],[-7.33,-4.195],[-9.486,-4.195]]],["gangway:zMin:g-13+wall:zMin",0.614,"the window wall","the round's chairs",[[-5.282,-5.295],[-3.126,-5.295],[-3.126,-4.195],[-5.282,-4.195]]],["gangway:zMax:g-109+wall:zMax",0.614,"the door wall","the round's chairs",[[-5.282,4.195],[-3.126,4.195],[-3.126,5.295],[-5.282,5.295]]],["gangway:zMin:g-25+wall:zMin",0.614,"the window wall","the round's chairs",[[-1.078,-5.295],[1.078,-5.295],[1.078,-4.195],[-1.078,-4.195]]],["gangway:zMax:g-121+wall:zMax",0.614,"the door wall","the round's chairs",[[-1.078,4.195],[1.078,4.195],[1.078,5.295],[-1.078,5.295]]],["gangway:zMin:g-37+wall:zMin",0.614,"the window wall","the round's chairs",[[3.126,-5.295],[5.282,-5.295],[5.282,-4.195],[3.126,-4.195]]],["gangway:zMax:g-133+wall:zMax",0.614,"the door wall","the round's chairs",[[3.126,4.195],[5.282,4.195],[5.282,5.295],[3.126,5.295]]],["gangway:zMin:g-49+wall:zMin",0.614,"the window wall","the round's chairs",[[7.33,-5.295],[9.486,-5.295],[9.486,-4.195],[7.33,-4.195]]],["gangway:xMin:g-1+wall:xMin",0.625,"the fireplace wall","the round's chairs",[[-10.567,-4.509],[-10.567,-1.762],[-9.467,-1.762],[-9.467,-4.509]]]] as const;
/** Twelve numbered tables set down by hand: [kind, x, z, rotationY], and for each place its two sides, its floor and which pieces narrow it. */
const BY_HAND = [[0,-7.95,-3.3,0],[1,-7.95,-4.555,3.142],[1,-7.212,-4.315,2.513],[1,-6.756,-3.688,1.885],[1,-6.756,-2.912,1.257],[1,-7.212,-2.285,0.628],[1,-7.95,-2.045,0],[1,-8.688,-2.285,-0.628],[1,-9.144,-2.912,-1.257],[1,-9.144,-3.688,-1.885],[1,-8.688,-4.315,-2.513],[0,-2.9,-3.3,0],[1,-2.9,-4.555,3.142],[1,-2.162,-4.315,2.513],[1,-1.706,-3.688,1.885],[1,-1.706,-2.912,1.257],[1,-2.162,-2.285,0.628],[1,-2.9,-2.045,0],[1,-3.638,-2.285,-0.628],[1,-4.094,-2.912,-1.257],[1,-4.094,-3.688,-1.885],[1,-3.638,-4.315,-2.513],[0,2.5,-3.3,0],[1,2.5,-4.555,3.142],[1,3.238,-4.315,2.513],[1,3.694,-3.688,1.885],[1,3.694,-2.912,1.257],[1,3.238,-2.285,0.628],[1,2.5,-2.045,0],[1,1.762,-2.285,-0.628],[1,1.306,-2.912,-1.257],[1,1.306,-3.688,-1.885],[1,1.762,-4.315,-2.513],[0,7.8,-3.3,0],[1,7.8,-4.555,3.142],[1,8.538,-4.315,2.513],[1,8.994,-3.688,1.885],[1,8.994,-2.912,1.257],[1,8.538,-2.285,0.628],[1,7.8,-2.045,0],[1,7.062,-2.285,-0.628],[1,6.606,-2.912,-1.257],[1,6.606,-3.688,-1.885],[1,7.062,-4.315,-2.513],[0,-7.95,0,0],[1,-7.95,-1.255,3.142],[1,-7.212,-1.015,2.513],[1,-6.756,-0.388,1.885],[1,-6.756,0.388,1.257],[1,-7.212,1.015,0.628],[1,-7.95,1.255,0],[1,-8.688,1.015,-0.628],[1,-9.144,0.388,-1.257],[1,-9.144,-0.388,-1.885],[1,-8.688,-1.015,-2.513],[0,-2.9,0,0],[1,-2.9,-1.255,3.142],[1,-2.162,-1.015,2.513],[1,-1.706,-0.388,1.885],[1,-1.706,0.388,1.257],[1,-2.162,1.015,0.628],[1,-2.9,1.255,0],[1,-3.638,1.015,-0.628],[1,-4.094,0.388,-1.257],[1,-4.094,-0.388,-1.885],[1,-3.638,-1.015,-2.513],[0,2.5,0,0],[1,2.5,-1.255,3.142],[1,3.238,-1.015,2.513],[1,3.694,-0.388,1.885],[1,3.694,0.388,1.257],[1,3.238,1.015,0.628],[1,2.5,1.255,0],[1,1.762,1.015,-0.628],[1,1.306,0.388,-1.257],[1,1.306,-0.388,-1.885],[1,1.762,-1.015,-2.513],[0,7.8,0,0],[1,7.8,-1.255,3.142],[1,8.538,-1.015,2.513],[1,8.994,-0.388,1.885],[1,8.994,0.388,1.257],[1,8.538,1.015,0.628],[1,7.8,1.255,0],[1,7.062,1.015,-0.628],[1,6.606,0.388,-1.257],[1,6.606,-0.388,-1.885],[1,7.062,-1.015,-2.513],[0,-7.95,3.4,0],[1,-7.95,2.145,3.142],[1,-7.212,2.385,2.513],[1,-6.756,3.012,1.885],[1,-6.756,3.788,1.257],[1,-7.212,4.415,0.628],[1,-7.95,4.655,0],[1,-8.688,4.415,-0.628],[1,-9.144,3.788,-1.257],[1,-9.144,3.012,-1.885],[1,-8.688,2.385,-2.513],[0,-2.9,3.4,0],[1,-2.9,2.145,3.142],[1,-2.162,2.385,2.513],[1,-1.706,3.012,1.885],[1,-1.706,3.788,1.257],[1,-2.162,4.415,0.628],[1,-2.9,4.655,0],[1,-3.638,4.415,-0.628],[1,-4.094,3.788,-1.257],[1,-4.094,3.012,-1.885],[1,-3.638,2.385,-2.513],[0,2.5,3.4,0],[1,2.5,2.145,3.142],[1,3.238,2.385,2.513],[1,3.694,3.012,1.885],[1,3.694,3.788,1.257],[1,3.238,4.415,0.628],[1,2.5,4.655,0],[1,1.762,4.415,-0.628],[1,1.306,3.788,-1.257],[1,1.306,3.012,-1.885],[1,1.762,2.385,-2.513],[0,7.8,3.4,0],[1,7.8,2.145,3.142],[1,8.538,2.385,2.513],[1,8.994,3.012,1.885],[1,8.994,3.788,1.257],[1,8.538,4.415,0.628],[1,7.8,4.655,0],[1,7.062,4.415,-0.628],[1,6.606,3.788,-1.257],[1,6.606,3.012,-1.885],[1,7.062,2.385,-2.513]] as const;
const BY_HAND_PLACES = [["gangway:spine:p-145+p-193",0.21,"the middle",["Table 1's chairs", "Table 5's chairs"],[[-9.028,-0.55],[-6.872,-0.55],[-6.872,0.55],[-9.028,0.55]],[6,45,5,46,0,44,54,7]],["gangway:spine:p-157+p-205",0.21,"the middle",["Table 2's chairs", "Table 6's chairs"],[[-3.978,-0.55],[-1.822,-0.55],[-1.822,0.55],[-3.978,0.55]],[17,56,16,57,11,55,65,18]],["gangway:spine:p-169+p-217",0.21,"the middle",["Table 3's chairs", "Table 7's chairs"],[[1.422,-0.55],[3.578,-0.55],[3.578,0.55],[1.422,0.55]],[28,67,27,68,22,66,76,29]],["gangway:spine:p-181+p-229",0.21,"the middle",["Table 4's chairs", "Table 8's chairs"],[[6.722,-0.55],[8.878,-0.55],[8.878,0.55],[6.722,0.55]],[39,78,38,79,33,77,87,40]],["gangway:zMax:p-241+wall:zMax",0.35,"the door wall",["the door wall", "Table 9's chairs"],[[-9.028,4.195],[-6.872,4.195],[-6.872,5.295],[-9.028,5.295]],[94,93,88,95]],["gangway:zMax:p-253+wall:zMax",0.35,"the door wall",["the door wall", "Table 10's chairs"],[[-3.978,4.195],[-1.822,4.195],[-1.822,5.295],[-3.978,5.295]],[105,104,99,106]],["gangway:zMax:p-265+wall:zMax",0.35,"the door wall",["the door wall", "Table 11's chairs"],[[1.422,4.195],[3.578,4.195],[3.578,5.295],[1.422,5.295]],[116,115,110,117]],["gangway:zMax:p-277+wall:zMax",0.35,"the door wall",["the door wall", "Table 12's chairs"],[[6.722,4.195],[8.878,4.195],[8.878,5.295],[6.722,5.295]],[127,126,121,128]],["gangway:xMin:p-145+wall:xMin",1.083,"the fireplace wall",["the fireplace wall", "Table 1's chairs"],[[-10.567,-3.977],[-10.567,-2.623],[-9.467,-2.623],[-9.467,-3.977]],[8,9]],["gangway:xMin:p-193+wall:xMin",1.083,"the fireplace wall",["the fireplace wall", "Table 5's chairs"],[[-10.567,-0.677],[-10.567,0.677],[-9.467,0.677],[-9.467,-0.677]],[52,53]],["gangway:xMin:p-241+wall:xMin",1.083,"the fireplace wall",["the fireplace wall", "Table 9's chairs"],[[-10.567,2.723],[-10.567,4.077],[-9.467,4.077],[-9.467,2.723]],[96,97]]] as const;
const OUTLINE = [{ x: -10.567, z: -5.295 }, { x: 10.568, z: -5.295 }, { x: 10.568, z: 5.295 }, { x: -10.567, z: 5.295 }];

const floorOf = (pieces: readonly (readonly [0 | 1, number, number, number])[]) => ({
  coordinateSpace: "real_m_v1", outline: OUTLINE,
  objects: pieces.map(([kind, x, z, rotationY], n) => {
    const [name, category, widthM, depthM, collisionType] = KINDS[kind];
    return { objectId: id(1000 + n), assetDefinitionId: id(500 + kind), name, category, x, z, rotationY, scale: 1, widthM, depthM, collisionType };
  }),
});
const FLOOR = floorOf(PIECES), FLOOR_BY_HAND = floorOf(BY_HAND);
const ELEVEN: GangwayPlace[] = BY_HAND_PLACES.map(([key, widthM, gangway, sides, points, pieces]) => ({
  id: key, widthM, gangway, guidance: SCOTTISH_GANGWAY_GUIDANCE, sides: [...sides], decision: null,
  location: { kind: "polygon", points: points.map(([x, z]) => ({ x, z })) }, pieceIds: pieces.map((n) => id(1000 + n)),
}));
const NINE: GangwayPlace[] = PLACES.map(([key, widthM, gangway, piece, points]) => ({
  id: key, widthM, gangway, guidance: SCOTTISH_GANGWAY_GUIDANCE, sides: [gangway, piece], decision: null,
  location: { kind: "polygon", points: points.map(([x, z]) => ({ x, z })) },
}));
const on = (side: string) => (place: GangwayPlace): boolean => place.id.startsWith(`gangway:${side}:`);
const WINDOWS = on("zMin"), DOORS = on("zMax"), MIDDLE = on("spine");

let made = 0;
const decided = (decision: GangwayPlaceDecision["decision"], by: string | null, more: Partial<GangwayPlaceDecision> = {}): GangwayPlaceDecision => {
  made += 1;
  return { id: id(3000 + made), decision, note: null, by, mine: false, at: "2026-10-03T09:12:00.000Z", version: 3, widthM: 0.614, ...more };
};

type Press = "takes it" | "waits" | "is cut off" | "is made and cut off" | "signed out" | "somebody was first" | "somebody decided them apart";
interface House {
  places: GangwayPlace[];
  floor: typeof FLOOR;
  measured: boolean;
  status: "submitted" | "under_review" | "changes_requested";
  reading: "answers" | "waits" | "is cut off";
  press: Press;
  /** What a colleague decides just before the approval arrives. */
  meanwhile: ((places: GangwayPlace[]) => GangwayPlace[]) | null;
}
const answer = (house: House): ReviewGangways => ({
  snapshotId: VERSION, version: 3, measured: house.measured, mayDecide: house.status !== "changes_requested", withVenue: false, places: house.places,
});

async function openDesk(page: Page, given: Partial<House>, width: number): Promise<House> {
  const house: House = { places: NINE, floor: FLOOR, measured: true, status: "under_review", reading: "answers", press: "takes it", meanwhile: null, ...given };
  await page.setViewportSize({ width, height: width < 500 ? 844 : 900 });
  await page.clock.setFixedTime(new Date(NOW));
  await page.addInitScript(({ venueId, me }) => {
    Object.defineProperty(window, "__OMNITWIN_E2E__", { value: true, writable: false });
    Object.defineProperty(window, "__OMNITWIN_SEED_USER__", {
      value: { id: me, email: "catherine@reviews.test", role: "manager", platformRole: "none", venueId, name: "Catherine Tait" }, writable: false,
    });
  }, { venueId: VENUE, me: ME });
  await page.route(`${API}/**`, async (route) => {
    const request = route.request(), { pathname } = new URL(request.url());
    const data = (value: unknown, status = 200): Promise<void> => route.fulfill({ status, json: { data: value } });
    const refuse = (status: number, code: string, error: string, details?: unknown): Promise<void> => route.fulfill({ status, json: { error, code, details } });
    const under = `/configurations/${LAYOUT}/`;
    if (pathname === "/configurations/reviews/pending") {
      return data({ entries: [{
        id: LAYOUT, name: "Chamber dinner", venueId: VENUE, spaceId: ROOM, userId: id(7), reviewStatus: house.status, submittedAt: "2026-10-02T15:00:00.000Z", updatedAt: "2026-10-03T08:14:00.000Z",
        guestCount: 120, spaceName: "Grand Hall", plannerName: "Fiona Grant", eventStartsAt: "2026-11-20T18:30:00.000Z", stageSince: "2026-10-03T08:14:00.000Z", stageByName: "Catherine Tait",
      }] });
    }
    if (pathname === `${under}review/history`) {
      return data({ configurationId: LAYOUT, entries: [
        { id: id(21), configurationId: LAYOUT, fromStatus: "draft", toStatus: "submitted", changedByName: "Fiona Grant", note: null, createdAt: "2026-10-02T15:00:00.000Z" },
        { id: id(22), configurationId: LAYOUT, fromStatus: "submitted", toStatus: "under_review", changedByName: "Catherine Tait", note: null, createdAt: "2026-10-03T08:14:00.000Z" },
      ] });
    }
    if (pathname === `${under}review/available-transitions`) {
      return data({ configurationId: LAYOUT, currentStatus: house.status, availableTransitions: VALID_CONFIGURATION_REVIEW_TRANSITIONS[house.status], internalDemoReviewEligible: false });
    }
    if (pathname === `${under}snapshot/latest`) {
      return data({
        id: VERSION, configurationId: LAYOUT, version: 3, diagramUrl: null, pdfUrl: null, sourceHash: "c".repeat(64), createdAt: "2026-10-02T15:00:00.000Z", createdBy: null, approvedAt: null, approvedBy: null,
        payload: sheet(null, house.floor),
      });
    }
    if (pathname === `${under}review/gangways`) {
      if (request.method() === "GET") {
        if (house.reading === "waits") return;
        return house.reading === "is cut off" ? route.abort("connectionreset") : data(answer(house));
      }
      const press = DecideGangwaysSchema.parse(request.postDataJSON()), key = request.headers()["idempotency-key"] ?? "";
      if (house.press === "waits") return;
      if (house.press === "is cut off") return route.abort("connectionreset");
      if (house.press === "signed out") return refuse(401, "UNAUTHORIZED", "Sign in");
      if (house.press === "somebody was first") {
        house.places = house.places.map((place) => (press.places.some((one) => one.id === place.id) ? { ...place, decision: decided("approved", "Ross Kerr", { at: "2026-10-03T11:58:00.000Z", note: "The buffet stays on the other side" }) } : place));
        return refuse(409, GANGWAY_REFUSALS.decidedSince, "Ross Kerr decided on the window wall after this page was read. Look again, then decide.", answer(house));
      }
      if (house.press === "somebody decided them apart") {
        house.press = "takes it";
        const about = press.places.map((one) => one.id);
        house.places = house.places.map((place) => (!about.includes(place.id) ? place : { ...place, decision: about.indexOf(place.id) === 0
          ? decided("adjustment-requested", "Ross Kerr", { at: "2026-10-03T11:58:00.000Z", note: "Bring this one in by a chair", widthM: place.widthM })
          : decided("approved", "Ross Kerr", { at: "2026-10-03T11:57:00.000Z", widthM: place.widthM }) }));
        return refuse(409, GANGWAY_REFUSALS.decidedSince, "Ross Kerr decided on the door wall after this page read it. Nothing was saved now. Read it, then decide.", answer(house));
      }
      house.places = house.places.map((place) => (press.places.some((one) => one.id === place.id)
        ? { ...place, decision: decided(press.decision, "Catherine Tait", { note: press.note ?? null, mine: true, at: NOW, widthM: place.widthM, press: key }) } : place));
      return house.press === "is made and cut off" ? route.abort("connectionreset") : data(answer(house), 201);
    }
    if (pathname === `${under}review/approve`) {
      if (house.meanwhile !== null) house.places = house.meanwhile(house.places);
      const hold = gangwaysHold(house.places);
      if (hold !== null) return refuse(409, GANGWAY_REFUSALS.undecided, `The layout was not approved. ${gangwaysHoldWords(hold)}`, answer(house));
      return;
    }
    if (pathname === `${under}review/viewers/heartbeat`) return data({ ok: true });
    if (pathname === `${under}review/viewers`) return data({ configurationId: LAYOUT, viewers: [] });
    if (pathname === `${under}review/viewers/self`) return route.fulfill({ status: 204 });
    return common(pathname, data, refuse);
  });
  await page.goto(`/dashboard?view=reviews&review=${LAYOUT}`);
  await expect(page.getByRole("heading", { level: 2, name: "Chamber dinner" })).toBeVisible({ timeout: 30_000 });
  return house;
}

function common(pathname: string, data: (value: unknown) => Promise<void>, refuse: (status: number, code: string, error: string) => Promise<void>): Promise<void> {
  const room = { id: ROOM, venueId: VENUE, name: "Grand Hall", slug: "grand-hall", widthM: "21.135", lengthM: "10.59", heightM: "7", floorPlanOutline: OUTLINE.map(({ x, z }) => ({ x, y: z })), sortOrder: 0 };
  const venue = { id: VENUE, name: "Trades Hall Glasgow", slug: "a-house", address: "85 Glassford Street", logoUrl: null, brandColour: null, timezone: "Europe/London", spaces: [room] };
  if (pathname === "/venues") return data([venue]);
  if (pathname === `/venues/${VENUE}`) return data(venue);
  if (pathname === "/notifications/unread-count") return data({ unread: 0 });
  if (pathname.startsWith("/notifications")) return data([]);
  return refuse(404, "NOT_FOUND", `Not in this fixture: ${pathname}`);
}

/** The setup sheet of the dinner; `places` null for the version under review, which has its gangways apart. */
function sheet(places: readonly GangwayPlace[] | null, floor = FLOOR): HallkeeperSheetV2 {
  const rows = [["Round Table (White Cloth)", "table", 12], ["Velvet Banquet Chair", "chair", 120]] as const;
  return HallkeeperSheetV2Schema.parse({
    venue: { name: "Trades Hall Glasgow", address: "85 Glassford Street", logoUrl: null, timezone: "Europe/London" },
    space: { name: "Grand Hall", widthM: 21.135, lengthM: 10.59, heightM: 7 },
    config: { id: LAYOUT, name: "Chamber dinner", layoutStyle: "dinner-rounds", guestCount: 120 },
    timing: { eventStart: "2026-11-20T18:30:00.000Z", setupBy: "2026-11-20T16:00:00.000Z", bufferMinutes: 150 },
    instructions: null, diagramUrl: null,
    approval: places === null ? null : { version: 3, approvedAt: "2026-10-03T12:00:00.000Z", approverName: "Catherine Tait" },
    phases: [{ phase: "furniture", zones: [{ zone: "Centre", rows: rows.map(([name, category, qty]) => ({ key: `furniture|Centre|${name}|0`, name, category, qty, afterDepth: 0, isAccessory: false, notes: "" })) }] }],
    totals: { entries: rows.map(([name, category, qty]) => ({ name, category, qty })), totalRows: 2, totalItems: 132 },
    floorPlan: floor, webViewUrl: `http://localhost:5173/hallkeeper/${LAYOUT}`, generatedAt: NOW,
    ...(places === null ? {} : { gangwayReview: { items: places.map(({ decision, ...place }) => ({
      ...place, pieceIds: place.pieceIds ?? [], status: decision?.decision ?? "open",
      ...(decision === null || decision.widthM === place.widthM ? {} : { decidedWidthM: decision.widthM, decidedOnVersion: decision.version }),
      ...(decision === null ? {} : { decidedAt: decision.at, ...(decision.by === null ? {} : { reviewer: decision.by }), ...(decision.note === null ? {} : { decisionNote: decision.note }) }),
    })) } }),
  });
}

const section = (page: Page): Locator => page.getByRole("region", { name: "Tight gangways", exact: true });
const press = (page: Page, name: string): Locator => page.getByRole("button", { name, exact: true });
/** Within half a second of a change, a press on what has come there is taken for the second tap of the one before. */
const pastASecondTap = (page: Page): Promise<void> => page.waitForTimeout(700);

/** The plan and the list under it as a person has them, and what is too faint, too small or too wide in them. */
async function look(page: Page, name: string, width: number, at: Locator = section(page)): Promise<void> {
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  await at.scrollIntoViewIfNeeded();
  await page.screenshot({ path: `${OUT}/gang-${name}-${String(width)}.png` });
  await at.screenshot({ path: `${OUT}/gang-${name}-${String(width)}-part.png` });
  expect.soft(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), `${name} at ${String(width)}: nothing runs off the side`).toBeLessThanOrEqual(1);
  expect.soft(await unreadableText(page, ".rev-gangways", `${name} at ${String(width)}`)).toEqual([]);
  const small = await section(page).locator("p, button, q, label, .rev-gangway__mark").evaluateAll((all) => all.filter((one) => one.getClientRects().length > 0)
    .map((one) => ({ what: (one.textContent ?? "").slice(0, 40), size: Number.parseFloat(getComputedStyle(one).fontSize) })).filter((one) => one.size < 12));
  expect.soft(small, `${name}: the smallest text`).toEqual([]);
  if (width < 600) {
    const low = await section(page).locator("button:visible, textarea:visible").evaluateAll((all) => all.map((one) => ({ what: one.textContent, height: Math.round(one.getBoundingClientRect().height) })).filter((one) => one.height < 44));
    expect.soft(low, `${name}: a finger's size`).toEqual([]);
  }
  const marks = await page.locator(".rev-plan__gangway text").evaluateAll((all) => all.map((mark) => Number.parseFloat(getComputedStyle(mark).fontSize) * (mark instanceof SVGTextElement ? mark.getScreenCTM()?.a ?? 0 : 0)));
  if (marks.length > 0) expect.soft(Math.min(...marks), `${name} at ${String(width)}: the marks on the plan`).toBeGreaterThanOrEqual(12);
}

for (const width of [390, 1440]) {
  test.describe(`tight gangways at ${String(width)}`, () => {
    test("nine places on three walls, opened, and each answer", async ({ page }) => {
      const house = await openDesk(page, {}, width);
      await expect(press(page, "Accept it: the window wall")).toBeVisible();
      await look(page, "a-nine", width);
      await look(page, "a-plan", width, page.locator(".rev-plan"));
      await press(page, "Show the 5 places").click();
      await look(page, "b-opened", width);
      await press(page, "Hide the places").click();
      await press(page, "Accept it: the window wall").click();
      await expect(section(page)).toContainText("Accepted by you, 13:00.");
      await pastASecondTap(page);
      await press(page, "Refuse it: the door wall").click();
      await expect(page.getByLabel("Why it is refused")).toBeFocused();
      await look(page, "c-form", width);
      await page.keyboard.type("The trolley with the plates does not pass here. Take the outer chair off each table, or move the row half a metre in.");
      await look(page, "c-written", width);
      await page.keyboard.press("Control+Enter");
      await expect(section(page)).toContainText("Refused by you, 13:00.");
      await look(page, "d-two-answers", width);
      await look(page, "d-plan", width, page.locator(".rev-plan"));
      await pastASecondTap(page);
      await press(page, "Approve…").click();
      await page.screenshot({ path: `${OUT}/gang-e-approve-leads-${String(width)}.png` });
      await press(page, "Ask for changes…").click();
      await expect(page.getByLabel("What needs to change")).toHaveValue(/^Between the door wall and the round's chairs \(the narrowest 0\.61 m\): The trolley/u);
      await page.screenshot({ path: `${OUT}/gang-e-changes-${String(width)}.png` });
      expect(house.places.filter(DOORS).every((place) => place.decision?.decision === "denied")).toBe(true);
    });

    test("one place apart from the rest, a change of mind, and all accepted", async ({ page }) => {
      await openDesk(page, { places: NINE.map((place) => (WINDOWS(place) ? place : { ...place, decision: decided("approved", "Ross Kerr", { note: DOORS(place) ? "Service comes from the kitchen side" : null }) })) }, width);
      await press(page, "Show the 5 places").click();
      await press(page, "Ask for a change: 1b, 0.61 m on the window wall").click();
      await page.getByLabel("What needs to change").fill("Turn this table so that no chair stands towards the window.");
      await press(page, "Ask for this change").click();
      await expect(section(page)).toContainText("Change asked for by you, 13:00.");
      await look(page, "f-one-apart", width);
      await look(page, "f-plan", width, page.locator(".rev-plan"));
      await pastASecondTap(page);
      await press(page, "Accept the other 4: the window wall").click();
      await expect(section(page)).toContainText("4 accepted, 1 to be changed");
      await pastASecondTap(page);
      await press(page, "Change it: 1b, 0.61 m on the window wall").click();
      await look(page, "g-change", width);
      await pastASecondTap(page);
      await press(page, "Accept it: 1b, 0.61 m on the window wall").click();
      await expect(section(page)).toContainText("Every one is accepted.");
      await look(page, "h-all-accepted", width);
      await look(page, "h-plan", width, page.locator(".rev-plan"));
      await press(page, "Back to the next step").click();
      await expect(press(page, "Approve…")).toBeFocused();
      await page.screenshot({ path: `${OUT}/gang-h-back-${String(width)}.png` });
    });

    test("a press on its way, one with no answer, one that was made, a colleague first, signed out", async ({ page }) => {
      for (const [name, how, says] of [
        ["i-on-its-way", "waits", "Accepting…"], ["j-no-answer", "is cut off", "1"], ["k-made-unheard", "is made and cut off", "Accepted by you, 13:00."],
        ["l-colleague-first", "somebody was first", "Ross Kerr decided on the window wall"], ["m-signed-out", "signed out", "1"],
      ] as const) {
        await page.unrouteAll({ behavior: "ignoreErrors" });
        await openDesk(page, { press: how }, width);
        await press(page, "Accept it: the window wall").click();
        await expect(section(page)).toContainText(says, { timeout: 45_000 });
        await page.waitForTimeout(how === "is cut off" ? 3_000 : 600);
        await look(page, name, width);
      }
    });

    test("being read, not to be read, one alone, none, not measured, and with its planner", async ({ page }) => {
      const one = NINE.filter(DOORS).slice(0, 1);
      for (const [name, given] of [
        ["n-reading", { reading: "waits" }], ["o-unread", { reading: "is cut off" }], ["p-one", { places: one }], ["q-none", { places: [] }], ["r-not-measured", { places: [], measured: false }],
        ["s-carried", { places: NINE.map((place) => (WINDOWS(place) ? { ...place, decision: decided("approved", "Ross Kerr", { version: 2, widthM: 0.63, at: "2026-09-28T09:12:00.000Z" }) } : place)) }],
        ["t-with-planner", { status: "changes_requested", places: NINE.map((place) => ({ ...place, decision: DOORS(place) ? decided("denied", "Catherine Tait", { note: "The trolley does not pass here." }) : WINDOWS(place) ? decided("approved", "Ross Kerr") : null })) }],
      ] as const satisfies readonly (readonly [string, Partial<House>])[]) {
        await page.unrouteAll({ behavior: "ignoreErrors" });
        await openDesk(page, given, width);
        await expect(section(page)).toBeVisible({ timeout: 45_000 });
        if (name === "r-not-measured") await expect(section(page)).toContainText("No measurement of its gangways came with this layout.");
        if (name === "o-unread") await expect(section(page)).toContainText("could not be read", { timeout: 60_000 });
        else await page.waitForTimeout(900);
        await look(page, name, width);
      }
    });

    test("numbered tables: the marks stand between them, and the layout goes back in words that name them", async ({ page }) => {
      const house = await openDesk(page, { places: ELEVEN, floor: FLOOR_BY_HAND }, width);
      await expect(press(page, "Accept it: the middle")).toBeVisible();
      await look(page, "x-by-hand", width);
      await look(page, "x-by-hand-plan", width, page.locator(".rev-plan"));
      // Each mark of the middle is the line from a chair to a chair of the table opposite: as long as the gap is wide, on the plan's own scale.
      const lines = await page.locator(".rev-plan__gangway polyline").evaluateAll((all) => all.map((one) => (one instanceof SVGPolylineElement ? one.getTotalLength() : 0)));
      expect.soft(lines, "one line for each place of the middle").toHaveLength(ELEVEN.filter(MIDDLE).length);
      for (const long of lines) {
        expect.soft(long, "a gap of 0.21 m where the room is 21.1 m across the picture").toBeGreaterThan(6);
        expect.soft(long).toBeLessThan(13);
      }
      await press(page, "Refuse it: the middle").click();
      await page.getByLabel("Why it is refused").fill("Nobody passes between these two rows once the guests sit. Take the middle row out, or seat eight at each table.");
      await page.keyboard.press("Control+Enter");
      await expect(section(page)).toContainText("Refused by you, 13:00.");
      await pastASecondTap(page);
      await press(page, "Reject…").click();
      await expect(page.locator(".rev-next textarea")).toHaveValue(/^Between Table 1's chairs and Table 5's chairs, .*\(the narrowest 0\.21 m\): Nobody passes/u);
      await page.screenshot({ path: `${OUT}/gang-y-reject-${String(width)}.png` });
      await look(page, "y-reject", width, page.locator(".rev-next"));
      expect(house.places.filter(MIDDLE).every((place) => place.decision?.decision === "denied")).toBe(true);
    });

    test("a message that not every note fits in", async ({ page }) => {
      const long = "The trolley with the plates does not pass here, and nobody who comes in a wheelchair does either. ".repeat(5).trim();
      await openDesk(page, { floor: FLOOR_BY_HAND, places: ELEVEN.map((place, n) => ({ ...place, decision: decided("denied", "Catherine Tait", { note: `${String(n + 1)}. ${long}`, widthM: place.widthM }) })) }, width);
      await press(page, "Ask for changes…").click();
      await expect(page.locator(".rev-next")).toContainText(/\d+ notes do not fit in this message and are left out: between /u);
      await page.screenshot({ path: `${OUT}/gang-y-left-out-${String(width)}.png` });
      await look(page, "y-left-out", width, page.locator(".rev-next"));
    });

    test("a refused press whose places a colleague has decided apart: the message, the note, and the way on", async ({ page }) => {
      const house = await openDesk(page, { places: ELEVEN, floor: FLOOR_BY_HAND, press: "somebody decided them apart" }, width);
      const doors = page.locator('[data-gangway="zMax"]').first();
      await press(page, "Refuse it: the door wall").click();
      await page.getByLabel("Why it is refused").fill("The doors open onto these chairs.");
      await page.keyboard.press("Control+Enter");
      await expect(doors).toContainText("Ross Kerr decided on the door wall after this page read it.");
      await expect(doors).toContainText("3 accepted, 1 to be changed");
      await look(page, "z-refused-apart", width);
      await look(page, "z-refused-apart-line", width, doors);
      await expect(page.getByLabel("Why it is refused")).toHaveValue("The doors open onto these chairs.");
      await expect(doors.getByRole("button", { name: "Let the note go" })).toBeVisible();
      await pastASecondTap(page);
      await doors.getByRole("button", { name: "Refuse it", exact: true }).click();
      await expect(doors).toContainText("Refused by you, 13:00.");
      expect(house.places.filter(DOORS).every((place) => place.decision?.note === "The doors open onto these chairs.")).toBe(true);
      await look(page, "z-pressed-again", width);
    });

    test("a refusal that arrives while the layout is being approved", async ({ page }) => {
      await openDesk(page, {
        places: NINE.map((place) => ({ ...place, decision: decided("approved", "Catherine Tait", { mine: true }) })),
        meanwhile: (places) => places.map((place) => (DOORS(place) ? { ...place, decision: decided("denied", "Ross Kerr", { note: "The trolley does not pass here.", at: "2026-10-03T11:59:00.000Z" }) } : place)),
      }, width);
      await press(page, "Approve…").click();
      await press(page, "Approve and email").click();
      await expect(section(page)).toContainText("Refused by Ross Kerr", { timeout: 20_000 });
      await page.waitForTimeout(600);
      await page.screenshot({ path: `${OUT}/gang-u-refused-meanwhile-${String(width)}.png` });
      await look(page, "u-refused-list", width);
    });

    // Numbered tables, and tables that have no name of their own. Two places have words for the crew and lines of their own,
    // one was accepted where it was wider, on the version before.
    for (const [sort, places, floor, withWords] of [
      ["", ELEVEN, FLOOR_BY_HAND, [0, 5]], ["-unnamed", NINE, FLOOR, [0]],
    ] as const) test(`the setup sheet of the approved layout, on the screen and on paper${sort}`, async ({ page }) => {
      const approved = places.map((place, n) => ({ ...place, decision: decided("approved", DOORS(place) ? "Ross Kerr" : "Catherine Tait", {
        note: withWords.some((one) => one === n) ? "Keep the trolley on the other side" : null, ...(n === places.length - 1 ? { widthM: place.widthM - 0.03, version: 2 } : { widthM: place.widthM }),
      }) }));
      await page.setViewportSize({ width, height: width < 500 ? 844 : 900 });
      await page.clock.setFixedTime(new Date(NOW));
      await page.addInitScript(({ venueId, me }) => {
        Object.defineProperty(window, "__OMNITWIN_E2E__", { value: true, writable: false });
        Object.defineProperty(window, "__OMNITWIN_SEED_USER__", { value: { id: me, email: "elaine@reviews.test", role: "hallkeeper", platformRole: "none", venueId, name: "Elaine Muir" }, writable: false });
      }, { venueId: VENUE, me: ME });
      await page.route(`${API}/**`, (route) => {
        const { pathname } = new URL(route.request().url());
        const data = (value: unknown): Promise<void> => route.fulfill({ json: { data: value } });
        const refuse = (status: number, code: string, error: string): Promise<void> => route.fulfill({ status, json: { error, code } });
        if (pathname === `/configurations/${LAYOUT}`) return data({ id: LAYOUT, spaceId: ROOM, venueId: VENUE, userId: null, name: "Chamber dinner", isPublicPreview: false, revision: 3, objects: [], metadata: null, reviewStatus: "approved", guestCount: 120 });
        if (pathname === `/configurations/${LAYOUT}/review/available-transitions`) return data({ configurationId: LAYOUT, currentStatus: "approved", availableTransitions: [], internalDemoReviewEligible: false });
        if (pathname === `/hallkeeper/${LAYOUT}/v2`) return data(sheet(approved, floor));
        if (pathname === `/hallkeeper/${LAYOUT}/progress`) return data({ configId: LAYOUT, eventId: EVENT, linkedEvents: 1, checked: {}, quantities: {} });
        return common(pathname, data, refuse);
      });
      await page.goto(`/hallkeeper/${LAYOUT}`);
      const list = page.getByText("Tight gangways on this plan");
      await expect(list).toBeVisible({ timeout: 30_000 });
      await list.scrollIntoViewIfNeeded();
      await page.screenshot({ path: `${OUT}/gang-v-sheet-closed${sort}-${String(width)}.png`, fullPage: true });
      await list.click();
      await page.screenshot({ path: `${OUT}/gang-v-sheet-open${sort}-${String(width)}.png`, fullPage: true });
      const lines = list.locator("xpath=ancestor-or-self::details").locator("li");
      await expect(lines.filter({ hasText: /Accepted at \d\.\d\d m by/u })).toContainText(/, on version 2\./u);
      if (sort === "") await expect(lines.filter({ hasText: "The door wall" }).first()).toContainText("between the door wall and ");
      expect.soft((await lines.allTextContents()).filter((line) => /\(\d\)/u.test(line)), "no number that nothing here shows").toEqual([]);
      expect.soft(await unreadableText(page, ".hkf-app", "the sheet")).toEqual([]);
      await page.emulateMedia({ media: "print" });
      // The paper copy is kept from screen readers, so it has no role to be found by.
      await expect(page.locator(".hk-print-only h3", { hasText: "Tight gangways" })).toBeVisible();
      await page.screenshot({ path: `${OUT}/gang-w-paper${sort}-${String(width)}.png`, fullPage: true });
      expect.soft(await unreadableOnPaper(page, ".hk-print-only", "the printed sheet")).toEqual([]);
    });
  });
}
