import { describe, expect, it } from "vitest";
import { onlyAPlace, onlyErased, plainLetters, readChairWords, typedList, type ChairWordsKind, type TypedList } from "../chair-words.js";
import { FAMILY_NAMES, FIRST_NAMES } from "./names-of-many-countries.js";

const isName = (typed: string, list?: TypedList): boolean => readChairWords(typed, list) === "name";
const read = (typed: readonly string[], kind: ChairWordsKind, list?: TypedList): readonly string[] => typed.filter((one) => readChairWords(one, list) === kind);
const ALL_SMALL: TypedList = { small: true, capitals: false }, SURNAMES_IN_CAPITALS: TypedList = { small: false, capitals: true };

/** What a guest needs or eats, and what is asked for a chair, as somebody types it behind a name: every one is something that a venue acts on. */
const NEEDS: readonly (readonly [string, readonly string[]])[] = [
  ["French, Spanish and Portuguese, accents and all", ["Al\u00E9rgica", "Al\u00E9rgico", "Al\u00E9rgica a nueces", "Diab\u00E9tique", "Diab\u00E9tica", "\u00C9pileptique", "Epil\u00E9ptica", "Intol\u00E9rante", "Intol\u00E9rant au lait", "Cel\u00EDaca", "Cel\u00EDaco", "V\u00E9gane", "V\u00E9gan", "V\u00E9g\u00E9", "Allergique aux noix", "Coeliaque", "C\u0153liaque", "Handicap\u00E9", "Handicap\u00E9e", "Fauteuil roulant", "Sourde", "Malentendante", "Malvoyante", "B\u00E9quilles", "Chaise haute", "Arachides", "Sin gluten", "Sin nueces", "Silla de ruedas", "Muletas", "Sorda", "Ciega", "Cadeira de rodas", "Embarazada"]],
  ["other languages", ["Hochstuhl", "Gehbehindert", "Schwerh\u00F6rig", "Geh\u00F6rlos", "Erdnussallergie", "Erdn\u00FCsse", "Z\u00F6liakie", "Glutenfrei", "Laktosefrei", "Rollstuhl", "Kinderwagen", "Vegetarierin", "Schwanger", "Seggiolone", "Celiaca", "Senza Glutine", "Arachidi", "Stampelle", "Sedia a rotelle", "Wegetarianka", "Wegetarianin", "Weganka", "Bezglutenowa", "Uczulenie", "Alergia na orzechy", "W\u00F3zek inwalidzki", "Bez laktozy", "Celiakia", "Helal", "Zabihah", "Vejetaryen", "Alerji", "Rolstoel", "Rullstol", "Alergic", "Fara gluten"]],
  ["words that are misspelt", ["Allegry", "Allergey", "Alergy", "Allergys", "Allegic", "Nut allegy", "Anaphalaxis", "Anaphlactic", "Anaphylaxis", "Ceoliac", "Coealiac", "Coeilac", "Coelic", "Coliac", "Caeliac", "Celiac", "Vegaterian", "Vegatarian", "Vegitarian", "Vegeterian", "Vegtarian", "Vegen", "Vegi", "Veggy", "Pescitarian", "Piscatarian", "Pescaterian", "Glutten free", "Glutten", "Gluten", "Gulten", "Diebetic", "Diabetic", "Diabetec", "Weelchair", "Wheelchiar", "Whelchair", "Wheel Char", "Wheelchair", "Alzeimers", "Dimentia", "Eppi pen", "Lactos", "Hallal", "Halal", "Disabeled", "Dissabled", "Intolerent", "Epileptic", "Eppileptic"]],
  ["how somebody moves and sits", ["Armchair", "Arm Chair", "Powerchair", "Power Chair", "Electric Wheelchair", "Rollator", "Walker", "Walking Stick", "Uses Stick", "White Cane", "White Stick", "Crutches", "Broken Leg", "Leg In Plaster", "Plaster Cast", "Bad Back", "Bad Hip", "Hip Replacement", "Knee Replacement", "Amputee", "Prosthetic Leg", "Paraplegic", "Tetraplegic", "Cerebral Palsy", "Muscular Dystrophy", "Motor Neurone", "Blue Badge", "Unsteady", "Cannot Stand", "Hoist", "Bariatric", "Extra Wide", "Cushion", "Leg Room", "Legroom", "Step Free", "No Stairs", "Ground Floor", "Lift Access", "Mobility Issues", "Reduced Mobility", "Assistance", "Needs Assistance", "Support Worker", "Personal Assistant", "Nurse", "Helper", "Carer", "Companion"]],
  ["how somebody sees and hears", ["Hearing Loop", "Loop System", "Sign Language", "Sign Language Interpreter", "Lip Reader", "Large Print", "Braille", "Low Vision", "Partially Sighted", "Registered Blind", "Deafblind", "Deaf Blind", "Hard Of Hearing", "Cochlear Implant", "Tinnitus", "Guide Dog", "Guide Dogs", "Assistance Dogs", "Glaucoma", "Macular Degeneration", "Poor Eyesight", "Photosensitive", "Flashing Lights", "Strobe Lights", "Sensory Needs", "Sensory", "Noise Sensitive", "Sensitive To Noise", "Quiet Table", "Quiet Corner", "Ear Defenders"]],
  ["how somebody is", ["Dementia", "Memory Loss", "Confused", "Downs Syndrome", "Down's Syndrome", "Aspergers", "Asperger's", "Autistic", "Panic Attacks", "Agoraphobic", "Anxiety", "Crohns", "Crohn's", "Colitis", "Stoma Bag", "Incontinent", "Heart Attack", "Heart Problem", "Pacemaker", "Angina", "Fits", "Fainting", "Vertigo", "Type One", "Hypo", "Epilepsy", "Breastfeeding", "Nursing Mother", "Expecting", "Pregnant", "Chemo", "Cancer", "Immunosuppressed", "Service Animal"]],
  ["children", ["Child", "Children", "Two Children", "Kids", "Kids Meal", "Childs Meal", "Child Portion", "Infant", "Newborn", "Toddler", "Baby", "Babies", "Baby Seat", "Car Seat", "Carseat", "Cot", "Carrycot", "Moses Basket", "Highchair", "High Chair", "Hi Chair", "Hichair", "Booster", "Pram", "Prams", "Buggy", "Bottle Warmer"]],
  ["what somebody eats", ["Coconut", "Pecans", "Macadamia", "Chestnuts", "Banana", "Yeast", "Rye", "Barley", "Oats", "Corn", "Cheese", "Casein", "Buckwheat", "Lentils", "Chickpeas", "Legumes", "Gelatine", "Meat", "No Meat", "Red Meat", "Lamb", "Chicken", "Lobster", "Oysters", "Mussels", "Shellfish", "Shell-Fish", "Squid", "Peppers", "Chilli", "Spicy Food", "Fodmap", "Low Fodmap", "Low Salt", "Low Sugar", "Low Carb", "Sugar Free", "Nutfree", "Eggfree", "Glutenfree", "Soft Food", "Pureed Food", "Pureed", "Liquid Food", "Dysphagia", "Thickened Fluids", "Dietary", "Dietary Reqs", "Special Meal", "Non Alcoholic", "Alcohol Free", "Teetotal", "Penicillin", "Bee Stings", "Perfume", "Strawberries", "Kiwis", "Hindu", "Buddhist", "Kosher", "Halal", "Vegan", "Veggie", "Plantbased", "Raw Vegan", "Fruitarian", "Non Veg", "Pure Veg", "Egg Allergy"]],
  ["medicine at hand", ["Epipen", "Epi Pen", "Epi-Pen", "Adrenaline", "Auto Injector", "Jext", "Inhaler", "Insulin", "Oxygen", "Oxygen Tank", "Defibrillator"]],
  ["where a guest is to sit", ["End Seat", "End Of Row", "Row End", "Front Row", "Front", "Back Row", "Aisle Seat", "Gangway", "Window", "By The Window", "By The Door", "Near Toilets", "By Toilets", "Beside Tom", "With Anna", "Sit With Tom", "Not With Tom", "Same Table As Tom", "Away From Tom", "Facing Stage", "Back To Wall", "Next To Mum", "Keep Apart"]],
  ["what is to become of the chair", ["Cancelled", "Not Coming", "Not Attending", "Take Out", "Take Away", "Taken Out", "Remove", "Remove Chair", "Gap", "Gap For Wheelchair", "Leave Gap", "Leave Space", "Space", "Hold", "Blocked", "Vacant", "Empty", "Spare", "Broken", "Swap Seat", "Late", "Arriving Late", "Leaving Early", "Own Chair", "Has Own Seat", "Bring Stool", "Stool"]],
  ["what is less common, and with a slip in it", ["Dialysis", "Puree", "Pureed Food", "Tube Fed", "Peg Fed", "Colostomy", "Ileostomy", "Spina Bifida", "Learning Difficulties", "Dizzy", "Falls", "Pinenuts", "Pine Nuts", "Nutts", "Peenuts", "Pennuts", "Frutos Secos", "Mariscos", "Amendoim", "Nozes", "Histamine", "Fructose", "Aspirin", "Haram", "Hihgchair", "Puschair"]],
  ["in short, as a phone writes it with one capital", ["Gf", "Df", "Nf", "Vg", "Ve", "V", "Wc", "Bsl", "Copd", "Adhd", "Asd", "Ms", "Ibs", "Pku", "Hoh", "Ptsd", "Mnd", "Oap"]],
];
/** In capitals, and in short. */
const IN_CAPITALS = ["GF", "DF", "NF", "VG", "VGN", "V", "WC", "GFDF", "GF DF", "GFV", "VGF", "NGCI", "BSL", "HOH", "MND", "PTSD", "CFS", "RA", "OA", "ALS", "MS", "ADHD", "NKA", "DNR", "CKD", "IBD", "T1D", "PA", "W/C", "EPI", "EPIPEN", "HALAL", "NO NUTS", "NUT", "COELIAC", "LF", "SF", "EF", "VEG", "VEGGIE", "PESC", "H", "K", "N", "ARMCHAIR", "WALKER", "SIGN LANGUAGE", "LARGE PRINT", "SENSORY", "CHILD", "INFANT", "CANCELLED"];
/** Needs that are common surnames as well: behind a first name alone they are read as one, and behind a whole name nobody can say. */
const SURNAMES_TOO = ["Walker", "Rye", "Barley", "Lamb", "Peppers"];
/** The one that is taken for a name on purpose: it is a family's name in Turkey, one slip from "gluten". */
const A_NAME_INSTEAD = ["Gulten"];

describe("readChairWords: needs", () => {
  it.each(NEEDS)("knows %s, however the letters are written", (_what, needs) => {
    const capital = (words: string): string => words.replace(/(^|[\s-])(\p{Ll})/gu, (_all, before: string, letter: string) => before + letter.toUpperCase());
    const instead = (typed: readonly string[]): readonly string[] => typed.filter((one) => ![...A_NAME_INSTEAD, ...SURNAMES_TOO, "Ms"].some((known) => one.toLowerCase().replace(")", "").endsWith(known.toLowerCase())));
    for (const typed of [needs.map((need) => `Anna Smith ${need}`), needs.map((need) => `Anna Smith ${capital(need)}`), needs.map((need) => `Anna Smith, ${need.toLowerCase()}`), needs.map((need) => `Anna Smith (${need})`), [...needs]]) {
      expect(instead(typed.filter((one) => readChairWords(one) !== "need"))).toEqual([]);
    }
    expect(instead(needs.map((need) => `ANNA SMITH ${need.toUpperCase()}`).filter((one) => readChairWords(one) !== "need"))).toEqual([]);
  });

  it("knows them in capitals and in short", () => {
    expect(IN_CAPITALS.filter((need) => isName(`ANNA SMITH ${need}`) || isName(`Anna Smith ${need}`))).toEqual([]);
    // "MRS BROWN WALKER" can have two surnames.
    expect(IN_CAPITALS.filter((need) => isName(`Mrs Brown ${need}`))).toEqual(["WALKER"]);
    expect(["Mrs Brown V", "Anna Brown v", "V", "Mrs V", "Anna Brown, V"].filter((need) => readChairWords(need) !== "need")).toEqual([]);
    expect(IN_CAPITALS.filter((need) => readChairWords(`ANNA SMITH ${need}`) !== "need")).toEqual(["PESC", "H", "K", "N", "WALKER"]);
  });

  it("leaves what is a surname as well to be read, and takes one word for a name on purpose", () => {
    expect(read(SURNAMES_TOO.map((word) => `Anna Smith ${word}`), "unsure")).toHaveLength(SURNAMES_TOO.length);
    expect(read(["Mr Walker", "Anna Walker", "Tom Lamb", "Walker, Anna"], "name")).toHaveLength(4);
    expect([readChairWords("Mr Frame"), readChairWords("Janet Frame"), readChairWords("Anna Smith Frame"), readChairWords("Frame")]).toEqual(["name", "unsure", "need", "need"]);
    expect(isName("Anna Gulten")).toBe(true);
    // A nickname, a first name in Korea and a surname in Ireland: to be read beside another name. The surnames that are one letter shorter stay names.
    expect(["Dizzy Reid", "Haram Kim", "Anna Falls", "Mr Falls", "Aminata Fall", "David Nutt", "Anna Spina", "Peg Reid"].map((name) => readChairWords(name))).toEqual(["unsure", "unsure", "unsure", "name", "name", "name", "name", "name"]);
  });

  // People type a need wherever there is room, in every way there is to write it.
  it.each([
    ["how somebody moves", ["wheel-chair", "Wheel Chair", "wheelchairs", "w'chair", "W/C", "WC", "chair user", "Chair User", "mobility scooter", "Mobility Scooter", "walking frame", "Walking Stick", "crutch", "on crutches", "zimmer", "Zimmer", "rollator", "Limited Mobility", "disabled", "cannot do stairs", "can't do stairs", "Can't Do Stairs", "without stairs", "bring ramp", "Ramp", "frail", "Elderly"]],
    ["how somebody sees and hears", ["guide dog", "Guide Dog", "assistance dog", "partially sighted", "Partially Sighted", "visually impaired", "BSL", "Interpreter", "hard-of-hearing", "hearing-aid", "Hearing Aid", "Deaf", "Blind"]],
    ["how somebody is", ["epi-pen", "epi pen", "EpiPen", "Epi Pen", "type one diabetic", "Diabetikerin", "Parkinson's", "MS", "stroke", "Stroke", "heart condition", "seizure", "epileptic", "ADHD", "autistic", "Autism", "anxiety", "pregnant", "Pregnant", "expecting", "oxygen", "Insulin"]],
    ["a child", ["high-chair", "high chair", "High Chair", "booster seat", "Booster Seat", "pushchair", "Pram", "Baby"]],
    ["what somebody eats", ["GF", "gf", "g.f.", "G.F.", "Gf", "V", "VG", "ve", "DF", "NF", "veg", "Veg", "Veggie", "veggy", "vegie", "plant based", "Plant-Based", "milk", "Milk", "egg", "Eggs", "soy", "Soya", "fish", "Seafood", "crab", "Prawns", "mustard", "Celery", "lupin", "Almonds", "cashew", "Wheat", "lactose", "Lactose Free", "dairy-free", "Dairy Free", "sulphites", "nut-free", "Peanuts", "pork free", "Halaal", "Halal", "Jain", "kosher", "Pescetarian", "pesco", "Keto", "gluton free", "Shellfish", "sesame"]],
    ["words that are misspelt", ["alergy", "Alergic", "alergic nuts", "Allergy", "ceoliac", "Ceoliac", "coeliacs", "Celiac", "vegitarian", "Vegitarian"]],
    ["another language", ["c\u0153liaque", "C\u0153liaque", "v\u00E9g\u00E9tarienne", "V\u00E9g\u00E9tarien", "Vegetarisch", "Vegetariana", "glutenfrei", "Glutenfrei", "sans gluten", "Nussallergie", "Rollstuhl", "Fauteuil Roulant", "silla de ruedas"]],
    ["what the room is asked for", ["aisle seat", "Aisle", "near the door", "Near The Door", "near toilet", "don't sit near Tom", "bring step", "Extra Space", "Please Move"]],
  ])("takes no word for a name that says %s", (_what, needs) => {
    expect(needs.flatMap((need) => [`Anna ${need}`, `Mrs Brown ${need}`, need].filter((typed) => isName(typed)))).toEqual([]);
    // Nor where all of it is typed in capitals.
    expect(needs.filter((need) => /allerg|gluten|wheel|^[A-Z]{2,4}$|dog|milk/iu.test(need)).map((need) => `ANNA ${need.toUpperCase()}`).filter((typed) => isName(typed))).toEqual([]);
  });

  it("knows the words that matter most with one slip in them", () => {
    const slips = ["weelchair", "whelchair", "wheelchiar", "wheelchaor", "alergy", "allegry", "allergt", "allegic", "coliac", "coeilac", "celiax", "glutten", "gluen", "vegaterian", "vegetariam", "diebetic", "anaphalaxis", "anaphylatcic", "epileptoc", "epilespy", "epipem"];
    expect(slips.filter((slip) => readChairWords(`Anna ${slip}`) !== "need" || readChairWords(`Anna ${slip.charAt(0).toUpperCase()}${slip.slice(1)}`) !== "need")).toEqual([]);
  });

  it("knows a need whose accents are typed as signs of their own", () => {
    expect(read(["Anna Ve\u0301ge\u0301tarienne", "Tom Co\u0308liakie", "Anna Ale\u0301rgica"], "need")).toHaveLength(3);
    expect(isName("Noe\u0308l Reid")).toBe(true);
    // Three capitals behind a name can be a need that is not known here, however their accent was typed.
    expect(["Jane \u00C9VA", "Jane E\u0301VA"].map((name) => isName(name))).toEqual([false, false]);
  });

  it("reads Ms before a name as a title, and behind one, or alone, as multiple sclerosis", () => {
    expect(read(["MS JANE SMITH", "Ms Jane Smith", "MS SMITH", "MR AND MS KERR"], "name")).toHaveLength(4);
    expect(read(["Jane Smith MS", "JANE SMITH MS", "MS", "Jane Smith, MS", "Jane M.S."], "need")).toHaveLength(5);
    expect(read(["Ms", "Jane Smith Ms"], "name")).toEqual([]);
  });
});

describe("readChairWords: names", () => {
  it.each([
    "Gregor Murray", "Mrs O\u2019Neill-Smith", "O'Neill", "O`Neill", "Dr. A. Blair", "Mr A.B. Smith", "J Smith", "J.Smith", "A.B.Smith", "J.McDonald", "Mrs C.O'Neill", "No\u00EBl Nott", "Zo\u00EB Dairymple", "Mrs Carerra", "Tom Neednam", "Mrs Needham", "Ren\u00E9no Blair", "Bj\u00F6rk Gu\u00F0mundsd\u00F3ttir",
    "D\u2019Arcy", "Sean d'Arcy", "Se\u00E1n \u00D3 S\u00E9", "Jean-Luc Picard", "Jean Lacoste", "Allegra Celia Vega", "Donald McDonald", "Fiona MacLeod", "Tariq al-Sayed", "Ludwig van der Berg", "Maria de la Cruz", "Li Na", "Mr Walker", "Rev. Cane", "Henry VIII",
    "Anna Smith OBE", "Cllr. Jane Low", "John Smith Jr.", "Lord Provost", "Mr & Mrs Kerr", "Mr and Mrs Kerr", "Best man", "Mother of the bride", "Anna's mum", "GREGOR MURRAY", "MRS O'NEILL", "MR J. MCDONALD", "Gregor Vaughan", "Anna Veitch", "Ailsa Glen", "Tom Hallam", "Kirsty Eggleton", "Ross Fisher", "Tom Milken",
    "Jan van 't Hoff", "John Smith jnr", "Anna Smith MA", "Ailsa Fish-Hume", "Coeli Vera", "Celia Glenn", "Mr Fish", "Mr Jain", "Guest of Jane Smith", "G.F. Handel", "SMITH, Jane",
  ])("knows %s for one", (name) => { expect(readChairWords(name)).toBe("name"); });

  const PEOPLE = [["Jane", "Smith"], ["Gregor", "Murray"], ["Isla", "Fraser"], ["No\u00EBl", "Reid"], ["Mairi", "MacDonald"], ["Callum", "O'Neill"], ["Rory", "Boyd"], ["Aisha", "Khan"], ["Wei", "Chen"], ["Agnieszka", "W\u00F3jcik"], ["Sofia", "Garc\u00EDa-L\u00F3pez"], ["Eilidh", "Orr"]] as const;
  it.each<[string, (first: string, last: string, n: number) => string]>([
    ["Smith, Jane", (first, last) => `${last}, ${first}`], ["SMITH, Jane", (first, last) => `${last.toUpperCase()}, ${first}`], ["Jane SMITH", (first, last) => `${first} ${last.toUpperCase()}`],
    ["JANE SMITH", (first, last) => `${first} ${last}`.toUpperCase()], ["MS JANE SMITH", (first, last) => `MS ${first} ${last}`.toUpperCase()], ["jane smith", (first, last) => `${first} ${last}`.toLowerCase()], ["smith, jane", (first, last) => `${last}, ${first}`.toLowerCase()],
    ["J.Smith", (first, last) => `${first.charAt(0)}.${last}`], ["j.smith", (first, last) => `${first.charAt(0)}.${last}`.toLowerCase()], ["12. Jane Smith", (first, last, n) => `${String(n + 1)}. ${first} ${last}`], ["12 Jane Smith", (first, last, n) => `${String(n + 1)} ${first} ${last}`], ["12) Smith, Jane", (first, last, n) => `${String(n + 1)}) ${last}, ${first}`],
    ["Jane Smith (Acme)", (first, last) => `${first} ${last} (Acme)`], ["Jane Smith - Acme & Sons", (first, last) => `${first} ${last} - Acme & Sons`], ["Jane Smith (KPMG)", (first, last) => `${first} ${last} (KPMG)`],
  ])("knows a whole hall that is typed as %s", (_way, typed) => {
    const hall = PEOPLE.map(([first, last], n) => typed(first, last, n)), list = typedList(hall);
    expect(hall.filter((one) => !isName(one, list))).toEqual([]);
    // One need among them is one all the same, and so is one behind the firm's dash.
    expect(["Vegan", "Nut allergy", "wheelchair"].flatMap((need) => [`${hall[0] ?? ""} ${need}`, `${hall[0] ?? ""}, ${need}`, `${need} ${hall[0] ?? ""}`]).filter((one) => readChairWords(one, list) !== "need")).toEqual([]);
  });

  it("takes small letters for a name only where the hall was typed so", () => {
    expect([readChairWords("anna smith"), readChairWords("Anna smith"), readChairWords("anna smith", ALL_SMALL), readChairWords("anna smith", SURNAMES_IN_CAPITALS)]).toEqual(["unsure", "unsure", "name", "unsure"]);
    expect(typedList(["anna smith", "tom kerr", "isla orr", "Mairi Blair"])).toEqual({ small: true, capitals: false });
    expect([["anna smith", "tom kerr"], ["anna smith", "tom kerr", "isla orr", "Mairi Blair", "Rory Boyd", "Wei Chen", "Aisha Khan"], ["1", "2", "3"], []].map((typed) => typedList(typed).small)).toEqual([false, false, false, false]);
    expect(typedList(["Anna SMITH", "Tom KERR", "Eilidh ORR", "Isla HUME"]).capitals).toBe(true);
  });

  it("is sure of nothing else: a figure, a sign, a sentence, letters that these lists do not know", () => {
    expect(read(["Table 5", "Guest 12", "Speaker 1", "Anna + 1", "Smith/Jones", "2 guests", "Anna PTSX", "Mrs Brown NKX", "Tom and Erased", "Jane Smith (BBC)", "Flower girl", "The Chair", "Jane Smith*", "", "  ",
      "\u674E\u5A1C", "\u0645\u062D\u0645\u062F", "\u0410\u043D\u043D\u0430 \u041E\u0440\u043B\u043E\u0432\u0430", "Winner Of The Golden Thistle Prize Tonight"], "unsure")).toHaveLength(19);
    expect(read(["Anna, vegan", "Anna (nuts)", "\u267F Anna", "Anna, tomatoes"], "need")).toHaveLength(4);
  });

  it("takes no name of many countries for a need by a slip, and few at all", () => {
    const names = [...new Set([...FIRST_NAMES, ...FAMILY_NAMES])], small = names.map((name) => name.toLowerCase());
    expect(names.length).toBeGreaterThan(5000);
    // Two are needs, letter for letter, and nobody could tell; a few more are left to be read.
    expect(names.filter((name) => readChairWords(`Anna ${name}`) === "need")).toEqual(["Hallal", "Kosher"]);
    expect(names.filter((name) => readChairWords(`Anna ${name}`) === "unsure").length).toBeLessThan(30);
    expect(FIRST_NAMES.filter((name) => !isName(`${name} Smith`))).toEqual(["Helal"]);
    expect(FAMILY_NAMES.filter((name) => !isName(`Mr ${name}`))).toEqual(["Hallal", "Kosher"]);
    // Typed in small letters, in a hall that was typed so.
    expect(small.filter((name) => readChairWords(`anna ${name}`, ALL_SMALL) === "need")).toEqual(["hallal", "kosher"]);
  });

  it("is quick with words that nobody would type", () => {
    const before = performance.now();
    for (const word of [`A${"a".repeat(5000)}\u00C9\u00C9`, "Aa-".repeat(2000), `${"A.".repeat(3000)}a`, `${"Seat ".repeat(1500)}!`, `Anna (${"a ".repeat(2500)}`, `${"1".repeat(4000)}. A`]) { readChairWords(word); readChairWords(word, ALL_SMALL); onlyErased(word); onlyAPlace(word, false); onlyAPlace(word, true); }
    expect(performance.now() - before).toBeLessThan(1000);
  });
});

describe("onlyErased", () => {
  it("knows what is left of a name once it is removed, with its title", () => {
    expect(["Erased", "Mrs Erased", "Dr. Erased", "Mr & Mrs Erased", "Mr and Mrs Erased", "Erased, Erased", "12. Erased"].filter((typed) => !onlyErased(typed))).toEqual([]);
    expect(["Erased, wheelchair", "Tom and Erased", "Erased (Acme)", "Mrs", "Anna", "erased"].filter(onlyErased)).toEqual([]);
    expect(read(["Tom and Erased", "Mrs Erased", "Erased"], "name")).toEqual([]);
  });
});

describe("plainLetters", () => {
  it("writes words as somebody types them who has no accents", () => {
    expect(["No\u00EBl Murray", "Wo\u0301jcik", "\u0141ukasz", "\u00D8yvind", "C\u0153liaque", "Gro\u00DF", "\u0130pek"].map(plainLetters)).toEqual(["noel murray", "wojcik", "lukasz", "oyvind", "coeliaque", "gross", "ipek"]);
  });
});

describe("onlyAPlace", () => {
  const MEALS = ["GF", "GF1", "GF 1", "GF-3", "VG", "VG 4", "DF 2", "NF1", "NF 1", "VE 1", "WC 1", "HC 1", "4V", "12v", "Seat 4V", "2 GF", "1 x GF", "Seat 4 GF"];

  it("never takes a guest's meal or need for one, at a table or in a row", () => {
    expect(MEALS.filter((words) => onlyAPlace(words, true))).toEqual([]);
    expect(MEALS.filter((words) => onlyAPlace(words, false))).toEqual([]);
  });

  it("at a table passes over a bare number or letter alone: what else is typed there stands nowhere else", () => {
    expect(["7", "12", "A", "b", "Seat 4", "Seat A", "Chair 11"].filter((words) => !onlyAPlace(words, true))).toEqual([]);
    expect(["V", "v", "Seat V", "V2", "B7", "N1", "MS 1", "P1", "Table 5", "Reserved"].filter((words) => onlyAPlace(words, true))).toEqual([]);
  });

  it("in rows knows a seat by its row and its number", () => {
    expect(["7", "A", "B7", "B 7", "AA 12", "Row C 12", "Row C", "Seat 4", "Row C seat 4", "Row C, seat 4", "Table 5 seat 3", "12b", "V2"].filter((words) => !onlyAPlace(words, false))).toEqual([]);
    expect(["Reserved", "Mr Lee", "Row", "VIP"].filter((words) => onlyAPlace(words, false))).toEqual([]);
  });
});
