import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { forgetUnsentWords } from "../../../lib/unsent-words.js";
import { useAuthStore } from "../../../stores/auth-store.js";
import { SlotConversation } from "../SlotConversation.js";

// ---------------------------------------------------------------------------
// A slot's conversation over a network that can lose an answer after the
// server has the message. The panel runs through the app's real client; the
// stand-in server keeps one message for each key, as the real one does.
// ---------------------------------------------------------------------------

vi.mock("../../../lib/requests-live.js", async () => ({
  ...(await vi.importActual<object>("../../../lib/requests-live.js")), subscribeRequestsLive: () => () => undefined,
}));

const VENUE = "00000000-0000-4000-8000-00000000a001";
const BOOKING = "00000000-0000-4000-8000-0000000000b1";
const ME = "00000000-0000-4000-8000-0000000000ff";
const FLOOR = "00000000-0000-4000-8000-00000000c001";
const CLIENT = "00000000-0000-4000-8000-00000000c002";
const FIRST = "We cannot do the Saturday.";
const UNCONFIRMED = "We could not confirm that this was sent. Send it again: unchanged, it goes once.";
const CLOSED = "You no longer have access to this conversation";

type Answer = "given" | "dropped" | "unreadable" | "bad gateway" | "refused";
interface Stored { readonly key: string; readonly to: string; readonly body: string; readonly answer: object }
let stored: Stored[] = [];
let answers: Answer[] = [];

const row = (id: string, audience: string): object => ({
  id, venueId: VENUE, bookingId: BOOKING, eventId: null, requestId: null, subjectUserId: null, title: null, audience, subject: "booking",
  createdByUserId: null, messageCount: 0, lastMessageAt: null, lastCursor: 0, createdAt: "2026-10-10T09:00:00.000Z",
});
const json = (status: number, body: unknown): Response => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const threadIn = (url: string): string => /threads\/([^/]+)\/messages/u.exec(url)?.[1] ?? "";

/** Keeps the message, or finds the one already kept under its key. */
function keep(to: string, sent: { readonly body: string; readonly idempotencyKey: string }): Stored {
  const known = stored.find((one) => one.key === sent.idempotencyKey && one.to === to);
  if (known !== undefined) return known;
  const n = stored.length + 1;
  const kept: Stored = { key: sent.idempotencyKey, to, body: sent.body, answer: {
    id: `00000000-0000-4000-8000-0000000fe${String(n).padStart(3, "0")}`, threadId: to, cursor: n, kind: "text", authorUserId: ME,
    authorName: "Rowan", authorRole: "hallkeeper", body: sent.body, createdAt: "2026-10-10T09:05:00.000Z", receipts: [],
  } };
  stored.push(kept);
  return kept;
}

function answerSend(url: string, init: RequestInit): Promise<Response> {
  const how = answers.shift() ?? "given";
  if (how === "refused") return Promise.resolve(json(403, { error: CLOSED, code: "FORBIDDEN" }));
  const kept = keep(threadIn(url), JSON.parse(typeof init.body === "string" ? init.body : "{}") as { body: string; idempotencyKey: string });
  if (how === "dropped") return Promise.reject(new TypeError("Failed to fetch"));
  if (how === "bad gateway") return Promise.resolve(new Response("<html>Bad gateway</html>", { status: 502 }));
  return Promise.resolve(json(201, how === "unreadable" ? { data: { id: 7 } } : { data: kept.answer }));
}

beforeEach(() => {
  forgetUnsentWords();
  stored = [];
  answers = [];
  useAuthStore.getState().setUser({ id: ME, name: "Rowan", email: "rowan@example.test", role: "hallkeeper", platformRole: "none", venueId: VENUE });
  vi.stubGlobal("fetch", vi.fn((input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (init?.method === "POST" && url.endsWith("/messages")) return answerSend(url, init);
    if (url.includes("/messages?")) {
      const id = threadIn(url);
      return Promise.resolve(json(200, { data: { thread: row(id, id === CLIENT ? "client-facing" : "staff-private"), messages: [], cursor: 0, serverNowMs: Date.now() } }));
    }
    if (/\/threads(?:\?|$)/u.test(url)) return Promise.resolve(json(200, { data: [row(FLOOR, "staff-private"), row(CLIENT, "client-facing")] }));
    return Promise.resolve(json(200, { data: {} }));
  }));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  useAuthStore.getState().setUser(null);
});

const settle = (): Promise<void> => act(async () => { await new Promise((resolve) => { setTimeout(resolve, 10); }); });
const tab = (name: RegExp): HTMLElement => screen.getByRole("tab", { name });
const toClient = (): void => { fireEvent.click(tab(/With the client/u)); };
const toFloor = (): void => { fireEvent.click(tab(/Floor notes/u)); };
const box = (): HTMLTextAreaElement => screen.getByRole<HTMLTextAreaElement>("textbox");
const write = (words: string): void => { fireEvent.change(box(), { target: { value: words } }); };
const press = (): void => { fireEvent.click(screen.getByRole("button", { name: "Send" })); };

async function openAtTheClient(): Promise<void> {
  render(<SlotConversation bookingId={BOOKING} roomName="Grand Hall" requests={[]} nowMs={Date.parse("2026-10-10T13:30:00.000Z")} />);
  await screen.findByRole("tab", { name: /With the client/u });
  await settle();
  toClient();
}

describe("a message whose answer was lost", () => {
  it.each(["dropped", "unreadable", "bad gateway"] as const)("is said to be not confirmed, never not sent, and goes once when sent again: %s", async (how) => {
    answers = [how];
    await openAtTheClient();
    write(FIRST);
    press();
    toFloor();
    await settle();
    expect(stored.map((one) => one.body)).toEqual([FIRST]);
    expect(tab(/With the client/u).textContent).toContain("Not confirmed");
    expect(screen.getByRole("status").textContent).toBe("Not confirmed: your message in “With the client”");
    expect(screen.queryByText(/Not sent/u)).toBeNull();

    toClient();
    expect(screen.getByRole("alert").textContent).toBe(UNCONFIRMED);
    expect(box().value).toBe(FIRST);
    press();
    await settle();
    expect(stored.map((one) => one.body)).toEqual([FIRST]);
    expect(box().value).toBe("");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("is still not confirmed when sending it again is refused, and goes once when that passes", async () => {
    answers = ["dropped", "refused"];
    await openAtTheClient();
    write(FIRST);
    press();
    await settle();
    press();
    toFloor();
    await settle();
    expect(stored.map((one) => one.body)).toEqual([FIRST]);
    expect(tab(/With the client/u).textContent).toContain("Not confirmed");
    toClient();
    expect(screen.getByRole("alert").textContent).toBe(`${CLOSED}. This try was not sent; the one before it may have arrived.`);
    press();
    await settle();
    expect(stored.map((one) => one.body)).toEqual([FIRST]);
    expect(box().value).toBe("");
  });

  it("is said to be not sent, in the server's words, when it was refused", async () => {
    answers = ["refused"];
    await openAtTheClient();
    write(FIRST);
    press();
    toFloor();
    await settle();
    expect(stored).toEqual([]);
    expect(tab(/With the client/u).textContent).toContain("Not sent");
    expect(screen.getByRole("status").textContent).toBe("Not sent: your message in “With the client”");
    toClient();
    expect(screen.getByRole("alert").textContent).toBe(CLOSED);
  });

  it.each([
    ["changed", ["We can do the Saturday after all."]],
    ["emptied and begun again", ["", "Sunday is free."]],
    ["emptied and written again as it was", ["", FIRST]],
  ])("does not stand for the next message: %s", async (_name, typing) => {
    answers = ["dropped"];
    await openAtTheClient();
    write(FIRST);
    press();
    await settle();
    for (const words of typing) write(words);
    press();
    await settle();
    expect(stored.map((one) => one.body)).toEqual([FIRST, typing.at(-1)]);
    expect(box().value).toBe("");
  });
});

describe("a message typed over another that then fails", () => {
  const SECOND = "We can do the Saturday after all.";
  const NOT_CONFIRMED = `We could not confirm that this message was sent:\n“${FIRST}”\n`;
  const SINCE = "What you have written since has not been sent.";
  const REST = `If it arrived, it will show in this conversation. ${SINCE}`;
  const said = (): string => screen.getByRole("alert").textContent ?? "";

  it("is not taken for the one whose answer was lost: the sentence names that one, and each goes once", async () => {
    answers = ["dropped"];
    await openAtTheClient();
    write(FIRST);
    press();
    write(SECOND);
    await settle();
    expect(box().value).toBe(SECOND);
    expect(said()).toBe(`${NOT_CONFIRMED}${REST}`);
    // Written over it again as it was, the first is still the one the server has.
    write(FIRST);
    expect(said()).toBe(UNCONFIRMED);
    press();
    await settle();
    expect(stored.map((one) => one.body)).toEqual([FIRST]);
    write(SECOND);
    press();
    await settle();
    expect(stored.map((one) => one.body)).toEqual([FIRST, SECOND]);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("is not taken for the one that was refused: the sentence names that one, with the reason", async () => {
    answers = ["refused"];
    await openAtTheClient();
    write(FIRST);
    press();
    write(SECOND);
    await settle();
    expect(box().value).toBe(SECOND);
    expect(said()).toBe(`This message was not sent:\n“${FIRST}”\n${CLOSED}. What you have written since has not been sent either.`);
    // Beside the box it is said once, not aloud a second time.
    expect(screen.getByRole("status").textContent).toBe("");
    expect(stored).toEqual([]);
    press();
    await settle();
    expect(stored.map((one) => one.body)).toEqual([SECOND]);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("is told apart from one that was refused after an answer was lost, and from one it was changed or added to afterwards", async () => {
    answers = ["dropped", "refused"];
    await openAtTheClient();
    write(FIRST);
    press();
    await settle();
    expect(said()).toBe(UNCONFIRMED);
    // Changed or added to once it has failed, the box no longer holds "this" either.
    for (const words of [SECOND, `${FIRST} Sunday is free.`]) {
      write(words);
      expect(said()).toBe(`${NOT_CONFIRMED}${REST}`);
    }
    write(FIRST);
    press();
    write(SECOND);
    await settle();
    expect(said()).toBe(`${NOT_CONFIRMED}The last try was refused: ${CLOSED}. If the one before it arrived, it will show in this conversation. ${SINCE}`);
    expect(stored.map((one) => one.body)).toEqual([FIRST]);
  });
});
