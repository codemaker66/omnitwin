import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CreateNote } from "@omnitwin/types";
import { _resetTokenGetterForTests, setTokenGetter } from "../auth-bridge.js";
import { findNoteAbout, keepNote, readNotes, takeBackNote } from "../notes.js";

// ---------------------------------------------------------------------------
// What the team writes about somebody never goes into an address: a proxy, a
// log and the browser's own history keep addresses. And one press's key goes
// with every press of the same note.
// ---------------------------------------------------------------------------

const VENUE = "00000000-0000-4000-8000-0000000000f1";
const ELAINE = "00000000-0000-4000-8000-0000000000c1";
const NOTE = "00000000-0000-4000-8000-0000000000d1";
const WORDS = "Elaine Murray rang, wants 120 chairs";
const PRESSED: CreateNote = { kind: "call", direction: "in", words: WORDS, links: { contact: ELAINE } };
const KEPT = { id: NOTE, kind: "call", direction: "in", words: WORDS, author: "Catherine Tait", at: "2026-12-22T11:00:00.000Z", links: [], takeBackUntil: null };

const fetchMock = vi.fn<typeof fetch>();
const answer = (data: unknown): void => { fetchMock.mockResolvedValue(new Response(JSON.stringify({ data }), { status: 200, headers: { "content-type": "application/json" } })); };
interface Sent { readonly url: string; readonly method: string; readonly body: unknown; readonly headers: Headers }
function sent(nth = 0): Sent {
  const [input, init] = fetchMock.mock.calls[nth] ?? [];
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input?.url ?? "";
  return { url, method: init?.method ?? "GET", body: typeof init?.body === "string" ? JSON.parse(init.body) as unknown : null, headers: new Headers(init?.headers) };
}

beforeEach(() => { fetchMock.mockReset(); vi.stubGlobal("fetch", fetchMock); _resetTokenGetterForTests(); });
afterEach(() => { vi.unstubAllGlobals(); });

describe("a note's words", () => {
  it.each([[{ words: WORDS }], [{ search: "Elaine Murray" }]])("are looked up in the body of a POST and never in the address: %o", async (asked) => {
    answer({ found: [], clear: false, named: false, more: false, newEnquiry: false });
    await findNoteAbout(VENUE, asked);
    expect(sent()).toMatchObject({ method: "POST", body: asked });
    expect(new URL(sent().url, "http://localhost").pathname).toMatch(new RegExp(`/venues/${VENUE}/notes/about$`, "u"));
    expect(new URL(sent().url, "http://localhost").search).toBe("");
    expect(decodeURIComponent(sent().url)).not.toMatch(/Elaine|chairs/u);
  });

  it("are kept in the body, under the key of the press", async () => {
    answer(KEPT);
    expect(await keepNote(VENUE, PRESSED, "key-1")).toMatchObject({ id: NOTE, words: WORDS });
    expect(sent()).toMatchObject({ method: "POST", body: PRESSED });
    expect(sent().headers.get("Idempotency-Key")).toBe("key-1");
    expect(decodeURIComponent(sent().url)).not.toMatch(/Elaine|chairs/u);
  });
});

describe("the notes on one thing", () => {
  it("are asked for by its record, from a place in them", async () => {
    answer({ notes: [KEPT], older: null });
    await readNotes(VENUE, { kind: "contact", id: ELAINE }, null);
    expect(Object.fromEntries(new URL(sent().url, "http://localhost").searchParams)).toEqual({ contact: ELAINE });
    answer({ notes: [], older: null });
    await readNotes(VENUE, { kind: "booking", id: ELAINE }, "a-place");
    expect(Object.fromEntries(new URL(sent(1).url, "http://localhost").searchParams)).toEqual({ booking: ELAINE, before: "a-place" });
  });

  it("are taken back one at a time, by the note's own id", async () => {
    answer({ id: NOTE });
    await takeBackNote(VENUE, NOTE);
    expect(sent().method).toBe("DELETE");
    expect(new URL(sent().url, "http://localhost").pathname).toMatch(new RegExp(`/venues/${VENUE}/notes/${NOTE}$`, "u"));
  });

  it("are not waited for longer than half a minute as they are taken back", async () => {
    const limit = new AbortController();
    const timeout = vi.spyOn(AbortSignal, "timeout").mockReturnValue(limit.signal);
    // A dead line: no answer, and no word that there will be none.
    fetchMock.mockImplementation((_input, init) => new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => { reject(new Error("stopped")); });
    }));
    const taking = takeBackNote(VENUE, NOTE);
    await vi.waitFor(() => { expect(fetchMock).toHaveBeenCalledTimes(1); });
    expect(timeout).toHaveBeenCalledWith(30_000);
    limit.abort();
    await expect(taking).rejects.toMatchObject({ status: 0, code: "NETWORK_ERROR" });
    timeout.mockRestore();
  });

  it.each([
    ["kept", () => keepNote(VENUE, PRESSED, "key-1")],
    ["taken back", () => takeBackNote(VENUE, NOTE)],
  ] as const)("are given up after half a minute where the sign-in never answers, and not sent after that: %s", async (_how, press) => {
    const limit = new AbortController();
    const timeout = vi.spyOn(AbortSignal, "timeout").mockReturnValue(limit.signal);
    let signIn: (token: string) => void = () => undefined;
    setTokenGetter(() => new Promise((resolve) => { signIn = resolve; }));
    const pressed = press();
    expect(timeout).toHaveBeenCalledWith(30_000);
    limit.abort();
    await expect(pressed).rejects.toMatchObject({ status: 0, code: "NETWORK_ERROR" });
    expect(fetchMock).not.toHaveBeenCalled();
    // Answered after all, it leaves the browser with a request that is stopped already, which goes nowhere.
    fetchMock.mockRejectedValue(new DOMException("Stopped", "AbortError"));
    signIn("a-token");
    await vi.waitFor(() => { expect(fetchMock).toHaveBeenCalledTimes(1); });
    expect(fetchMock.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
    timeout.mockRestore();
  });
});
