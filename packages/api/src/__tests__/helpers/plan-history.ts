import { randomUUID } from "node:crypto";
import { planDocumentDigest } from "@omnitwin/types";
import type { PlanSaveAnswer, PlanSentDocumentV1, RevisionConflictDetails } from "@omnitwin/types/plan-save";
import type { Pool } from "pg";
import type { OpenedPlan, PlanState, SentSave, HistoryAsker, PlanHistory } from "./plan-history-check.js";
import { PLAN_CHAIR, type PlanAsker, type PlantedPlan } from "./plan-readers.js";
import { composeSave, copyOf, withPieces, type Answered, type ComposedSave, type DeviceCopy, type SavingBench } from "./plan-saving.js";

// ---------------------------------------------------------------------------
// Many devices that save the same plans at once, and what the database itself
// wrote down of it (tests only). helpers/plan-history-check.ts judges the two.
//
// Everything a device or a task decides comes from one seed, so that the same
// seed asks for the same work again. In what order the server meets it is the
// machine's own, and different each time: that is what a history is for.
// ---------------------------------------------------------------------------

export type Chance = () => number;

/** Numbers from 0 up to 1 that one seed always gives in the same order (mulberry32). */
export function chanceFrom(seed: number): Chance {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let mixed = Math.imul(state ^ (state >>> 15), state | 1);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4_294_967_296;
  };
}
const oneOf = <T>(chance: Chance, list: readonly T[]): T | undefined => list[Math.floor(chance() * list.length)];
const pause = (ms: number): Promise<void> => new Promise((resolve) => { setTimeout(resolve, ms); });

// --- What the database writes down -----------------------------------------

export interface CommitLog {
  /** The plan as it stands now, before anything of the history has touched it. */
  readonly begin: (planId: string) => Promise<void>;
  /** Every state a transaction has left these plans in, in the order in which they were left. */
  readonly states: () => Promise<readonly PlanState[]>;
  readonly close: () => Promise<void>;
}

/**
 * Has the database write down each plan whole at the end of every transaction that changed its row. The trigger fires
 * as the transaction commits, when everything is written and while it still holds the plan's row, so what is written
 * down for one plan is in the order of its commits, and of a transaction that was undone there is nothing.
 */
export async function commitLog(pool: Pool): Promise<CommitLog> {
  const log = `test_only_history_${randomUUID().replaceAll("-", "")}`;
  await pool.query(`CREATE SCHEMA ${log}`);
  await pool.query(`CREATE TABLE ${log}.states (seq bigserial PRIMARY KEY, txid xid8 NOT NULL, plan_id uuid NOT NULL, held jsonb NOT NULL, UNIQUE (txid, plan_id))`);
  await pool.query(`CREATE FUNCTION ${log}.held(the_plan uuid) RETURNS jsonb LANGUAGE sql AS $$ SELECT jsonb_build_object(
    'plan', (SELECT to_jsonb(c) - 'thumbnail_url' - 'metadata' FROM public.configurations c WHERE c.id = the_plan),
    'document', (SELECT d.document FROM public.plan_documents d WHERE d.configuration_id = the_plan),
    'contentDigest', (SELECT d.content_digest FROM public.plan_documents d WHERE d.configuration_id = the_plan),
    'rows', coalesce((SELECT jsonb_agg(jsonb_build_object('id', p.id, 'assetDefinitionId', p.asset_definition_id,
      'positionX', p.position_x::text, 'positionY', p.position_y::text, 'positionZ', p.position_z::text,
      'rotationX', p.rotation_x::text, 'rotationY', p.rotation_y::text, 'rotationZ', p.rotation_z::text,
      'scale', p.scale::text, 'sortOrder', p.sort_order, 'metadata', p.metadata) ORDER BY p.sort_order, p.id) FROM public.placed_objects p WHERE p.configuration_id = the_plan), '[]'),
    'saves', coalesce((SELECT jsonb_agg(jsonb_build_object('saveId', s.save_id, 'revision', s.revision, 'notesInId', s.notes_in_id) ORDER BY s.revision) FROM public.plan_document_saves s WHERE s.configuration_id = the_plan), '[]'),
    'entries', coalesce((SELECT jsonb_agg(jsonb_build_object('revision', h.revision, 'source', h.source) ORDER BY h.revision) FROM public.configuration_layout_revisions h WHERE h.configuration_id = the_plan), '[]')) $$`);
  await pool.query(`CREATE FUNCTION ${log}.write_down() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
    INSERT INTO ${log}.states (txid, plan_id, held) VALUES (pg_current_xact_id(), OLD.id, ${log}.held(OLD.id)) ON CONFLICT (txid, plan_id) DO NOTHING;
    RETURN NULL; END $$`);
  await pool.query(`CREATE CONSTRAINT TRIGGER ${log} AFTER UPDATE OR DELETE ON public.configurations DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION ${log}.write_down()`);
  return {
    begin: async (planId) => { await pool.query(`INSERT INTO ${log}.states (txid, plan_id, held) VALUES (pg_current_xact_id(), $1, ${log}.held($1))`, [planId]); },
    states: async () => {
      const { rows } = await pool.query<{ seq: string; plan_id: string; held: Omit<PlanState, "seq" | "planId"> }>(`SELECT seq, plan_id, held FROM ${log}.states ORDER BY seq`);
      return rows.map(({ seq, plan_id: planId, held }) => ({ ...held, seq: Number(seq), planId }));
    },
    close: async () => { await pool.query(`DROP SCHEMA ${log} CASCADE`); },
  };
}

// --- The devices -------------------------------------------------------------

export interface HistoryDevice {
  readonly name: string;
  readonly plan: PlantedPlan;
  readonly asker: PlanAsker;
}

/** Something that is not a save and happens to a plan once this many answers about it have come. */
export interface HistoryAct {
  readonly name: string;
  readonly plan: PlantedPlan;
  readonly afterAnswers: number;
  /** What came of it; null when it has to be tried again, as whoever does it would. */
  readonly run: () => Promise<string | null>;
}

export interface RunOptions {
  readonly seed: number;
  readonly devices: readonly HistoryDevice[];
  readonly acts: readonly HistoryAct[];
  /** How many saves each device makes. */
  readonly turns: number;
  /** The most connections of the API that are ended while they are at work. */
  readonly ends: number;
  /** What the API's own connections are called in the database. */
  readonly api: string;
  /** Nothing new is begun after this long, and the run then says how far it came. */
  readonly limitMs: number;
}

export interface RunOutcome {
  readonly asked: PlanHistory["asked"];
  readonly ended: number;
  /** What each act came to, by its name. */
  readonly acts: Readonly<Record<string, string>>;
  /** What was not done in the time there is, in words; empty when everything was. */
  readonly unfinished: readonly string[];
}

const TRIES = 60;
const dataOf = (answer: Answered): PlanSaveAnswer["data"] => answer.json<PlanSaveAnswer>().data;

/** Lets every device save, every act happen and connections break, all beside each other, and tells what was asked and answered. */
export async function runHistory(bench: SavingBench, options: RunOptions): Promise<RunOutcome> {
  const asked: (SentSave | OpenedPlan)[] = [];
  const unfinished: string[] = [];
  const answers = new Map<string, number>();
  /** The order of everything that happens in this process: no clock. */
  let moment = 0;
  let requests = 0;
  const until = performance.now() + options.limitMs;
  const inTime = (): boolean => performance.now() < until;

  let out = 0;
  let minute: Promise<void> | null = null;
  /**
   * One request of a device. The minute of every limiter is over before anybody's allowance in it can be, and the clock
   * is moved on only while no device waits for an answer: a request has so long to wait for a connection, by that clock.
   */
  async function counted<T>(request: () => Promise<T>): Promise<T> {
    while (minute !== null) await minute;
    requests += 1;
    if (requests % 60 === 0) {
      minute = (async () => {
        while (out > 0) await pause(1);
        bench.nextMinute();
        minute = null;
      })();
      await minute;
    }
    out += 1;
    try {
      return await request();
    } finally {
      out -= 1;
    }
  }

  async function device(one: HistoryDevice, index: number): Promise<void> {
    const chance = chanceFrom(options.seed * 1_000 + index);
    const { plan, asker, name } = one;
    const { user } = asker;
    const account = user === undefined ? null : bench.them.readers[user];
    const who: HistoryAsker = { user: account === null ? null : { id: account.id, role: account.role, venueId: account.venueId }, secret: asker.secret === "its own" };
    const headers = bench.them.headersFor(asker, plan);
    const remoteAddress = `10.77.${String(Math.floor(index / 200))}.${String(1 + index % 200)}`;
    const answered = (): void => { answers.set(plan.id, (answers.get(plan.id) ?? 0) + 1); };

    async function send(save: ComposedSave): Promise<SentSave> {
      const { sentAt, answer } = await counted(async () => ({
        sentAt: moment += 1,
        answer: await bench.server.inject({
          method: "PUT", url: `/plans/${plan.id}/document`, remoteAddress,
          headers: { "content-type": "application/json", "idempotency-key": save.saveId, ...headers }, payload: JSON.stringify(save.body),
        }),
      }));
      const refusal = answer.statusCode === 200 ? {} : answer.json<{ code?: string; details?: unknown }>();
      const record: SentSave = {
        kind: "save", device: name, asker: who, planId: plan.id, sentAt, answeredAt: moment += 1, saveId: save.saveId, body: save.body,
        status: answer.statusCode, code: refusal.code ?? null, details: refusal.details ?? null, saved: answer.statusCode === 200 ? dataOf(answer) : null,
      };
      asked.push(record);
      answered();
      return record;
    }

    /** The plan as it now is for this device; null when it is not there for it. */
    async function open(): Promise<DeviceCopy | null> {
      for (let tries = 0; tries < TRIES; tries += 1) {
        const { sentAt, answer } = await counted(async () => ({
          sentAt: moment += 1, answer: await bench.server.inject({ method: "GET", url: `/plans/${plan.id}`, headers, remoteAddress }),
        }));
        const answeredAt = moment += 1;
        answered();
        if (answer.statusCode === 403 || answer.statusCode === 404) return null;
        if (answer.statusCode === 200) {
          const envelope = answer.json<{ data: Parameters<typeof copyOf>[0] }>().data;
          asked.push({
            kind: "open", device: name, asker: who, planId: plan.id, sentAt, answeredAt, revision: envelope.plan.revision, removals: envelope.plan.removals,
            digest: envelope.digest, notesShown: !envelope.access.withheld.includes("notes"),
          });
          return copyOf(envelope);
        }
        await pause(5 + chance() * 20);
      }
      unfinished.push(`${name} could not open its plan in ${String(TRIES)} tries`);
      return null;
    }

    /** The same request again until the server says what became of it. */
    async function settled(save: ComposedSave, first?: SentSave): Promise<SentSave | null> {
      let answer = first ?? await send(save);
      for (let tries = 1; answer.status >= 500 || answer.code === "RETRY"; tries += 1) {
        if (tries === TRIES) {
          unfinished.push(`${name} got no answer to one save in ${String(TRIES)} tries`);
          return null;
        }
        await pause(5 + chance() * 20);
        answer = await send(save);
      }
      return answer;
    }

    let words = 0;
    const mine = new Set<string>();
    /** The plan with one thing changed, as a person changes it. */
    function changed(document: PlanSentDocumentV1, notesShown: boolean): PlanSentDocumentV1 {
      words += 1;
      const place = (): number => Math.round((chance() * 6 - 3) * 1_000) / 1_000;
      const { pieces } = document.room;
      const piece = oneOf(chance, pieces);
      const what = chance();
      if (piece === undefined || (what < 0.25 && pieces.length < 40)) {
        const id = randomUUID();
        mine.add(id);
        return withPieces(document, (all) => [...all, { id, assetDefinitionId: PLAN_CHAIR, positionX: place(), positionY: 0, positionZ: place(), rotationX: 0, rotationY: 0, rotationZ: 0, scale: 1 }]);
      }
      if (what < 0.35) {
        const own = pieces.find(({ id, notes }) => mine.has(id) && notes === undefined);
        if (own !== undefined) return withPieces(document, (all) => all.filter(({ id }) => id !== own.id));
      }
      const change = what < 0.5 ? { label: `${name} ${String(words)}` } : what < 0.62 && notesShown ? { notes: `A note by ${name}, ${String(words)}` } : { positionX: place(), positionZ: place() };
      return withPieces(document, (all) => all.map((each) => (each.id === piece.id ? { ...each, ...change } : each)));
    }

    let copy = await open();
    for (let turn = 1; turn <= options.turns; turn += 1) {
      if (copy === null) return;
      if (!inTime()) {
        unfinished.push(`${name} had made ${String(turn - 1)} of its ${String(options.turns)} saves`);
        return;
      }
      await pause(chance() * 25);
      const from: DeviceCopy = copy;
      const notesShown = !from.withheld.includes("notes");
      let work = changed(from.document, notesShown);
      let save = composeSave(from, work);
      let answer: SentSave | null;

      const manner = chance();
      if (manner < 0.12) {
        // The same request twice at once, as when a page that was given up sends its own beside the next one's.
        const [first, second] = await Promise.all([send(save), send(save)]);
        answer = first.status === 200 ? first : await settled(save, second);
      } else if (manner < 0.27) {
        // The answer is lost on its way, and the same request goes again.
        await send(save);
        answer = await settled(save);
      } else if (manner < 0.42) {
        // The answer is lost, or still on its way, and the work has gone on: what is sent next names the save nobody knows of.
        const unanswered = send(save);
        if (chance() < 0.5) await unanswered;
        else await pause(chance() * 15);
        const before = save;
        work = changed(work, notesShown);
        save = composeSave(from, work, { previousSaveIds: [before.saveId] });
        answer = await settled(save);
        await unanswered;
        const landed = answer?.code === "REVISION_CONFLICT" ? (answer.details as RevisionConflictDetails).previousSaveLanded : null;
        if (landed?.state === "landed" && landed.saveId === before.saveId) {
          // It had been stored: the work goes on top of it, as the bridge does it.
          const stored: DeviceCopy = { ...from, revision: landed.revision, digest: before.body.digest, document: before.body.document };
          save = composeSave(stored, work);
          answer = await settled(save);
        }
      } else if (manner < 0.46) {
        // A copy that is not this version, though it says so, as after a browser was put back from a copy: never to be stored.
        const other = planDocumentDigest(withPieces(from.document, (pieces) => pieces.slice(1)));
        await settled(composeSave({ ...from, digest: other }, work));
        answer = null;
      } else {
        answer = await settled(save);
      }

      if (answer?.saved !== null && answer?.saved !== undefined && answer.saved.currentRevision === answer.saved.revision) {
        copy = { ...from, revision: answer.saved.revision, digest: save.body.digest, document: work };
        // Now and then a device opens the plan again, though nothing told it to.
        if (chance() < 0.15) copy = await open();
        continue;
      }
      // Refused, or stored and already changed by somebody else: the plan as it is now, and on from there.
      if (answer?.code === "CONFIG_LOCKED") await pause(chance() * 40);
      copy = await open();
    }
  }

  const done: Record<string, string> = {};
  let devicesDone = false;
  async function act(one: HistoryAct): Promise<void> {
    while (!devicesDone && inTime() && (answers.get(one.plan.id) ?? 0) < one.afterAnswers) await pause(2);
    for (let tries = 0; tries < TRIES; tries += 1) {
      const came = await one.run();
      if (came !== null) {
        done[one.name] = came;
        return;
      }
      await pause(15);
    }
    unfinished.push(`"${one.name}" did not go through in ${String(TRIES)} tries`);
  }
  /** What happens to one plan happens in its order, each once the one before it is over. */
  async function actsOf(planId: string): Promise<void> {
    for (const one of options.acts.filter(({ plan }) => plan.id === planId)) await act(one);
  }

  let ended = 0;
  async function endConnections(): Promise<void> {
    const chance = chanceFrom(options.seed * 1_000 + 999);
    while (!devicesDone && ended < options.ends) {
      await pause(20 + chance() * 60);
      // One that is in the middle of a transaction; the function answers whether it was still there to be ended.
      const { rows } = await bench.pool.query<{ ended: boolean }>(
        "SELECT pg_terminate_backend(pid) AS ended FROM (SELECT pid FROM pg_stat_activity WHERE application_name = $1 AND xact_start IS NOT NULL ORDER BY random() LIMIT 1) one", [options.api]);
      if (rows[0]?.ended === true) ended += 1;
    }
  }

  const devices = Promise.all(options.devices.map(device)).finally(() => { devicesDone = true; });
  await Promise.all([devices, endConnections(), ...[...new Set(options.acts.map(({ plan }) => plan.id))].map(actsOf)]);
  return { asked, ended, acts: done, unfinished };
}

// --- Telling it to whoever has to find out ----------------------------------

const short = (id: string): string => id.slice(0, 8);

/** What was asked about one plan and what stood, a line each, the newest last: enough to follow a failure from the log of a run. */
export function tellHistory({ states, asked }: Pick<PlanHistory, "states" | "asked">, planId: string, most = 90): string {
  const lines = asked.filter((one) => one.planId === planId).sort((a, b) => a.sentAt - b.sentAt).map((one) => {
    const when = `${String(one.sentAt)} to ${String(one.answeredAt)}, ${one.device}:`;
    if (one.kind === "open") return `${when} opened version ${String(one.revision)}, removals ${String(one.removals)}`;
    const named = one.body.previousSaveIds.length === 0 ? "" : `, after ${one.body.previousSaveIds.map(short).join(" ")}`;
    const came = one.saved === null ? `${String(one.status)} ${one.code ?? ""}${one.code === "REVISION_CONFLICT" ? ` ${JSON.stringify(one.details)}` : ""}`
      : `${one.saved.replayed ? "stored before" : "stored"} as version ${String(one.saved.revision)}, now ${String(one.saved.currentRevision)}`;
    return `${when} save ${short(one.saveId)} from version ${String(one.body.expectedRevision)}, removals ${String(one.body.removals)}${named}: ${came}`;
  });
  const stood = states.filter((state) => state.planId === planId).map(({ seq, plan, saves }) => (plan === null ? `${String(seq)}: gone`
    : `${String(seq)}: version ${String(plan.revision)}, removals ${String(plan.removals)}, ${plan.review_status}, ${plan.is_public_preview ? "a preview" : "private"}, last save ${short(saves.at(-1)?.saveId ?? "none")}`));
  return [`What was asked about plan ${short(planId)} (the last ${String(most)}):`, ...lines.slice(-most), `What the database wrote down of it (the last ${String(most)}):`, ...stood.slice(-most)].join("\n");
}
