// ---------------------------------------------------------------------------
// Whose working copy a record is part of (contract 3.6): one person and one
// plan have one, and nothing of it is read under another scope.
// ---------------------------------------------------------------------------

/** The person of a page where nobody is signed in. An account's id is never this word. */
export const NOBODY = "anonymous";

export interface Scope {
  readonly id: string;
  /** The account's id, or NOBODY. */
  readonly person: string;
  readonly venue: string;
  /** In version 1 the event and the layout are both the plan's id. */
  readonly event: string;
  readonly layout: string;
}

const part = (text: string): string => encodeURIComponent(text);

export function scopeOf(person: string, venueId: string, planId: string): Scope {
  return { id: [person, venueId, planId, planId].map(part).join("/"), person, venue: venueId, event: planId, layout: planId };
}

/** Every key the bridge or its store writes begins with this. */
export const BRIDGE_KEYS = "vv:bridge:1:";

/** The one place a record's name becomes a key of the browser's storage. "studio" is Studio's record, "bridge" the bridge's own. */
export function deviceKey(scope: Scope, kind: "studio" | "bridge", name: string): string {
  return `${BRIDGE_KEYS}${scope.id}/${kind}/${name}`;
}
