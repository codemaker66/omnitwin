import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Night } from "@omnitwin/types";
import { _resetTokenGetterForTests } from "../auth-bridge.js";
import {
  closeNight, getNight, listNights, NIGHT_PHOTO_NOT_STORED, removeNightItem, reopenNight, reviewNight, setNightLastGuest, uploadNightPhoto, writeNightItem,
} from "../night-close.js";

// ---------------------------------------------------------------------------
// The outbox and the office's page each stand in for this client in their own
// cases, so what it asks the API for is pinned here.
// ---------------------------------------------------------------------------

const VENUE = "00000000-0000-4000-8000-000000000001";
const ITEM = "00000000-0000-4000-8000-0000000000c1";
const CLOSE = "00000000-0000-4000-8000-0000000000d1";
const DAY = "2027-06-05";
const AT = "2027-06-05T23:42:00.000Z";
const NIGHTS = `/venues/${VENUE}/nights`;

const night: Night = {
  day: DAY, standing: "open", rooms: [], lockup: { ticked: 0, of: 0 }, suppliersStillIn: 0, lastGuest: null, items: [], close: null, review: null, figuresShown: false, currency: "GBP",
};

const fetchMock = vi.fn<typeof fetch>();

beforeEach(() => {
  fetchMock.mockReset();
  fetchMock.mockImplementation(() => Promise.resolve(new Response(JSON.stringify({ data: night }))));
  vi.stubGlobal("fetch", fetchMock);
  _resetTokenGetterForTests();
});

afterEach(() => { vi.unstubAllGlobals(); });

/** The one request the client made: how, where and with what. */
function asked(): readonly [string | undefined, string, unknown] {
  const [address, init] = fetchMock.mock.calls[0] ?? [];
  const url = new URL(typeof address === "string" ? address : "http://nowhere.invalid", "http://api.invalid");
  return [init?.method, `${url.pathname}${url.search}`, typeof init?.body === "string" ? JSON.parse(init.body) : undefined];
}

describe("the night's client", () => {
  const item = { kind: "damage" as const, words: "a gilt chair", quantity: null, bookingId: null, spaceId: null, photoIds: [], writtenAt: AT, revision: null };
  const cases: readonly (readonly [string, () => Promise<unknown>, readonly [string, string, unknown]])[] = [
    ["reads one night", () => getNight(VENUE, DAY), ["GET", `${NIGHTS}/${DAY}`, undefined]],
    ["writes a thing under its own id", () => writeNightItem(VENUE, DAY, ITEM, item), ["PUT", `${NIGHTS}/${DAY}/items/${ITEM}`, item]],
    ["takes one away", () => removeNightItem(VENUE, DAY, ITEM, { revision: 2, removedAt: AT }), ["POST", `${NIGHTS}/${DAY}/items/${ITEM}/remove`, { revision: 2, removedAt: AT }]],
    ["says when the last guest left", () => setNightLastGuest(VENUE, DAY, { leftAt: AT, was: null, writtenAt: AT }), ["PUT", `${NIGHTS}/${DAY}/last-guest`, { leftAt: AT, was: null, writtenAt: AT }]],
    ["closes it", () => closeNight(VENUE, DAY, { key: ITEM, closedAt: AT }), ["POST", `${NIGHTS}/${DAY}/close`, { key: ITEM, closedAt: AT }]],
    ["opens it again", () => reopenNight(VENUE, DAY, { closeId: CLOSE, reopenedAt: AT }), ["POST", `${NIGHTS}/${DAY}/reopen`, { closeId: CLOSE, reopenedAt: AT }]],
    ["looks through it", () => reviewNight(VENUE, DAY, { closeId: CLOSE, was: null, items: [], note: null }), ["POST", `${NIGHTS}/${DAY}/review`, { closeId: CLOSE, was: null, items: [], note: null }]],
  ];
  it.each(cases)("%s", async (_name, ask, request) => {
    expect(await ask()).toEqual(night);
    expect(asked()).toEqual(request);
  });

  it("reads the office's list, and on from a night, which is sent as one value", async () => {
    fetchMock.mockImplementation(() => Promise.resolve(new Response(JSON.stringify({ data: { nights: [], more: false, toLookThrough: 0 } }))));
    await listNights(VENUE);
    expect(asked()).toEqual(["GET", NIGHTS, undefined]);
    fetchMock.mockClear();
    await listNights(VENUE, "2027-06-05&all=1");
    expect(asked()).toEqual(["GET", `${NIGHTS}?before=2027-06-05%26all%3D1`, undefined]);
  });

  it("asks for a place for a photograph under a plain name, for this venue's nights", async () => {
    fetchMock.mockImplementation(() => Promise.resolve(new Response(JSON.stringify({ error: "Uploads are off", code: "UPLOADS_DISABLED" }), { status: 503 })));
    await expect(uploadNightPhoto(VENUE, new Blob(["four"], { type: "image/webp" }))).rejects.toMatchObject({ status: 503, code: "UPLOADS_DISABLED" });
    expect(asked()).toEqual(["POST", "/uploads/presigned", { filename: "photograph.webp", contentType: "image/webp", contentLengthBytes: 4, context: "night_close", contextId: VENUE }]);
  });

  it.each<readonly [string, "load" | "error", number, unknown]>([
    ["says the photograph's id once it is stored", "load", 200, ITEM],
    ["tells a store that would not take it from a sign-in that has run out", "load", 403, { status: 403, code: NIGHT_PHOTO_NOT_STORED }],
    ["tells a store that cannot be reached from a venue that cannot be", "error", 0, { status: 0, code: NIGHT_PHOTO_NOT_STORED }],
  ])("%s", async (_name, ends, status, outcome) => {
    const place = { uploadUrl: "https://store.invalid/one", fileKey: "k", publicUrl: null, readUrl: null, fileId: ITEM, visibility: "private" };
    fetchMock.mockImplementation(() => Promise.resolve(new Response(JSON.stringify({ data: place }))));
    vi.stubGlobal("XMLHttpRequest", class {
      readonly status = status;
      readonly upload = { addEventListener: () => undefined };
      private readonly heard = new Map<string, () => void>();
      open(): void { /* Nothing leaves the test. */ }
      setRequestHeader(): void { /* As above. */ }
      addEventListener(name: string, listener: () => void): void { this.heard.set(name, listener); }
      send(): void { this.heard.get(ends)?.(); }
    });
    const told: unknown = await uploadNightPhoto(VENUE, new Blob(["four"], { type: "image/jpeg" })).catch((failure: unknown) => failure);
    if (typeof outcome === "string") expect(told).toBe(outcome);
    else expect(told).toMatchObject(outcome as { status: number; code: string });
  });
});
