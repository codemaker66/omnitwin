import { ERASED_TEXT } from "./notes.js";

// ---------------------------------------------------------------------------
// What a planner types on a chair, read for what it is: a seat's place, words
// with a need in them, a guest's name, or something that nobody can be sure of.
//
// There is no field for "this is a need", and people write one wherever there
// is room: "Mrs Brown, wheelchair", "Anna GF", "Tom guide dog". So words with
// a need that is known here come first, and what is not surely a name keeps
// apart from the names. No list knows every need: one that is on none of these
// can still read as a name, and whoever shows the names says so
// (NAMES_CAN_BE_NEEDS).
// ---------------------------------------------------------------------------

/** What words on a chair are: they hold a known need, nobody can say, or they are a name and no more. */
export type ChairWordsKind = "need" | "unsure" | "name";

/** How the names of a hall were typed, as far as its chairs show it together: all in small letters, or with the surname in capitals. */
export interface TypedList { readonly small: boolean; readonly capitals: boolean }

const MIXED: TypedList = { small: false, capitals: false };

/** Letters that are no other letter with an accent, as people type them who have none of them. */
const PLAIN: Readonly<Record<string, string>> = { "\u0153": "oe", "\u00E6": "ae", "\u00F8": "o", "\u0142": "l", "\u0111": "d", "\u00F0": "d", "\u00DF": "ss", "\u0131": "i", "\u00FE": "th" };

/** Words in small letters without their accents: "No\u00EBl" and "noel" are one, and so are "C\u0153liaque" and "coeliaque". */
export function plainLetters(text: string): string {
  return text.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").replace(/[\u0153\u00E6\u00F8\u0142\u0111\u00F0\u00DF\u0131\u00FE]/gu, (letter) => PLAIN[letter] ?? letter);
}

const words = (...lines: readonly string[]): ReadonlySet<string> => new Set(lines.join(" ").split(/\s+/u));

// ---------------------------------------------------------------- places --

/** A seat's place in the room: "12", "A", "B7", "Row C 12", "Row C, seat 4". */
const PLACE = /^(?:(?:seat|chair|row|table)\s+(?:(?:\p{L}|\p{N}{1,3})[\s,]+)?)*(?:\p{L}{0,2}[\s-]?\p{N}+\p{L}?|\p{L})$/iu;
/** The same at a table, which has no rows: a number, or one letter other than a vegetarian's V. */
const PLACE_AT_A_TABLE = /^(?:(?:(?:seat|chair)\s+)?(?:\p{N}+|(?![Vv]$)\p{L}))$/iu;

/** Whether words say a place and no meal: "GF 1" and "4V" are a guest's meal. */
const saysAPlace = (text: string): boolean => PLACE.test(text) && !(text.match(/\p{L}+/gu) ?? []).some(shortNeed) && !/\p{N}v$/iu.test(text);

/**
 * Whether words on a chair only say which seat it is, and nothing of a guest.
 * A chair that has a line on the sheet keeps its place there; the words on a
 * chair at a table stand nowhere else, so only a bare number or letter is
 * passed over.
 */
export function onlyAPlace(typed: string, atTable: boolean): boolean {
  return atTable ? PLACE_AT_A_TABLE.test(typed) : saysAPlace(typed);
}

// ----------------------------------------------------------------- needs --
// All of them are asked of plain small letters, with one space between two words.

/** What a guest eats or needs, as it is written in short, whichever letters are capitals. */
const SHORT_NEED = /^(?:gf|df|nf|ef|lf|sf|vgn?|ve|veg|wc|hc|gfdf|gfv|vgf|ngci|bsl|copd|adhd|asd|ptsd|mnd|hoh|ibs|pku|oap|t[12]d)$/iu;
/** The same in capitals only: as another word, or in a name, they are common. */
const SHORT_NEED_IN_CAPITALS = /^(?:MS|ME|POTS|CP|MSG|PRM|LD|CFS|CKD|IBD|NKA|DNR|ALS|RA|OA|PA|EPI|MCAS)$/u;
/** In capitals too, and names as well: "PEG", "SEN". And one letter behind a whole name can be a meal: halal, kosher, nuts. */
const SHORT_AND_A_NAME = /^(?:PEG|SEN|PESC)$/u;

const shortNeed = (word: string): boolean => SHORT_NEED.test(word) || SHORT_NEED_IN_CAPITALS.test(word);

/** Needs, and what a room is asked for, wherever they stand in a word: "Nussallergie", "glutenfrei". */
const NEED_IN_A_WORD = /al{1,2}er[gj]|anaph[iy]l|intol{1,2}er|glut[eio]n|la[ck]to[sz]|ve[gj][aeiu]?t[ae]r|vegan|wegan|kosher|koscher|diabet|epilep|asthma|wheel ?chair|rollstuhl|high ?chair|fauteuil|ruedas|rotelle|erdnuss/u;

/** The same where a word begins so. No name of many countries does (names-of-many-countries.ts, beside the tests). */
const NEED_BEGINS = new RegExp(`(?<![a-z])(?:${[
  // what somebody cannot or does not eat
  "c(?:oe|eo|e|o)li(?:a[ck]|aque)", "zoe?liak", "pes[ck][aeio]t[ae]r", "piscatar", "pesco(?![dt])", "veggi", "veggy", "vegie", "wegetar", "peanut", "sesam[eo]", "shell ?fish", "crustac", "mollus[ck]", "prawn", "shrimp", "seafood", "cashew", "hazel ?nut", "walnut", "coconut", "chestnut", "pistach", "pecan", "macadam", "sulphit", "sulfit", "strawberr", "mushroom", "ketogen", "fodmap", "fruitarian", "buckwheat", "chick ?pea", "lentil", "legume", "gelatin", "casein", "penicil", "puree", "dysphag", "thicken", "dietar", "alcohol", "teetot", "cacahuet", "arachid", "pine ?nut", "amendoi", "histamin", "fru[ck]tos", "plant ?based", "(?:nut|egg|dairy|milk|soya?|wheat|meat|sugar|salt|step|scent) ?free",
  // how somebody moves, sees, hears and is
  "wchair", "crutch(?:es)?(?![a-z])", "rollator", "scooter", "stroller", "push ?chair", "arm ?chair", "power ?chair", "booster", "dis{1,2}ab", "handicap", "gehbehind", "behinder", "mobility", "paraple", "tetraple", "quadriple", "ampute", "prosthe", "bifida", "difficult", "cerebral", "muscular", "dystroph", "neuron", "bariatric", "unstead", "legroom", "sighted", "eyesight", "visual", "impair", "glaucom", "macular", "photosens", "sensitiv", "sensory", "tinnitus", "cochlear", "braille", "deafblind", "malenten", "malvoyant", "schwerhor", "gehorlos", "interpret", "lip ?read", "alzh?eimer", "dementia", "dimentia", "demenz", "seizure", "epi ?pen", "eppi ?pen", "adrenalin", "injector", "defibril", "insulin", "medica", "medicin", "inhaler", "catheter", "dialys", "(?:col|ile)ostom", "aspirin", "pacemaker", "incontinen", "immuno", "immune", "chemo", "pregnan", "enceinte", "schwanger", "incinta", "embaraz", "breast ?feed", "anxi(?:ety|ous)", "agoraphob", "arthrit", "colitis", "crohn", "asperger", "autis[mt]", "syndrome", "tourette", "scleros", "migrain", "injur", "surgery", "operation", "claustro", "kinderwagen", "hochstuhl", "seggiolon", "stampell", "bequill", "inwalid", "uczulen", "orzech", "rolstoel", "rullstol",
  // what the room is asked for
  "requir", "reqs?(?![a-z])", "remov(?:e|al)", "reserv(?:e|ed|ation)(?![a-z])", "without", "cannot", "unable", "toilet", "cancel", "gangway", "defender",
].join("|")})`, "u");

/** The same as whole words, since names begin with some of them: "Nott", "Eggleton", "Carerra". One of several is one of them too. */
const NEED_WORDS = words(
  "need no not nut noix noci nuez nueces nuss nusse egg dairy mustard celery wheat soy soya pork beef meat chicken lobster oyster mussel squid tuna latex kiwi tomato garlic onion citrus banana yeast oat chilli spicy keto diet meal food liquid special senza ohne nutts nozes marisco vegen vegi vege halal hallal halaal haalal zabihah hindu buddhist sikh",
  "deaf blind sourd sourde sorda ciego ciega aveugle hearing sight vision oxygen dog animal carer carers walking uses stick hoist stroke heart frail elderly ill unwell sick broken bad plaster replacement cushion leg stoma tube learning cancer angina fits faint fainting vertigo hypo confused panic memory palsy astma asthama jext nursing expecting support assistance assist assistant helper companion",
  "baby babies toddler infant newborn children kid kids pram buggy cot carrycot basket bottle hichair carseat muletas",
  "ramp aisle exit steps near beside next away keep leave leaving empty spare extra space gap bring must please move swap dont wont only clear end row window late early arriving take taken hold blocked vacant stool quiet noise noisy flashing strobe loop facing sits sitting with perfume wasp bee penicillin",
);

/** And two or three words together, whose own are common. */
const NEED_PHRASES = new RegExp(`(?<![a-z])(?:${[
  "frutos? secos?", "peg (?:fed|feed)", "low (?:salt|sugar|carbs?|fat|fodmap|vision|sight|sodium)", "sign(?:ed)? (?:language|interpreter)", "(?:large|big) print", "white (?:cane|stick)", "blue badge", "ground floor", "type (?:one|two|i|ii)", "back (?:row|to|problem|pain)", "(?:to|by|at|near|against) (?:the |a )?wall", "same (?:table|row)", "w c", "chaise haute", "cadeira de", "hi chair", "chair user", "(?:own|extra|no|spare|child|childs|electric|power|arm) (?:chair|seat)", "car seat", "ear plugs?", "lift access", "child (?:portion|menu)",
].join("|")})(?![a-z])`, "u");

/** A word as the lists have it: one of several counts as one. */
const inList = (list: ReadonlySet<string>, word: string): boolean => list.has(word) || (word.endsWith("s") && list.has(word.slice(0, -1))) || (/(?:[osxz]|[cs]h)es$/u.test(word) && list.has(word.slice(0, -2)));

/** The dozen that matter most, or near to it: these are known with one slip of the finger as well. */
const KNOWN_WITH_A_SLIP = ["wheelchair", "highchair", "pushchair", "peanut", "peanuts", "allergy", "allergic", "coeliac", "celiac", "gluten", "vegetarian", "diabetic", "anaphylaxis", "anaphylactic", "epileptic", "epilepsy", "epipen"] as const;
/** Names that are one slip from one of those. */
const NAMES_A_SLIP_AWAY = words("celia celian allery gulten");

/** Whether two words are the same but for one letter too many, too few or another, or for two that changed places. */
function oneSlip(typed: string, known: string): boolean {
  if (Math.abs(typed.length - known.length) > 1) return false;
  let start = 0, end = 0;
  while (start < typed.length && start < known.length && typed[start] === known[start]) start += 1;
  while (end < typed.length - start && end < known.length - start && typed[typed.length - 1 - end] === known[known.length - 1 - end]) end += 1;
  const mine = typed.slice(start, typed.length - end), its = known.slice(start, known.length - end);
  return (mine.length <= 1 && its.length <= 1) || (mine.length === 2 && its.length === 2 && mine[0] === its[1] && mine[1] === its[0]);
}

const nearlyKnown = (word: string): boolean => word.length >= 5 && !inList(NAMES_A_SLIP_AWAY, word) && KNOWN_WITH_A_SLIP.some((known) => oneSlip(word, known));

/** Needs that are surnames as well, and common ones: read as one where a surname stands. */
const OFTEN_A_SURNAME = words("walker lamb rice pepper bean barley rye salt");
/** The same, and seldom one: "Janet Frame" is a name or a walking frame. After a title alone it is a name, and by itself a need. */
const SELDOM_A_SURNAME = words("frame fish free lift jain lupin stair door parkinson child cane cheese crab cant nurse service sugar muslim zimmer sans helal loo sit almond corn front milk chair table falls dizzy haram");

// ----------------------------------------------------------------- names --

const TITLES = words("mr mrs ms miss mx master dr prof professor sir dame lord lady rev revd reverend fr father sr sister hon rt cllr councillor bailie baillie capt captain major maj col lt sgt cpl gen rabbi imam canon provost he hrh hm sheikh mme mlle herr frau");
/** Words in small letters that stand in names, or say whose guest or what part somebody is. */
const SMALL_WORDS = words(
  "de del della der den dem des di da do dos das du la le les lo van von vom zu zum zur ter ten te el al ul bin bint ibn ben ap ab ferch mac nic mhic y e i of the and to af av a' 't jnr jr jun snr",
  "bride groom best man maid matron honour mother father mum dad parents wife husband partner son daughter brother sister uncle aunt cousin family guest host speaker piper president chairman deacon",
);
/** What stands after a name in capitals: "OBE", "MSP", "VIII". */
const AFTER_A_NAME = /^(?:[KQ]C|KCB|KCMG|KCVO|CVO|LVO|MVO|CMG|[MOCDKG]BE|DSO|DSC|MP|MSP|JP|DL|PC|PhD|DPhil|MD|MA|BA|BSc|MSc|MBA|LLB|RN|FRCS|FRCP|FRSE|FRS|WS|SSC|II|III|IV|VI|VII|VIII|IX|XI|XII)$/u;

/** One word of a name: "Murray", "O'Neill", "Jean-Luc", "McDonald", "McKAY", "d'Arcy", "ul-Rahman". */
const NAME_WORD = /^(?:(?:al|el|ul|d|l|ap|abu)['-])?(?:\p{Lu}')?\p{Lu}[\p{Ll}\p{M}]+(?:(?:['-]\p{Lu}?|\p{Lu})[\p{Ll}\p{M}]+)*(?:(?<=^Ma?c)\p{Lu}{2,})?$/u;
/** The same in small letters, where the whole list was typed so. */
const SMALL_NAME_WORD = /^(?:\p{Ll}')?\p{Ll}[\p{Ll}\p{M}]+(?:['-]?[\p{Ll}\p{M}]+)*$/u;
const CAPITALS_WORD = /^\p{Lu}[\p{Lu}\p{M}'-]*$/u;
/** "J.", "A.B.", and "J" alone. */
const INITIALS = /^(?:\p{Lu}\p{M}*\.)*\p{Lu}\p{M}*\.?$/u;
/** Letters that the lists of needs say nothing of: whoever writes them writes a need so too. */
const OTHER_LETTERS = /(?!\p{Script=Latin})\p{L}/u;

const isTitle = (word: string): boolean => TITLES.has(plainLetters(word).replace(/\.$/u, ""));
/** A surname in capitals, by itself among other words: long enough, and it can be said. "PTSD" and "NKA" are neither. */
const saidInCapitals = (word: string): boolean => CAPITALS_WORD.test(word) && word.length > 3 && /[aeiouy]/u.test(plainLetters(word));

/** The words that somebody typed, as they are read here: one kind of apostrophe and hyphen, one space between two, and one behind the first letter of "J.Smith". */
function asTyped(typed: string): string {
  return typed.normalize("NFC").replace(/[\u2018\u2019`\u00B4]/gu, "'").replace(/[\u2010\u2011]/gu, "-").replace(/(?<=(?<!\p{L})\p{L}\.)(?=\p{L}[\p{L}'])/gu, " ").replace(/\s+/gu, " ").trim();
}
const LIST_NUMBER = /^\p{N}{1,4}(?: ?[.):]| ?-(?= ))? ?(?=\p{L}[\p{L}\p{M}.'-]* ?\p{L})/u;
/** A firm behind a name: "Jane Smith (Acme)", "Jane Smith - Acme". */
const FIRM = /^(?<who>[^()]+?) ?(?:\((?<inside>[^()]+)\)|[-\u2013\u2014] (?<behind>[^()]+))$/u;

/** Whether "Ms" stands before a name here. Behind one, or alone, it is multiple sclerosis. */
const beforeAName = (part: readonly string[], index: number): boolean => /\p{L}/u.test(part[index + 1] ?? "") && (index === 0 || /^(?:&|and)$/iu.test(part[index - 1] ?? ""));

type Need = "need" | "unsure" | null;

/**
 * Whether a need stands in short in one part of what was typed: "GF", "MS", a
 * V behind a name. `before` is how many words of names stood in the parts
 * before it, and `alone` whether there are none.
 */
function shortNeedIn(part: readonly string[], before: number, alone: boolean): Need {
  let found: Need = null, names = 0;
  for (const [index, word] of part.entries()) {
    // "Mrs Brown" is a whole name as "Anna Brown" is.
    const letters = word.replace(/[.\p{N}]/gu, ""), last = index === part.length - 1, behind = before + index;
    if (/^ms$/iu.test(word.replaceAll(".", ""))) {
      if (beforeAName(part, index)) continue;
      if (word.startsWith("Ms") || !last) { found = "unsure"; continue; }
      return "need";
    }
    // "G.F. Handel" has two first names; "Anna G.F." has a meal.
    if ((shortNeed(letters) || shortNeed(word)) && !(word.includes(".") && index === 0 && !last)) return "need";
    if (SHORT_AND_A_NAME.test(letters)) found = "unsure";
    // One letter behind a name is a vegetarian's V or the first of another name.
    if (last && /^v$/iu.test(word)) {
      if (before + names === 0 || (behind > 1 && (alone || names === 0))) return "need";
      found = "unsure";
    }
    if (last && /^[hkn]$/iu.test(word) && behind > 1) found = "unsure";
    if (!isTitle(word)) names += 1;
  }
  return found;
}

/** Whether a need stands in what was typed, in full, in another language, with a slip, or as a word that is somebody's name as well. */
function needIn(text: string, parts: readonly (readonly string[])[]): Need {
  const spoken = plainLetters(text).replace(/'/gu, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim(), said = spoken.split(" ");
  if (/\u267F/u.test(text) || NEED_IN_A_WORD.test(spoken) || NEED_BEGINS.test(spoken) || NEED_PHRASES.test(spoken)) return "need";
  if (said.some((word, index) => inList(NEED_WORDS, word) || nearlyKnown(word) || nearlyKnown(word + (said[index + 1] ?? "")))) return "need";
  let found: Need = null, before = 0;
  for (const [at, part] of parts.entries()) {
    const short = shortNeedIn(part, before, parts.length === 1), people = part.filter((word) => !isTitle(word));
    if (short === "need") return short;
    found = short ?? found;
    before += people.length;
    for (const [index, word] of people.entries()) {
      const plain = plainLetters(word).replace(/[.']/gu, ""), often = inList(OFTEN_A_SURNAME, plain);
      if (!often && !inList(SELDOM_A_SURNAME, plain)) continue;
      // A surname stands second, or alone after a title, or before a comma.
      const surname = parts.length > 1 && at === 0 ? index === people.length - 1 : people.length === 1 ? part.length > 1 : index === 1;
      if (surname && (often || (people.length === 1 && part.length > 1))) continue;
      // By itself, or behind a whole name, it is no name: "Fish", "Anna Smith, child".
      if (!surname && !often && (index > 0 || before - people.length > 1 || spoken === plain)) return "need";
      found = "unsure";
    }
  }
  return found;
}

/** Whether every word of a part is one that a name is made of. */
function namesOnly(part: readonly string[], text: string, list: TypedList, surnameFirst: boolean): boolean {
  const capitals = !/\p{Ll}/u.test(text), small = list.small && !/\p{Lu}/u.test(text);
  const people = part.filter((word) => !isTitle(word) && !SMALL_WORDS.has(word.toLowerCase()) && word !== "&");
  // More words than a name has are a sentence, whatever their letters.
  if (people.length > 4 && !part.some((word) => /^(?:&|and)$/iu.test(word))) return false;
  const written = people.filter((word) => NAME_WORD.test(word)).length;
  return part.every((word, index) => {
    const bare = word.replace(/\.$/u, "");
    if (word === "&" || SMALL_WORDS.has(bare) || (/\p{Lu}/u.test(bare) && isTitle(bare)) || AFTER_A_NAME.test(bare)) return true;
    if (INITIALS.test(word)) return word.includes(".") || people.length < 3 || index < part.length - 1;
    if (capitals) return CAPITALS_WORD.test(bare);
    if (small) return SMALL_NAME_WORD.test(bare) || /^\p{Ll}$/u.test(bare) || isTitle(bare);
    if (NAME_WORD.test(bare)) return true;
    // "JP Morgan": two first letters before a surname.
    if (/^\p{Lu}{2}$/u.test(bare) && index === 0 && written > 0) return true;
    return CAPITALS_WORD.test(bare) && (surnameFirst || list.capitals || (saidInCapitals(bare) && written === 1) || (SMALL_WORDS.has(bare.toLowerCase()) && people.some(saidInCapitals)));
  });
}

/**
 * What the words on a chair are. `list` says how the hall's other chairs were
 * typed (typedList): "jane smith" is a name where they all are, and by itself
 * nobody can say.
 *
 * Words with a need that is known here are one, whoever's name stands beside
 * it. A name is made of nothing but a name's own words: "Smith, Jane", "Jane
 * SMITH", "12. Jane Smith" and "Jane Smith (Acme)" are names. Every other is
 * unsure, also in letters that these lists do not know.
 */
export function readChairWords(typed: string, list: TypedList = MIXED): ChairWordsKind {
  const text = asTyped(typed);
  if (/^(?:the |vice[ -]|deputy |past )*chair$/iu.test(text)) return "unsure";
  const numbered = text.replace(LIST_NUMBER, ""), firm = FIRM.exec(numbered)?.groups;
  const who = firm?.who ?? numbered, works = firm?.inside ?? firm?.behind;
  const parts = [...who.split(","), ...(works === undefined ? [] : [works])].map((part) => part.trim().split(" ").filter((word) => word !== ""));
  // "V", "4V" and "Seat 4 V" are a vegetarian's; any other place is one of the room's.
  if (/(?:^|\p{N} ?)v$/iu.test(text)) return "need";
  if (saysAPlace(text)) return "unsure";
  const need = needIn(text, works === undefined ? parts : [...parts.slice(0, -1), ...(parts.at(-1) ?? []).map((word) => [word])]);
  if (need !== null) return need;
  const names = parts.slice(0, works === undefined ? undefined : -1), employer = works === undefined ? [] : parts.at(-1) ?? [];
  if (text === "" || new RegExp(`(?<!\\p{L})${ERASED_TEXT}(?!\\p{L})`, "u").test(text) || OTHER_LETTERS.test(text) || /[^\p{L}\p{M}\s.'&-]/u.test(names.flat().join(" ")) || names.length > 3 || parts.some((part) => part.length === 0)) return "unsure";
  const surnameFirst = names.length > 1 && !/\p{Ll}/u.test((names[0] ?? []).filter((word) => !SMALL_WORDS.has(word)).join(""));
  if (!names.every((part, index) => namesOnly(part, who, list, surnameFirst && index === 0))) return "unsure";
  // A firm is written as it likes, but in few letters it is as well a need that is not known here.
  return employer.every((word) => /^[\p{L}\p{M}.'&-]+$/u.test(word) && (word === "&" || NAME_WORD.test(word) || SMALL_WORDS.has(word) || CAPITALS_WORD.test(word) && word.length > 3 || (list.small && SMALL_NAME_WORD.test(word)))) ? "name" : "unsure";
}

/** How a hall's names were typed, from the words on its chairs: at least three have to show it, and half of them all. */
export function typedList(typed: Iterable<string>): TypedList {
  const all = [...new Set([...typed].map(asTyped))].filter((text) => /\p{L}{2}/u.test(text));
  const shown = (how: (text: string) => boolean): boolean => { const count = all.filter(how).length; return count >= 3 && count * 2 >= all.length; };
  return {
    small: shown((text) => !/\p{Lu}/u.test(text)),
    capitals: shown((text) => /\p{Lu}[\p{Ll}\p{M}]/u.test(text) && text.split(/[\s,]+/u).some(saidInCapitals)),
  };
}

/** Whether nothing is left of a name but the word that stands for it since it was removed: "Erased", "Mrs Erased". */
export function onlyErased(typed: string): boolean {
  const left = asTyped(typed).replace(LIST_NUMBER, "").split(/[\s,]+/u).filter((word) => word !== "");
  return left.includes(ERASED_TEXT) && left.every((word) => word === ERASED_TEXT || isTitle(word) || /^(?:&|and)$/iu.test(word));
}
