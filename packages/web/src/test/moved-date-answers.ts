import type { BookingMovedAgain, DayLeftBehind } from "@omnitwin/types";

// ---------------------------------------------------------------------------
// What the API really answers to a move (T-948), for the tests of the page that
// reads it. Written down from the real routes on a migrated, throwaway
// PostgreSQL, with the ids of these tests put in for the ones made there, and
// nothing else changed. The cases are those of moved-date-postgres.test.ts: a
// wedding whose enquiry, deal and sent proposal all say Saturday 13 March 2027.
//
// The answer to an Undo is the one to look at: the API cannot know that a move
// was only taken back, so it names the records again, and the page must not.
// ---------------------------------------------------------------------------

export const ANSWERS = {
  /** Held for Saturday the 13th, moved to the Friday. */
  friday: {
    held: { from: "2027-03-12", to: "2027-03-12" },
    eventDays: [{ from: "2027-03-12", to: "2027-03-12" }],
    enquiries: [{ id: "00000000-0000-4000-8000-0000000000e1", day: "2027-03-13", mayBring: true, name: "Ailsa Grant" }],
    deals: [{ id: "00000000-0000-4000-8000-0000000000d1", day: "2027-03-13", mayBring: true, title: "Grant wedding, spring" }],
    proposals: [{ id: "00000000-0000-4000-8000-0000000000b1", title: "A spring wedding", clientName: "Ailsa Grant", status: "sent", sentAt: "2027-02-02T10:00:00.000Z", madeFor: "2027-03-13", heldOn: [{ from: "2027-03-12", to: "2027-03-12" }], takesFrom: { record: "deal", id: "00000000-0000-4000-8000-0000000000d1", day: "2027-03-13" } }],
    showing: [],
  },
  /** ...and back. */
  fridayUndone: null,
  /** ...the enquiry and the deal brought to the Friday first, and back. */
  fridayBroughtUndone: {
    held: { from: "2027-03-13", to: "2027-03-13" },
    eventDays: [{ from: "2027-03-13", to: "2027-03-13" }],
    enquiries: [{ id: "00000000-0000-4000-8000-0000000000e1", day: "2027-03-12", mayBring: true, name: "Ailsa Grant" }],
    deals: [{ id: "00000000-0000-4000-8000-0000000000d1", day: "2027-03-12", mayBring: true, title: "Grant wedding, spring" }],
    proposals: [],
    showing: [],
  },
  /** Held for the Friday to set up and the Saturday, all of it moved a day on: Saturday and Sunday. */
  dayOn: {
    held: { from: "2027-03-13", to: "2027-03-14" },
    eventDays: [{ from: "2027-03-13", to: "2027-03-14" }],
    enquiries: [{ id: "00000000-0000-4000-8000-0000000000e1", day: "2027-03-13", mayBring: true, name: "Ailsa Grant" }],
    deals: [{ id: "00000000-0000-4000-8000-0000000000d1", day: "2027-03-13", mayBring: true, title: "Grant wedding, spring" }],
    proposals: [{ id: "00000000-0000-4000-8000-0000000000b1", title: "A spring wedding", clientName: "Ailsa Grant", status: "sent", sentAt: "2027-02-02T10:00:00.000Z", madeFor: "2027-03-13", heldOn: [{ from: "2027-03-13", to: "2027-03-14" }], takesFrom: { record: "deal", id: "00000000-0000-4000-8000-0000000000d1", day: "2027-03-13" } }],
    showing: [],
  },
  /** ...and back. */
  dayOnUndone: {
    held: { from: "2027-03-12", to: "2027-03-13" },
    eventDays: [{ from: "2027-03-12", to: "2027-03-13" }],
    enquiries: [{ id: "00000000-0000-4000-8000-0000000000e1", day: "2027-03-13", mayBring: true, name: "Ailsa Grant" }],
    deals: [{ id: "00000000-0000-4000-8000-0000000000d1", day: "2027-03-13", mayBring: true, title: "Grant wedding, spring" }],
    proposals: [{ id: "00000000-0000-4000-8000-0000000000b1", title: "A spring wedding", clientName: "Ailsa Grant", status: "sent", sentAt: "2027-02-02T10:00:00.000Z", madeFor: "2027-03-13", heldOn: [{ from: "2027-03-12", to: "2027-03-13" }], takesFrom: { record: "deal", id: "00000000-0000-4000-8000-0000000000d1", day: "2027-03-13" } }],
    showing: [],
  },
  /** ...the enquiry and the deal brought to the Sunday first, and back. */
  dayOnBroughtUndone: {
    held: { from: "2027-03-12", to: "2027-03-13" },
    eventDays: [{ from: "2027-03-12", to: "2027-03-13" }],
    enquiries: [{ id: "00000000-0000-4000-8000-0000000000e1", day: "2027-03-14", mayBring: true, name: "Ailsa Grant" }],
    deals: [{ id: "00000000-0000-4000-8000-0000000000d1", day: "2027-03-14", mayBring: true, title: "Grant wedding, spring" }],
    proposals: [{ id: "00000000-0000-4000-8000-0000000000b1", title: "A spring wedding", clientName: "Ailsa Grant", status: "sent", sentAt: "2027-02-02T10:00:00.000Z", madeFor: "2027-03-13", heldOn: [{ from: "2027-03-12", to: "2027-03-13" }], takesFrom: { record: "deal", id: "00000000-0000-4000-8000-0000000000d1", day: "2027-03-14" } }],
    showing: [],
  },
  /** ...and the Monday added to it. */
  dayOnLonger: null,
  /** ...and all of it moved to the weekend after. */
  weekOn: {
    held: { from: "2027-03-20", to: "2027-03-21" },
    eventDays: [{ from: "2027-03-20", to: "2027-03-21" }],
    enquiries: [{ id: "00000000-0000-4000-8000-0000000000e1", day: "2027-03-13", mayBring: true, name: "Ailsa Grant" }],
    deals: [{ id: "00000000-0000-4000-8000-0000000000d1", day: "2027-03-13", mayBring: true, title: "Grant wedding, spring" }],
    proposals: [{ id: "00000000-0000-4000-8000-0000000000b1", title: "A spring wedding", clientName: "Ailsa Grant", status: "sent", sentAt: "2027-02-02T10:00:00.000Z", madeFor: "2027-03-13", heldOn: [{ from: "2027-03-20", to: "2027-03-21" }], takesFrom: { record: "deal", id: "00000000-0000-4000-8000-0000000000d1", day: "2027-03-13" } }],
    showing: [],
  },
  /** The Saloon is held for the Friday and the Hall for the Saturday: the Hall is moved to the Sunday. */
  hallToSunday: {
    held: { from: "2027-03-14", to: "2027-03-14" },
    eventDays: [{ from: "2027-03-12", to: "2027-03-12" }, { from: "2027-03-14", to: "2027-03-14" }],
    enquiries: [{ id: "00000000-0000-4000-8000-0000000000e1", day: "2027-03-13", mayBring: true, name: "Ailsa Grant" }],
    deals: [{ id: "00000000-0000-4000-8000-0000000000d1", day: "2027-03-13", mayBring: true, title: "Grant wedding, spring" }],
    proposals: [{ id: "00000000-0000-4000-8000-0000000000b1", title: "A spring wedding", clientName: "Ailsa Grant", status: "sent", sentAt: "2027-02-02T10:00:00.000Z", madeFor: "2027-03-13", heldOn: [{ from: "2027-03-12", to: "2027-03-12" }, { from: "2027-03-14", to: "2027-03-14" }], takesFrom: { record: "deal", id: "00000000-0000-4000-8000-0000000000d1", day: "2027-03-13" } }],
    showing: [],
  },
  /** ...and the Saloon to the Saturday. */
  saloonToSaturday: null,
  /** The same two. The Hall had gone to Saturday the 20th, and the Saloon follows to the 19th. */
  saloonAfterHall: {
    held: { from: "2027-03-19", to: "2027-03-19" },
    eventDays: [{ from: "2027-03-19", to: "2027-03-19" }, { from: "2027-03-20", to: "2027-03-20" }],
    enquiries: [{ id: "00000000-0000-4000-8000-0000000000e1", day: "2027-03-13", mayBring: true, name: "Ailsa Grant" }],
    deals: [{ id: "00000000-0000-4000-8000-0000000000d1", day: "2027-03-13", mayBring: true, title: "Grant wedding, spring" }],
    proposals: [{ id: "00000000-0000-4000-8000-0000000000b1", title: "A spring wedding", clientName: "Ailsa Grant", status: "sent", sentAt: "2027-02-02T10:00:00.000Z", madeFor: "2027-03-13", heldOn: [{ from: "2027-03-19", to: "2027-03-19" }, { from: "2027-03-20", to: "2027-03-20" }], takesFrom: { record: "deal", id: "00000000-0000-4000-8000-0000000000d1", day: "2027-03-13" } }],
    showing: [],
  },
  /** The same two. The Saloon alone is moved to the Saturday. */
  saloonOntoSaturday: null,
  /** ...and back. */
  saloonOffSaturday: {
    held: { from: "2027-03-12", to: "2027-03-12" },
    eventDays: [{ from: "2027-03-12", to: "2027-03-12" }, { from: "2027-03-13", to: "2027-03-13" }],
    enquiries: [{ id: "00000000-0000-4000-8000-0000000000e1", day: "2027-03-13", mayBring: true, name: "Ailsa Grant" }],
    deals: [{ id: "00000000-0000-4000-8000-0000000000d1", day: "2027-03-13", mayBring: true, title: "Grant wedding, spring" }],
    proposals: [{ id: "00000000-0000-4000-8000-0000000000b1", title: "A spring wedding", clientName: "Ailsa Grant", status: "sent", sentAt: "2027-02-02T10:00:00.000Z", madeFor: "2027-03-13", heldOn: [{ from: "2027-03-12", to: "2027-03-12" }, { from: "2027-03-13", to: "2027-03-13" }], takesFrom: { record: "deal", id: "00000000-0000-4000-8000-0000000000d1", day: "2027-03-13" } }],
    showing: [],
  },
  /** Held from Monday the 8th to Friday the 12th, the wedding on the Wednesday, moved a day on. */
  fiveDaysOn: {
    held: { from: "2027-03-09", to: "2027-03-13" },
    eventDays: [{ from: "2027-03-09", to: "2027-03-13" }],
    enquiries: [{ id: "00000000-0000-4000-8000-0000000000e1", day: "2027-03-10", mayBring: true, name: "Ailsa Grant" }],
    deals: [{ id: "00000000-0000-4000-8000-0000000000d1", day: "2027-03-10", mayBring: true, title: "Grant wedding, spring" }],
    proposals: [{ id: "00000000-0000-4000-8000-0000000000b1", title: "A spring wedding", clientName: "Ailsa Grant", status: "sent", sentAt: "2027-02-02T10:00:00.000Z", madeFor: "2027-03-10", heldOn: [{ from: "2027-03-09", to: "2027-03-13" }], takesFrom: { record: "deal", id: "00000000-0000-4000-8000-0000000000d1", day: "2027-03-10" } }],
    showing: [],
  },
  /** An interest on Saturday the 13th, moved to the Friday: no hall is held. */
  interest: {
    held: { from: "2027-03-12", to: "2027-03-12" },
    eventDays: [{ from: "2027-03-12", to: "2027-03-12" }],
    enquiries: [{ id: "00000000-0000-4000-8000-0000000000e1", day: "2027-03-13", mayBring: true, name: "Ailsa Grant" }],
    deals: [{ id: "00000000-0000-4000-8000-0000000000d1", day: "2027-03-13", mayBring: true, title: "Grant wedding, spring" }],
    proposals: [{ id: "00000000-0000-4000-8000-0000000000b1", title: "A spring wedding", clientName: "Ailsa Grant", status: "sent", sentAt: "2027-02-02T10:00:00.000Z", madeFor: "2027-03-13", heldOn: [], takesFrom: { record: "deal", id: "00000000-0000-4000-8000-0000000000d1", day: "2027-03-13" } }],
    showing: [],
  },
} satisfies Record<string, DayLeftBehind | null>;

/** The Hall on the Sunday, asked to bring the dates to a day of Friday or Sunday, when the Saloon had gone to the Saturday. */
export const HALL_REFUSED: BookingMovedAgain = { held: { from: "2027-03-14", to: "2027-03-14" }, eventDays: [{ from: "2027-03-13", to: "2027-03-13" }, { from: "2027-03-14", to: "2027-03-14" }] };
/** On the Thursday by then, asked to bring them to the Friday. */
export const FRIDAY_REFUSED: BookingMovedAgain = { held: { from: "2027-03-11", to: "2027-03-11" }, eventDays: [{ from: "2027-03-11", to: "2027-03-11" }] };
