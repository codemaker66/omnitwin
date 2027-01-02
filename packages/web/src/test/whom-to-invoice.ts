import type { ClientBillTo, ProposalBillTo, SaveBillTo } from "@omnitwin/types";

// ---------------------------------------------------------------------------
// The calls of "whom to invoice" for a suite about something else on the same
// page: nobody has said, and nobody is asked, so neither page draws a section.
// ---------------------------------------------------------------------------

export const NOBODY_ASKED: ProposalBillTo = {
  name: null, address: null, reference: null, revision: 0, givenBy: null, updatedAt: null, acceptedName: null, asks: false, updatedBy: null, clearedAt: null, known: null, mayChange: true,
};
export const NOBODY_YET: ProposalBillTo = { ...NOBODY_ASKED, acceptedName: "Anna Example", asks: true };

/** In place of api/bill-to.js. */
export const NOT_ABOUT_IT = {
  getBillTo: (_id: string): Promise<ProposalBillTo> => Promise.resolve(NOBODY_ASKED),
  getShareBillTo: (_token: string): Promise<ClientBillTo> => Promise.resolve(NOBODY_ASKED),
  saveBillTo: (_id: string, _sent: SaveBillTo): Promise<ProposalBillTo> => Promise.reject(new Error("nothing is saved here")),
  saveShareBillTo: (_token: string, _sent: SaveBillTo): Promise<ClientBillTo> => Promise.reject(new Error("nothing is saved here")),
  billToFromRefusal: (): null => null,
  shareBillToFromRefusal: (): null => null,
};
