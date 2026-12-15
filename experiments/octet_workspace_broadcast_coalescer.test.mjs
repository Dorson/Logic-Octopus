import test from "node:test";
import assert from "node:assert/strict";
import { SDR } from "../src/core/structs.js";
import { bus } from "../src/core/bus.js";
import { OctetMentalSpace } from "../src/cognition/OctetMentalSpace.js";

function captureWorkspaceLogs(callback) {
  const messages = [];
  const unsubscribe = bus.on("SYS_LOG", payload => {
    if (payload?.type === "WORKSPACE" && payload?.msg) {
      messages.push(String(payload.msg));
    }
  });
  try {
    callback(messages);
  } finally {
    unsubscribe();
  }
  return messages;
}

test("repeated identical workspace status logs coalesce without changing SDR broadcasts", () => {
  let now = 0;
  const space = new OctetMentalSpace();
  space.workspaceLogCoalescer.clock = () => now;
  const context = SDR.simHash("workspace broadcast stays bitwise stable across repeated observation");
  space.loadContext(context);

  try {
    captureWorkspaceLogs(messages => {
      const broadcasts = [];
      const broadcast = () => {
        const sdr = space.broadcast();
        try {
          broadcasts.push(Array.from(sdr.b));
        } finally {
          SDR.release(sdr);
        }
      };

      broadcast();
      now = 5_000;
      broadcast();
      now = 20_000;
      broadcast();
      assert.equal(messages.length, 1, "the first status row remains visible; repeats stay suppressed");

      now = 30_001;
      broadcast();
      assert.equal(messages.length, 2, "the window emits one counted summary");
      assert.match(messages[0], /^OctetForestMentalSpace broadcasted multi-tier SDR/);
      assert.match(messages[1], /^\[COALESCED\] 3 identical events over 30001ms:/);
      assert.deepEqual(
        broadcasts.slice(1),
        broadcasts.slice(0, 1).concat(broadcasts.slice(0, 1), broadcasts.slice(0, 1)),
        "presentation coalescing must not change any returned SDR"
      );
    });

    const metrics = space.workspaceLogCoalescer.getMetrics();
    assert.equal(metrics.eventsSeen, 4);
    assert.equal(metrics.rawMessagesEmitted, 1);
    assert.equal(metrics.coalescedEvents, 3);
    assert.equal(metrics.summaryMessagesEmitted, 1);
  } finally {
    space.destroy();
    SDR.release(context);
  }
});

test("changed workspace metrics remain visible and clear flushes pending summaries", () => {
  let now = 0;
  const space = new OctetMentalSpace();
  space.workspaceLogCoalescer.clock = () => now;
  const context = SDR.simHash("workspace metric changes are meaningful and visible");
  space.loadContext(context);

  const messages = [];
  const unsubscribe = bus.on("SYS_LOG", payload => {
    if (payload?.type === "WORKSPACE" && payload?.msg) messages.push(String(payload.msg));
  });
  try {
    const broadcast = () => {
      const sdr = space.broadcast();
      SDR.release(sdr);
    };

    broadcast();
    space.lastCoherence = 0.73;
    now = 1_000;
    broadcast();
    assert.equal(messages.length, 2, "changed metric values must produce a new raw status row");
    assert.notEqual(messages[0], messages[1]);

    now = 2_000;
    broadcast();
    assert.equal(messages.length, 2, "an identical repeat is held for its summary window");
    space.clear();
    assert.equal(messages.length, 3, "clear flushes the pending repeat summary");
    assert.match(messages[2], /^\[COALESCED\] 1 identical events over 1000ms:/);
    assert.equal(space.workspaceLogCoalescer.getMetrics().entriesTracked, 0);
  } finally {
    unsubscribe();
    space.destroy();
    SDR.release(context);
  }
});
