import { planIdOfSecret } from "@omnitwin/types/plan-new-id";
import { BRIDGE_KEYS } from "../core/records/scope.js";
import type { ClaimSecretsPort, DevicePort } from "../ports/index.js";

// ---------------------------------------------------------------------------
// The secrets this browser holds for plans it made with nobody signed in. Each
// is kept under a key of its own: the older planner's list, which is read too,
// keeps only its newest fifty.
// ---------------------------------------------------------------------------

/** The older planner's list of the plans it made here (packages/web/src/lib/tracked-claim-secret.ts). */
const EARLIER_LIST = "omnitwin_my_configs";
const SECRET_BYTES = 32;

const keyOf = (planId: string): string => `${BRIDGE_KEYS}secret/${planId}`;

function inEarlierList(text: string | null, planId: string): string | null {
  if (text === null) return null;
  let list: unknown;
  try {
    list = JSON.parse(text);
  } catch {
    return null;
  }
  for (const entry of Array.isArray(list) ? list as readonly unknown[] : []) {
    if (typeof entry === "object" && entry !== null && "configId" in entry && entry.configId === planId && "claimSecret" in entry && typeof entry.claimSecret === "string") return entry.claimSecret;
  }
  return null;
}

/** `random` fills the bytes it is given: the browser's own source, and never Math.random. */
export function browserClaims(device: Pick<DevicePort, "get" | "set">, random: (bytes: Uint8Array) => void): ClaimSecretsPort {
  const read = (key: string): string | null => {
    try {
      return device.get("local", key);
    } catch {
      return null;
    }
  };
  const forPlan = (planId: string): string | null => read(keyOf(planId)) ?? inEarlierList(read(EARLIER_LIST), planId);
  return {
    forPlan,
    makeNew: () => {
      const bytes = new Uint8Array(SECRET_BYTES);
      random(bytes);
      const secret = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
      const planId = planIdOfSecret(secret);
      try {
        device.set("local", keyOf(planId), secret);
      } catch {
        return null;
      }
      // Read back: a browser that says nothing and keeps nothing would leave a plan that nobody could open as theirs.
      return read(keyOf(planId)) === secret ? planId : null;
    },
  };
}
