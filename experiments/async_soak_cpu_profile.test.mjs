import test from "node:test";
import assert from "node:assert/strict";
import { summarizeCpuProfile, summarizeDebuggerPause } from "./async_soak_cpu_profile.mjs";

test("CPU profile summary ranks hot self frames and preserves call ancestry", () => {
  const profile = {
    startTime: 1_000_000,
    endTime: 1_060_000,
    nodes: [
      { id: 1, children: [2], callFrame: { functionName: "(root)", url: "", lineNumber: 0 } },
      { id: 2, children: [3], callFrame: { functionName: "runTask", url: "/src/agent/AutonomousScheduler.js", lineNumber: 400 } },
      { id: 3, children: [4], callFrame: { functionName: "compactScratchpad", url: "/src/cognition/MemoryCondenser.js", lineNumber: 127 } },
      { id: 4, callFrame: { functionName: "scoreSentence", url: "/src/cognition/MemoryCondenser.js", lineNumber: 225 } },
    ],
    samples: [4, 4, 3, 2],
    timeDeltas: [10_000, 20_000, 20_000, 10_000],
  };

  const summary = summarizeCpuProfile(profile);
  assert.equal(summary.durationMs, 60);
  assert.equal(summary.sampleCount, 4);
  assert.equal(summary.totalSampledTimeMs, 60);
  assert.equal(summary.topSelfFrames[0].functionName, "scoreSentence");
  assert.equal(summary.topSelfFrames[0].selfTimeMs, 30);
  assert.deepEqual(
    summary.topStacks[0].stack.map(frame => frame.functionName),
    ["(root)", "runTask", "compactScratchpad", "scoreSentence"],
  );
});

test("CPU profile summary tolerates empty or incomplete profile payloads", () => {
  assert.deepEqual(summarizeCpuProfile(null), {
    durationMs: null,
    sampleCount: 0,
    totalSampledTimeMs: 0,
    topSelfFrames: [],
    topStacks: [],
  });
  const result = summarizeCpuProfile({ nodes: [{ id: 1, callFrame: {} }], samples: [999], timeDeltas: [1000] });
  assert.equal(result.sampleCount, 1);
  assert.equal(result.topSelfFrames.length, 0);
});


test("Debugger.paused summary preserves top synchronous frames and bounded async ancestry", () => {
  const summary = summarizeDebuggerPause({
    reason: "other",
    callFrames: [
      {
        functionName: "runAutonomicTimer",
        url: "http://127.0.0.1:3000/src/agent/AgentCore.js",
        location: { lineNumber: 124, columnNumber: 8 },
      },
      {
        functionName: "rebuildWorkspace",
        url: "http://127.0.0.1:3000/src/cognition/Workspace.js",
        location: { lineNumber: 87, columnNumber: 4 },
      },
    ],
    asyncStackTrace: {
      description: "setTimeout",
      callFrames: [
        {
          functionName: "scheduleAutonomic",
          url: "http://127.0.0.1:3000/src/agent/AgentCore.js",
          location: { lineNumber: 220, columnNumber: 2 },
        },
      ],
      parent: {
        description: "Promise.then",
        callFrames: [
          {
            functionName: "bootAgent",
            url: "http://127.0.0.1:3000/src/bootstrap.js",
            location: { lineNumber: 33, columnNumber: 0 },
          },
        ],
      },
    },
  });

  assert.equal(summary.reason, "other");
  assert.equal(summary.callFrames[0].functionName, "runAutonomicTimer");
  assert.equal(summary.callFrames[0].lineNumber, 125);
  assert.equal(summary.callFrames[1].functionName, "rebuildWorkspace");
  assert.equal(summary.asyncStackTrace.description, "setTimeout");
  assert.equal(summary.asyncStackTrace.parent.description, "Promise.then");
  assert.equal(summary.asyncStackTrace.parent.callFrames[0].functionName, "bootAgent");
});

test("Debugger.paused summary tolerates missing or oversized stack payloads", () => {
  assert.deepEqual(summarizeDebuggerPause(null), {
    reason: "unknown",
    data: null,
    hitBreakpoints: [],
    callFrames: [],
    asyncStackTrace: null,
    asyncStackTraceId: null,
  });
  const callFrames = Array.from({ length: 60 }, (_, i) => ({
    functionName: "frame" + i,
    location: { lineNumber: i, columnNumber: 0 },
  }));
  const summary = summarizeDebuggerPause({ callFrames }, { maxFrames: 5 });
  assert.equal(summary.callFrames.length, 5);
  assert.equal(summary.callFrames[4].functionName, "frame4");
});
