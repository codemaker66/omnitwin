import type { ClaimSecretsPort, RequestAuth, SignInState, StudioIssue, StudioPort, TokenAnswer } from "../../ports/index.js";
import type { ActionId } from "../../ports/studio-surface.js";
import { NOBODY } from "../records/scope.js";
import type { DeviceRecords, VersionAside } from "../records/types.js";
import { meaningOfLoadAnswer, type Heard } from "./answers.js";
import { recordAfterRemoval, removalFromAside, removalFromCopy, type Removal } from "./removals.js";
import type { BridgeEffect, BridgeEvent } from "./state.js";

// ---------------------------------------------------------------------------
// What an effect comes to, as the event that says so: the device's answers,
// whose request a request is, and what came back. The pages and the made-up
// world the tests judge the machine in run them through these same lines.
// ---------------------------------------------------------------------------

export type Told = BridgeEvent extends infer Event ? (Event extends unknown ? Omit<Event, "at"> : never) : never;
type Effect<Type extends BridgeEffect["type"]> = Extract<BridgeEffect, { readonly type: Type }>;

/** The answer to an effect on the working copy, or null for an effect that is not on it. */
export function onRecords(records: DeviceRecords, effect: BridgeEffect, newId: () => string, claims: ClaimSecretsPort): Told | null {
  switch (effect.type) {
    case "look": {
      const { planId, person } = { planId: effect.scope.layout, person: effect.scope.person };
      return { type: "looked", why: effect.why, look: records.look(effect.scope), beside: records.beside(planId, person), spareId: newId() };
    }
    case "record": return { type: "recorded", ok: records.write(effect.scope, effect.record), saveIds: effect.record.unanswered.map((save) => save.saveId) };
    case "place": return { type: "placed", as: records.place(effect.placing) };
    case "reword": return { type: "placed", as: records.rewrite(effect.scope, effect.over, effect.edits, () => effect.record, false) };
    case "renew": return { type: "renewed", ok: records.renew(effect.scope, effect.ids, newId) };
    case "renew-into": {
      // A plan that will belong to nobody is opened as theirs by this browser's secret alone: that is kept first.
      const claimed = effect.to.person !== NOBODY || claims.keepFor(effect.to.layout);
      return { type: "renewed", ok: claimed && records.renewInto(effect.from, effect.to, effect.record, newId) };
    }
    default: return null;
  }
}

const removalOf = (effect: Effect<"clean">): Removal => ({ server: effect.server, notesRemovedAt: effect.notesRemovedAt });

/** 4.6 over the versions set aside: the ones it changes, each with its record. They go first, so that a page that closes halfway starts again. */
export function cleanedAside(versions: readonly VersionAside[], effect: Effect<"clean">): readonly (NonNullable<ReturnType<typeof removalFromAside>> & { readonly id: string })[] {
  return versions.flatMap((version) => {
    const cleaned = removalFromAside(version, removalOf(effect));
    return cleaned === null ? [] : [{ id: version.id, ...cleaned }];
  });
}

/** 4.6 over the working copy. */
export function cleanCopy(records: DeviceRecords, effect: Effect<"clean">): Told {
  const { scope, fate } = effect;
  const removal = removalOf(effect);
  const { mark, bridge, copy } = records.look(scope);
  if (bridge.kind !== "record" || copy === null) return { type: "cleaned", ok: false, pieces: 0 };
  const { record } = bridge;
  const { edits, doubts } = removalFromCopy(record, copy, fate, removal);
  const as = records.rewrite(scope, mark, edits, (after) => recordAfterRemoval(record, copy, after, fate, removal, doubts), true);
  return { type: "cleaned", ok: as !== "refused", pieces: as === "placed" ? new Set(edits.map((edit) => edit.id)).size : 0 };
}

/**
 * The id a press may use up. Only "Keep it as a new plan" makes a plan with it, and with nobody signed in that is the one
 * the plan's secret gives; a save's is always a random one.
 */
export function spareIdFor(claims: ClaimSecretsPort, newId: () => string, action: ActionId, person: string): string {
  return action === "keep-as-new-plan" && person === NOBODY ? claims.newPlanId() : newId();
}

export type NoToken = Extract<Heard, { readonly kind: "no-token" }>;

/**
 * The secret that goes with a request: of the plan it is about, or, for a new plan, that plan's own, and never the old
 * one's. Somebody who is signed in owns what they make by their token, and sends none for it.
 */
export function secretFor(claims: ClaimSecretsPort, person: string, { ref, what, make }: Pick<Effect<"send">, "ref" | "what" | "make">): string | null {
  if (what !== "make") return claims.forPlan(ref);
  return person === NOBODY && make !== null ? claims.forPlan(make.id) : null;
}

/** Whose request it is, asked anew for each one: `token` is the library's answer. A person's plan is never asked for or saved as a stranger's (row 99). */
export function authOf(person: string, now: SignInState, token: TokenAnswer, claimSecret: string | null): RequestAuth | NoToken {
  if (person === NOBODY) return { token: null, claimSecret };
  // Somebody else has signed in since: the token is theirs, and this page's work is not.
  if (now.kind === "signed-out" || (now.kind === "signed-in" && now.personId !== person)) return { kind: "no-token", signedOut: true };
  return token.kind === "token" ? { token: token.token, claimSecret } : { kind: "no-token", signedOut: token.kind === "signed-out" };
}

/** What came back to a request, for the machine; and what Studio's own reading refuses of a plan it gave. */
export function heard(
  { records, studio, claims }: { readonly records: DeviceRecords; readonly studio: Pick<StudioPort, "decode">; readonly claims: ClaimSecretsPort },
  { request, what }: Pick<Effect<"send">, "request" | "what">, auth: RequestAuth | NoToken, answer: Heard,
): { readonly told: Told; readonly issues: readonly StudioIssue[]; readonly sentence: string | null } {
  const asked = "kind" in auth ? null : auth;
  const withToken = asked !== null && asked.token !== null;
  const read = what === "load" ? meaningOfLoadAnswer(answer, withToken) : null;
  const shown = read?.kind === "whole" ? records.shows(read.envelope.document, studio) : { ok: true as const };
  // This browser made the plan, and was read as a stranger because the code alone did not say which one it is (row 9).
  const better = read?.kind === "whole" && asked?.claimSecret === null && claims.forPlan(read.envelope.plan.id) !== null;
  return { told: { type: "answered", request, answer, withToken, shown, better }, issues: shown.ok ? [] : shown.issues, sentence: read?.kind === "denied" ? read.sentence : null };
}
