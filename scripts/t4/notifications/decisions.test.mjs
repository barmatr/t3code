import * as NodeAssert from "node:assert/strict";
import * as NodeTest from "node:test";

import { createDecisions } from "./decisions.mjs";

const NOW = 1_800_000_000_000;
const terminalKinds = new Set(["completed", "failed"]);

function harness() {
  const submitted = [];
  let now = NOW;
  const timers = new Map();
  const gate = createDecisions({
    now: () => now,
    schedule: (callback, delay) => {
      const id = Symbol();
      timers.set(id, { callback, at: now + delay });
      return id;
    },
    cancel: (id) => timers.delete(id),
    deliver: (event) => submitted.push(event),
  });
  return {
    submitted,
    show: (...events) => gate.apply(new Map(events.map((event) => [event.threadId, event]))),
    disconnect: gate.disconnect,
    advance(delta) {
      now += delta;
      for (const [id, timer] of timers) {
        if (now < timer.at) continue;
        timers.delete(id);
        timer.callback();
      }
    },
  };
}

function event(kind, id, terminalAt = NOW, threadId = "thread") {
  return {
    threadId,
    kind,
    key: JSON.stringify(["env", threadId, kind, id]),
    terminalAt: terminalKinds.has(kind) ? terminalAt : null,
  };
}

for (const kind of ["approval", "question", "completed", "failed"]) {
  NodeTest.test(`one ${kind} per request or run, even across snapshots and reconnection`, () => {
    const h = harness();
    const first = event(kind, "first");
    const second = event(kind, "second");
    h.show();
    h.show(first);
    h.show(first);
    h.advance(5_000);
    h.disconnect();
    h.show(first);
    h.show(second);
    h.advance(5_000);
    h.show(first);
    h.advance(5_000);
    NodeAssert.deepEqual(h.submitted, [first, second]);
  });
}

NodeTest.test(
  "initial snapshot is always silent, even for a fresh terminal run or a waiting request",
  () => {
    const h = harness();
    const approval = event("approval", "req");
    const completed = event("completed", "run", NOW, "other-thread");
    h.show(approval, completed);
    h.advance(6_000);
    h.disconnect();
    h.show(approval, completed);
    h.advance(6_000);
    NodeAssert.deepEqual(h.submitted, []);
  },
);

NodeTest.test("reconnection checks present relevance before delivering a pending event", () => {
  const h = harness();
  const approval = event("approval", "req");
  const completion = event("completed", "run", NOW, "other-thread");
  h.show();
  h.show(approval, completion);
  h.disconnect();
  h.advance(6_000);
  h.show(completion);
  h.advance(5_000);
  NodeAssert.deepEqual(h.submitted, [completion]);
});

NodeTest.test(
  "a terminal event superseded or visited during confirmation, and stale catch-up, stay silent",
  () => {
    const h = harness();
    h.show();
    h.show(event("completed", "run"));
    h.advance(4_000);
    h.show();
    h.show(event("failed", "old", NOW - 130_000));
    h.advance(5_000);
    NodeAssert.deepEqual(h.submitted, []);
  },
);
