import { afterEach, describe, expect, it } from "vitest";
import { useShareStore } from "../share-store.js";

afterEach(() => { useShareStore.getState().reset(); });

describe("share-store", () => {
  it("starts blank", () => {
    const s = useShareStore.getState();
    expect(s.eventTitle).toBe("");
    expect(s.clientMessage).toBe("");
    expect(s.lastShareUrl).toBeNull();
  });

  it("sets the editable title, message and last share URL", () => {
    useShareStore.getState().setEventTitle("Autumn Gala");
    useShareStore.getState().setClientMessage("Looking forward to hosting you.");
    useShareStore.getState().setLastShareUrl("https://example.com/proposal-share/abc", "p1");
    const s = useShareStore.getState();
    expect(s.eventTitle).toBe("Autumn Gala");
    expect(s.clientMessage).toBe("Looking forward to hosting you.");
    expect(s.lastShareUrl).toBe("https://example.com/proposal-share/abc");
    expect(s.lastShareProposalId).toBe("p1");
  });

  it("reset restores the blank state", () => {
    useShareStore.getState().setEventTitle("X");
    useShareStore.getState().setLastShareUrl("https://example.com/y");
    useShareStore.getState().reset();
    const s = useShareStore.getState();
    expect(s.eventTitle).toBe("");
    expect(s.lastShareUrl).toBeNull();
    expect(s.lastShareProposalId).toBeNull();
  });

  it("holds the link being made, then why it stopped, and drops both with the layout", () => {
    const press = { pressedAs: "Create client share link" };
    const stop = { words: "No link was made.", inProposals: true, proposalId: "p1" };
    useShareStore.getState().startMaking(press);
    expect(useShareStore.getState()).toMatchObject({ making: press, failure: null });
    useShareStore.getState().endMaking(press, stop);
    expect(useShareStore.getState()).toMatchObject({ making: null, failure: stop });
    // Another press begins with nothing said of the last one.
    useShareStore.getState().startMaking(press);
    expect(useShareStore.getState().failure).toBeNull();
    useShareStore.getState().endMaking(press, stop);
    useShareStore.getState().reset();
    expect(useShareStore.getState()).toMatchObject({ making: null, failure: null });
  });

  it("never ends a newer press with an older one's end", () => {
    const older = { pressedAs: "Create client share link" };
    const newer = { pressedAs: "Create client share link" };
    useShareStore.getState().startMaking(older);
    // Another layout was opened, then the first again, and the link asked for anew.
    useShareStore.getState().reset();
    useShareStore.getState().startMaking(newer);
    useShareStore.getState().endMaking(older, null);
    expect(useShareStore.getState().making).toBe(newer);
  });
});
