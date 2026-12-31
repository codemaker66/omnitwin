/** A layout as the made-up sessions know it: each table by where it stands across the room, and how deep it stands. */
export type Room = ReadonlyMap<string, number>;

export function roomOf(rows: readonly { readonly positionX: string | number; readonly positionZ: string | number }[]): Room {
  return new Map(rows.map((row) => [Number(row.positionX).toFixed(3), Number(row.positionZ)] as const));
}

/** The room in words, to the millimetre a layout is stored to. */
export const words = (room: Room): string => [...room].sort(([a], [b]) => Number(a) - Number(b)).map(([x, z]) => `${x}:${z.toFixed(3)}`).join(" ");

/** The same numbers for the same seed, so a session that finds a fault can be played again. */
export function seeded(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}
