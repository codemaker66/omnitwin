import { describe, expect, it } from "vitest";
import { Together, type Changes } from "../../core/records/together.js";
import { atEveryWrite, Device, type Tab } from "../../model/records/device.js";

const PREFIX = "vv:bridge:1:a/";
const at = (tab: Tab): Together => new Together(tab, PREFIX, "bridge/journal");
const NAMES = ["studio/room", "studio/groups", "bridge/base", "studio/count", "studio/list"];
const BEFORE: Changes = new Map([["studio/room", "room 1"], ["studio/groups", "groups 1"], ["bridge/base", "base 1"], ["studio/list", "names"]]);
/** One goes, one is new, two are other texts, and one is not spoken of. */
const CHANGE: Changes = new Map([["studio/room", "room 2, and longer"], ["studio/groups", null], ["bridge/base", "base 2"], ["studio/count", "12"]]);
const AFTER = new Map([...BEFORE, ...CHANGE]);

function deviceWith(texts: Changes = BEFORE): Device {
  return new Device([...texts].flatMap(([name, text]) => (text === null ? [] : [[PREFIX + name, text] as const])));
}
/** Every text as somebody finds it who opens the plan next, on a device that works again. */
function found(device: Device): Changes {
  const works = device.copy();
  works.refuses = false;
  const texts = at(works.tab());
  return new Map(NAMES.map((name) => [name, texts.read(name)]));
}
const whole = (texts: Changes): Changes => new Map(NAMES.map((name) => [name, texts.get(name) ?? null]));

describe("several texts that change as one", () => {
  it("each is as it was given, one that is null is not there, and nothing but the texts themselves is left behind", () => {
    const device = deviceWith();
    expect(at(device.tab()).change(CHANGE)).toBe(true);
    expect([...device.kept].sort()).toEqual([...AFTER].flatMap(([name, text]) => (text === null ? [] : [[PREFIX + name, text]])).sort());
    expect(at(device.tab()).names()).toEqual(["bridge/base", "studio/count", "studio/list", "studio/room"]);
  });

  it("whatever happens at whichever write, whoever comes next finds all of the change or none of it", () => {
    const met = atEveryWrite(deviceWith(), (tab) => at(tab).change(CHANGE));
    expect(met.length).toBeGreaterThan(15);
    const became = new Set<string>();
    for (const { write, trouble, answer, device, threw } of met) {
      const name = `${trouble} at write ${String(write)}`;
      const now = found(device);
      const all = JSON.stringify([...now]) === JSON.stringify([...whole(AFTER)]);
      if (!all) expect(now, name).toEqual(whole(BEFORE));
      // Never said to be kept when it is not. The other way round only where the tab is gone or the device gives nothing back: then nobody can say.
      if (answer === true) expect(all, name).toBe(true);
      if (answer === false && !device.refuses) expect(all, name).toBe(false);
      expect(threw, name).toBeNull();
      became.add(`${trouble}: ${all ? "all" : "none"}`);
    }
    expect([...became].sort()).toEqual(["dies: all", "dies: none", "dropped: all", "dropped: none", "full from here: all", "full from here: none", "full: all", "full: none", "refused from here: all", "refused from here: none"]);
  });

  it("another tab that reads at any moment of it finds all or none too", () => {
    const device = deviceWith();
    const [writer, reader] = [device.tab(), device.tab()];
    const seen: string[] = [];
    const watched = new Proxy(writer, {
      get: (tab, name) => {
        const value: unknown = Reflect.get(tab, name, tab);
        if (typeof value !== "function") return value;
        return (...args: readonly unknown[]): unknown => {
          const answer: unknown = Reflect.apply(value, tab, args);
          if (name === "set" || name === "remove") seen.push(JSON.stringify(NAMES.map((one) => at(reader).read(one))) + at(reader).names().join());
          return answer;
        };
      },
    });
    expect(at(watched).change(CHANGE)).toBe(true);
    expect(seen.length).toBeGreaterThan(3);
    expect(new Set(seen).size).toBe(1);
  });

  it("a change that was not finished is finished by the next one, which loses nothing of it", () => {
    for (const { device, write, trouble } of atEveryWrite(deviceWith(), (tab) => at(tab).change(CHANGE))) {
      const name = `${trouble} at write ${String(write)}`;
      device.refuses = false;
      const before = found(device);
      const next = at(device.tab());
      expect(next.change(new Map([["studio/room", "room 3"]])), name).toBe(true);
      expect(found(device), name).toEqual(new Map([...before, ["studio/room", "room 3"]]));
      expect([...device.kept.keys()].filter((key) => key.includes("journal")), name).toEqual([]);
    }
  });

  it("a text that cannot stand yet keeps none of the others back: what is to go makes room for it, and the next change finishes them all", () => {
    const device = deviceWith(new Map([["studio/room", "small"], ["studio/setups", "x".repeat(400)]]));
    const longer = "y".repeat(300);
    // Room for what is written down first and for no longer room beside it.
    device.room = device.size() + 480;
    expect(at(device.tab()).change(new Map([["studio/room", longer], ["studio/setups", null]]))).toBe(true);
    expect([device.kept.get(`${PREFIX}studio/room`), device.kept.has(`${PREFIX}studio/setups`), at(device.tab()).read("studio/room")]).toEqual(["small", false, longer]);
    expect(at(device.tab()).change(new Map([["studio/count", "1"]]))).toBe(true);
    expect([...device.kept].sort()).toEqual([[`${PREFIX}studio/count`, "1"], [`${PREFIX}studio/room`, longer]]);
  });

  it("one text by itself is written once and read back, and a change that changes nothing writes nothing", () => {
    const tab = deviceWith().tab();
    expect([at(tab).change(new Map([["studio/room", "room 2"], ["bridge/base", "base 1"]])), tab.writes, at(tab).read("studio/room")]).toEqual([true, 1, "room 2"]);
    expect([at(tab).change(new Map([["studio/room", "room 2"]])), tab.writes]).toEqual([true, 1]);
    for (const { answer, device, trouble } of atEveryWrite(deviceWith(), (one) => at(one).change(new Map([["studio/room", "room 2, and longer"]])))) {
      expect([answer, found(device).get("studio/room")], trouble).toEqual([trouble === "dies" ? undefined : false, "room 1"]);
    }
  });

  it("a device with room for the texts and not for the change beside them keeps nothing of it, and says so", () => {
    const device = deviceWith();
    device.room = device.size() + 40;
    expect(at(device.tab()).change(CHANGE)).toBe(false);
    expect(found(device)).toEqual(whole(BEFORE));
  });

  it("a change written down by a later version, or cut short, is said to be unreadable: nothing is made of what stands beside it, and only a change that brings everything is taken", () => {
    for (const text of ["", "{", "null", "[]", "{\"v\":2,\"texts\":{}}", "{\"v\":1}", "{\"v\":1,\"texts\":{\"studio/room\":7}}"]) {
      const device = deviceWith();
      device.kept.set(`${PREFIX}bridge/journal`, text);
      const texts = at(device.tab());
      expect([texts.unreadable(), texts.change(CHANGE), device.kept.size, device.kept.get(`${PREFIX}bridge/journal`)], text).toEqual([text, false, 5, text]);
      expect([texts.change(CHANGE, true), texts.unreadable()], text).toEqual([true, null]);
      expect(found(device), text).toEqual(whole(AFTER));
    }
    expect(at(deviceWith().tab()).unreadable()).toBeNull();
  });

  it("no name a record can have is lost in what is written down", () => {
    const names = ["studio/market/__proto__", "studio/market/constructor", "studio/market/a b/\u{1F384}", "studio/1", "studio/0"];
    const device = new Device();
    const tab = device.tab().trouble("full", 2);
    const texts = at(tab);
    expect(texts.change(new Map(names.map((name) => [name, `text of ${name}`])))).toBe(true);
    // The first of them was not reached: it is read from what was written down.
    expect(device.kept.has(`${PREFIX}bridge/journal`)).toBe(true);
    expect([texts.names(), names.map((name) => texts.read(name))]).toEqual([[...names].sort(), names.map((name) => `text of ${name}`)]);
  });
});
