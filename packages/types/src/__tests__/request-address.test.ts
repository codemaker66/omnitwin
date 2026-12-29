import { describe, expect, it } from "vitest";
import { DAY_BOARD_PATH, FIRST_WAITING_REQUEST, dayBoardRequestPath, requestInAddress } from "../request-address.js";

const REQUEST = "00000000-0000-4000-8000-0000000000c1";

/** What the page reads back out of an address the server wrote. */
function asked(path: string): string | null {
  return requestInAddress(new URL(path, "https://venue.example.test").searchParams.get("request"));
}

describe("the Day Board's address, open on one request", () => {
  it("names the request, and is read back as it was written", () => {
    expect(dayBoardRequestPath(REQUEST)).toBe(`/hallkeeper/today?request=${REQUEST}`);
    expect(asked(dayBoardRequestPath(REQUEST))).toBe(REQUEST);
    expect(asked(dayBoardRequestPath(FIRST_WAITING_REQUEST))).toBe(FIRST_WAITING_REQUEST);
  });

  it("asks for no request in an old notice's address, nor in one that names something else", () => {
    expect(asked(DAY_BOARD_PATH)).toBeNull();
    expect(asked(`${DAY_BOARD_PATH}?register=wall`)).toBeNull();
    for (const value of ["", "chairs", `${REQUEST}/history`, "../../x"]) expect(requestInAddress(value)).toBeNull();
  });
});
