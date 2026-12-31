import { act } from "@testing-library/react";
import type { KeptWork } from "../lib/kept-work.js";
import { useAuthStore } from "../stores/auth-store.js";

// ---------------------------------------------------------------------------
// The people who pass one tablet round, for tests of the work it keeps.
// Elaine and Graham are of one venue's floor, Morag of another's. A queued row
// is sent only while the person who made it is signed in (lib/kept-work.ts),
// so a case that expects a send signs them in first.
// ---------------------------------------------------------------------------

export interface FloorPerson {
  readonly id: string;
  readonly name: string;
  readonly venueId: string;
}

const HALL = "00000000-0000-4000-8000-0000000000a1";
export const ELAINE: FloorPerson = { id: "00000000-0000-4000-8000-0000000000e1", name: "Elaine", venueId: HALL };
export const GRAHAM: FloorPerson = { id: "00000000-0000-4000-8000-0000000000e2", name: "Graham", venueId: HALL };
export const MORAG: FloorPerson = { id: "00000000-0000-4000-8000-0000000000e3", name: "Morag", venueId: "00000000-0000-4000-8000-0000000000a2" };

/** Signs a hallkeeper in on this device, or (null) signs whoever it is out. */
export function signIn(person: FloorPerson | null): void {
  act(() => {
    useAuthStore.setState({
      user: person === null ? null : { ...person, email: `${person.name.toLowerCase()}@hall.test`, role: "hallkeeper", platformRole: "none" },
      isAuthenticated: person !== null,
      isLoading: false,
    });
  });
}

/** What a row of theirs in a queue keeps of them. */
export function workOf(person: FloorPerson): KeptWork & { readonly authorUserId: string; readonly venueId: string } {
  return { authorUserId: person.id, authorName: person.name, venueId: person.venueId };
}
