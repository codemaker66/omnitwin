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
  /** Secrets whose plans have not been asked for yet. Most never are. */
  const spare = new Map<string, string>();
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
    newPlanId: () => {
      const bytes = new Uint8Array(SECRET_BYTES);
      random(bytes);
      const secret = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
      const planId = planIdOfSecret(secret);
      spare.set(planId, secret);
      return planId;
    },
    keepFor: (planId) => {
      const secret = forPlan(planId) ?? spare.get(planId);
      if (secret === undefined) return false;
      try {
        device.set("local", keyOf(planId), secret);
      } catch {
        return false;
      }
      return read(keyOf(planId)) === secret;
    },
  };
}
