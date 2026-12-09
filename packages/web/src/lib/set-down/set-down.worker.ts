// ---------------------------------------------------------------------------
// The set-down Worker (T-700, rulings R48, R15 and R144 with A2): renders
// set-downs, room tails and the palette's hall impulse off the main thread.
// The client posts every job the moment it is asked; the queue
// (worker-queue.ts) keeps them, runs one per task in priority order, and posts
// what is finished in batches, buffers transferred, one batch per
// acknowledgement (worker-protocol.ts). runSetDownJob never throws, so every
// job is answered or dropped once.
//
// Once its handler is in place it posts one ready message: the client counts
// the Worker's time only from then, so a slow first load is not taken for a
// Worker that stopped (ruling R99). Its clock for deadlines is
// performance.timeOrigin + performance.now(), the queue's default.
// ---------------------------------------------------------------------------

import { runSetDownJob } from "./worker-jobs.js";
import { SET_DOWN_READY } from "./worker-protocol.js";
import { createSetDownQueue, inTaskOfItsOwn } from "./worker-queue.js";

const queue = createSetDownQueue({
  run: runSetDownJob,
  post: (batch, transfer) => {
    self.postMessage(batch, { transfer });
  },
  schedule: inTaskOfItsOwn(),
});

self.onmessage = (event: MessageEvent<unknown>) => {
  queue.receive(event.data);
};

self.postMessage(SET_DOWN_READY);
