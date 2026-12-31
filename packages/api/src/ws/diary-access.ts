// ---------------------------------------------------------------------------
// Who may still listen on the Diary's live channel, asked when it can have
// changed rather than every few seconds.
//
// An open screen hears its venue until its person is taken off the team or
// their account is deleted. The routes that do that say so on the house's bus
// ("access.changed") once it is stored, and only that person's screens are
// asked about, at once. Nothing is read while nothing changes, so a wall
// display left on overnight no longer keeps the database awake.
//
// Two ways past that are closed here:
//   - a question the database could not answer stays due, and is asked again
//     at the next heartbeat, until it is answered;
//   - a person who was signing in while their access changed had no screen to
//     ask about yet, so theirs is asked about as it joins.
//
// A change made where no route tells of it (by hand in the database, or by a
// script beside the API) is caught by the net: everyone is asked about once an
// hour. Hearing is all that hour is worth: every command a screen sends reads
// its person again first, so nobody acts with access they have lost.
// ---------------------------------------------------------------------------

/** How often everyone on an open screen is asked about, whatever has been told. */
export const ACCESS_NET_INTERVAL_MS = 60 * 60 * 1000;

export interface ListeningPerson {
  readonly userId: string;
  /** The account the screen signed in with; null for a test-mode sign-in. */
  readonly clerkId: string | null;
}

const EVERYONE = "everyone";

export class DiaryAccess {
  /** Whose screens have not been asked about since their access changed, with
   *  the number of the change that made them due. */
  readonly #due = new Map<string, number>();
  readonly #ask: (about: (person: ListeningPerson) => boolean) => Promise<unknown>;
  readonly #onFailure: (error: unknown) => void;
  #changes = 0;
  #asking = false;

  constructor(
    ask: (about: (person: ListeningPerson) => boolean) => Promise<unknown>,
    onFailure: (error: unknown) => void,
  ) {
    this.#ask = ask;
    this.#onFailure = onFailure;
  }

  /** How many changes have been told of: read as a sign-in begins, and given
   *  back as its screen joins. */
  get changes(): number {
    return this.#changes;
  }

  /** This person's access may have changed: ask about their screens now. */
  changed(person: { readonly userId: string | null; readonly clerkId: string | null }): void {
    this.#changes += 1;
    if (person.userId !== null) this.#due.set(`user:${person.userId}`, this.#changes);
    if (person.clerkId !== null) this.#due.set(`clerk:${person.clerkId}`, this.#changes);
    this.askWhatIsDue();
  }

  /** A screen has joined whose person was read when `changesThen` had been told of. */
  joined(person: ListeningPerson, changesThen: number): void {
    if (changesThen === this.#changes) return;
    this.#due.set(`user:${person.userId}`, this.#changes);
    this.askWhatIsDue();
  }

  /** The net: everyone, whatever has been told. */
  askEveryone(): void {
    this.#changes += 1;
    this.#due.set(EVERYONE, this.#changes);
    this.askWhatIsDue();
  }

  /** Ask about everyone due. Quiet, and without a read, when nobody is; one
   *  question at a time, and what falls due meanwhile is asked after it. */
  askWhatIsDue(): void {
    if (this.#asking || this.#due.size === 0) return;
    void this.#askUntilAnswered().catch((error: unknown) => { this.#onFailure(error); });
  }

  async #askUntilAnswered(): Promise<void> {
    this.#asking = true;
    try {
      while (this.#due.size > 0) {
        const asked = new Map(this.#due);
        await this.#ask((person) => asked.has(EVERYONE) || asked.has(`user:${person.userId}`)
          || (person.clerkId !== null && asked.has(`clerk:${person.clerkId}`)));
        // Due again meanwhile, by a later change: still due.
        for (const [who, change] of asked) if (this.#due.get(who) === change) this.#due.delete(who);
      }
    } finally {
      // In the same step as the last look at what is due. A moment later, and
      // whoever fell due in between would wait for the next heartbeat.
      this.#asking = false;
    }
  }
}
