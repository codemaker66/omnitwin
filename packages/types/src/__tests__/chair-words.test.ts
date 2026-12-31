import { describe, expect, it } from "vitest";
import { onlyAName, onlyAPlace } from "../chair-words.js";

describe("onlyAName", () => {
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
    expect(needs.flatMap((need) => [`Anna ${need}`, `Mrs Brown ${need}`, need].filter(onlyAName))).toEqual([]);
    // Nor where all of it is typed in capitals.
    expect(needs.filter((need) => /allerg|gluten|wheel|^[A-Z]{2,4}$|dog|milk/iu.test(need)).map((need) => `ANNA ${need.toUpperCase()}`).filter(onlyAName)).toEqual([]);
  });

  it("takes no figure, no comma, no bracket and no sign for a part of one", () => {
    expect(["Table 5", "Anna + 1", "Anna, vegan", "Anna (nuts)", "Smith/Jones", "2 guests", "\u267F Anna", "", "  "].filter(onlyAName)).toEqual([]);
  });

  it("cannot tell of letters that have no capitals", () => {
    expect(["\u674E\u5A1C", "\u0645\u062D\u0645\u062F", "anna smith", "Anna smith"].filter(onlyAName)).toEqual([]);
  });

  it.each([
    "Gregor Murray", "Mrs O\u2019Neill-Smith", "O'Neill", "O`Neill", "Dr. A. Blair", "Mr A.B. Smith", "J Smith", "No\u00EBl Nott", "Zo\u00EB Dairymple", "Mrs Carerra", "Tom Neednam", "Mrs Needham", "Ren\u00E9no Blair", "Bj\u00F6rk Gu\u00F0mundsd\u00F3ttir",
    "D\u2019Arcy", "Sean d'Arcy", "Se\u00E1n \u00D3 S\u00E9", "Jean-Luc Picard", "Jean Lacoste", "Allegra Celia Vega", "Donald McDonald", "Fiona MacLeod", "Tariq al-Sayed", "Ludwig van der Berg", "Maria de la Cruz", "Li Na", "Mr Walker", "Rev. Cane", "Henry VIII",
    "Anna Smith OBE", "Cllr. Jane Low", "John Smith Jr.", "Lord Provost", "Mr & Mrs Kerr", "Mr and Mrs Kerr", "Best man", "Mother of the bride", "Anna's mum", "GREGOR MURRAY", "MRS O'NEILL", "MR J. MCDONALD", "Gregor Vaughan", "Anna Veitch", "Ailsa Glen", "Tom Hallam", "Kirsty Eggleton", "Ross Fisher", "Tom Milken",
  ])("knows %s for one", (name) => { expect(onlyAName(name)).toBe(true); });

  it("is quick with words that nobody would type", () => {
    const before = performance.now();
    for (const word of [`A${"a".repeat(5000)}\u00C9\u00C9`, "Aa-".repeat(2000), `${"A.".repeat(3000)}a`, `${"Seat ".repeat(1500)}!`]) { onlyAName(word); onlyAPlace(word, false); onlyAPlace(word, true); }
    expect(performance.now() - before).toBeLessThan(500);
  });
});

describe("onlyAPlace", () => {
  const MEALS = ["GF", "GF1", "GF 1", "GF-3", "VG", "VG 4", "DF 2", "NF1", "NF 1", "VE 1", "WC 1", "HC 1", "4V", "12v", "Seat 4V", "2 GF", "1 x GF", "Seat 4 GF"];

  it("never takes a guest's meal or need for one, at a table or in a row", () => {
    expect(MEALS.filter((words) => onlyAPlace(words, true))).toEqual([]);
    expect(MEALS.filter((words) => onlyAPlace(words, false))).toEqual([]);
  });

  it("at a table passes over a bare number or letter alone: what else is typed there stands nowhere else", () => {
    expect(["7", "12", "A", "b", "Seat 4", "Chair 11"].filter((words) => !onlyAPlace(words, true))).toEqual([]);
    expect(["V", "v", "V2", "B7", "N1", "MS 1", "P1", "Table 5", "Reserved"].filter((words) => onlyAPlace(words, true))).toEqual([]);
  });

  it("in rows knows a seat by its row and its number", () => {
    expect(["7", "A", "B7", "B 7", "AA 12", "Row C 12", "Row C", "Seat 4", "Row C seat 4", "Row C, seat 4", "Table 5 seat 3", "12b", "V2"].filter((words) => !onlyAPlace(words, false))).toEqual([]);
    expect(["Reserved", "Mr Lee", "Row", "VIP"].filter((words) => onlyAPlace(words, false))).toEqual([]);
  });
});
