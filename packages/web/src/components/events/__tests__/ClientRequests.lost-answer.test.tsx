import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ClientEventScheduleSlot, VenueRequest } from "@omnitwin/types";
import { forgetUnsentWords } from "../../../lib/unsent-words.js";
import { useAuthStore } from "../../../stores/auth-store.js";
import { ClientRequests } from "../ClientRequests.js";

// ---------------------------------------------------------------------------
// The client's requests over a network that can lose an answer after the
// house has the request. The page runs through the app's real client; the
// stand-in house keeps one request for each key, and moves a finished one
// only from the state it was read in, as the real one does.
// ---------------------------------------------------------------------------

const EVENT = "00000000-0000-4000-8000-00000000e001";
const VENUE = "00000000-0000-4000-8000-00000000a001";
const BOOKING = "00000000-0000-4000-8000-0000000000b1";
const HALL = { id: "00000000-0000-4000-8000-0000000000a1", name: "Grand Hall" };
const ME = "00000000-0000-4000-8000-0000000000aa";
const WORDS = "By the north door.";
const REASON = "The benches are too low for the older guests.";
const BUSY = "Too many requests. Try again in a minute.";
const MOVED_ON = "This request moved on before this step arrived.";
// Written out, not taken from the page: what it may not say is that the request was not sent.
const CANNOT_TELL = "No clear answer came back, so this page cannot tell whether the venue has your request. It is kept here; send it again as it is, and it will not be asked for twice.";
const CANNOT_TELL_REOPENED = "No clear answer came back, so this page cannot tell whether it was reopened. What you wrote is kept here.";
const slot: ClientEventScheduleSlot = {
  bookingId: BOOKING, kind: "ink", title: "Chamber dinner", space: HALL,
  startsAt: new Date(Date.now() - 3_600_000).toISOString(), endsAt: new Date(Date.now() + 3_600_000).toISOString(),
};

type Answer = "given" | "dropped" | "unreadable" | "bad gateway" | "refused";
const LOST = ["dropped", "unreadable", "bad gateway"] as const;
let answers: Answer[] = [];
let kept: { readonly key: string; request: VenueRequest }[] = [];
/** What the house's answers wait for: the request being made or reopened, and the list. */
let sending: Promise<void> | null = null;
let listing: Promise<void> | null = null;

function gate(): { readonly shut: Promise<void>; readonly open: () => Promise<void> } {
  let release: () => void = () => undefined;
  const shut = new Promise<void>((resolve) => { release = resolve; });
  return { shut, open: () => act(async () => { release(); await new Promise((resolve) => { setTimeout(resolve, 10); }); }) };
}
const settle = (): Promise<void> => act(async () => { await new Promise((resolve) => { setTimeout(resolve, 10); }); });

function request(over: Partial<VenueRequest>): VenueRequest {
  const now = new Date().toISOString();
  return {
    id: `00000000-0000-4000-8000-0000000000d${String(kept.length + 1)}`, venueId: VENUE, bookingId: BOOKING, eventId: EVENT, roomId: HALL.id, roomName: HALL.name,
    kind: "chairs", quantity: null, urgency: "soon", detail: null, requestedByUserId: ME, requestedByName: "Morag", requestedByRole: "client",
    audienceRoles: ["admin", "manager", "staff", "hallkeeper"], ownerUserId: null, ownerName: null, state: "sent", outcome: null, outcomeNote: null,
    escalationDueAt: null, escalatedAt: null, acknowledgedAt: null, acceptedAt: null, resolvedAt: null, threadId: null, handoverToUserId: null,
    handoverToName: null, handedOverAt: null, underwayAt: null, reopenedAt: null, createdAt: now, updatedAt: now, ...over,
  };
}
const json = (status: number, body: unknown): Response => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

/** The answer the house gives, or what becomes of it on the way. */
async function answered(work: () => Response): Promise<Response> {
  const how = answers.shift() ?? "given";
  if (sending !== null) await sending;
  if (how === "refused") return json(429, { error: BUSY, code: "RATE_LIMITED" });
  const answer = work();
  if (how === "dropped") throw new TypeError("Failed to fetch");
  if (how === "bad gateway") return new Response("<html>Bad gateway</html>", { status: 502 });
  return how === "unreadable" ? json(200, { data: { id: 7 } }) : answer;
}

function ask(input: { readonly idempotencyKey: string; readonly kind: VenueRequest["kind"]; readonly quantity: number | null; readonly urgency: VenueRequest["urgency"]; readonly detail: string | null }): Response {
  const known = kept.find((one) => one.key === input.idempotencyKey);
  if (known !== undefined) return json(201, { data: known.request });
  const made = request({ kind: input.kind, quantity: input.quantity, urgency: input.urgency, detail: input.detail });
  kept.push({ key: input.idempotencyKey, request: made });
  return json(201, { data: made });
}

function reopen(step: { readonly to: string; readonly expectedState: string }): Response {
  const [one] = kept;
  if (one === undefined || one.request.state !== step.expectedState) return json(409, { error: MOVED_ON, code: "REQUEST_STATE_CONFLICT" });
  one.request = { ...one.request, state: "reopened", outcome: null, outcomeNote: null, resolvedAt: null, updatedAt: new Date().toISOString() };
  return json(200, { data: one.request });
}

beforeEach(() => {
  forgetUnsentWords();
  answers = [];
  kept = [];
  sending = null;
  listing = null;
  useAuthStore.getState().setUser({ id: ME, name: "Morag", email: "morag@example.test", role: "client", platformRole: "none", venueId: null });
  vi.stubGlobal("fetch", vi.fn(async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const body: unknown = JSON.parse(typeof init?.body === "string" ? init.body : "{}");
    if (init?.method === "POST") return answered(() => ask(body as Parameters<typeof ask>[0]));
    if (init?.method === "PATCH") return answered(() => reopen(body as Parameters<typeof reopen>[0]));
    if (url.includes("/conversation")) return json(200, { data: { eventId: EVENT, threads: [], messages: [], cursor: 0, serverNowMs: Date.now() } });
    if (listing !== null) await listing;
    return json(200, { data: kept.map((one) => one.request) });
  }));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  useAuthStore.getState().setUser(null);
});

const show = (): void => { render(<ClientRequests eventId={EVENT} startsAt={slot.startsAt} slots={[slot]} timeZone="Europe/London" pollMs={60_000} />); };
const press = (name: string): void => { fireEvent.click(screen.getByRole("button", { name })); };
const box = (label: string): HTMLInputElement => screen.getByLabelText<HTMLInputElement>(label);
const said = (): string => screen.getByRole("alert").textContent ?? "";
const reloadIsAsked = (): boolean => !window.dispatchEvent(new Event("beforeunload", { cancelable: true }));

describe("a request whose answer was lost", () => {
  async function askFor(): Promise<void> {
    show();
    await settle();
    press("Ask for something");
    fireEvent.change(box("Anything to add"), { target: { value: WORDS } });
    press("Send it");
  }

  it.each(LOST)("is one this page cannot tell about, and is asked for once when it is sent again: %s", async (how) => {
    answers = [how];
    await askFor();
    await settle();
    expect(kept).toHaveLength(1);
    expect(said()).toBe(CANNOT_TELL);
    expect(box("Anything to add").value).toBe(WORDS);
    press("Send again");
    await settle();
    expect(kept.map((one) => one.request.detail)).toEqual([WORDS]);
    expect(screen.queryByLabelText("Anything to add")).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("is still not known when sending it again is refused, and is asked for once when that passes", async () => {
    answers = ["dropped", "refused"];
    await askFor();
    await settle();
    press("Send again");
    await settle();
    expect(said()).toBe("Too many requests. Try again in a minute. This try was not sent; the venue may have the one before it.");
    expect(reloadIsAsked()).toBe(true);
    press("Send again");
    await settle();
    expect(kept).toHaveLength(1);
    expect(screen.queryByLabelText("Anything to add")).toBeNull();
  });

  it("is said to be refused, in the house's words, only when it was", async () => {
    answers = ["refused"];
    await askFor();
    await settle();
    expect(kept).toEqual([]);
    expect(said()).toBe(BUSY);
    // Known not to be there, and put away by the person, it holds up nothing.
    press("Not now");
    expect(reloadIsAsked()).toBe(false);
  });

  it("holds up a reload though it was put away, while it is on its way and while nobody can tell", async () => {
    const way = gate();
    sending = way.shut;
    answers = ["bad gateway"];
    await askFor();
    press("Not now");
    expect(screen.queryByLabelText("Anything to add")).toBeNull();
    expect(reloadIsAsked()).toBe(true);
    await way.open();
    // It opens again to say so; put away once more, it is still not known.
    expect(said()).toBe(CANNOT_TELL);
    press("Not now");
    expect(reloadIsAsked()).toBe(true);
    sending = null;
    press("Ask for something");
    press("Send again");
    await settle();
    expect(kept).toHaveLength(1);
    expect(reloadIsAsked()).toBe(false);
  });
});

describe("a finished request whose reopening was not answered", () => {
  /** Pressed; the list, read again after a failure, waits for `list` when it is given. */
  async function pressReopen(list: Promise<void> | null = null): Promise<void> {
    kept = [{ key: "earlier", request: request({ state: "resolved", outcome: "substituted", outcomeNote: "Benches instead.", resolvedAt: new Date().toISOString() }) }];
    show();
    fireEvent.click(await screen.findByRole("button", { name: "Reopen this request" }));
    fireEvent.change(await screen.findByLabelText("What is still needed"), { target: { value: REASON } });
    listing = list;
    press("Reopen it");
  }

  it.each(LOST)("may have been reopened, and holds up a reload though it was put away, on its way and until the list shows it: %s", async (how) => {
    answers = [how];
    const list = gate();
    const way = gate();
    sending = way.shut;
    await pressReopen(list.shut);
    press("Not now");
    expect(screen.queryByLabelText("What is still needed")).toBeNull();
    expect(reloadIsAsked()).toBe(true);
    await way.open();
    // It opens again to say so.
    expect(kept[0]?.request.state).toBe("reopened");
    expect(said()).toBe(CANNOT_TELL_REOPENED);
    expect(box("What is still needed").value).toBe(REASON);
    press("Not now");
    expect(reloadIsAsked()).toBe(true);
    await list.open();
    expect(screen.getByText("Open again · waiting for the venue")).toBeTruthy();
    expect(reloadIsAsked()).toBe(false);
  });

  it("is still not known when pressing again is refused because it had been reopened", async () => {
    answers = ["dropped"];
    const list = gate();
    await pressReopen(list.shut);
    await settle();
    press("Reopen it");
    await settle();
    expect(said()).toBe("This request moved on before this step arrived. This try did not reopen it; the one before it may have.");
    press("Not now");
    expect(reloadIsAsked()).toBe(true);
    await list.open();
    expect(reloadIsAsked()).toBe(false);
  });

  it("is said to be refused, in the house's words, only when it was", async () => {
    answers = ["refused"];
    await pressReopen();
    await settle();
    expect(kept[0]?.request.state).toBe("resolved");
    expect(said()).toBe(BUSY);
    press("Not now");
    expect(reloadIsAsked()).toBe(false);
  });
});
