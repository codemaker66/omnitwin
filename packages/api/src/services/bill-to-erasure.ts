import { and, eq, inArray, isNull, not, or, sql, type SQL, type SQLWrapper } from "drizzle-orm";
import { BILL_TO_MAX } from "@omnitwin/types";
import { contacts, proposalBillTo, proposals } from "../db/schema.js";
import { ERASED_TEXT, isAddress, isNumberForAName, mentionPatternsInAnyCase, namesThem, withoutNames } from "./people-erasure-text.js";
import { liveContact, type PeopleTx } from "./people-records.js";
import {
  everybodyIn, LETTERS_AS_TWO, lettersPatterns, namesInAddress, namesInName, namesInReference, referenceWithout, STROKED_LETTERS, wholeNames, type WholeName, type WrittenName,
} from "./whole-names.js";

// ---------------------------------------------------------------------------
// Whom an accepted proposal's invoices are made out to (T-NNN), when a person
// is erased or the 24 months are over (people-erasure.ts, people-retention.ts).
//
// The words go and the row stays, without them: it says that something was
// there, when it went, and by which of the two rules. So the office is told to
// ask again, the count of the saves goes on, and a page that was open since
// before meets the change like any other.
//
// Another client's proposal can name the person: somebody pays for a friend's
// supper. There the whole of it goes where the name or the address names them
// (whole-names.ts says when it does), since the address may be theirs; named in
// the reference alone, they go from that and the rest stays. A row stays as it
// is, and its proposal is told to whoever asked, where the name that is found
// is also that of another living person in the venue's People Book, in
// whichever way it reads: Craig Stuart is not Stuart Craig, nor the Sarah of
// "Sarah & James Smith" for certain Sarah Smith. And it stays, on a night's
// pass, while the other client's own event or booking record is still in use.
// ---------------------------------------------------------------------------

/** By which rule the words went: somebody asked to be erased, or the 24 months were over. */
export type ClearedFor = "erasure" | "time";

/** What an erasure did to whom invoices are made out to: the proposals, and never a name. */
export interface ErasedBillTo {
  /** Everything that was there went: on their own proposals, and where another client's named them. */
  readonly emptied: readonly string[];
  /** Another client's, whose reference alone named them: the name went from it. */
  readonly reworded: readonly string[];
  /** Another client's, left as it is: what names them there names somebody else in the People Book as well. */
  readonly leftToNamesakes: readonly string[];
  /** Another client's, left by a night's pass: something still stands on that proposal. */
  readonly leftWhileOn: readonly string[];
}

export const NOTHING_ERASED: ErasedBillTo = { emptied: [], reworded: [], leftToNamesakes: [], leftWhileOn: [] };

/** An erasure that somebody asked for reaches every proposal of the venue. A night's reaches another client's only as `nightly` says, for a query that joins the proposal. */
export interface BillToPass {
  readonly now: Date;
  readonly nightly: SQL<boolean> | null;
}

export const clearedFor = (pass: BillToPass): ClearedFor => (pass.nightly === null ? "erasure" : "time");

/** Takes the words from the rows, and leaves the mark that they went. Returns the proposals. */
export async function clearBillTo(tx: PeopleTx, which: SQL, input: { readonly at: Date; readonly reason: ClearedFor }): Promise<readonly string[]> {
  const cleared = await tx.update(proposalBillTo).set({
    name: null, address: null, reference: null, givenBy: null, updatedBy: null,
    clearedAt: input.at, clearedFor: input.reason, revision: sql`${proposalBillTo.revision} + 1`,
  }).where(and(which, isNull(proposalBillTo.clearedAt))).returning({ id: proposalBillTo.proposalId });
  return cleared.map(({ id }) => id).sort();
}

/** A text by its plain letters alone, as `lettersPatterns` looks for a name in it: nothing but a to z and digits, run together. */
function lettersOf(text: SQLWrapper): SQL {
  const { from, to } = STROKED_LETTERS;
  const asOne = LETTERS_AS_TWO.reduce<SQL>((so, [letter, two]) => sql`replace(${so}, ${letter}, ${two})`, sql`normalize(${text}, nfd)`);
  return sql`regexp_replace(lower(translate(${asOne}, ${from}, ${to})), '[^a-z0-9]+', '', 'g')`;
}

const holds = (text: SQLWrapper, name: WrittenName): SQL => and(...lettersPatterns(name).map((pattern) => sql`${lettersOf(text)} like ${pattern}`)) ?? sql`false`;

const distinct = (names: readonly WrittenName[]): readonly WrittenName[] => [...new Map(names.map((one) => [one.key, one])).values()];
const soughtIn = (names: readonly WholeName[]): readonly WrittenName[] =>
  distinct(names.flatMap(({ ways, asFiled }) => (asFiled === null ? ways : [...ways, asFiled])));

/** The names of everybody else living in the venue's People Book who could be called one of these. */
async function othersCalled(tx: PeopleTx, input: { readonly venueId: string; readonly ids: readonly string[] }, found: readonly WrittenName[]): Promise<readonly WholeName[]> {
  if (found.length === 0) return [];
  const inFull = sql`${contacts.givenName} || ' ' || ${contacts.familyName}`;
  const others = await tx.select({ name: contacts.name, inFull: sql<string | null>`${inFull}` }).from(contacts).where(and(
    eq(contacts.venueId, input.venueId),
    liveContact(),
    input.ids.length === 0 ? undefined : not(inArray(contacts.id, [...input.ids])),
    or(...found.flatMap((name) => [holds(contacts.name, name), holds(inFull, name)])),
  ));
  return wholeNames(others.flatMap((one) => [one.name, one.inFull]), { alone: true });
}

/** Whom another client's invoices are made out to, looked through in the whole venue as payments are. */
export async function eraseBillToWords(
  tx: PeopleTx,
  /** The person: their records in the People Book, their names as they are looked for, and their addresses and numbers among the rest. */
  person: { readonly venueId: string; readonly ids: readonly string[]; readonly names: readonly string[]; readonly wholeNames: readonly WholeName[] },
  pass: BillToPass,
): Promise<ErasedBillTo> {
  const { name, address, reference } = proposalBillTo;
  const asWritten = person.names.filter((one) => isAddress(one) || isNumberForAName(one));
  const mentions = [name, address, reference].flatMap((words) => [
    ...mentionPatternsInAnyCase(asWritten).map((pattern) => sql`lower(${words}) like lower(${pattern})`),
    ...soughtIn(person.wholeNames).map((one) => holds(words, one)),
  ]);
  if (mentions.length === 0) return NOTHING_ERASED;
  const rows = await tx.select({ row: proposalBillTo, mayGo: pass.nightly ?? sql<boolean>`true` }).from(proposalBillTo)
    .innerJoin(proposals, eq(proposals.id, proposalBillTo.proposalId))
    .where(and(eq(proposalBillTo.venueId, person.venueId), isNull(proposalBillTo.clearedAt), or(...mentions)))
    .orderBy(proposalBillTo.proposalId).for("no key update", { of: proposalBillTo });
  const read = rows.map(({ row, mayGo }) => {
    const longer = everybodyIn(row.name ?? "");
    return {
      row, mayGo, longer,
      inName: namesInName(row.name ?? "", person.wholeNames),
      inAddress: namesInAddress(row.address ?? "", person.wholeNames),
      inReference: namesInReference(row.reference ?? "", person.wholeNames, { longer, living: [] }),
    };
  });
  const living = await othersCalled(tx, person, distinct(read.flatMap(({ inName, inAddress, inReference }) => [...inName, ...inAddress, ...inReference])));

  const done = { going: [] as string[], reworded: [] as string[], leftToNamesakes: [] as string[], leftWhileOn: [] as string[] };
  for (const { row, mayGo, longer, inName, inAddress } of read) {
    // Asked of the words themselves: that the keys differ does not say that these are not a living person's.
    const alsoInName = inName.length > 0 && namesInName(row.name ?? "", living).length > 0;
    const alsoInAddress = inAddress.length > 0 && namesInAddress(row.address ?? "", living, true).length > 0;
    const goes = (inName.length > 0 && !alsoInName) || (inAddress.length > 0 && !alsoInAddress) || namesThem(row.name, asWritten) || namesThem(row.address, asWritten);
    const left = row.reference === null ? null : referenceWithout(withoutNames(row.reference, asWritten) ?? "", person.wholeNames, { longer, living }, ERASED_TEXT);
    const rewords = left !== row.reference;
    if ((goes || rewords) && !mayGo) done.leftWhileOn.push(row.proposalId);
    else if (goes) done.going.push(row.proposalId);
    else {
      if (rewords && left !== null) {
        await tx.update(proposalBillTo).set({ reference: left.slice(0, BILL_TO_MAX.reference).trim(), revision: row.revision + 1 }).where(eq(proposalBillTo.proposalId, row.proposalId));
        done.reworded.push(row.proposalId);
      }
      const alsoReferred = namesInReference(left ?? "", person.wholeNames, { longer, living: [] }).length > 0;
      if (alsoInName || alsoInAddress || alsoReferred) done.leftToNamesakes.push(row.proposalId);
    }
  }
  const emptied = done.going.length === 0 ? [] : await clearBillTo(tx, inArray(proposalBillTo.proposalId, done.going), { at: pass.now, reason: clearedFor(pass) });
  return { emptied, reworded: done.reworded, leftToNamesakes: done.leftToNamesakes, leftWhileOn: done.leftWhileOn };
}
