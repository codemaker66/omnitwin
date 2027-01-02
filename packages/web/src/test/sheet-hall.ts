import { vi } from "vitest";
import { HallkeeperSheetV2Schema, TICK_CHECKED_SINCE, TICK_CLEARED_SINCE, TICK_EVENT_NOT_SERVED, type HallkeeperSheetV2 } from "@omnitwin/types";
import { useAuthStore } from "../stores/auth-store.js";

// ---------------------------------------------------------------------------
// sheet-hall — one layout's setup sheet and its shared checks, as the API
// keeps them (routes/hallkeeper-sheet.ts), for tests of what the pages make of
// them.
//
// A check is kept for the event the server chooses from the address it is asked
// by and the events going ahead, with who gave it, when, and the number the row
// read. The last clearing of each row is kept beside it, and a check that says
// when it was pressed is kept at that moment, and refused where that was before
// the clearing, as a clearing is where it was before the check, and as one that
// says which event it was for is where they are kept for another. `older` is the
// API from before checks carried a number: it keeps none of this, answers none,
// and passes by what it does not know in a request.
// ---------------------------------------------------------------------------

export const LAYOUT = "00000000-0000-4000-8000-00000000000a";
export const TABLE = "furniture|Centre|Round table|0";
export const LECTERN = "furniture|Centre|Lectern|0";

export interface SheetCheck {
  readonly at: string;
  readonly by: string;
  readonly quantity: number | null;
}

export interface SheetRequest {
  readonly method: "GET" | "PATCH";
  /** The event the request asked by, or null when it named none. */
  readonly asked: string | null;
  /** What a write said. */
  readonly body: Readonly<Record<string, unknown>>;
}

export interface SheetHall {
  /** How many pieces each row reads now: what the sheet is drawn with when it is next opened. */
  readonly pieces: Record<string, number>;
  /** The events going ahead that the layout serves. */
  going: readonly string[];
  /** The API from before checks carried a number. */
  older: boolean;
  /** No connection: every request fails. */
  down: boolean;
  /** How far the server's clock is ahead of this device's, in milliseconds. */
  clockAhead: number;
  /** Another answer than the server's own to a request for the checks, or undefined for its own; a promise holds the
   *  request until it settles. */
  answer: ((request: SheetRequest) => Response | Promise<Response | undefined> | undefined) | null;
  /** Every request for the checks that reached the server, in order. */
  readonly requests: readonly SheetRequest[];
  /** What each write said, in order. */
  readonly writes: () => readonly Readonly<Record<string, unknown>>[];
  /** Another person's check, on a device of theirs. */
  readonly check: (rowKey: string, by: string, more?: Partial<SheetCheck> & { readonly event?: string | null }) => void;
  /** Another person's clearing of a row, on a device of theirs. */
  readonly clear: (rowKey: string, by: string | null, more?: { readonly at?: string; readonly event?: string | null }) => void;
  /** The check a row has, for an event or for none. */
  readonly held: (rowKey: string, event?: string | null) => SheetCheck | undefined;
}

/** The sheet as it is when it is asked for, and stamped with that moment. */
function layoutSheet(pieces: Readonly<Record<string, number>>, generatedAt: string): HallkeeperSheetV2 {
  return HallkeeperSheetV2Schema.parse({
    config: { id: LAYOUT, name: "First dinner", guestCount: 8, layoutStyle: "dinner-rounds" },
    venue: { name: "Test venue", address: "Test address", timezone: "Europe/London" },
    space: { name: "Test room", widthM: 21, lengthM: 10.5, heightM: 6 },
    timing: null,
    instructions: null,
    phases: [{ phase: "furniture", zones: [{ zone: "Centre", rows: [
      { key: TABLE, name: "Round table", category: "table", qty: pieces[TABLE], afterDepth: 0, isAccessory: false, notes: "" },
      { key: LECTERN, name: "Lectern", category: "other", qty: pieces[LECTERN], afterDepth: 0, isAccessory: false, notes: "" },
    ] }] }],
    totals: { entries: [], totalRows: 2, totalItems: 2 },
    diagramUrl: null,
    floorPlan: null,
    webViewUrl: `https://example.test/hallkeeper/${LAYOUT}`,
    generatedAt,
    approval: null,
  });
}

const json = (data: unknown, status = 200): Response => new Response(JSON.stringify(status === 200 ? { data } : data), { status });

/** Answers the page's requests from here on. A test unstubs its globals when it ends. */
export function openSheetHall(): SheetHall {
  const checks = new Map<string, SheetCheck>();
  const cleared = new Map<string, { readonly at: string; readonly by: string | null }>();
  const requests: SheetRequest[] = [];
  const key = (place: string | null, rowKey: string): string => `${place ?? ""}|${rowKey}`;
  const serverNow = (): string => new Date(Date.now() + hall.clockAhead).toISOString();
  const hall: SheetHall = {
    pieces: { [TABLE]: 1, [LECTERN]: 1 }, going: [], older: false, down: false, clockAhead: 0, answer: null, requests,
    writes: () => requests.filter((request) => request.method === "PATCH").map((request) => request.body),
    check: (rowKey, by, { event = null, at = serverNow(), quantity = null } = {}) => { checks.set(key(event, rowKey), { at, by, quantity }); },
    clear: (rowKey, by, { event = null, at = serverNow() } = {}) => {
      checks.delete(key(event, rowKey));
      cleared.set(key(event, rowKey), { at, by });
    },
    held: (rowKey, event = null) => checks.get(key(event, rowKey)),
  };
  /** Where the server keeps an address's checks (lib/hallkeeper-progress.ts progressEventFor). */
  const placeOf = (asked: string | null): string | null =>
    asked !== null && hall.going.includes(asked) ? asked : hall.going.length === 1 ? hall.going[0] ?? null : null;

  function read(asked: string | null): Response {
    const place = placeOf(asked);
    const here = [...checks].filter(([name]) => name.startsWith(`${place ?? ""}|`)).map(([name, check]) => [name.slice(name.indexOf("|") + 1), check] as const);
    return json({
      configId: LAYOUT, eventId: place, linkedEvents: hall.going.length,
      checked: Object.fromEntries(here.map(([rowKey, check]) => [rowKey, check.at])),
      ...(hall.older ? {} : { quantities: Object.fromEntries(here.flatMap(([rowKey, check]) => (check.quantity === null ? [] : [[rowKey, check.quantity]]))) }),
    });
  }

  function write(asked: string | null, body: Readonly<Record<string, unknown>>): Response {
    const place = placeOf(asked);
    if (!hall.older && typeof body["forEvent"] === "string" && body["forEvent"] !== place) {
      return json({ error: "Not this event's.", code: TICK_EVENT_NOT_SERVED }, 409);
    }
    const rowKey = typeof body["rowKey"] === "string" ? body["rowKey"] : "";
    const name = key(place, rowKey);
    const quantity = !hall.older && typeof body["quantity"] === "number" ? body["quantity"] : null;
    const by = useAuthStore.getState().user?.name ?? "nobody";
    const standing = checks.get(name);
    const pressedAt = !hall.older && typeof body["pressedAt"] === "string" ? body["pressedAt"] : null;
    const last = cleared.get(name);
    const now = serverNow();
    if (body["checked"] !== true) {
      if (standing !== undefined && pressedAt !== null && standing.at > pressedAt) return json({ error: "Checked since.", code: TICK_CHECKED_SINCE }, 409);
      checks.delete(name);
      const at = pressedAt ?? now;
      if (last === undefined || last.at < at) cleared.set(name, { at, by });
    } else if (standing === undefined && pressedAt !== null && last !== undefined && last.at > pressedAt) {
      return json({ error: "Cleared since.", code: TICK_CLEARED_SINCE, details: { clearedBy: last.by, clearedAt: last.at } }, 409);
    } else if (standing === undefined || (standing.quantity !== null && quantity !== null && standing.quantity !== quantity
      && (pressedAt === null || standing.at < pressedAt))) {
      checks.set(name, { at: pressedAt !== null && pressedAt < now ? pressedAt : now, by, quantity });
    }
    const stands = hall.older ? undefined : checks.get(name);
    return json({ configId: LAYOUT, eventId: place, rowKey, checked: body["checked"], ...(stands === undefined ? {} : { checkedAt: stands.at, quantity: stands.quantity }) });
  }

  vi.stubGlobal("fetch", vi.fn(async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    if (hall.down) throw new TypeError("Failed to fetch");
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url, "https://hall.test");
    if (url.pathname.endsWith(`/hallkeeper/${LAYOUT}/v2`)) return json(layoutSheet(hall.pieces, serverNow()));
    if (!url.pathname.endsWith(`/hallkeeper/${LAYOUT}/progress`)) throw new Error(`Unexpected request: ${url.pathname}`);
    const request: SheetRequest = {
      method: init?.method === "PATCH" ? "PATCH" : "GET", asked: url.searchParams.get("eventId"),
      body: JSON.parse(typeof init?.body === "string" ? init.body : "{}") as Record<string, unknown>,
    };
    requests.push(request);
    const other = await hall.answer?.(request);
    return other ?? (request.method === "PATCH" ? write(request.asked, request.body) : read(request.asked));
  }));
  return hall;
}
