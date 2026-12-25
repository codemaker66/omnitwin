import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getAuthToken } from "../client.js";
import { API_URL } from "../../config/env.js";
import { dayPdfFilename, fetchDayPdf } from "../hallkeeper-day-pdf.js";

// ---------------------------------------------------------------------------
// The day's PDF from the Day Board (T-696 F), read at the module boundary:
// what is asked for, what a refusal carries, and the name a saved file takes.
// ---------------------------------------------------------------------------

vi.mock("../client.js", () => ({ getAuthToken: vi.fn() }));

const VENUE = "00000000-0000-4000-8000-0000000000a1";
const DAY = "2026-11-14";
const JSON_TYPE = { "Content-Type": "application/json" };

function stubFetch(answer: () => Promise<Response>): ReturnType<typeof vi.fn> {
  const fetchMock = vi.fn((_input: string, _init?: RequestInit) => answer());
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

beforeEach(() => {
  vi.mocked(getAuthToken).mockReset().mockResolvedValue(null);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("fetchDayPdf", () => {
  it("asks for the day's download with the caller's signal, and no Authorization header when no one is signed in", async () => {
    const fetchMock = stubFetch(() => Promise.resolve(new Response("%PDF-1.7", { headers: { "Content-Type": "application/pdf" } })));
    const controller = new AbortController();
    const result = await fetchDayPdf(VENUE, DAY, controller.signal);
    expect(fetchMock.mock.calls[0]?.[0]).toBe(`${API_URL}/hallkeeper/venues/${VENUE}/days/${DAY}/sheet?download=true`);
    const init = fetchMock.mock.calls[0]?.[1] as RequestInit | undefined;
    expect(new Headers(init?.headers).has("Authorization")).toBe(false);
    expect(init?.signal).toBe(controller.signal);
    expect(result.kind).toBe("pdf");
    if (result.kind === "pdf") expect(result.filename).toBe(`the-day-${DAY}.pdf`);
  });

  it("reads the PDF type with parameters and in any case", async () => {
    stubFetch(() => Promise.resolve(new Response("%PDF-1.7", { headers: { "Content-Type": "Application/PDF; charset=binary" } })));
    expect((await fetchDayPdf(VENUE, DAY, new AbortController().signal)).kind).toBe("pdf");
  });

  it("returns a refusal's status, code and words", async () => {
    const words = "This day has 41 event sheets; the day's PDF prints up to 30. Print each event's sheet from the Day Board.";
    stubFetch(() => Promise.resolve(new Response(JSON.stringify({ error: words, code: "DAY_TOO_LARGE", sheets: 41, cap: 30 }), { status: 422, headers: JSON_TYPE })));
    expect(await fetchDayPdf(VENUE, DAY, new AbortController().signal)).toEqual({ kind: "refused", status: 422, code: "DAY_TOO_LARGE", message: words });
  });

  it("reads a refusal that is not JSON as no code and no words", async () => {
    stubFetch(() => Promise.resolve(new Response("<html>Bad gateway</html>", { status: 502, headers: { "Content-Type": "text/html" } })));
    expect(await fetchDayPdf(VENUE, DAY, new AbortController().signal)).toEqual({ kind: "refused", status: 502, code: null, message: null });
  });

  it("reads fields that are not words as none", async () => {
    stubFetch(() => Promise.resolve(new Response(JSON.stringify({ error: 42, code: ["FORBIDDEN"] }), { status: 403, headers: JSON_TYPE })));
    expect(await fetchDayPdf(VENUE, DAY, new AbortController().signal)).toEqual({ kind: "refused", status: 403, code: null, message: null });
  });

  it("throws on a 200 that is not a PDF, so nothing is saved as one", async () => {
    stubFetch(() => Promise.resolve(new Response("{}", { status: 200, headers: JSON_TYPE })));
    await expect(fetchDayPdf(VENUE, DAY, new AbortController().signal)).rejects.toThrow("not a PDF");
  });

  it("passes a network failure on", async () => {
    stubFetch(() => Promise.reject(new TypeError("Failed to fetch")));
    await expect(fetchDayPdf(VENUE, DAY, new AbortController().signal)).rejects.toThrow("Failed to fetch");
  });
});

describe("dayPdfFilename", () => {
  it.each([
    ['attachment; filename="the-day-Test-venue-2026-11-14.pdf"', "the-day-Test-venue-2026-11-14.pdf"],
    ["attachment; filename=the-day-Test-venue-2026-11-14.pdf", "the-day-Test-venue-2026-11-14.pdf"],
    ["attachment; filename*=UTF-8''the-day-Caf%C3%A9-2026-11-14.pdf; filename=\"plain.pdf\"", "the-day-Café-2026-11-14.pdf"],
    ['attachment; filename="../../the-day-2026-11-14.pdf"', "the-day-2026-11-14.pdf"],
  ])("reads %s as %s", (header, name) => {
    expect(dayPdfFilename(header, DAY)).toBe(name);
  });

  it.each([null, "inline", 'attachment; filename=""', "attachment; filename*=UTF-8''%E0%A4%A"])("falls back to the day's own name for %s", (header) => {
    expect(dayPdfFilename(header, DAY)).toBe(`the-day-${DAY}.pdf`);
  });
});
