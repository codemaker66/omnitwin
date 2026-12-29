// ---------------------------------------------------------------------------
// What the venue team is told when a client answers a proposal (roadmap X1).
//
// The notice used to read "Client approved proposal" over "Client approved the
// proposal.", which left a booker to find out which proposal, which version
// and who. It now says who answered, what they did and to which proposal, and
// under it the version they answered and their own words. It opens that
// proposal on the Proposals desk.
//
// The name is the one given on the client's page, as given: the link reaches
// whoever it is forwarded to, so nothing here claims more than that.
// ---------------------------------------------------------------------------

export type ClientAnswerAct = "accepted" | "changes" | "comment";

export interface ClientAnswerNoticeInput {
  readonly act: ClientAnswerAct;
  readonly proposalTitle: string;
  /** The version the client answered; null for one answered before any was saved. */
  readonly version: number | null;
  /** The name given on the page, if any. */
  readonly name: string | null | undefined;
  /** What the client wrote, if anything. */
  readonly words: string | null | undefined;
  /** On an acceptance: what became of its agreement, in a sentence (agreementNoticeWords). */
  readonly agreement?: string | null;
}

export interface ClientAnswerNotice {
  /** At most 180 characters: the change feed's and the notification's limit. */
  readonly title: string;
  /** At most 800 characters. */
  readonly summary: string;
  /** At most 160 characters: the change feed's actor limit. */
  readonly actorLabel: string;
}

const ACT_WORDS: Readonly<Record<ClientAnswerAct, string>> = {
  accepted: "accepted",
  changes: "asked for changes to",
  comment: "wrote about",
};

/** Characters as a reader sees them: a flag, a skin tone or a family is one.
 *  Made once; a runtime without it clips by code point instead. */
const graphemes: Intl.Segmenter | null = ((): Intl.Segmenter | null => {
  try {
    return new Intl.Segmenter("en", { granularity: "grapheme" });
  } catch {
    return null;
  }
})();

/** Trimmed to a limit in code units, with an ellipsis where it was cut, and
 *  never through the middle of a character. Without a way to tell
 *  characters (`characters` null), or when not one whole character fits, it
 *  keeps whole code points, so nothing is left half-written. */
export function clipped(value: string, max: number, characters: Intl.Segmenter | null = graphemes): string {
  const trimmed = value.trim();
  if (trimmed.length <= max) return trimmed;
  const byCharacter = characters === null ? "" : wholeCharacters(trimmed, max - 1, characters);
  const kept = byCharacter === "" ? wholeCodePoints(trimmed, max - 1) : byCharacter;
  return `${kept.trimEnd()}…`;
}

/** The longest run of whole characters from the start within `room` code
 *  units; empty when none fits, or when they cannot be told. */
function wholeCharacters(text: string, room: number, characters: Intl.Segmenter): string {
  let kept = "";
  try {
    for (const { segment } of characters.segment(text)) {
      if (kept.length + segment.length > room) break;
      kept += segment;
    }
  } catch {
    return "";
  }
  return kept;
}

/** The first `room` code units, less half of a pair at the end. */
function wholeCodePoints(text: string, room: number): string {
  const kept = text.slice(0, room);
  const last = kept.charCodeAt(kept.length - 1);
  return last >= 0xd800 && last <= 0xdbff ? kept.slice(0, -1) : kept;
}

export function clientAnswerNotice(input: ClientAnswerNoticeInput): ClientAnswerNotice {
  const name = input.name?.trim() ?? "";
  const who = name === "" ? "The client" : clipped(name, 80);
  const words = input.words?.trim() ?? "";
  const agreement = input.agreement ?? null;
  // Their own words give way to what is to be done next: the whole is at most 800 characters.
  const room = 700 - (agreement === null ? 0 : agreement.length);
  const parts = [
    input.version === null ? null : `Version ${String(input.version)}.`,
    agreement,
    words === "" ? null : `“${clipped(words, room)}”`,
  ].filter((part): part is string => part !== null);
  return {
    title: clipped(`${who} ${ACT_WORDS[input.act]} ${input.proposalTitle.trim()}`, 180),
    summary: parts.length === 0 ? "Answered on the client's page." : parts.join(" "),
    actorLabel: name === "" ? "Client" : clipped(name, 160),
  };
}

/** Where a notice about a proposal takes the venue team: the proposal, open on
 *  the Proposals desk. */
export function proposalDeskPath(proposalId: string): string {
  return `/dashboard?view=proposals&proposal=${encodeURIComponent(proposalId)}`;
}
