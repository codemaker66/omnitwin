import { create } from "zustand";

// ---------------------------------------------------------------------------
// Another layout asked for while the open one's unsaved work could be neither
// saved nor kept on this device: by its address (a link, Back or Forward, the
// address typed), or by anything else that loads it. The load holds, as the
// slate holds its own switch (stores/editor-store.ts loadConfiguration): the
// open layout stays, the page puts its address back in the same history entry
// (pages/EditorPage.tsx), and the person chooses in the slate's own words, on
// the slate or where today's chrome docks its save notices. Try again that
// saves, or "Open … without them", goes where they were going, replacing that
// history entry again, so Back and Forward keep their shape. Only that second
// choice lets the load go on over the work, and the next layout says it is lost.
// ---------------------------------------------------------------------------

/** Where the person was going: an address of this app. */
export interface HeldLeavingPlace {
  readonly pathname: string;
  readonly search: string;
  readonly hash: string;
}

export interface HeldLeaving {
  /** The open layout, whose work could be neither saved nor kept here. */
  readonly leaving: string;
  /** The layout asked for. */
  readonly opening: string;
  /** How the slate's sentence names it: the layout's name, or "that layout". */
  readonly destination: string;
  /** Where the person was going, once the page has noted it; null when no address asked. */
  readonly going: HeldLeavingPlace | null;
}

export const usePlannerHeldLeaving = create<{ readonly held: HeldLeaving | null }>(() => ({ held: null }));

export function holdLeaving(held: HeldLeaving): void {
  usePlannerHeldLeaving.setState({ held });
}

export function releaseHeldLeaving(): void {
  if (usePlannerHeldLeaving.getState().held !== null) usePlannerHeldLeaving.setState({ held: null });
}

/** The page notes the address that asked, before it puts the open layout's back. */
export function noteHeldLeavingPlace(going: HeldLeavingPlace): void {
  const held = usePlannerHeldLeaving.getState().held;
  if (held !== null) usePlannerHeldLeaving.setState({ held: { ...held, going } });
}

/** How long a choice to go without the work stands for the load it was made for. */
const APPROVAL_MS = 10_000;

let approved: { readonly leaving: string; readonly atMs: number } | null = null;

/** The person chose to leave this layout without the work this device cannot keep. */
export function approveLeavingWithoutWork(leaving: string): void {
  approved = { leaving, atMs: Date.now() };
}

/**
 * True once, for a load leaving that layout soon after the person chose to go
 * without its work. The load takes it as it begins, before it reads anything,
 * and keeps the answer for itself, however long the read then takes.
 */
export function takeLeavingApproval(leaving: string): boolean {
  const given = approved;
  if (given === null || given.leaving !== leaving) return false;
  approved = null;
  return Date.now() - given.atMs <= APPROVAL_MS;
}

/** The layout closed without a load (the editor's reset): no choice made for it stands for a later one. */
export function forgetLeavingApproval(): void {
  approved = null;
}
