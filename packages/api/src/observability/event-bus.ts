import type { FastifyBaseLogger } from "fastify";
import type {
  HallkeeperSheetV2,
  ObservationKind,
  RequestState,
  SheetApproval,
  ThreadAudience,
  ThreadSubject,
} from "@omnitwin/types";

// ---------------------------------------------------------------------------
// Typed in-process event bus
//
// The hallkeeper approval flow has multiple downstream side effects:
//
//   - Send configApproved email to the planner
//   - Send hallkeeperNotified email to each hallkeeper at the venue
//   - Append a row to configuration_review_history (audit trail)
//
// Before this module, the approve route handler invoked each of these
// inline — fire-and-forget for emails, awaited for DB writes. That
// works but has three ops gaps:
//
//   1. A failing email is swallowed. Ops can't observe retry patterns.
//   2. Adding a new subscriber (Slack notification, webhook out,
//      analytics event) requires editing the hot approval handler.
//   3. Testing the handler means mocking every downstream service.
//
// This bus makes the approval moment an EVENT that subscribers attach
// to. The handler emits once; subscribers each get their own
// try/catch around the side effect, with structured logging on
// failure.
//
// The bus is IN-PROCESS and synchronous-dispatch (each subscriber
// fires in sequence but emit() returns immediately). A future version
// can move this onto a durable queue (SQS, BullMQ) without changing
// the subscriber API — the emit() call site stays the same.
//
// Design tenets:
//   - TYPED payloads via a discriminated `EventMap`. Adding a new
//     event requires a new key; TypeScript enforces subscribers match.
//   - ERROR-ISOLATED subscribers: one crashing subscriber doesn't
//     starve the next. Structured `{ err, event, subscriber }` log
//     lines feed ops alarms.
//   - FIRE-AND-FORGET emit() returns void — hot paths (the approve
//     route) stay snappy.
// ---------------------------------------------------------------------------

/** Map of event names → typed payloads. */
export interface EventMap {
  readonly "approval.recorded": {
    readonly configId: string;
    readonly snapshotId: string;
    readonly version: number;
    readonly sourceHash: string;
    readonly approval: SheetApproval;
    readonly payload: HallkeeperSheetV2;
  };
  readonly "approval.revoked": {
    readonly configId: string;
    readonly fromStatus: string;
    readonly toStatus: string;
  };
  readonly "snapshot.created": {
    readonly configId: string;
    readonly snapshotId: string;
    readonly version: number;
    readonly sourceHash: string;
  };
  /** The Diary changed (T-497): emitted AFTER a booking mutation's
   *  transaction commits; the /ws/diary hub fans it out per venue. */
  readonly "diary.changed": {
    readonly venueId: string;
    readonly kind:
      | "booking.created"
      | "booking.updated"
      | "booking.transitioned"
      | "enquiry.converted";
    readonly bookingId: string;
    readonly actorUserId: string | null;
    readonly at: string;
  };
  /** A request moved (Ship Friday slice 10): made, answered, or escalated.
   *  Emitted AFTER the transaction commits; the /ws/diary hub fans it out to
   *  the venue's connected staff whose role is in the request's OWN audience,
   *  which was fixed when the request was made. */
  readonly "request.changed": {
    readonly venueId: string;
    readonly kind: "request.created" | "request.updated" | "request.escalated";
    readonly requestId: string;
    readonly bookingId: string | null;
    readonly roomId: string;
    readonly state: RequestState;
    /** The request's stored audience — never the caller's current roles. */
    readonly audienceRoles: readonly string[];
    readonly actorUserId: string | null;
    readonly at: string;
  };
  /** Something landed in somebody's inbox. Emitted after the notification
   *  rows commit, so the unread count a client refetches is already true. */
  /** A conversation moved (goal 19 S1): a message landed in a thread. Emitted
   *  AFTER the commit; the hub (S2) fans it out only to connections the
   *  thread's stored audience admits, re-checked per connection. */
  readonly "conversation.changed": {
    readonly venueId: string;
    readonly kind: "message.sent";
    readonly threadId: string;
    readonly audience: ThreadAudience;
    readonly subject: ThreadSubject;
    readonly bookingId: string | null;
    readonly eventId: string | null;
    readonly requestId: string | null;
    readonly messageId: string;
    readonly cursor: number;
    readonly actorUserId: string | null;
    readonly at: string;
  };
  /** The room was observed (goal 19 S5): a hallkeeper recorded set, doors
   *  open, live, flipping, done or cleaned against a booking. Emitted AFTER
   *  the row commits; the hub fans it out to the venue's floor, who refetch.
   *  An observation never carries a time for the booking. */
  readonly "observation.changed": {
    readonly venueId: string;
    readonly bookingId: string;
    readonly spaceId: string | null;
    readonly kind: ObservationKind;
    readonly observationId: string;
    readonly observedAt: string;
    readonly actorUserId: string | null;
    readonly at: string;
  };
  /** A layout's document changed (live co-editing v1): emitted AFTER the
   *  revision compare-and-swap commits, by every writer that advances
   *  configurations.revision. Carries no geometry — the layout-live hub tells
   *  the room to refetch, and the server's answer is the truth. */
  readonly "layout.changed": {
    readonly configId: string;
    readonly revision: number;
    readonly actorUserId: string | null;
    readonly source: "authenticated_batch" | "public_batch";
    readonly at: string;
  };
  /** What a person may see here may have changed: taken off a venue's team, or
   *  their sign-in account changed or deleted. Emitted AFTER the change
   *  commits, by the routes that make it, with whichever id the route knows;
   *  the Diary's live channel then asks the database about that person's open
   *  screens, and no others (ws/diary-access.ts). */
  readonly "access.changed": {
    readonly userId: string | null;
    readonly clerkId: string | null;
    readonly at: string;
  };
  readonly "notification.created": {
    readonly venueId: string;
    readonly audienceRoles: readonly string[];
    readonly recipientUserIds: readonly string[];
    readonly notificationIds: readonly string[];
    readonly title: string;
    readonly severity: "info" | "attention" | "urgent";
    readonly at: string;
  };
}

export type EventName = keyof EventMap;
export type EventPayload<K extends EventName> = EventMap[K];

export interface Subscriber<K extends EventName> {
  readonly name: string;
  readonly handle: (payload: EventPayload<K>) => Promise<void> | void;
}

type Registry = {
  [K in EventName]?: Subscriber<K>[];
};

const registry: Registry = {};

/**
 * Typed accessor — reads the subscriber list for an event as
 * `Subscriber<K>[]`. A `Partial<Record<K, …>>` mapping would make TS
 * lose the generic specialization when indexed by a variable of type
 * `K`; this helper re-types the access back to the expected shape.
 */
function listFor<K extends EventName>(event: K): Subscriber<K>[] {
  return registry[event] ?? [];
}

function setListFor<K extends EventName>(event: K, list: Subscriber<K>[]): void {
  switch (event) {
    case "approval.recorded":
      registry["approval.recorded"] = list as Subscriber<"approval.recorded">[];
      return;
    case "approval.revoked":
      registry["approval.revoked"] = list as Subscriber<"approval.revoked">[];
      return;
    case "snapshot.created":
      registry["snapshot.created"] = list as Subscriber<"snapshot.created">[];
      return;
    case "diary.changed":
      registry["diary.changed"] = list as Subscriber<"diary.changed">[];
      return;
    case "request.changed":
      registry["request.changed"] = list as Subscriber<"request.changed">[];
      return;
    case "notification.created":
      registry["notification.created"] = list as Subscriber<"notification.created">[];
      return;
    case "conversation.changed":
      registry["conversation.changed"] = list as Subscriber<"conversation.changed">[];
      return;
    case "observation.changed":
      registry["observation.changed"] = list as Subscriber<"observation.changed">[];
      return;
    case "access.changed":
      registry["access.changed"] = list as Subscriber<"access.changed">[];
      return;
    case "layout.changed":
      registry["layout.changed"] = list as Subscriber<"layout.changed">[];
      return;
  }
}

/**
 * Attach a subscriber to an event. Subscribers run in registration
 * order when the event fires. Returns an unsubscribe function for
 * tests and dynamic plugins.
 */
export function subscribe<K extends EventName>(
  event: K,
  subscriber: Subscriber<K>,
): () => void {
  const list = listFor(event);
  list.push(subscriber);
  setListFor(event, list);
  return () => {
    const current = listFor(event);
    const idx = current.indexOf(subscriber);
    if (idx >= 0) current.splice(idx, 1);
  };
}

/**
 * Emit an event. Fires every registered subscriber in sequence with
 * independent error isolation. Returns void immediately — the caller
 * does NOT await subscriber completion (that's the point: the hot
 * path isn't blocked by slow side effects).
 *
 * Subscribers that throw are logged at ERROR level with event name +
 * subscriber name + error. The bus does NOT retry — retry is a
 * subscriber-level concern handled by wrappers at the subscriber site.
 */
export function emit<K extends EventName>(
  logger: FastifyBaseLogger,
  event: K,
  payload: EventPayload<K>,
): void {
  const subscribers = listFor(event);
  if (subscribers.length === 0) {
    logger.debug({ event }, "event-bus: emit with no subscribers");
    return;
  }

  void (async () => {
    for (const sub of subscribers) {
      try {
        await sub.handle(payload);
      } catch (err) {
        logger.error(
          { err, event, subscriber: sub.name },
          "event-bus: subscriber threw — other subscribers continue",
        );
      }
    }
  })();
}

/**
 * Test helper — clears all subscribers. Call in `beforeEach` to keep
 * tests independent. Never call in production code.
 */
export function __resetRegistryForTests(): void {
  for (const key of Object.keys(registry) as EventName[]) {
    registry[key] = undefined;
  }
}
