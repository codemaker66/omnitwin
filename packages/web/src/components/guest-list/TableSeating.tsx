import { useContext, useEffect, useState, type ReactElement, type ReactNode } from "react";
import { kitRequested, KIT_PARAM } from "../../lib/guest-list/kit-switch.js";
import { GUESTS_MAX, SEATS_MAX, TABLES_MAX } from "../../lib/guest-list/model.js";
import { addGuests } from "../../lib/guest-list/seating.js";
import { guestListStore } from "../../lib/guest-list/store.js";
import { usePrivatePageHead } from "../../lib/guest-list/use-private-page-head.js";
import { useGuestListStore } from "../../stores/guest-list-store.js";
import { ActivityStatus } from "../shared/Activity.js";
import { GuestPaste } from "./GuestPaste.js";
import { PartyChart } from "./PartyChart.js";
import { PartyDesk } from "./PartyDesk.js";
import { TableSpread, type RoomPortrait } from "./TableSpread.js";
import { DeviceListContext, useDeviceList } from "./use-device-list.js";
import { counted, NOT_KEPT, NOT_OPENED, noticeWords } from "./words.js";
import "../../pages/GuestListPage.css";

interface SeatingProps extends Omit<RoomPortrait, "current" | "choose"> {
  planId: string | null;
  initial: number;
}

// Only the table number can pass back to the drawing. The list, guest names,
// draft order, proposed seats and undo stack stay inside the guest kit.
export function TableSeating({ initial, planId, ...props }: SeatingProps): ReactElement {
  const [current, choose] = useState(initial);
  const room = { ...props, current, choose };
  const injected = useContext(DeviceListContext);
  const [access, setAccess] = useState(() => {
    const search = window.location.search;
    if (kitRequested(search)) return "allowed";
    if (new URLSearchParams(search).get(KIT_PARAM) === "off") return "off";
    return injected ? "allowed" : "ask";
  });
  const [title] = useState(document.title);
  useEffect(() => () => { document.title = title; }, [title]);
  usePrivatePageHead("Table seating");
  if (planId === null) return <Unassigned room={room}>Open a saved plan without pending live changes to seat guests.</Unassigned>;
  if (access === "off") return <Unassigned room={room}>The guest list is turned off for this plan.</Unassigned>;
  if (access === "ask") return <Unassigned room={room}>
    <p>Only open this list if it’s private to view. Guest names stay in this browser.</p>
    <button type="button" className="ts-primary" onClick={() => { setAccess("allowed"); }}>Show guest list</button>
  </Unassigned>;
  return <DeviceSeating key={planId} planId={planId} room={room} />;
}

function Unassigned({ room, children, notices }: {
  room: RoomPortrait; children: ReactNode; notices?: ReactNode;
}): ReactElement {
  const row = room.snapshot.find(t => t.number === room.current);
  const table = { id: "", name: "", seats: 0, number: room.current, ...row };
  return <TableSpread room={room} notices={notices}
    chart={<PartyChart detailed table={table} selected={[]} seats={[]} occupants={[]} starts={[]} setStart={() => undefined} />}>
    <h2>Seat together</h2>
    <div className="ts-info">{children}</div>
    <button className="ts-link" type="button" onClick={room.onClose}>Cancel</button>
  </TableSpread>;
}

function DeviceSeating({ planId, room }: { planId: string; room: RoomPortrait }): ReactElement {
  const store = useContext(DeviceListContext) ?? guestListStore();
  const ready = useDeviceList(planId, store);
  const state = useGuestListStore();
  const { list, phase, kept, unread, notice, takeUps, canUndo, planId: opened } = state;
  const [paste, setPaste] = useState<number | null>(null);
  // Undo only seating operations made here. Imports and unrelated history
  // from the full list must never appear as a seating change.
  const [seated] = useState(() => new WeakMap<object, number>());
  const rows = room.snapshot.filter(t => t.seats > 0);
  const active = rows.find(t => t.number === room.current);
  const snapshotValid = room.snapshot.length <= TABLES_MAX && rows.every(t => t.seats <= SEATS_MAX);
  if (!ready || opened !== planId || phase === "opening") {
    return <Unassigned room={room}><ActivityStatus>Opening guest list…</ActivityStatus></Unassigned>;
  }
  if (!list || unread || phase === "unreadable") {
    return <Unassigned room={room}>{NOT_OPENED}</Unassigned>;
  }
  const notices = (!kept || notice !== null) && <div className="ts-alert" role="status">
    {!kept && <span>{NOT_KEPT}</span>}
    {notice && <span>{noticeWords(notice)} <button type="button" onClick={() => { state.dismissNotice(); }}>Dismiss</button></span>}
  </div>;
  const shared = { room, notices };
  const matching = list.tables.length === rows.length && rows.every(row =>
    list.tables.some(t => t.number === row.number && t.seats === row.seats));
  const table = list.tables.find(t => t.number === room.current);
  if (!active) return <Unassigned {...shared}>This table has no grouped chairs. Choose another table on the map.</Unassigned>;
  if (!snapshotValid) return <Unassigned {...shared}>Seating supports up to {TABLES_MAX} tables and {SEATS_MAX} chairs per table.</Unassigned>;
  if (!matching && list.tables.length > 0) return <Unassigned {...shared}>
    The guest list and plan have different tables or seat counts. Open Seat a party from the plan to review the differences.
  </Unassigned>;
  if (table && paste === takeUps) {
    return <div className="ts-paste">
      <h1>Add guests</h1>
      <p>Paste one guest per line. Add a party column to seat a group together.</p>
      <p>Names stay in this browser. Anyone using it with the plan address can see them.</p>
      {notices}
      <GuestPaste roomLeft={GUESTS_MAX - list.guests.length} onClose={() => { setPaste(null); }}
        onAdd={guests => {
          const ids = guests.map(() => crypto.randomUUID());
          state.apply(current => current === list ? addGuests(current, guests, ids) : current);
          setPaste(null);
        }} />
    </div>;
  }
  if (!table) return <Unassigned {...shared}>
    <p>Start the guest list with {counted(rows.length, "table", "tables")} from this room. Only tables with chairs are included.</p>
    <button className="ts-primary" type="button" onClick={() => {
      const tables = rows.map(({ number, seats }) => ({ id: crypto.randomUUID(), name: "", number, seats }));
      state.apply(current => current === list && !current.tables.length ? { ...current, tables, changedSincePrint: true } : current);
    }}>Use {counted(rows.length, "table", "tables")}</button>
  </Unassigned>;
  if (!list.guests.length) return <Unassigned {...shared}>
    <p>Choose the guests you’d like to sit together.</p>
    <button className="ts-primary" type="button" onClick={() => { setPaste(takeUps); }}>Add guests</button>
  </Unassigned>;
  return <PartyDesk key={takeUps} list={list} title={list.title} initialTable={table} snapshot={rows}
    portrait={room} missingTable={null} onAdd={() => { setPaste(takeUps); }} onClose={room.onClose}
    canUndo={canUndo && seated.get(list.guests) === takeUps} onUndo={() => { state.undo(); }} notices={notices}
    onApply={next => {
      state.apply(current => current === list ? next : current);
      if (useGuestListStore.getState().list?.guests !== next.guests) return false;
      seated.set(next.guests, takeUps);
      return true;
    }} />;
}
