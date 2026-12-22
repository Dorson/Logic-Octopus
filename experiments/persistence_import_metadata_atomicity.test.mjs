import test from "node:test";
import assert from "node:assert/strict";

import { PersistenceManager } from "../src/agent/PersistenceManager.js";
import { BinaryPacker } from "../src/core/BinaryPacker.js";
import { BitIntel } from "../src/BitIntel.js";

function makeAgent() {
  // Plain fixture: the persistence contract must not depend on another PR.
  const emotions = { curiosity: 0.2, boredom: 0.1 };

  const nodes = new Map([["preserve-me", { id: "preserve-me" }]]);
  let clearCalls = 0;
  let rebuildCalls = 0;
  const agent = {
    emotions,
    coherence: 0.31,
    preservation: 0.32,
    entropy: 0.33,
    shifts: 0.34,
    generation: 7,
    mutations: 8,
    fitness: 0.35,
    graph: {
      nodes,
      dirtyLSH: false,
      clearNodes() {
        clearCalls += 1;
        nodes.clear();
      },
      async rebuildLSH() {
        rebuildCalls += 1;
      },
    },
  };
  for (const field of ["curiosity", "boredom"]) {
    Object.defineProperty(agent, field, {
      enumerable: true,
      configurable: false,
      get() {
        return emotions[field];
      },
      set(value) {
        emotions[field] = value;
      },
    });
  }
  return {
    agent,
    emotions,
    nodes,
    get clearCalls() { return clearCalls; },
    get rebuildCalls() { return rebuildCalls; },
  };
}

function buildV4State(overrides = {}) {
  const metadata = {
    curiosity: 0.73,
    coherence: 0.7,
    preservation: 0.2,
    boredom: 0.46,
    entropy: 0.4,
    shifts: 0.1,
    generation: 4,
    mutations: 2,
    fitness: 0.8,
    ...overrides,
  };

  const packer = new BinaryPacker(256);
  packer.writeUint32(4);
  packer.writeFloat64(metadata.curiosity);
  packer.writeFloat64(metadata.coherence);
  packer.writeFloat64(metadata.preservation);
  packer.writeFloat64(metadata.boredom);
  packer.writeFloat64(metadata.entropy);
  packer.writeFloat64(metadata.shifts);
  packer.writeUint32(metadata.generation);
  packer.writeUint32(metadata.mutations);
  packer.writeFloat64(metadata.fitness);
  packer.writeUint32(0); // graph node count
  packer.writeString("{}"); // causal model JSON

  const addrs = new Uint8Array(
    BitIntel.sdm.addrs.buffer,
    BitIntel.sdm.addrs.byteOffset,
    BitIntel.sdm.addrs.byteLength,
  ).slice();
  const counters = new Uint8Array(
    BitIntel.sdm.counters.buffer,
    BitIntel.sdm.counters.byteOffset,
    BitIntel.sdm.counters.byteLength,
  ).slice();

  return new Blob([packer.getBuffer(), addrs, counters], {
    type: "application/octet-stream",
  });
}

async function withImportStubs(run) {
  const originalAdjacencyImport = BitIntel.adjMatrix.importBinary;
  const originalInferenceImport = BitIntel.inference.import;
  const originalConsoleError = console.error;
  BitIntel.adjMatrix.importBinary = () => {};
  BitIntel.inference.import = () => {};
  console.error = () => {};
  try {
    await run();
  } finally {
    BitIntel.adjMatrix.importBinary = originalAdjacencyImport;
    BitIntel.inference.import = originalInferenceImport;
    console.error = originalConsoleError;
  }
}

test("v4 import rejects invalid affective metadata before changing any agent metadata or graph state", async () => {
  const invalidRecords = [
    { curiosity: 0.91, boredom: Number.NaN },
    { curiosity: 0.91, boredom: Number.POSITIVE_INFINITY },
    { curiosity: 0.91, boredom: Number.NEGATIVE_INFINITY },
    { curiosity: Number.NaN, boredom: 0.46 },
    { curiosity: Number.POSITIVE_INFINITY, boredom: 0.46 },
    { curiosity: Number.NEGATIVE_INFINITY, boredom: 0.46 },
    { curiosity: -0.01, boredom: 0.46 },
    { curiosity: 1.01, boredom: 0.46 },
    { curiosity: 0.73, boredom: -0.01 },
    { curiosity: 0.73, boredom: 1.01 },
  ];

  await withImportStubs(async () => {
    for (const invalidMetadata of invalidRecords) {
      const fixture = makeAgent();
      const before = {
        curiosity: fixture.agent.curiosity,
        boredom: fixture.agent.boredom,
        coherence: fixture.agent.coherence,
        preservation: fixture.agent.preservation,
        entropy: fixture.agent.entropy,
        shifts: fixture.agent.shifts,
        generation: fixture.agent.generation,
        mutations: fixture.agent.mutations,
        fitness: fixture.agent.fitness,
      };

      try {
        await new PersistenceManager(fixture.agent).importState(buildV4State(invalidMetadata));

        assert.deepEqual({
          curiosity: fixture.agent.curiosity,
          boredom: fixture.agent.boredom,
          coherence: fixture.agent.coherence,
          preservation: fixture.agent.preservation,
          entropy: fixture.agent.entropy,
          shifts: fixture.agent.shifts,
          generation: fixture.agent.generation,
          mutations: fixture.agent.mutations,
          fitness: fixture.agent.fitness,
        }, before, "invalid metadata must not partially update agent fields");

        assert.equal(fixture.agent.curiosity, fixture.agent.emotions.curiosity);
        assert.equal(fixture.agent.boredom, fixture.agent.emotions.boredom);
        assert.equal(fixture.clearCalls, 0, "invalid metadata must be rejected before graph clearing");
        assert.equal(fixture.rebuildCalls, 0, "invalid metadata must not trigger graph rebuilding");
        assert.equal(fixture.nodes.has("preserve-me"), true, "existing graph state must be preserved");
      } finally {
        // Plain fixture; no pooled runtime state to release.
      }
    }
  });
});

test("v4 import rejects a malformed later scalar before applying valid earlier drive values", async () => {
  const fixture = makeAgent();
  const before = {
    curiosity: fixture.agent.curiosity,
    boredom: fixture.agent.boredom,
    coherence: fixture.agent.coherence,
    preservation: fixture.agent.preservation,
    fitness: fixture.agent.fitness,
  };

  await withImportStubs(async () => {
    try {
      await new PersistenceManager(fixture.agent).importState(buildV4State({
        curiosity: 0.91,
        boredom: 0.82,
        fitness: Number.NaN,
      }));

      assert.deepEqual({
        curiosity: fixture.agent.curiosity,
        boredom: fixture.agent.boredom,
        coherence: fixture.agent.coherence,
        preservation: fixture.agent.preservation,
        fitness: fixture.agent.fitness,
      }, before, "a malformed later scalar must not leave earlier metadata applied");
      assert.equal(fixture.clearCalls, 0);
      assert.equal(fixture.nodes.has("preserve-me"), true);
    } finally {
      // Plain fixture; no pooled runtime state to release.
    }
  });
});

test("v4 import still commits a complete valid metadata block and continues to graph rebuild", async () => {
  const fixture = makeAgent();

  await withImportStubs(async () => {
    try {
      await new PersistenceManager(fixture.agent).importState(buildV4State());

      assert.equal(fixture.agent.curiosity, 0.73);
      assert.equal(fixture.agent.boredom, 0.46);
      assert.equal(fixture.agent.curiosity, fixture.agent.emotions.curiosity);
      assert.equal(fixture.agent.boredom, fixture.agent.emotions.boredom);
      assert.equal(fixture.agent.coherence, 0.7);
      assert.equal(fixture.agent.preservation, 0.2);
      assert.equal(fixture.agent.entropy, 0.4);
      assert.equal(fixture.agent.shifts, 0.1);
      assert.equal(fixture.agent.generation, 4);
      assert.equal(fixture.agent.mutations, 2);
      assert.equal(fixture.agent.fitness, 0.8);
      assert.equal(fixture.clearCalls, 1);
      assert.equal(fixture.rebuildCalls, 1);
      assert.equal(fixture.nodes.size, 0);
    } finally {
      // Plain fixture; no pooled runtime state to release.
    }
  });
});
