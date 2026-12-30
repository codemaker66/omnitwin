import { cleanup, render, waitFor } from "@testing-library/react";
import { useEffect, useLayoutEffect, useState, type ReactElement } from "react";
import { afterEach, describe, expect, it, onTestFinished } from "vitest";
import { turnsAsInABrowser } from "../react-turns.js";

afterEach(() => { cleanup(); });

const LOOK = "somebody looks at the page";
const REST = "React does what comes after the drawing";

/** What happens first once a page is drawn whose drawing takes longer than five milliseconds. */
async function afterASlowDrawing(): Promise<readonly string[]> {
  const order: string[] = [];
  let answer: () => void = () => undefined;
  function Page(): ReactElement {
    const [answered, setAnswered] = useState(false);
    answer = () => { setAnswered(true); };
    // The first moment at which anything but React can see the drawing.
    useLayoutEffect(() => { if (answered) queueMicrotask(() => { order.push(LOOK); }); }, [answered]);
    useEffect(() => { if (answered) order.push(REST); }, [answered]);
    if (answered) {
      const until = performance.now() + 8;
      while (performance.now() < until) { /* a slow machine */ }
    }
    return <p>{answered ? "Answered" : "Asking"}</p>;
  }
  render(<Page />);
  // As a server's answer comes: by itself, while the test waits.
  setTimeout(() => { answer(); }, 0);
  await waitFor(() => { expect(order).toHaveLength(2); });
  return order;
}

describe("React's turns in a page test", () => {
  it("end when the work is done, however slow the machine: nobody sees a page that is half way through", async () => {
    expect(await afterASlowDrawing()).toEqual([REST, LOOK]);
  });

  it("are a browser's five milliseconds where a test asks for that, so that it can look in between", async () => {
    onTestFinished(turnsAsInABrowser());
    expect(await afterASlowDrawing()).toEqual([LOOK, REST]);
  });
});
