import type { ClaimSecretsPort, RequestAuth, SignInState, StudioIssue, StudioPort, TokenAnswer } from "../../ports/index.js";
import { NOBODY, scopeOf, type Scope } from "../records/scope.js";
import type { DeviceLook, DeviceRecords, VersionAside } from "../records/types.js";
import { meaningOfLoadAnswer, type Heard } from "./answers.js";
import { copyDigest } from "./judge.js";
import { hasUnsent } from "./phase.js";
import { recordAfterRemoval, removalFromAside, removalFromCopy, type Removal } from "./removals.js";
import type { BridgeEffect, BridgeEvent, LeftBefore } from "./state.js";

// ---------------------------------------------------------------------------
// What an effect comes to, as the event that says so: the device's answers,
// whose request a request is, and what came back. The pages and the made-up
// world the tests judge the machine in run them through these same lines.
// ---------------------------------------------------------------------------

export type Told = BridgeEvent extends infer Event ? (Event extends unknown ? Omit<Event, "at"> : never) : never;
type Effect<Type extends BridgeEffect["type"]> = Extract<BridgeEffect, { readonly type: Type }>;

/** The answer to an effect on the working copy, or null for an effect that is not on it. */
export function onRecords(records: DeviceRecords, effect: BridgeEffect, newId: () => string, { claims, studio }: { readonly claims: ClaimSecretsPort; readonly studio: Pick<StudioPort, "decode"> }): Told | null {
  switch (effect.type) {
    case "look": {
      const { planId, person } = { planId: effect.scope.layout, person: effect.scope.person };
      const look = records.look(effect.scope);
      return { type: "looked", why: effect.why, look, beside: records.beside(planId, person), before: effect.why === "open" ? leftBefore(records, effect.scope, look) : null,
        // With no answer to go by, what stands here says itself whether this room can show it.
        shown: effect.why === "open" && look.copy?.kind === "document" ? records.shows(look.copy.document, studio) : { ok: true }, spareId: newId() };
    }
    case "record": return { type: "recorded", ok: records.write(effect.scope, effect.record), saveIds: effect.record.unanswered.map((save) => save.saveId), sendKey: effect.record.sending?.key ?? null };
    case "place": return { type: "placed", as: records.place(effect.placing) };
    case "reword": return { type: "placed", as: records.rewrite(effect.scope, effect.over, effect.edits, () => effect.record, false) };
    case "renew": return { type: "renewed", ok: records.renew(effect.scope, effect.ids, newId) };
    // A plan that will belong to nobody is opened as theirs by this browser's secret alone, and its id is the one that secret gives (8.1).
    case "name-new-plan": return { type: "new-plan-named", planId: effect.person === NOBODY ? claims.makeNew() : newId() };
    case "renew-into": return { type: "renewed", ok: records.renewInto(effect.from, effect.to, effect.record, newId) };
    default: return null;
  }
}

const waits = ({ bridge, copy, mark }: DeviceLook): boolean =>
  copy !== null && (bridge.kind !== "record" || hasUnsent({ changed: false, record: bridge.record, copy: { digest: copyDigest(copy), mark, pieces: 0 } }));

/** What stands here of this plan from before its reader signed in. Nothing takes the place of work of their own, nor of a guest list they have, and what nobody can read is left where it is. */
function leftBefore(records: DeviceRecords, scope: Scope, own: DeviceLook): LeftBefore | null {
  if (scope.person === NOBODY) return null;
  const from = scopeOf(NOBODY, scope.venue, scope.layout);
  const left = records.look(from);
  if (left.bridge.kind !== "record" || left.copy === null || left.copy.kind === "fault" || own.bridge.kind === "unreadable") return null;
  const plan = waits(left) && !waits(own);
  if (!plan && !left.names.some((name) => !own.names.includes(name))) return null;
  return { from, plan, versions: plan ? left.bridge.record.setAside.map(({ id }) => id) : [], over: [left.mark, own.mark] };
}

/** It becomes theirs, whole: the versions set aside go first, so that a page that closes halfway leaves everything where it was. */
export async function bringAlong(records: DeviceRecords, { to, before }: Effect<"bring-along">): Promise<Told> {
  const { from, plan, versions, over } = before;
  if (versions.length === 0 || await records.copyAside(from, to)) {
    const moved = records.moveInto(from, to, plan, over);
    for (const id of versions) await records.forgetAside(moved ? from : to, id);
  }
  return { type: "brought-along" };
}

const removalOf = (effect: Effect<"clean" | "clean-aside">): Removal => ({ server: effect.server, notesRemovedAt: effect.type === "clean" ? effect.notesRemovedAt : null });

/** 4.6 over the versions set aside: the ones it changes, each with its record. They go first, so that a page that closes halfway starts again. */
export function cleanedAside(versions: readonly VersionAside[], effect: Effect<"clean" | "clean-aside">): readonly (NonNullable<ReturnType<typeof removalFromAside>> & { readonly id: string })[] {
  return versions.flatMap((version) => {
    // With no record of the plan here, only what a version says of itself tells how far it was gone through.
    if (effect.type === "clean-aside" && version.record.base === null) return [];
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
