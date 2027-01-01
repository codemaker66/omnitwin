import type { MutableRefObject } from "react";
import type { Night } from "@omnitwin/types";
import type { NightAccountInput } from "../../../lib/night-account.js";
import type { NightOnDevice, NightRow, ThingRow } from "../../../lib/night-kept.js";
import type { NightOutbox, NightRef } from "../../../lib/night-outbox.js";
import type { NightClock } from "./night-facts.js";
import type { NightForms } from "./use-night-forms.js";
import type { Presses } from "./use-presses.js";

// ---------------------------------------------------------------------------
// What the parts of the night's panel share: the night as it stands with this
// device's own over it, who is at it, and how a press is made.
// ---------------------------------------------------------------------------

export interface NightWork {
  readonly ref: NightRef;
  readonly night: Night;
  /** The night could not be read yet: only what waits here is known of it. */
  readonly unread: boolean;
  readonly input: NightAccountInput;
  readonly here: NightOnDevice;
  readonly outbox: NightOutbox;
  readonly forms: NightForms;
  readonly presses: Presses;
  /** Where the keyboard goes, by `data-focus`, when a press takes its own button away. */
  readonly focusNext: MutableRefObject<string | null>;
  /** Reads the night again. */
  readonly refresh: () => void;
  readonly person: { readonly id: string; readonly name: string };
  readonly office: boolean;
  readonly clock: NightClock;
  readonly nowMs: number;
}

/** The office has looked through the night: nothing is left to press on it but adding. */
export function isReviewed(night: Night): boolean {
  return night.standing === "reviewed";
}

/** A thing as it waits on this device, at its last press. */
export function waitingRow(here: NightOnDevice, itemId: string): ThingRow | undefined {
  return here.rows.reduce<ThingRow | undefined>((latest, row) => (row.kind === "thing" && row.itemId === itemId ? row : latest), undefined);
}

/** Of what waits, the thing that is held up by a photograph the venue does not have yet. */
export function heldByPhotograph(rows: readonly NightRow[]): ThingRow | undefined {
  return rows.find((row): row is ThingRow => row.kind === "thing" && row.photos.some((photo) => photo.fileId === null));
}

/** Said once a thing has been sent on its way without them. */
export const GOES_WITHOUT = "It goes without its photographs.";

/** Whether a press wrote that thing, changed it or took it away. */
export const isAboutThing = (itemId: string) => (row: NightRow): boolean => "itemId" in row && row.itemId === itemId;

/** A closed night, and whose close it is that stands: one that waits here, or the venue's. */
export function closeOf({ night, here }: Pick<NightWork, "night" | "here">): { readonly here: true } | { readonly here: false; readonly close: NonNullable<Night["close"]> } | null {
  const { closedAt, reopenedAt } = here.waiting;
  if (night.close !== null && reopenedAt === null) return { here: false, close: night.close };
  return closedAt === null ? null : { here: true };
}
