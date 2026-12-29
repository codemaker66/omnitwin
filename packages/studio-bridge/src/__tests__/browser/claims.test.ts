import { webcrypto } from "node:crypto";
import { describe, expect, it } from "vitest";
import { isIdOfASecret, planIdOfSecret } from "@omnitwin/types/plan-new-id";
import { browserClaims } from "../../browser/claims.js";
import { DeviceError } from "../../ports/index.js";

const PLAN = "11111111-1111-4111-8111-111111111111";
const EARLIER = "omnitwin_my_configs";

function deviceWith(kept: Record<string, string> = {}, full = false): { readonly kept: Map<string, string>; readonly port: Parameters<typeof browserClaims>[0] } {
  const map = new Map(Object.entries(kept));
  return { kept: map, port: {
    get: (_area, key) => map.get(key) ?? null,
    set: (_area, key, text) => {
      if (full) throw new DeviceError("full");
      map.set(key, text);
    },
  } };
}
const random = (bytes: Uint8Array): void => { webcrypto.getRandomValues(bytes); };

describe("the secrets of plans made with nobody signed in", () => {
  it("an id comes from a new secret, and the device has that one before the id is given", () => {
    const { kept, port } = deviceWith();
    const claims = browserClaims(port, random);
    const first = claims.makeNew() ?? "";
    const secret = claims.forPlan(first) ?? "";
    expect([isIdOfASecret(first), planIdOfSecret(secret), /^[0-9a-f]{64}$/u.test(secret), kept.size]).toEqual([true, first, true, 1]);
    const second = claims.makeNew() ?? "";
    expect([second !== first, isIdOfASecret(second), kept.size]).toEqual([true, true, 2]);
    // Another page of this browser reads the same one, whatever was made since.
    expect(browserClaims(port, random).forPlan(first)).toBe(secret);
  });

  it("on a device that will not keep it there is none, and nobody makes the plan", () => {
    const { kept, port } = deviceWith({}, true);
    expect([browserClaims(port, random).makeNew(), kept.size]).toEqual([null, 0]);
  });

  it("on a device that says nothing and keeps nothing there is none either", () => {
    expect(browserClaims({ get: () => null, set: () => undefined }, random).makeNew()).toBeNull();
  });

  it("a plan that the older planner made here is known by its own list, whatever else stands in it", () => {
    const list = [null, "a word", { configId: "another", claimSecret: "not this one" }, { configId: PLAN }, { configId: PLAN, claimSecret: 7 }, { configId: PLAN, claimSecret: "the older planner's secret" }];
    expect(browserClaims(deviceWith({ [EARLIER]: JSON.stringify(list) }).port, random).forPlan(PLAN)).toBe("the older planner's secret");
    for (const text of ["{", "null", "{}", "[]"]) expect(browserClaims(deviceWith({ [EARLIER]: text }).port, random).forPlan(PLAN)).toBeNull();
  });

  it("a browser that gives the page no storage holds none, and does not throw", () => {
    const claims = browserClaims({ get: () => { throw new DeviceError("refused"); }, set: () => { throw new DeviceError("refused"); } }, random);
    expect([claims.forPlan(PLAN), claims.makeNew()]).toEqual([null, null]);
  });
});
