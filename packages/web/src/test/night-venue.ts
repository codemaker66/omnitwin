import type { Night, NightItem, WriteNightItem } from "@omnitwin/types";
import { ApiError } from "../api/client.js";
import { NIGHT_PHOTO_NOT_STORED } from "../api/night-close.js";
import type { NightSender } from "../lib/night-outbox.js";
import type { FloorPerson } from "./floor-people.js";

// ---------------------------------------------------------------------------
// A stand-in for the venue's side of one or more nights, for tests of what the
// floor's page does with it. It keeps the promises of
// docs/engineering/night-close.md as far as a page can count on them: a press
// sent twice is one, a change names what it was made from, one close stands.
// The API's own suites prove those promises; this only holds a page to them.
//
// `line` is how the connection is: "down", nothing gets there; "one-way", it
// gets there and the answer never comes back. `next` says what the venue
// answers the requests that do get there, one each: a failure, or something
// that happens meanwhile. With nothing said, each is taken and answered.
// ---------------------------------------------------------------------------

export type NextAnswer = "taken" | ApiError | (() => void);

interface Kept extends NightItem { readonly removedBy: string | null }

interface KeptNight {
  readonly items: Map<string, Kept>;
  lastGuest: Night["lastGuest"];
  readonly closes: { readonly id: string; readonly key: string; readonly closedAt: string; readonly by: FloorPerson; undoneAt: string | null }[];
}

export const NO_LINE = new ApiError(0, "Network error — check your connection", "NETWORK_ERROR");

export function refusal(status: number, code: string, message = "The venue’s own sentence."): ApiError {
  return new ApiError(status, message, code);
}

function idFrom(number: number): string {
  return `00000000-0000-4000-8000-${String(number).padStart(12, "0")}`;
}

export interface NightVenue {
  readonly sender: NightSender;
  /** Everything that arrived, in order: what it was, and for a thing its words. */
  readonly arrived: readonly string[];
  readonly night: (day: string) => Night;
  readonly next: (...answers: readonly NextAnswer[]) => void;
  /** The same for the photographs' store. */
  readonly nextPhoto: (...answers: readonly NextAnswer[]) => void;
  line: "up" | "down" | "one-way";
  /** Whoever the requests come from. */
  signedIn: FloorPerson;
  /** Lets go of the photographs that no thing names. */
  readonly sweepPhotos: () => void;
  /** The photographs in the venue's store. */
  readonly photos: ReadonlySet<string>;
}

export function nightVenue(person: FloorPerson): NightVenue {
  const nights = new Map<string, KeptNight>();
  const photos = new Set<string>();
  const arrived: string[] = [];
  const answers: NextAnswer[] = [];
  const photoAnswers: NextAnswer[] = [];
  let made = 0;
  const newId = (): string => { made += 1; return idFrom(made); };

  function of(day: string): KeptNight {
    const known: KeptNight = nights.get(day) ?? { items: new Map(), lastGuest: null, closes: [] };
    nights.set(day, known);
    return known;
  }

  function live(night: KeptNight): KeptNight["closes"][number] | null {
    return night.closes.find((close) => close.undoneAt === null) ?? null;
  }

  function read(day: string): Night {
    const night = of(day);
    const close = live(night);
    return {
      day, standing: close === null ? "open" : "closed", rooms: [], lockup: { ticked: 0, of: 0 }, suppliersStillIn: 0, lastGuest: night.lastGuest,
      items: [...night.items.values()].filter((item) => item.removedBy === null).map(({ removedBy: _removedBy, ...item }) => ({ ...item, afterClose: close !== null && item.writtenAt > close.closedAt })),
      close: close === null ? null : { id: close.id, closedAt: close.closedAt, closedByUserId: close.by.id, closedByName: close.by.name },
      review: null, figuresShown: false, currency: "GBP",
    };
  }

  async function through<T>(queue: NextAnswer[], signal: AbortSignal | undefined, take: () => T): Promise<T> {
    await Promise.resolve();
    if (venue.line === "down") throw NO_LINE;
    const answer = queue.shift() ?? "taken";
    if (typeof answer === "function") answer();
    if (answer instanceof ApiError) throw answer;
    const taken = take();
    if (venue.line === "one-way") {
      await new Promise<never>((_resolve, reject) => {
        if (signal === undefined) reject(NO_LINE);
        else signal.addEventListener("abort", () => { reject(NO_LINE); });
      });
    }
    return taken;
  }

  function put(day: string, itemId: string, body: WriteNightItem): Night {
    const night = of(day);
    const known = night.items.get(itemId);
    const photoIds = [...body.photoIds];
    if (known !== undefined) {
      if (known.removedBy !== null) throw refusal(409, "NIGHT_ITEM_REMOVED", `${known.removedBy} took this away since you opened it. Write it as a new one if it should stay.`);
      const same = known.kind === body.kind && known.words === body.words && known.quantity === body.quantity && known.bookingId === body.bookingId
        && known.spaceId === body.spaceId && known.photos.map((photo) => photo.id).join() === photoIds.join();
      if (same) return read(day);
      if (known.revision !== body.revision) throw refusal(409, "NIGHT_ITEM_CHANGED", "This has changed since you opened it.");
    } else if (body.revision !== null) throw refusal(404, "NIGHT_ITEM_NOT_FOUND", "That is not on this night.");
    const had = known?.photos.map((photo) => photo.id) ?? [];
    if (photoIds.some((id) => !had.includes(id) && !photos.has(id))) {
      throw refusal(409, "NIGHT_PHOTO_GONE", "One of the photographs is no longer there to keep with this. Add it again.");
    }
    night.items.set(itemId, {
      id: itemId, kind: body.kind, words: body.words, quantity: body.quantity, bookingId: body.bookingId, spaceId: body.spaceId,
      photos: photoIds.map((id) => ({ id, readUrl: null })), photosGone: false, writtenAt: known?.writtenAt ?? body.writtenAt,
      writtenByUserId: known?.writtenByUserId ?? venue.signedIn.id, writtenByName: known?.writtenByName ?? venue.signedIn.name,
      revision: (known?.revision ?? 0) + 1, afterClose: false, decided: false, chargeMinor: null, chargeNote: null, removedBy: null,
    });
    return read(day);
  }

  const sender: NightSender = {
    read: (_venueId, day, signal) => through(answers, signal, () => { arrived.push("read"); return read(day); }),
    writeItem: (_venueId, day, itemId, body, signal) => through(answers, signal, () => { arrived.push(`thing ${body.words}`); return put(day, itemId, body); }),
    removeItem: (_venueId, day, itemId, body, signal) => through(answers, signal, () => {
      arrived.push("remove");
      const known = of(day).items.get(itemId);
      if (known === undefined) throw refusal(404, "NIGHT_ITEM_NOT_FOUND", "That is not on this night.");
      if (known.removedBy !== null) return read(day);
      if (known.revision !== body.revision) throw refusal(409, "NIGHT_ITEM_CHANGED", "This has changed since you opened it.");
      of(day).items.set(itemId, { ...known, removedBy: venue.signedIn.name });
      return read(day);
    }),
    lastGuest: (_venueId, day, body, signal) => through(answers, signal, () => {
      arrived.push(`guest ${body.leftAt?.slice(11, 16) ?? "taken back"}`);
      const night = of(day);
      const stands = night.lastGuest?.leftAt ?? null;
      if (stands === body.leftAt) return read(day);
      if (stands !== body.was) throw refusal(409, "NIGHT_CHANGED", `${night.lastGuest?.saidByName ?? "Someone"} has changed when the last guest left since you opened this.`);
      night.lastGuest = body.leftAt === null ? null : { leftAt: body.leftAt, saidByName: venue.signedIn.name };
      return read(day);
    }),
    close: (_venueId, day, body, signal) => through(answers, signal, () => {
      arrived.push("close");
      const night = of(day);
      if (night.closes.some((close) => close.key === body.key) || live(night) !== null) return read(day);
      const undone = night.closes.reduce<string | null>((latest, close) => (close.undoneAt !== null && close.undoneAt > (latest ?? "") ? close.undoneAt : latest), null);
      if (undone !== null && undone > body.closedAt) throw refusal(409, "NIGHT_REOPENED_SINCE", "Someone opened this night again after you closed it. Look through it and close it again.");
      night.closes.push({ id: newId(), key: body.key, closedAt: body.closedAt, by: venue.signedIn, undoneAt: null });
      return read(day);
    }),
    reopen: (_venueId, day, body, signal) => through(answers, signal, () => {
      arrived.push("reopen");
      const close = of(day).closes.find((one) => one.id === body.closeId);
      if (close === undefined) throw refusal(404, "NIGHT_CLOSE_NOT_FOUND", "That close is not on this night.");
      if (close.undoneAt !== null) return read(day);
      if (close.by.id !== venue.signedIn.id) throw refusal(403, "NIGHT_CLOSE_NOT_YOURS", `${close.by.name} closed this night. Only they, or the office, can open it again.`);
      close.undoneAt = body.reopenedAt > close.closedAt ? body.reopenedAt : close.closedAt;
      return read(day);
    }),
    uploadPhoto: (_venueId, _photo, onProgress) => through(photoAnswers, undefined, () => {
      onProgress?.({ loaded: 1, total: 1, percent: 100 });
      const id = newId();
      photos.add(id);
      arrived.push("photograph");
      return id;
    }).catch((failure: unknown) => {
      if (failure === NO_LINE) throw new ApiError(0, "The photograph could not be stored.", NIGHT_PHOTO_NOT_STORED);
      throw failure instanceof Error ? failure : new Error("Not a failure of this venue’s.");
    }),
  };

  const venue: NightVenue = {
    sender, arrived, photos, night: read, line: "up", signedIn: person,
    next: (...more) => { answers.push(...more); },
    nextPhoto: (...more) => { photoAnswers.push(...more); },
    sweepPhotos: () => {
      const named = new Set([...nights.values()].flatMap((night) => [...night.items.values()].flatMap((item) => item.photos.map((photo) => photo.id))));
      for (const id of [...photos]) if (!named.has(id)) photos.delete(id);
    },
  };
  return venue;
}
