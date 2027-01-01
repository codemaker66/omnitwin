import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { _resetTokenGetterForTests, setTokenGetter } from "../auth-bridge.js";
import { api } from "../client.js";

// ---------------------------------------------------------------------------
// The first time zod checks something, it writes a function for every object in
// it and has the browser compile them. For the Day Board's day a slow phone
// took a fortieth of a second to do that, just as the board was to be drawn. An
// answer is checked once or twice, so it is checked without.
// ---------------------------------------------------------------------------

const written = vi.fn<(code: string) => void>();
beforeEach(() => {
  written.mockReset();
  vi.stubGlobal("Function", new Proxy(Function, {
    construct: (target, given: string[]) => {
      // It begins with an empty one, to see whether the page allows it at all.
      const code = given.at(-1) ?? "";
      if (code !== "") written(code);
      return Reflect.construct(target, given) as object;
    },
  }));
  vi.stubGlobal("fetch", vi.fn(() => Promise.resolve(new Response(JSON.stringify({ data: { rooms: [{ name: "Saloon", seats: 60 }] } })))));
  setTokenGetter(() => Promise.resolve("token-a"));
});
afterEach(() => { _resetTokenGetterForTests(); vi.unstubAllGlobals(); });

const venue = (): z.ZodType<{ rooms: { name: string; seats: number }[] }> => z.object({ rooms: z.array(z.object({ name: z.string(), seats: z.number() })) });

describe("an answer of the API", () => {
  it("is checked without a function written and compiled for it", async () => {
    expect(await api.get("/venues/venue-1", venue())).toEqual({ rooms: [{ name: "Saloon", seats: 60 }] });
    expect(written).not.toHaveBeenCalled();
    // This is what it would be: the library does so when it is left to itself.
    venue().safeParse({ rooms: [{ name: "Saloon", seats: 60 }] });
    expect(written).toHaveBeenCalled();
  });

  it("is refused all the same when it does not fit, with what does not", async () => {
    vi.stubGlobal("fetch", vi.fn(() => Promise.resolve(new Response(JSON.stringify({ data: { rooms: [{ name: "Saloon", seats: "sixty" }] } })))));
    await expect(api.get("/venues/venue-1", venue())).rejects.toMatchObject({
      code: "RESPONSE_VALIDATION_ERROR", details: [{ code: "invalid_type", path: ["rooms", 0, "seats"] }],
    });
  });
});
