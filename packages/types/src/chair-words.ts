// ---------------------------------------------------------------------------
// What a planner types on a chair, read for what it is: a seat's place, a
// guest's name, or words that somebody has to read.
//
// There is no field for "this is a need", and people write one wherever there
// is room: "Mrs Brown, wheelchair", "Anna GF", "Tom guide dog". So nothing is
// taken for a name unless it surely is one. A name that is read as a note is
// one line more in a list; a need that is read as a name is not read in time.
// ---------------------------------------------------------------------------

/** What a guest eats or needs, as it is written in short: gluten-free, dairy-free, nut-free, egg-free, lactose-free, sugar-free, vegetarian, vegan, wheelchair, high chair. */
const SHORT_NEED = /^(?:gf|df|nf|ef|lf|sf|vgn?|ve|veg|wc|hc)$/iu;
/** The same in capitals only: as another word, or in a name, they are common. */
const SHORT_NEED_IN_CAPITALS = /^(?:MS|ADHD|ASD|BSL|PKU|COPD|POTS|CP|PEG|OAP|MSG|IBS|PRM|SEN|LD)$/u;

const shortNeed = (word: string): boolean => SHORT_NEED.test(word) || SHORT_NEED_IN_CAPITALS.test(word);

/** A seat's place in the room: "12", "A", "B7", "Row C 12", "Row C, seat 4". */
const PLACE = /^(?:(?:seat|chair|row|table)\s+(?:(?:\p{L}|\p{N}{1,3})[\s,]+)?)*(?:\p{L}{0,2}[\s-]?\p{N}+\p{L}?|\p{L})$/iu;
/** The same at a table, which has no rows: a number, or one letter other than a vegetarian's V. */
const PLACE_AT_A_TABLE = /^(?:(?:(?:seat|chair)\s+)?\p{N}+|(?![Vv]$)\p{L})$/iu;

/**
 * Whether words on a chair only say which seat it is, and nothing of a guest.
 * A chair that has a line on the sheet keeps its place there; the words on a
 * chair at a table stand nowhere else, so only a bare number or letter is
 * passed over. "GF 1" and "4V" are a guest's meal, and no place.
 */
export function onlyAPlace(words: string, atTable: boolean): boolean {
  if (atTable) return PLACE_AT_A_TABLE.test(words);
  return PLACE.test(words) && !(words.match(/\p{L}+/gu) ?? []).some(shortNeed) && !/\p{N}v$/iu.test(words);
}

/** Needs, and what a room is asked for, wherever they stand in a word: "Nussallergie", "glutenfrei". */
const NEED_IN_A_WORD = /al{1,2}erg|anaph[iy]l|intol{1,2}er|glut[eio]n|la[ck]tos|vegan|veget|végét|vegit|ha{1,2}l{1,2}a{1,2}l|kosher|koscher|diabet|epilep|asthma|autis|wheel ?chair|rollstuhl|high ?chair|fauteuil|ruedas|rotelle/iu;

/** The same where a word begins so. */
const NEED_BEGINS = new RegExp(`(?<!\\p{L})(?:${[
  // what somebody cannot or does not eat
  "c(?:oe|œ|eo|e|ö)li(?:a[ck]|aque)", "zöliak", "pes[ck][aeo]t", "pesco", "veggi", "veggy", "vegie", "peanut", "sesam", "shell ?fish", "crustac", "mollus", "prawn", "shrimp", "seafood", "almond", "cashew", "hazel ?nut", "walnut", "pistach", "nuss", "sulphit", "sulfit", "strawberr", "mushroom", "dairyfree", "ketogen",
  // how somebody moves, sees, hears and is
  "wchair", "crutch", "zimmer", "rollator", "scooter", "stroller", "push ?chair", "booster", "disab", "handicap", "mobil", "sighted", "visual", "impair", "interpret", "lip ?read", "parkinson", "alzheimer", "dement", "seizure", "epi ?pen", "insulin", "medic", "inhaler", "catheter", "pregnan", "enceinte", "schwanger", "incinta", "embaraz", "anxi", "arthrit", "tourette", "scleros", "migrain", "injur", "surgery", "operation", "claustro", "adhd",
  // what the room is asked for
  "requir", "remov", "reserv", "without", "cannot", "unable", "toilet", "stair", "interprèt",
].join("|")})`, "iu");

/** The same as whole words, since names begin with some of them: "Nott", "Eggleton", "Carerra". */
const NEED_WORDS = new RegExp(`(?<!\\p{L})(?:${[
  "need", "needs", "needed", "no", "not", "nut", "nuts", "noix", "noci", "egg", "eggs", "milk", "dairy", "fish", "crab", "mustard", "celery", "lupin", "wheat", "soy", "soya", "pork", "beef", "alcohol", "latex", "kiwi", "tomato", "tomatoes", "garlic", "onion", "onions", "citrus", "keto", "jain", "diet", "meal", "plant ?based", "free", "sans", "senza", "ohne",
  "deaf", "blind", "sourd", "aveugle", "hearing", "sight", "oxygen", "dog", "carer", "carers", "walking", "frame", "stroke", "heart condition", "frail", "elderly", "baby", "toddler", "pram", "buggy", "cot", "ill", "unwell", "sick",
  "ramp", "ramps", "lift", "aisle", "door", "exit", "loo", "steps", "near", "beside", "next to", "away", "keep", "leave", "empty", "spare", "extra", "space", "bring", "must", "please", "move", "cant", "dont", "wont", "chair user", "chair", "only", "clear",
].join("|")})(?!\\p{L})`, "iu");

/** Words in small letters that stand in names, or say whose guest or what part somebody is. */
const SMALL_WORDS: ReadonlySet<string> = new Set([
  "de", "del", "della", "der", "den", "dem", "des", "di", "da", "do", "dos", "das", "du", "la", "le", "les", "lo", "van", "von", "vom", "zu", "zum", "zur", "ter", "ten", "te", "el", "al", "bin", "bint", "ibn", "ben", "ap", "ab", "ferch", "y", "e", "i", "of", "the", "and", "to", "af", "av",
  "bride", "groom", "best", "man", "maid", "matron", "honour", "mother", "father", "mum", "dad", "parents", "wife", "husband", "partner", "son", "daughter", "brother", "sister", "uncle", "aunt", "cousin", "family", "guest", "host", "speaker", "piper", "president", "chairman", "deacon",
]);
/** What stands after a name in capitals: "OBE", "MSP", "VIII". */
const AFTER_A_NAME = /^(?:[KQ]C|[MOCDK]BE|MP|MSP|JP|DL|PhD|MD|RN|FRCS|FRSE|WS|SSC|II|III|IV|VI|VII|VIII|IX|XI|XII)$/u;

/** One word of a name: "Murray", "O'Neill", "Jean-Luc", "McDonald", "d'Arcy". */
const NAME_WORD = /^(?:(?:al|el|d|l|ap|abu)['-])?(?:\p{Lu}')?\p{Lu}[\p{Ll}\p{M}]+(?:(?:['-]\p{Lu}?|\p{Lu})[\p{Ll}\p{M}]+)*$/u;
/** "J.", "A.B.", and "J" alone. */
const INITIALS = /^(?:\p{Lu}\p{M}*\.)*\p{Lu}\p{M}*\.?$/u;

/**
 * Whether words on a chair say who sits there and no more. Every word has to be
 * one that a name is made of. A word in small letters, one in capitals among
 * others that are not, a figure, a comma or a bracket, and any word for a need
 * make it a note. So do letters that have no capitals, where nothing here can tell.
 */
export function onlyAName(words: string): boolean {
  const text = words.normalize("NFC").replace(/[‘’`´]/gu, "'").replace(/[‐‑]/gu, "-").trim();
  if (text === "" || /[^\p{L}\p{M}\s.'&-]/u.test(text)) return false;
  // "epi-pen", "high chair" and "wheel-chair" are one word each, however they are written.
  const spoken = text.replace(/'/gu, "").replace(/[\s.-]+/gu, " ");
  if (NEED_IN_A_WORD.test(spoken) || NEED_BEGINS.test(spoken) || NEED_WORDS.test(spoken)) return false;
  const all = text.split(/\s+/u), capitals = !/\p{Ll}/u.test(text);
  return all.every((word, index) => {
    const bare = word.replace(/\.$/u, ""), letters = bare.replaceAll(".", "");
    if (shortNeed(letters) || (index === all.length - 1 && /^v$/iu.test(letters))) return false;
    if (word === "&" || SMALL_WORDS.has(bare) || INITIALS.test(word) || AFTER_A_NAME.test(bare)) return true;
    return capitals ? /^\p{Lu}[\p{Lu}\p{M}'-]*$/u.test(bare) : !/^\p{Lu}{2,}$/u.test(bare) && NAME_WORD.test(bare);
  });
}
