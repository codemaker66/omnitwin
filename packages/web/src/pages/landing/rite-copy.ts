// -----------------------------------------------------------------------------
// rite-copy — what the live pages use of the words of The Rite, an older
// landing page: the year the hall was first used and the venue's contact
// details. fresh-copy.ts imports them. The page itself left the code on the
// owner's decision of 28 December 2026 (T-1137).
// -----------------------------------------------------------------------------

/** The year the hall was first used, the anchor for every "lit" claim: Robert
 *  Adam's design is of 1791, and the hall was first used in September 1794, on
 *  Deacons' Choosing Day (TheGlasgowStory; the venue's own leaflet, "Opened in
 *  1794"). Counting from 1791 claimed three years the hall did not stand lit. */
const HALL_FIRST_USED_YEAR = 1794;
/** Derived from the calendar so the figure never rots — the old hard-coded
 *  "230" had silently dated the copy to 2021. */
export const HALL_LIT_YEARS = new Date().getFullYear() - HALL_FIRST_USED_YEAR;

/** The venue's published contact details
 *  (tradeshallglasgow.co.uk/contact/, verified 2026-07-02). */
export const FOOTER_PHONE_DISPLAY = "0141 552 2418";
export const FOOTER_PHONE_HREF = "tel:+441415522418";
export const FOOTER_EMAIL = "info@tradeshallglasgow.co.uk";
