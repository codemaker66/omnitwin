import { useEffect, useState } from "react";

// ---------------------------------------------------------------------------
// The requests that a press made on this page is on its way for. Each is added
// by its press and taken out by that press's own answer, so the answer to one
// never says that another was answered too. They are kept outside the board,
// because somebody may leave it and open it again before the answer comes: until
// then the card says "Sending…" and offers nothing to press a second time, and
// nothing says that what was written on it was not sent. And they are kept by
// who pressed: somebody else who signs in on this page meanwhile sent nothing.
// ---------------------------------------------------------------------------

export const NONE_ON_THEIR_WAY: ReadonlySet<string> = new Set();
const NOBODYS: ReadonlyMap<string, ReadonlySet<string>> = new Map();

/** By person. */
let onTheirWay = NOBODYS;
const listeners = new Set<() => void>();

function changeTo(next: ReadonlyMap<string, ReadonlySet<string>>): void {
  onTheirWay = next;
  for (const listener of [...listeners]) listener();
}

/** This person has made a press on this request. */
export function pressOnItsWay(person: string, requestId: string): void {
  changeTo(new Map(onTheirWay).set(person, new Set(onTheirWay.get(person)).add(requestId)));
}

/** That press is over: it has its answer, or has been kept to go again. */
export function pressAnswered(person: string, requestId: string): void {
  const left = [...onTheirWay.get(person) ?? []].filter((id) => id !== requestId);
  changeTo(new Map(onTheirWay).set(person, new Set(left)));
}

/** This person's requests on their way now, and again each time that changes.
 *  Held as state, so that an answer's end is drawn together with what it did to
 *  the list, and the card never offers its buttons again for the moment between. */
export function useRequestsOnTheirWay(person: string): ReadonlySet<string> {
  const [everyones, setEveryones] = useState(onTheirWay);
  useEffect(() => {
    const read = (): void => { setEveryones(onTheirWay); };
    listeners.add(read);
    read();
    return () => { listeners.delete(read); };
  }, []);
  return everyones.get(person) ?? NONE_ON_THEIR_WAY;
}

/** For tests, which share one page: a press left without an answer is not the next case's. */
export function __resetRequestsOnTheirWayForTests(): void {
  changeTo(NOBODYS);
}
