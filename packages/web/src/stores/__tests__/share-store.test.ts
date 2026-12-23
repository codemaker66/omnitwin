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

  describe("a press whose layout was left and opened again", () => {
    const older = { pressedAs: "Create client share link" };
    const newer = { pressedAs: "Create client share link" };
    const olderStop = { words: "The first made no link.", inProposals: true, proposalId: "p1" };
    const newerStop = { words: "The second made no link.", inProposals: true, proposalId: "p2" };

    it("changes nothing by its end, a stop or a link, while a newer one is being made", () => {
      useShareStore.getState().startMaking(older);
      // Another layout was opened, then the first again, and the link asked for anew.
      useShareStore.getState().reset();
      useShareStore.getState().startMaking(newer);
      for (const end of [olderStop, null]) {
        useShareStore.getState().endMaking(older, end);
        expect(useShareStore.getState().making).toBe(newer);
        expect(useShareStore.getState().failure).toBeNull();
      }
    });

    it("has its stop said when no newer one is being made", () => {
      useShareStore.getState().startMaking(older);
      useShareStore.getState().reset();
      useShareStore.getState().endMaking(older, olderStop);
      expect(useShareStore.getState()).toMatchObject({ making: null, failure: olderStop });
    });

    it("leaves a newer one's stop said when its own link is made after it", () => {
      useShareStore.getState().startMaking(older);
      useShareStore.getState().reset();
      useShareStore.getState().startMaking(newer);
      useShareStore.getState().endMaking(newer, newerStop);
      useShareStore.getState().endMaking(older, null);
      expect(useShareStore.getState()).toMatchObject({ making: null, failure: newerStop });
    });
  });
});
