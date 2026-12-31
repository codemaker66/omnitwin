import { sha256Hex } from "@omnitwin/types/canonical-json";
import { composeDocument } from "./compose.js";
import type { StudioTexts } from "./studio-texts.js";
import type { ComposeResult } from "./types.js";

/** How many different states of the records a page keeps what it worked out of. It goes back to none but the last few. */
const KEPT = 8;

/**
 * What a page has worked out of exact texts, so that asking again costs nothing: composing a plan of a thousand pieces
 * takes a phone long enough to be felt, and most looks are at texts that have not changed.
 */
export class Looks {
  private made = 0;
  private readonly marks = new Map<string, string>();
  private readonly documents = new Map<string, ComposeResult>();
  private readonly digests = new Map<string, string>();

  constructor(private readonly most = KEPT) {}

  /** No two states have the same mark, and a state has its own for as long as it is among the last looked at. Later it would be given a new one, which only asks for another look. */
  mark(texts: readonly (string | null)[]): string {
    return this.of(this.marks, JSON.stringify(texts), () => String(this.made += 1));
  }

  /** The same texts have the same one on any page and any day. */
  digest(texts: readonly unknown[]): string {
    const text = JSON.stringify(texts);
    return this.of(this.digests, text, () => sha256Hex(text));
  }

  composed(texts: StudioTexts, heldIds: readonly string[], eventHeld: boolean): ComposeResult {
    return this.of(this.documents, JSON.stringify([texts.room, texts.groups, texts.count, texts.event, heldIds, eventHeld]), () => composeDocument(texts, heldIds, eventHeld));
  }

  private of<Known>(known: Map<string, Known>, key: string, make: () => Known): Known {
    const value = known.get(key) ?? make();
    known.delete(key);
    known.set(key, value);
    for (const oldest of known.keys()) if (known.size > this.most) known.delete(oldest); else break;
    return value;
  }
}
