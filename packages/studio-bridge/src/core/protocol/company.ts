import type { Line, LinePort, TokenAnswer } from "../../ports/index.js";
import type { Company, Companion } from "../../ports/studio-surface.js";
import { isRecord } from "./answers.js";
import { TIMING } from "./timing.js";
import { COMPANY_WORDS } from "./words.js";

// ---------------------------------------------------------------------------
// Who else has this plan open. The platform says it over a line of its own, to
// the venue's own people, and to nobody else. Nothing waits for that line: with
// none, or with one that fails, the plan opens and saves as it always does, and
// nobody is shown. What is heard on it stands in this page's memory and nowhere
// else, and nothing here goes by it but who is shown.
// ---------------------------------------------------------------------------

export const NOBODY_ELSE: Company = { people: [], line: null };

/** "still": none is asked for, or the next one waits. "joining": the platform has taken the sign-in, and says nothing to whoever it does not let in. */
type Step = "still" | "waits" | "asks" | "signs-in" | "joining" | "in" | "away";

export interface CompanyParts {
  readonly line: LinePort;
  readonly token: (fresh: boolean) => Promise<TokenAnswer>;
  /** By a clock that only goes on. */
  readonly now: () => number;
  /** One timer. Null: none. */
  readonly wait: (afterMs: number | null) => void;
  readonly changed: () => void;
}

interface Heard { readonly connectionId: string; readonly userId: string; readonly name: string; readonly joinedAtMs: number }

const isHeard = (value: unknown): value is Heard =>
  isRecord(value) && typeof value["connectionId"] === "string" && typeof value["userId"] === "string" && typeof value["name"] === "string" && typeof value["joinedAtMs"] === "number";

/** The first letters of a name's first word and its last. */
export function initialsOf(name: string): string {
  const words = name.split(/\s+/u).filter((word) => word !== "");
  return [words[0], words.length > 1 ? words.at(-1) : ""].map((word) => Array.from(word ?? "")[0] ?? "").join("").toLocaleUpperCase("en-GB");
}

/** Somebody who is here, and by what this page knows them again: two people may have one name. */
export interface Present extends Companion { readonly who: string }

/** Everybody but whoever sits here, each once, however many pages they have it open in: whoever came first stands first. The platform's own people have one name there, and are one. */
export function othersAmong(participants: unknown, mine: string): readonly Present[] {
  const heard = Array.isArray(participants) ? participants.filter(isHeard) : [];
  const me = heard.find(({ connectionId }) => connectionId === mine)?.userId;
  const since = new Map<string, string>();
  for (const one of [...heard].sort((a, b) => a.joinedAtMs - b.joinedAtMs || (a.connectionId < b.connectionId ? -1 : 1))) {
    const name = one.name.trim(), who = name === COMPANY_WORDS.support ? name : one.userId;
    if (one.userId !== me && name !== "" && !since.has(who)) since.set(who, name);
  }
  // Who sits here cannot be told apart: then nobody is shown, rather than themselves.
  return me === undefined ? [] : [...since].map(([who, name]) => ({ who, name, initials: initialsOf(name) }));
}

export class CompanyPage {
  private step: Step = "still";
  private planId: string | null = null;
  private line: Line | null = null;
  /** Which line is listened to: whatever an earlier one says after it is no news. */
  private turn = 0;
  private mine: string | null = null;
  /** How many have failed, one after the other. One that has stood for no longer than a moment counts as failed. */
  private failed = 0;
  /** The last sign-in was not taken: the next one is a new one. */
  private needsFresh = false;
  private heardAt = 0;
  /** Asked, and nothing at all has come since. */
  private isAsked = false;
  private hiddenSince: number | null = null;
  private shown: Company = NOBODY_ELSE;
  private here: readonly Present[] = [];
  /** What the platform says by now, while somebody who is shown is missing from it. */
  private since: readonly Present[] | null = null;

  constructor(private readonly parts: CompanyParts) {}

  get now(): Company { return this.shown; }

  /** The plan whose company is to be shown, or null where nobody may be told of it here. Said again as often as one likes. */
  wants(planId: string | null): void {
    if (planId === this.planId) return;
    this.planId = planId;
    this.failed = 0;
    this.needsFresh = false;
    this.ends("still");
    this.show([]);
    if (planId !== null) this.begins();
  }

  /** The page is looked at again, or is not any more. Nobody is said to be here who has put the page away for long. */
  looks(isSeen: boolean, isRestored = false): void {
    if (!isSeen) {
      this.hiddenSince ??= this.parts.now();
      return;
    }
    const isLong = this.isLongHidden;
    this.hiddenSince = null;
    // A computer that slept rang no timer: whoever was here before it is not known to be here now.
    if (isLong && this.step !== "still") this.goesAway();
    // A page that the browser brings back has lost its line, and may not have been told.
    else if (isRestored && this.step !== "still") this.ends("away");
    if (this.step === "away") this.begins();
  }

  private get isLongHidden(): boolean { return this.hiddenSince !== null && this.parts.now() - this.hiddenSince >= TIMING.companyHiddenMs; }

  private goesAway(): void {
    this.ends("away");
    this.show([]);
  }

  /** The timer has rung. */
  waited(): void {
    const { now, wait } = this.parts;
    if (this.step === "still" || this.step === "away") return;
    if (this.isLongHidden) this.goesAway();
    else if (this.step === "waits") this.begins();
    else if (this.step === "joining") this.notNow();
    else if (this.step !== "in") this.fails();
    // A line can die with nobody told. So each look at it asks, and the next ones go by whether anything came.
    else if (this.isAsked && now() - this.heardAt >= TIMING.companyDeadMs) this.fails();
    else {
      const { since } = this;
      this.since = null;
      if (since !== null) this.show(since);
      this.failed = 0;
      this.isAsked = true;
      this.line?.say({ type: "ping" });
      wait(TIMING.companyAskMs);
    }
  }

  private begins(): void {
    const { planId } = this;
    if (planId === null) return;
    this.ends("asks");
    const { turn } = this, isOurs = (): boolean => this.turn === turn;
    this.parts.wait(TIMING.companySilentMs);
    void this.parts.token(this.needsFresh).then((answer) => {
      if (!isOurs()) return;
      if (answer.kind !== "token") {
        this.fails();
        return;
      }
      this.step = "signs-in";
      this.line = this.parts.line.open(planId, {
        opened: () => { if (isOurs()) this.line?.say({ type: "auth", token: answer.token }); },
        heard: (said) => { if (isOurs()) this.hears(said); },
        closed: () => { if (isOurs()) this.fails(); },
      });
    });
  }

  private hears(said: unknown): void {
    this.heardAt = this.parts.now();
    this.isAsked = false;
    if (!isRecord(said)) return;
    const { type, connectionId, participants } = said;
    if (type === "authenticated" && this.step === "signs-in") this.step = "joining";
    else if (type === "error" && this.step === "signs-in") this.signsInAnew();
    else if (type === "live.hello" && typeof connectionId === "string") {
      this.step = "in";
      this.mine = connectionId;
      this.needsFresh = false;
      this.parts.wait(TIMING.companyAskMs);
      this.follows(othersAmong(participants, connectionId));
    } else if (type === "live.presence" && this.step === "in" && this.mine !== null) this.follows(othersAmong(participants, this.mine));
    else if (type === "live.revoked") this.notNow();
  }

  /** The sign-in had run out, most likely: a new one is asked for at once, and only once. */
  private signsInAnew(): void {
    const isNew = this.needsFresh;
    this.needsFresh = true;
    if (isNew) this.fails();
    else this.begins();
  }

  /** The line has gone, or never came. After a moment another is asked for, and each time later: after a release of the platform's every page asks at once. */
  private fails(): void {
    const { companyAgainS } = TIMING, waitS = companyAgainS[Math.min(this.failed, companyAgainS.length - 1)] ?? 0;
    this.failed += 1;
    this.ends("waits");
    // Who was here a moment ago most likely still is. After a second time nobody knows.
    if (this.failed > 1) this.show([]);
    this.parts.wait(waitS * 1000 * (0.5 + this.parts.line.chance() / 2));
  }

  /** Whoever the platform does not let in is told nothing. It may have had a fault, so it is asked once more, long after. */
  private notNow(): void {
    this.ends("waits");
    this.show([]);
    this.parts.wait(TIMING.companyNotNowMs);
  }

  /** Whoever comes is shown at once. Whoever goes may be back in a moment, and stands beside them for so long. */
  private follows(people: readonly Present[]): void {
    const { here } = this, isIn = (list: readonly Present[], { who }: Present): boolean => list.some((one) => one.who === who);
    if (here.every((one) => isIn(people, one))) {
      this.since = null;
      this.show(people);
      return;
    }
    if (this.since === null) this.parts.wait(TIMING.companyGoneMs);
    this.since = people;
    this.show([...here, ...people.filter((one) => !isIn(here, one))]);
  }

  private ends(step: Step): void {
    const { line } = this;
    this.turn += 1;
    this.step = step;
    this.line = null;
    this.mine = null;
    this.isAsked = false;
    this.since = null;
    this.parts.wait(null);
    line?.close();
  }

  private show(here: readonly Present[]): void {
    this.here = here;
    const people = here.map(({ name, initials }) => ({ name, initials })), next = people.length === 0 ? NOBODY_ELSE : { people, line: COMPANY_WORDS.also(people.map(({ name }) => name)) };
    if (JSON.stringify(next) === JSON.stringify(this.shown)) return;
    this.shown = next;
    this.parts.changed();
  }
}
