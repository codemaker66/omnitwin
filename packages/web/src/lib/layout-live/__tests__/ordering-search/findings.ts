// ---------------------------------------------------------------------------
// What the search does with a string that loses: shrink it to the shortest that
// still loses, fold the strings that contain a smaller losing one, and group
// what is left into families by the way they lose. Pure: the question "does
// this string still lose?" is handed in by the caller, who owns the rig.
// ---------------------------------------------------------------------------

export interface MinimiseOptions {
  /** The most questions to ask; the best string found so far is given back when they run out. */
  readonly maxCalls?: number;
}

export interface Minimised<T> {
  readonly moves: readonly T[];
  /** How many questions were asked. */
  readonly calls: number;
  /** False when the questions ran out before no move could be left out. */
  readonly complete: boolean;
}

function without<T>(moves: readonly T[], drop: ReadonlySet<number>): T[] {
  return moves.filter((_move, at) => !drop.has(at));
}

/**
 * Delta debugging: leaves out each run of moves, longest runs first, then each pair of moves that are not next to each other,
 * keeping an omission whenever the shorter string still loses, until no move can be left out. The empty string is never asked.
 */
export function minimise<T>(moves: readonly T[], stillLoses: (candidate: readonly T[]) => boolean, options: MinimiseOptions = {}): Minimised<T> {
  const limit = options.maxCalls ?? Number.POSITIVE_INFINITY;
  let calls = 0;
  let current = [...moves];
  /** Asks about a candidate; null when the questions have run out. */
  const ask = (candidate: T[]): boolean | null => {
    if (calls >= limit) return null;
    calls += 1;
    return stillLoses(candidate);
  };
  for (;;) {
    let shorter: T[] | null = null;
    let outOfQuestions = false;
    runs: for (let length = current.length - 1; length >= 1; length -= 1) {
      for (let start = 0; start + length <= current.length; start += 1) {
        const candidate = without(current, new Set(Array.from({ length }, (_one, at) => start + at)));
        const loses = ask(candidate);
        if (loses === null) { outOfQuestions = true; break runs; }
        if (loses) { shorter = candidate; break runs; }
      }
    }
    if (shorter === null && !outOfQuestions) {
      pairs: for (let first = 0; first < current.length; first += 1) {
        for (let second = first + 2; second < current.length; second += 1) {
          const candidate = without(current, new Set([first, second]));
          const loses = ask(candidate);
          if (loses === null) { outOfQuestions = true; break pairs; }
          if (loses) { shorter = candidate; break pairs; }
        }
      }
    }
    if (shorter !== null) {
      current = shorter;
      continue;
    }
    return { moves: current, calls, complete: !outOfQuestions };
  }
}

/** Whether `small` can be had from `large` by leaving moves out. */
export function isSubsequence<T>(small: readonly T[], large: readonly T[], same: (one: T, other: T) => boolean = (one, other) => one === other): boolean {
  let at = 0;
  for (const move of large) {
    const wanted = small[at];
    if (wanted === undefined) break;
    if (same(wanted, move)) at += 1;
  }
  return at === small.length;
}

export interface Folded<F> {
  /** Findings that contain no smaller losing string. */
  readonly roots: readonly F[];
  /** For each root, the findings that contain it. */
  readonly under: ReadonlyMap<F, readonly F[]>;
}

/** Folds each finding that contains a smaller losing string under the smallest one it contains. */
export function foldUnderSmaller<T, F extends { readonly moves: readonly T[] }>(
  findings: readonly F[], same: (one: T, other: T) => boolean = (one, other) => one === other,
): Folded<F> {
  const ordered = [...findings].sort((one, other) => one.moves.length - other.moves.length);
  const roots: F[] = [];
  const under = new Map<F, F[]>();
  for (const finding of ordered) {
    const root = roots.find((candidate) => candidate.moves.length < finding.moves.length && isSubsequence(candidate.moves, finding.moves, same));
    if (root === undefined) {
      roots.push(finding);
      under.set(finding, []);
    } else {
      under.get(root)?.push(finding);
    }
  }
  return { roots, under };
}

// --- families ---------------------------------------------------------------------------------------------------------

/** How a minimised string loses, in the words the families go by. */
export interface FindingShape {
  /** The class of loss the verdict gave. */
  readonly class: string;
  /** What the table is to the story, not its name: the removed one, the one put back, the one a colleague changed. */
  readonly tableRole: string;
  /** The kind of each move of the minimal string, in words. */
  readonly kinds: readonly string[];
  /** The kind of the first move after which the head's and master's screens differ. */
  readonly firstDivergingKind: string;
}

/** One family: strings alike in class, table role, the kinds of their moves taken as a bag, and how they first diverge. */
export function clusterKey(shape: FindingShape): string {
  return [shape.class, shape.tableRole, [...shape.kinds].sort().join(" + "), shape.firstDivergingKind].join(" | ");
}

export interface Finding extends FindingShape {
  /** The length of the shortest prefix after which the settled endings differ. */
  readonly losingPrefix: number;
  readonly moves: readonly number[];
}

export interface Cluster {
  readonly key: string;
  readonly count: number;
  /** The finding with the fewest moves; the first of them when several have as few. */
  readonly smallest: Finding;
  /** The shortest losing prefix any of them has. */
  readonly earliestLosingPrefix: number;
}

export function clusters(findings: readonly Finding[]): Cluster[] {
  const byKey = new Map<string, Finding[]>();
  for (const finding of findings) {
    const key = clusterKey(finding);
    byKey.set(key, [...(byKey.get(key) ?? []), finding]);
  }
  const grouped: Cluster[] = [];
  for (const [key, members] of byKey) {
    const smallest = members.reduce((best, one) => (one.moves.length < best.moves.length ? one : best));
    grouped.push({ key, count: members.length, smallest, earliestLosingPrefix: Math.min(...members.map((one) => one.losingPrefix)) });
  }
  return grouped.sort((one, other) => other.count - one.count || (one.key < other.key ? -1 : one.key > other.key ? 1 : 0));
}

// --- the named case -----------------------------------------------------------------------------------------------------

/** A title that tells its story in words: no letter beside a digit, which is how a review's code or a table's tag looks. */
export function isPlainTitle(title: string): boolean {
  return title.trim().length > 0 && !/[A-Za-z]\d|\d[A-Za-z]/u.test(title);
}

/** A title from an outcome and the steps of the story, each step a short phrase in words. */
export function titleFromSteps(outcome: string, steps: readonly string[]): string {
  const title = `${outcome} when ${steps.join(", then ")}`;
  if (!isPlainTitle(title)) throw new RangeError(`not a plain title: ${title}`);
  return title;
}
