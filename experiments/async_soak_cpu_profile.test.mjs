import test from "node:test";
import assert from "node:assert/strict";
import { summarizeCpuProfile } from "./async_soak_cpu_profile.mjs";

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
