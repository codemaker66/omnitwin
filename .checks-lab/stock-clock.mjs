// The clock stands still, so that what the script writes down with the time can be compared letter for letter.
const Real = Date, STANDS = Real.parse('2031-03-04T05:06:07.890Z');
globalThis.Date = class Date extends Real { constructor(...given) { if (given.length === 0) super(STANDS); else super(...given); } static now() { return STANDS; } };
