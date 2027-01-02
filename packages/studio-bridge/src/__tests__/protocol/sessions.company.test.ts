import { describe, expect, it } from "vitest";
import { annasPlan, PLAN } from "../../model/protocol/made-up.js";
import { Session, type Tab } from "../../model/protocol/session.js";
import { numbersFrom } from "../../model/protocol/walk.js";
import { allIsWell } from "./at-the-page.js";

// Made-up hours at a venue: its people open one plan, put it away, close it, lose their connection and their sign-in, and
// the platform is released under them. Once all that has stopped, every page shows exactly who else has the plan open.
const FIRST = Number(process.env["BRIDGE_SESSIONS_FROM"] ?? 1);
const COUNT = Number(process.env["BRIDGE_SESSIONS"] ?? 300);

const NAMES: Readonly<Record<string, string>> = { anna: "Anna Lee", ben: "Ben Fox", cora: "Cora Lund", dora: "Dora Mills", hal: "Hal Gray" };
const STAFF = ["ben", "cora", "dora", "hal"];
const PEOPLE = [...STAFF, "anna"];

/** One page, and who sits at it. */
interface Seat { readonly tab: Tab; readonly person: string; readonly device: number }

async function hours(seed: number): Promise<{ readonly wrong: readonly string[]; readonly story: readonly string[]; readonly most: number }> {
  const chance = numbersFrom(seed), pick = <T>(of: readonly T[]): T | undefined => of[Math.floor(chance() * of.length)];
  const session = new Session(annasPlan({}, { staff: STAFF, held: ["hal"], names: NAMES })), seats: Seat[] = [], story: string[] = [], wrong: string[] = [];
  const isSignedIn = (device: number): boolean => session.signIns.get(device)?.kind === "signed-in";
  /** At any moment: nobody is their own company, nobody stands there twice, and nobody is named who does not work there. */
  const listens = ({ tab, person }: Seat): void => {
    tab.plan?.company.subscribe(({ people }) => {
      const names = people.map(({ name }) => name);
      if (names.includes(NAMES[person] ?? "") || new Set(names).size !== names.length || names.includes("Anna Lee") || (person === "anna" && names.length > 0)) wrong.push(`${tab.name} of ${person} showed ${names.join(", ")}`);
    });
  };
  const opens = async (): Promise<void> => {
    const person = pick(PEOPLE) ?? "ben", device = PEOPLE.indexOf(person);
    if (!isSignedIn(device) && session.signIns.has(device)) return;
    const seat = { tab: await session.open(PLAN, { device, person }), person, device };
    seats.push(seat);
    listens(seat);
  };
  await opens();
  for (let turn = 0; turn < 40; turn += 1) {
    const what = chance(), seat = pick(seats), { tab } = seat ?? {};
    if (what < 0.14 && seats.length < 9) {
      await opens();
      story.push(`${seats.at(-1)?.tab.name ?? ""} of ${seats.at(-1)?.person ?? ""} is open`);
    } else if (seat === undefined || tab === undefined) continue;
    else if (what < 0.2) {
      tab.close();
      seats.splice(seats.indexOf(seat), 1);
      story.push(`${tab.name} is closed`);
    } else if (what < 0.28) {
      await tab.reopen();
      listens(seat);
      story.push(`${tab.name} is loaded again`);
    } else if (what < 0.42) {
      const as = tab.visible ? "hidden" : "visible";
      if (!tab.asleep) await tab.page(as);
      story.push(`${tab.name} is ${as}`);
    } else if (what < 0.52) {
      const as = tab.online ? "offline" : "online";
      if (!tab.asleep) for (const other of session.tabs) if (other.device === seat.device && !other.asleep) await other.page(as);
      story.push(`device ${String(seat.device)} is ${as}`);
    } else if (what < 0.6) {
      if (tab.asleep) await tab.wakes(chance() < 0.5 ? "restored" : "visible", chance() < 0.5);
      else if (!session.tabs.some((other) => other.device === seat.device && !other.online)) tab.sleeps("kept");
      story.push(`${tab.name} ${tab.asleep ? "sleeps" : "is awake"}`);
    } else if (what < 0.66) {
      session.live.cut(`${tab.name}, opened ${String(tab.life)} times,`);
      story.push(`the line of ${tab.name} is dead`);
    } else if (what < 0.72) {
      session.live.restarts(chance() < 0.3);
      story.push(`the platform is released, and is ${session.live.isDown ? "down" : "up"}`);
    } else if (what < 0.75) {
      session.live.isSilent = !session.live.isSilent;
      story.push(`whoever comes in is told ${session.live.isSilent ? "nothing" : "who is here"}`);
    } else if (what < 0.79) {
      const isIn = isSignedIn(seat.device);
      await session.signIn(seat.device, isIn ? { kind: "signed-out" } : { kind: "signed-in", personId: seat.person });
      story.push(`${seat.person} signs ${isIn ? "out" : "in"}`);
      if (!isIn) for (const other of seats.filter(({ device }) => device === seat.device)) {
        await other.tab.reopen();
        listens(other);
      }
    } else if (what < 0.81 && seat.person !== "anna") {
      const { staff } = session.server, isStaff = staff.includes(seat.person);
      session.server = { ...session.server, staff: isStaff ? staff.filter((one) => one !== seat.person) : [...staff, seat.person] };
      story.push(`${seat.person} ${isStaff ? "has left the venue" : "works there again"}`);
      if (!isStaff) for (const other of seats.filter(({ person }) => person === seat.person)) {
        await other.tab.reopen();
        listens(other);
      }
    }
    await session.settle();
    const ms = Math.round(chance() ** 3 * 240_000);
    story.push(`  ${String(ms)} ms`);
    await session.pass(ms);
  }
  session.live.isDown = false;
  session.live.isSilent = false;
  // Most of them come back to it, so that the end has company.
  for (const { tab, person } of seats) if (chance() < 0.7) {
    if (tab.asleep) await tab.wakes("visible");
    if (!tab.visible) await tab.page("visible");
    // A device has a connection or has none, whichever of its pages is looked at.
    for (const other of session.tabs) if (other.device === tab.device && !other.online && !other.asleep) await other.page("online");
    story.push(`${tab.name} of ${person} is looked at again`);
  }
  await session.pass(800_000);
  const asked = session.live.asked.length;
  await session.pass(300_000);
  if (session.live.asked.length - asked > seats.length) wrong.push(`${String(session.live.asked.length - asked)} lines were asked for in five quiet minutes`);
  const isHere = ({ tab, person, device }: Seat): boolean => tab.plan !== null && !tab.asleep && tab.visible && tab.online && isSignedIn(device) && session.server.staff.includes(person);
  const here = new Set(seats.filter(isHere).map(({ person }) => NAMES[person] ?? ""));
  for (const seat of seats) if (seat.tab.plan !== null && !seat.tab.asleep) {
    const shown = seat.tab.plan.company.get().people.map(({ name }) => name).sort().join(", ");
    const meant = isHere(seat) ? [...here].filter((name) => name !== NAMES[seat.person]).sort().join(", ") : "";
    if (shown !== meant) wrong.push(`${seat.tab.name} of ${seat.person} shows "${shown}" and not "${meant}"`);
  }
  if (session.live.asked.some(({ from }) => seats.some(({ tab, person }) => person === "anna" && from.startsWith(`${tab.name},`)))) wrong.push("a line was asked for in a customer's name");
  allIsWell(session);
  return { wrong, story, most: here.size };
}

describe("made-up hours with one plan open at a venue", () => {
  it("end with every page showing who else has it open, and nobody else", async () => {
    const wrong: string[] = [], together = [0, 0, 0, 0, 0];
    let played = 0;
    for (let seed = FIRST; seed < FIRST + COUNT && wrong.length < 3; seed += 1) {
      const end = await hours(seed);
      played += 1;
      together[end.most] = (together[end.most] ?? 0) + 1;
      if (end.wrong.length > 0) wrong.push(`session ${String(seed)}: ${end.wrong.join("; ")}\n  ${end.story.join("\n  ")}`);
    }
    process.stdout.write(`${String(played)} of ${String(COUNT)} sessions from number ${String(FIRST)}, ${String(wrong.length)} of them wrong; at their ends 0 to 4 people were there ${together.join(", ")} times\n`);
    expect(wrong.join("\n\n")).toBe("");
    expect(together.slice(2).every((count) => count > 0)).toBe(true);
  }, 2_400_000);
});
