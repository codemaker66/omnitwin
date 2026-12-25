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
  it("an id comes from a new secret, which the device has only once the plan is to be made", () => {
    const { kept, port } = deviceWith();
    const claims = browserClaims(port, random);
    const [first, second] = [claims.newPlanId(), claims.newPlanId()];
    expect([first !== second, isIdOfASecret(first), kept.size, claims.forPlan(first)]).toEqual([true, true, 0, null]);
    expect(claims.keepFor(first)).toBe(true);
    const secret = claims.forPlan(first) ?? "";
    expect([planIdOfSecret(secret), /^[0-9a-f]{64}$/u.test(secret), kept.size]).toEqual([first, true, 1]);
    // Another page of this browser reads the same one, and to ask again changes nothing.
    expect([browserClaims(port, random).forPlan(first), claims.keepFor(first), claims.forPlan(first)]).toEqual([secret, true, secret]);
  });

  it("on a device that will not keep it there is none, and nobody makes the plan", () => {
    const claims = browserClaims(deviceWith({}, true).port, random);
    const planId = claims.newPlanId();
    expect([claims.keepFor(planId), claims.forPlan(planId)]).toEqual([false, null]);
  });

  it("an id that is not from a secret of this browser's has none to keep", () => {
    expect(browserClaims(deviceWith().port, random).keepFor(PLAN)).toBe(false);
  });

  it("a plan that the older planner made here is known by its own list, whatever else stands in it", () => {
    const list = [null, "a word", { configId: "another", claimSecret: "not this one" }, { configId: PLAN }, { configId: PLAN, claimSecret: 7 }, { configId: PLAN, claimSecret: "the older planner's secret" }];
    expect(browserClaims(deviceWith({ [EARLIER]: JSON.stringify(list) }).port, random).forPlan(PLAN)).toBe("the older planner's secret");
    for (const text of ["{", "null", "{}", "[]"]) expect(browserClaims(deviceWith({ [EARLIER]: text }).port, random).forPlan(PLAN)).toBeNull();
  });

  it("a browser that gives the page no storage holds none, and does not throw", () => {
    const claims = browserClaims({ get: () => { throw new DeviceError("refused"); }, set: () => { throw new DeviceError("refused"); } }, random);
    expect([claims.forPlan(PLAN), claims.keepFor(claims.newPlanId())]).toEqual([null, false]);
  });
});
