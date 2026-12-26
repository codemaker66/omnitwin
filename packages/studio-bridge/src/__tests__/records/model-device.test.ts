import { describe, expect, it } from "vitest";
import { atEveryWrite, Device, TabDied, TROUBLES } from "../../model/records/device.js";
import { DeviceError } from "../../ports/index.js";

const failure = (act: () => unknown): unknown => {
  try {
    act();
    return "nothing";
  } catch (error) {
    return error instanceof DeviceError ? error.failure : error instanceof TabDied ? "died" : error;
  }
};

describe("the made-up device", () => {
  it("has one lasting storage for all its tabs, and one of its own for each tab, which a reload keeps and a new tab does not have", () => {
    const device = new Device();
    const [one, two] = [device.tab(), device.tab()];
    one.set("local", "a/1", "x");
    one.set("tab", "a/1", "mine");
    expect([two.get("local", "a/1"), two.get("tab", "a/1"), two.keys("local", "a/"), two.keys("local", "b/")]).toEqual(["x", null, ["a/1"], []]);
    const again = one.reload();
    expect([again.get("tab", "a/1"), device.tab().get("tab", "a/1"), failure(() => one.get("local", "a/1"))]).toEqual(["mine", null, "died"]);
  });

  it("tells the other tabs what changed, in order, between two tasks: never the tab that wrote, and nothing of a write that changed nothing", () => {
    const device = new Device();
    const [one, two] = [device.tab(), device.tab()];
    const heard: (readonly [string, string | null])[] = [];
    one.onOtherTab((key) => heard.push(["one", key]));
    const stop = two.onOtherTab((key) => heard.push(["two", key]));
    one.set("local", "a", "x");
    one.set("local", "a", "x");
    one.set("local", "b", "y");
    one.set("tab", "c", "z");
    one.remove("local", "a");
    one.remove("local", "nothing there");
    expect(heard).toEqual([]);
    one.hear();
    two.hear();
    expect(heard).toEqual([["two", "a"], ["two", "b"], ["two", "a"]]);
    device.clear({ told: true });
    stop();
    one.hear();
    two.hear();
    expect(heard.slice(3)).toEqual([["one", null]]);
  });

  it("is full as a browser is: a write that needs room is refused and what stood there stays, and one that needs none is taken", () => {
    const device = new Device([["key", "12345"]]);
    device.room = 10;
    const tab = device.tab();
    expect([failure(() => { tab.set("local", "key", "12345678"); }), tab.get("local", "key"), failure(() => { tab.set("local", "k2", "1"); })]).toEqual(["full", "12345", "full"]);
    expect([failure(() => { tab.set("local", "key", "1234567"); }), failure(() => { tab.set("local", "key", "abcdefg"); }), failure(() => { tab.set("local", "key", ""); }), tab.get("local", "key")]).toEqual(["nothing", "nothing", "nothing", ""]);
    expect(failure(() => { tab.remove("local", "key"); })).toBe("nothing");
  });

  it("refuses the site at every call, the reading too, and in the larger store", async () => {
    const device = new Device([["key", "text"]]);
    device.refuses = true;
    const tab = device.tab();
    expect([() => tab.get("local", "key"), () => { tab.set("local", "key", "x"); }, () => { tab.remove("local", "key"); }, () => tab.keys("local", ""), () => tab.get("tab", "key")].map(failure)).toEqual(Array(5).fill("refused"));
    await expect(tab.large.get("key")).rejects.toMatchObject({ failure: "refused" });
  });

  it("keeps a version in its larger store, or refuses it, or takes it and does not keep it", async () => {
    const device = new Device();
    const { large } = device.tab();
    await large.put("one", "text");
    device.largeStore = "refuses";
    await expect(large.put("two", "text")).rejects.toMatchObject({ failure: "full" });
    device.largeStore = "drops";
    await large.put("three", "text");
    expect([await large.get("one"), await large.get("two"), await large.get("three"), await large.keys("")]).toEqual(["text", null, null, ["one"]]);
    await large.remove("one");
    expect(await large.keys("")).toEqual([]);
  });

  it("loses all of it, or what begins like this, and a page that did not do it is not told", () => {
    const device = new Device([["a/1", "x"], ["a/2", "y"], ["b/1", "z"]], [["a/1", "version"]]);
    const tab = device.tab();
    device.clear({ prefix: "a/" });
    expect([[...device.kept.keys()], [...device.large.keys()], tab.waiting]).toEqual([["b/1"], ["a/1"], []]);
    device.clear();
    expect([device.kept.size, device.large.size]).toEqual([0, 0]);
  });

  it("a tab that dies between two writes leaves the first, makes neither the second nor any later one, whatever its code catches, and hears nothing", () => {
    const device = new Device();
    const tab = device.tab().trouble("dies", 2);
    let heard = 0;
    tab.onOtherTab(() => { heard += 1; });
    const write = (key: string): unknown => failure(() => { tab.set("local", key, "x"); });
    expect([write("one"), write("two"), write("three")]).toEqual(["nothing", "died", "died"]);
    device.tab().set("local", "four", "x");
    tab.hear();
    expect([[...device.kept.keys()], heard]).toEqual([["one", "four"], 0]);
  });

  it("a copy of it is another device: neither changes with the other", () => {
    const device = new Device([["a", "x"]]);
    const copy = device.copy();
    copy.tab().set("local", "a", "y");
    expect([device.kept.get("a"), copy.kept.get("a")]).toEqual(["x", "y"]);
  });

  it("an act is met by every trouble at every write it makes, each on a device of its own", () => {
    const before = new Device([["one", "old"], ["two", "old"]]);
    const met = atEveryWrite(before, (tab) => {
      for (const key of ["one", "two"]) tab.set("local", key, "newer");
      return tab.get("local", "two");
    });
    const short = met.map(({ write, trouble, answer, threw, device }) => `${String(write)} ${trouble}: ${threw instanceof DeviceError ? threw.failure : threw instanceof TabDied ? "died" : String(answer)}, ${[...device.kept.values()].join(" ")}`);
    expect(short).toEqual([
      "1 full: full, old old", "1 full from here: full, old old", "1 refused from here: refused, old old", "1 dropped: newer, old newer", "1 dies: died, old old",
      "2 full: full, newer old", "2 full from here: full, newer old", "2 refused from here: refused, newer old", "2 dropped: old, newer old", "2 dies: died, newer old",
    ]);
    expect([met.length, TROUBLES.length * 2, [...before.kept.values()]]).toEqual([10, 10, ["old", "old"]]);
  });
});
