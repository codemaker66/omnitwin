import { GetBucketCorsCommand, PutBucketCorsCommand, S3Client, type CORSRule } from "@aws-sdk/client-s3";
import { describe, expect, it, vi } from "vitest";
import { TILE_READING_RULES, configureTileReading, methodsLost } from "../configure-splat-cors.js";

// The bucket that serves the tiles also takes what people upload in their
// browser, and setting a policy replaces the whole of the old one.

const UPLOADS: CORSRule = { AllowedOrigins: ["https://example.test"], AllowedMethods: ["PUT", "GET"] };
/** `rules` as the bucket gives them back: with a mark of its own, so an answer is never mistaken for what was sent. */
const asHeld = (rules: readonly CORSRule[]): CORSRule[] => rules.map((rule) => ({ ...rule, ID: "as-the-bucket-holds-it" }));
const shown = (rules: readonly CORSRule[]): string => JSON.stringify(rules, null, 2);

/**
 * A bucket whose policy is `rules`; null for one that has none, an error for one that cannot be read. `atWrite`
 * is what a new policy is answered with instead of yes, and `afterWrite` what reading it back is.
 */
function bucket(rules: CORSRule[] | null | Error, faults: { readonly atWrite?: Error; readonly afterWrite?: Error } = {}) {
  let held = rules;
  const puts: CORSRule[][] = [];
  const send = vi.fn((command: unknown): Promise<unknown> => {
    if (command instanceof PutBucketCorsCommand) {
      const given = command.input.CORSConfiguration?.CORSRules ?? [];
      puts.push(given);
      held = faults.afterWrite ?? asHeld(given);
      return faults.atWrite === undefined ? Promise.resolve({}) : Promise.reject(faults.atWrite);
    }
    if (!(command instanceof GetBucketCorsCommand)) return Promise.reject(new Error("unexpected command"));
    if (held === null) return Promise.reject(Object.assign(new Error("none"), { name: "NoSuchCORSConfiguration" }));
    return held instanceof Error ? Promise.reject(held) : Promise.resolve({ CORSRules: held });
  });
  return { client: Object.assign(new S3Client({ region: "auto" }), { send }), puts };
}

async function configure(store: ReturnType<typeof bucket>, options: { readonly apply: boolean; readonly replace?: boolean }) {
  const said: string[] = [];
  const code = await configureTileReading(store.client, "tiles", { apply: options.apply, replace: options.replace ?? false }, (words) => { said.push(words); });
  return { code, said: said.join("\n") };
}

describe("methodsLost", () => {
  it("names each method the new policy takes away, once", () => {
    expect(methodsLost([UPLOADS, { AllowedOrigins: ["*"], AllowedMethods: ["PUT", "DELETE"] }], TILE_READING_RULES)).toEqual(["DELETE", "PUT"]);
    expect(methodsLost([], TILE_READING_RULES)).toEqual([]);
  });
});

describe("configureTileReading", () => {
  it("shows both policies and changes nothing without --apply", async () => {
    const store = bucket([UPLOADS]);
    const { code, said } = await configure(store, { apply: false });
    expect(code).toBe(0);
    expect(said).toContain(`current CORS: ${shown([UPLOADS])}`);
    expect(said).toContain(`proposed: ${shown(TILE_READING_RULES)}`);
    expect(said).toContain("This would take away PUT");
    expect(said).toContain("Nothing was changed.");
    expect(store.puts).toEqual([]);
  });

  it("refuses to take uploads away, unless that is said to be meant", async () => {
    const store = bucket([UPLOADS]);
    const refused = await configure(store, { apply: true });
    expect(refused.code).toBe(1);
    expect(refused.said).toContain("Add --replace if that is meant");
    expect(store.puts).toEqual([]);
    expect((await configure(store, { apply: true, replace: true })).code).toBe(0);
    expect(store.puts).toEqual([TILE_READING_RULES]);
  });

  it("sets the policy on a bucket that has none, and reads it back", async () => {
    const store = bucket(null);
    const { code, said } = await configure(store, { apply: true });
    expect(code).toBe(0);
    expect(said).toContain("current CORS: none");
    expect(said).toContain(`applied. now: ${shown(asHeld(TILE_READING_RULES))}`);
    expect(store.puts).toEqual([TILE_READING_RULES]);
  });

  it("says the policy was set when only reading it back fails", async () => {
    const store = bucket([UPLOADS], { afterWrite: new Error("socket hang up") });
    const { code, said } = await configure(store, { apply: true, replace: true });
    expect(code).toBe(0);
    expect(said).toContain("applied, but it could not be read back (socket hang up): run this again without --apply to see what stands.");
    expect(store.puts).toEqual([TILE_READING_RULES]);
  });

  // A connection that ends, or a fault on the bucket's side, says nothing about what it did first.
  it.each([
    ["no answer", new Error("socket hang up")],
    ["a server error", Object.assign(new Error("socket hang up"), { $metadata: { httpStatusCode: 500 } })],
  ])("says that nobody can say when the new policy gets %s", async (_what, atWrite) => {
    const { code, said } = await configure(bucket(null, { atWrite }), { apply: true });
    expect(code).toBe(1);
    expect(said).toContain("nobody can say whether it was set (socket hang up): run this again without --apply to see what stands.");
    expect(said).not.toContain("applied");
  });

  it("hands on the bucket's own refusal of the new policy, which set nothing", async () => {
    const atWrite = Object.assign(new Error("Access Denied"), { $metadata: { httpStatusCode: 403 } });
    await expect(configure(bucket(null, { atWrite }), { apply: true })).rejects.toThrow("Access Denied");
  });

  it("never takes a policy it could not read for no policy", async () => {
    const store = bucket(new Error("access denied"));
    await expect(configure(store, { apply: true, replace: true })).rejects.toThrow("access denied");
    expect(store.puts).toEqual([]);
  });
});
