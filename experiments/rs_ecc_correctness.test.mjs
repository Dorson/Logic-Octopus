import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { Sys, Bitwise, RNG } from "../src/core/utils.js";
import { SDR } from "../src/core/structs.js";
import { GraphManager } from "../src/memory/GraphManager.js";
import { WorkingMemory } from "../src/memory/WorkingMemory.js";

Sys.initGF256();

function syndromeVector(codeword) {
  const values = [];
  for (let k = 0; k < 4; k++) {
    let syndrome = 0;
    for (let i = 0; i < 12; i++) {
      const alphaPow = Sys.GF256_ALOG[((11 - i) * k) % 255];
      syndrome = Sys.gf256Add(syndrome, Sys.gf256Mul(codeword[i], alphaPow));
    }
    values.push(syndrome);
  }
  return values;
}

function sourceBytes() {
  return Uint8Array.from([0x10, 0xf5, 0xa3, 0x2c, 0x91, 0x07, 0xce, 0x55]);
}

test("RS(12,8) encoder preserves all eight data symbols and emits zero-syndrome parity", () => {
  const data = sourceBytes();
  const codeword = Sys.rsEncode8(data);

  assert.deepEqual([...codeword.slice(0, 8)], [...data]);
  assert.deepEqual(syndromeVector(codeword), [0, 0, 0, 0]);
  assert.deepEqual([...Sys.rsDecode8(codeword)], [...data]);
});

test("RS(12,8) decoder corrects one symbol at every data and parity position with bounded work", () => {
  const data = sourceBytes();
  const codeword = Sys.rsEncode8(data);
  const originalMultiply = Sys.gf256Mul;

  for (let position = 0; position < 12; position++) {
    for (const delta of [0x01, 0x3d, 0xff]) {
      const damaged = new Uint8Array(codeword);
      damaged[position] ^= delta;
      let multiplyCalls = 0;
      Sys.gf256Mul = (a, b) => {
        multiplyCalls++;
        return originalMultiply(a, b);
      };

      let decoded;
      try {
        decoded = Sys.rsDecode8(damaged);
      } finally {
        Sys.gf256Mul = originalMultiply;
      }

      assert.deepEqual([...decoded], [...data],
        `symbol position ${position}, delta ${delta}`);
      assert.ok(
        multiplyCalls <= 96,
        `symbol position ${position}, delta ${delta} used ${multiplyCalls} GF multiplications; expected at most 96`,
      );
    }
  }
});

test("RS(12,8) decoder refuses uncorrectable multi-symbol errors without exhaustive search", () => {
  const codeword = Sys.rsEncode8(sourceBytes());
  const damaged = new Uint8Array(codeword);
  damaged[0] ^= 0x5b;
  damaged[1] ^= 0x32;
  const originalMultiply = Sys.gf256Mul;
  let multiplyCalls = 0;
  Sys.gf256Mul = (a, b) => {
    multiplyCalls++;
    return originalMultiply(a, b);
  };

  let decoded;
  try {
    decoded = Sys.rsDecode8(damaged);
  } finally {
    Sys.gf256Mul = originalMultiply;
  }

  assert.deepEqual([...decoded], [...damaged.slice(0, 8)]);
  assert.ok(multiplyCalls <= 96, `multi-symbol rejection used ${multiplyCalls} GF multiplications`);
});

test("SDR parity and full-vector ECC share the corrected systematic codec", (t) => {
  const sdr = SDR.acquire();
  t.after(() => SDR.release(sdr));
  sdr.b.set(Uint32Array.from([
    0x10203040, 0x50607080, 0x91a2b3c4, 0xd5e6f708,
    0x11223344, 0x55667788, 0x99aabbcc, 0xddeeff01,
  ]));
  const original = sdr.b.slice();
  const parity = sdr.getECCParity();

  sdr.b[0] ^= 0x0000005a;
  sdr.b[2] ^= 0x00005a00;
  sdr.b[4] ^= 0x005a0000;
  sdr.b[6] ^= 0x5a000000;
  sdr.repairWithParity(parity);
  assert.deepEqual([...sdr.b], [...original]);

  const vector = Uint32Array.from(original);
  const encoded = new Uint32Array(12);
  let encodeCalls = 0;
  const originalEncode = Sys.rsEncode8;
  Sys.rsEncode8 = (bytes) => {
    encodeCalls++;
    return originalEncode(bytes);
  };
  try {
    Bitwise.hdVectorECC_encode(vector, encoded);
  } finally {
    Sys.rsEncode8 = originalEncode;
  }
  assert.equal(encodeCalls, 4);
  assert.deepEqual([...encoded.slice(0, 8)], [...vector]);

  // One byte in each independent eight-byte slice is repaired on decode.
  encoded[0] ^= 0x0000005a;
  encoded[2] ^= 0x00005a00;
  encoded[4] ^= 0x005a0000;
  encoded[6] ^= 0x5a000000;
  const decodedVector = new Uint32Array(8);
  let decodeCalls = 0;
  const originalDecode = Sys.rsDecode8Detailed;
  Sys.rsDecode8Detailed = (bytes) => {
    decodeCalls++;
    return originalDecode(bytes);
  };
  let decodeResult;
  try {
    decodeResult = Bitwise.hdVectorECC_decode(encoded, decodedVector);
  } finally {
    Sys.rsDecode8Detailed = originalDecode;
  }
  assert.equal(decodeCalls, 4);
  assert.equal(decodeResult.ok, true);
  assert.equal(decodeResult.correctedSymbols, 4);
  assert.deepEqual([...decodedVector], [...vector]);
});

test("GraphManager rebuilds unversioned legacy parity once before using the new decoder", () => {
  let parityGenerations = 0;
  let repairCalls = 0;
  const replacementParity = new Uint8Array(16).fill(0x31);
  const node = {
    ecc: new Uint8Array(16).fill(0x77),
    sdr: {
      getECCParity() {
        parityGenerations++;
        return replacementParity;
      },
      hash() { return "stable"; },
      repairWithParity() { repairCalls++; },
    },
  };
  const graph = Object.create(GraphManager.prototype);
  graph.nodes = new Map([["legacy", node]]);
  graph.dirtySet = new Set();
  graph.persistenceDirtySet = new Set();

  const migration = graph.verifyAndRepairECC();
  assert.deepEqual(migration, { generateCount: 1, repairCount: 0 });
  assert.equal(node.eccVersion, 2);
  assert.equal(node.ecc, replacementParity);
  assert.equal(parityGenerations, 1);
  assert.equal(repairCalls, 0);
  assert.equal(graph.dirtySet.has("legacy"), true);
  assert.equal(graph.persistenceDirtySet.has("legacy"), true);

  const currentPass = graph.verifyAndRepairECC();
  assert.deepEqual(currentPass, { generateCount: 0, repairCount: 0 });
  assert.equal(parityGenerations, 1);
  assert.equal(repairCalls, 1);
});

test("WorkingMemory migrates legacy vector parity, corrects only current parity, and refreshes after each decay", () => {
  const originalTemporal = Bitwise.bitwiseTemporalDiscounting;
  const originalEncode = Bitwise.hdVectorECC_encode;
  const originalDecode = Bitwise.hdVectorECC_decode;
  const originalRandom = RNG.next;
  let encodeCalls = 0;
  let decodeCalls = 0;

  try {
    Bitwise.bitwiseTemporalDiscounting = () => {};
    Bitwise.hdVectorECC_encode = (_sdr, ecc) => {
      encodeCalls++;
      ecc.fill(0x2a);
    };
    Bitwise.hdVectorECC_decode = () => { decodeCalls++; return { ok: true, correctedSymbols: 0 }; };
    RNG.next = () => 0;

    const memory = Object.create(WorkingMemory.prototype);
    memory.nodes = new Map([["legacy", {
      sdr: { b: new Uint32Array(8) },
      ecc: new Uint32Array(12).fill(0x77),
      timestamp: Date.now(),
      blf: 0.5,
    }]]);
    memory.computeRationalActivation = () => 1;

    memory.decay();
    const node = memory.nodes.get("legacy");
    assert.equal(node.eccVersion, 2);
    assert.equal(encodeCalls, 1);
    assert.equal(decodeCalls, 0);

    memory.decay();
    assert.equal(encodeCalls, 2, "parity must be refreshed after the intentional SDR decay");
    assert.equal(decodeCalls, 1, "only version-two parity may be used for correction");
  } finally {
    Bitwise.bitwiseTemporalDiscounting = originalTemporal;
    Bitwise.hdVectorECC_encode = originalEncode;
    Bitwise.hdVectorECC_decode = originalDecode;
    RNG.next = originalRandom;
  }
});


test("WorkingMemory corrects against prior parity, applies intentional decay, then refreshes parity", () => {
  const originalTemporal = Bitwise.bitwiseTemporalDiscounting;
  const originalEncode = Bitwise.hdVectorECC_encode;
  const originalDecode = Bitwise.hdVectorECC_decode;
  const originalRandom = RNG.next;
  const calls = [];

  try {
    Bitwise.hdVectorECC_decode = (_ecc, sdr) => {
      calls.push("decode-before-decay");
      sdr[0] ^= 0x10;
      return { ok: true, correctedSymbols: 1 };
    };
    Bitwise.bitwiseTemporalDiscounting = (input, _elapsed, _strength, output) => {
      calls.push("temporal-decay");
      output[0] = (input[0] ^ 0x20) >>> 0;
    };
    Bitwise.hdVectorECC_encode = (_sdr, ecc) => {
      calls.push("encode-after-decay");
      ecc.fill(0x2a);
    };
    RNG.next = () => 0;

    const memory = Object.create(WorkingMemory.prototype);
    memory.nodes = new Map([["current", {
      sdr: { b: new Uint32Array(8) },
      ecc: new Uint32Array(12),
      eccVersion: 2,
      timestamp: Date.now(),
      blf: 0.5,
    }]]);
    memory.computeRationalActivation = () => 1;

    memory.decay();

    assert.deepEqual(calls, [
      "decode-before-decay",
      "temporal-decay",
      "encode-after-decay",
    ]);
    const node = memory.nodes.get("current");
    assert.equal(node.eccVersion, 2);
    assert.deepEqual([...node.ecc], new Array(12).fill(0x2a));
    assert.equal(node.sdr.b[0], 0x30);
  } finally {
    Bitwise.bitwiseTemporalDiscounting = originalTemporal;
    Bitwise.hdVectorECC_encode = originalEncode;
    Bitwise.hdVectorECC_decode = originalDecode;
    RNG.next = originalRandom;
  }
});

test("WorkingMemory skips stale legacy parity, applies decay, then stores version-two parity", () => {
  const originalTemporal = Bitwise.bitwiseTemporalDiscounting;
  const originalEncode = Bitwise.hdVectorECC_encode;
  const originalDecode = Bitwise.hdVectorECC_decode;
  const originalRandom = RNG.next;
  const calls = [];

  try {
    Bitwise.hdVectorECC_decode = () => { calls.push("decode"); };
    Bitwise.bitwiseTemporalDiscounting = () => { calls.push("decay"); };
    Bitwise.hdVectorECC_encode = (_sdr, ecc) => { calls.push("encode"); ecc.fill(0x11); };
    RNG.next = () => 0;

    const memory = Object.create(WorkingMemory.prototype);
    memory.nodes = new Map([["legacy", {
      sdr: { b: new Uint32Array(8) },
      ecc: new Uint32Array(12).fill(0x77),
      eccVersion: 1,
      timestamp: Date.now(),
      blf: 0.5,
    }]]);
    memory.computeRationalActivation = () => 1;

    memory.decay();
    assert.deepEqual(calls, ["decay", "encode"]);
    assert.equal(memory.nodes.get("legacy").eccVersion, 2);
  } finally {
    Bitwise.bitwiseTemporalDiscounting = originalTemporal;
    Bitwise.hdVectorECC_encode = originalEncode;
    Bitwise.hdVectorECC_decode = originalDecode;
    RNG.next = originalRandom;
  }
});


test("GraphManager refreshes version-two parity after an intentional semantic SDR replacement", () => {
  const parity = new Uint8Array(16).fill(0x5a);
  let generated = 0;
  const graph = Object.create(GraphManager.prototype);
  graph.nodes = new Map();
  graph.dirtySet = new Set();
  graph.persistenceDirtySet = new Set();
  const node = {
    id: "ecc-refresh-persisted-node",
    sdr: {
      getECCParity() {
        generated++;
        return parity;
      },
    },
  };
  graph.nodes.set(node.id, node);

  assert.equal(graph.refreshNodeECC(node), true);
  assert.equal(graph.dirtySet.has(node.id), true);
  assert.equal(graph.persistenceDirtySet.has(node.id), true);
  assert.equal(node.ecc, parity);
  assert.equal(node.eccVersion, 2);
  assert.equal(generated, 1);
  assert.equal(graph.refreshNodeECC("absent"), false);
});

test("graph SDR mutation call sites refresh parity instead of leaving stale ECC", async () => {
  const [graph, fuzzy, gnn, dreaming, sleep, abstraction, math, syntax, semanticLoader, agentCore, logicalDeductor, memoryOrchestrator, cascadingBelief, persistenceManager] = await Promise.all([
    readFile(new URL("../src/memory/GraphManager.js", import.meta.url), "utf8"),
    readFile(new URL("../src/intel/BitwiseFuzzyLogicGate.js", import.meta.url), "utf8"),
    readFile(new URL("../src/memory/BitwiseGNN.js", import.meta.url), "utf8"),
    readFile(new URL("../src/engine/DreamingEngine.js", import.meta.url), "utf8"),
    readFile(new URL("../src/cognition/SleepManager.js", import.meta.url), "utf8"),
    readFile(new URL("../src/agent/KnowledgeAbstraction.js", import.meta.url), "utf8"),
    readFile(new URL("../src/engine/MathEngine.js", import.meta.url), "utf8"),
    readFile(new URL("../src/engine/SyntaxFlywheel.js", import.meta.url), "utf8"),
    readFile(new URL("../src/agent/SemanticDataLoader.js", import.meta.url), "utf8"),
    readFile(new URL("../src/agent/AgentCore.js", import.meta.url), "utf8"),
    readFile(new URL("../src/intel/LogicalDeductor.js", import.meta.url), "utf8"),
    readFile(new URL("../src/intel/MemoryOrchestrator.js", import.meta.url), "utf8"),
    readFile(new URL("../src/intel/CascadingBeliefPropagator.js", import.meta.url), "utf8"),
    readFile(new URL("../src/agent/PersistenceManager.js", import.meta.url), "utf8"),
  ]);
  assert.match(graph, /this\.refreshNodeECC\(node\)/);
  assert.match(graph, /this\.refreshNodeECC\(node\);\s*$/m);
  assert.match(fuzzy, /graphManager\.refreshNodeECC\(node\)/);
  assert.match(gnn, /graphManager\.refreshNodeECC\?\.\(startNode\)/);
  assert.match(dreaming, /this\.agent\.graph\.refreshNodeECC\?\.\(nexusNode\)/);
  assert.match(sleep, /this\.agent\.graph\.refreshNodeECC\?\.\(node\)/);
  assert.equal((abstraction.match(/this\.agent\.graph\.refreshNodeECC\?\.\(superNode\)/g) || []).length, 3);
  assert.match(graph, /node\.sdr = targetSDR;\s*this\.refreshNodeECC\(node\)/);
  assert.match(math, /numNode\.sdr\.b\.set\(thermoSDR\.b\);\s*agent\.graph\.refreshNodeECC\?\.\(numNode\)/);
  assert.match(syntax, /node\.sdr = sdr;\s*this\.agent\.graph\.refreshNodeECC\?\.\(node\)/);
  assert.match(graph, /updateMicroFeatures\(n, skipGNN = false\)[\s\S]*?this\.refreshNodeECC\(n\)/);
  assert.match(graph, /node\.sdr\.moveTowards\(targetNode\.sdr, 0\.1\);\s*this\.refreshNodeECC\(node\)/);
  assert.equal((semanticLoader.match(/\.sdr\.moveTowards\(/g) || []).length, 3);
  assert.equal((semanticLoader.match(/refreshNodeECC\?\.\(/g) || []).length, 3);
  assert.match(agentCore, /n\.sdr\.moveTowards\(centroidSDR, 0\.05\)[\s\S]{0,100}?this\.graph\.refreshNodeECC\?\.\(n\)/);
  assert.match(logicalDeductor, /sourceNode\.sdr\.moveTowards\(targetNode\.sdr, 0\.15\);[\s\S]{0,180}?agent\.graph\.refreshNodeECC\?\.\(sourceNode\);[\s\S]{0,80}?agent\.graph\.refreshNodeECC\?\.\(targetNode\)/);
  assert.match(logicalDeductor, /node\.sdr\.moveTowards\(sourceNode\.sdr, 0\.15\); \/\/ Proven logic upgrades octet weight[\s\S]{0,100}?agent\.graph\.refreshNodeECC\?\.\(node\)/);
  assert.match(memoryOrchestrator, /node\.sdr\.moveTowards\(targetNode\.sdr, 0\.1\);[\s\S]{0,100}?agent\.graph\.refreshNodeECC\?\.\(node\)/);
  assert.match(memoryOrchestrator, /node\.sdr\.mutate\(0\.02\);\s*agent\.graph\.refreshNodeECC\?\.\(node\)/);
  assert.match(memoryOrchestrator, /sourceNode\.sdr\.moveTowards\(targetNode\.sdr, 0\.2\);[\s\S]{0,180}?agent\.graph\.refreshNodeECC\?\.\(sourceNode\);[\s\S]{0,80}?agent\.graph\.refreshNodeECC\?\.\(targetNode\)/);
  assert.match(cascadingBelief, /node\.blf = postP1;[\s\S]{0,250}?graphManager\.updateMicroFeatures\(node\)/);
  assert.doesNotMatch(cascadingBelief, /if \(updateSDR && node\.sdr && blfChange > 0\.1\)/);
  assert.match(agentCore, /subNode\.sdr = SDR\.from\(node\.sdr\);\s*axes\[i\]\.mod\(subNode\.sdr\);\s*this\.graph\.refreshNodeECC\?\.\(subNode\)/);
  assert.match(agentCore, /sn\.sdr = centroidSDR;\s*this\.graph\.refreshNodeECC\?\.\(sn\)/);
  // Binary export format 4 intentionally omits redundant ECC bytes; import
  // routes every reconstructed SDR through GraphManager.setNode(), which
  // rebuilds current-version parity before the node enters the live graph.
  assert.match(persistenceManager, /packer\.writeUint32\(4\);/);
  assert.match(persistenceManager, /unpacker\.readSDR\(sdr\);/);
  assert.match(persistenceManager, /a\.graph\.setNode\(id,/);
  assert.match(graph, /setNode\(id, node\) \{/);
  assert.match(graph, /this\.nodes\.set\(id, node\);\s*this\.refreshNodeECC\(node\);/);
});


test("GraphManager refreshes parity after micro-feature SDR mutation even when GNN is skipped", () => {
  const graph = Object.create(GraphManager.prototype);
  graph.bitIntel = null;
  let parityRefreshes = 0;
  const node = {
    id: "micro-feature-node",
    lbl: "conceptual reasoning",
    flags: 0,
    blf: 0.2,
    act: 0.3,
    sdr: {
      b: new Uint32Array(8),
      setMicroFeature(index, enabled) {
        if (enabled) this.b[index >>> 5] |= (1 << (index & 31)) >>> 0;
      },
      getECCParity() {
        parityRefreshes++;
        return new Uint8Array(16).fill(0x5a);
      },
    },
  };

  graph.updateMicroFeatures(node, true);
  assert.equal(parityRefreshes, 1);
  assert.equal(node.eccVersion, 2);
  assert.deepEqual([...node.ecc], new Array(16).fill(0x5a));
});


test("legacy ECC migration and successful correction mark graph nodes dirty for persistence", () => {
  const graph = Object.create(GraphManager.prototype);
  graph.nodes = new Map();
  graph.dirtySet = new Set();
  graph.persistenceDirtySet = new Set();
  const legacyNode = {
    id: "legacy-ecc-node",
    sdr: {
      getECCParity: () => new Uint8Array(16),
    },
  };
  graph.nodes.set(legacyNode.id, legacyNode);

  let repaired = false;
  const correctedNode = {
    id: "corrected-ecc-node",
    eccVersion: 2,
    ecc: new Uint8Array(16),
    sdr: {
      hash: () => (repaired ? 2 : 1),
      repairWithParity: () => { repaired = true; },
    },
  };
  graph.nodes.set(correctedNode.id, correctedNode);

  const result = graph.verifyAndRepairECC();
  assert.equal(result.generateCount, 1);
  assert.equal(result.repairCount, 1);
  assert.equal(graph.dirtySet.has(legacyNode.id), true);
  assert.equal(graph.persistenceDirtySet.has(legacyNode.id), true);
  assert.equal(graph.dirtySet.has(correctedNode.id), true);
  assert.equal(graph.persistenceDirtySet.has(correctedNode.id), true);
});


test("full-vector ECC decode is atomic when any RS block is uncorrectable", () => {
  const vector = Uint32Array.from([
    0x10203040, 0x50607080, 0x91a2b3c4, 0xd5e6f708,
    0x11223344, 0x55667788, 0x99aabbcc, 0xddeeff01,
  ]);
  const encoded = new Uint32Array(12);
  Bitwise.hdVectorECC_encode(vector, encoded);

  // Slice 0 has one correctable symbol; slice 1 has two uncorrectable symbols.
  encoded[0] ^= 0x0000005a;
  encoded[2] ^= 0x00000031;
  encoded[2] ^= 0x00002c00;

  const output = Uint32Array.from([
    0xaaaaaaaa, 0xbbbbbbbb, 0xcccccccc, 0xdddddddd,
    0xeeeeeeee, 0x12345678, 0x87654321, 0x55555555,
  ]);
  const originalOutput = output.slice();
  const result = Bitwise.hdVectorECC_decode(encoded, output);

  assert.equal(result.ok, false);
  assert.equal(result.failedSlice, 1);
  assert.equal(result.correctedSymbols, 1);
  assert.deepEqual([...output], [...originalOutput], "no earlier slice may be committed on partial failure");
});

test("WorkingMemory preserves uncorrectable current-version vectors and parity", () => {
  const originalTemporal = Bitwise.bitwiseTemporalDiscounting;
  const originalEncode = Bitwise.hdVectorECC_encode;
  const originalDecode = Bitwise.hdVectorECC_decode;
  const calls = [];
  const originalVector = Uint32Array.from([
    0x10203040, 0x50607080, 0x91a2b3c4, 0xd5e6f708,
    0x11223344, 0x55667788, 0x99aabbcc, 0xddeeff01,
  ]);
  const originalParity = new Uint32Array(12).fill(0x7b7b7b7b);

  try {
    Bitwise.hdVectorECC_decode = () => {
      calls.push("decode");
      return { ok: false, reason: "UNCORRECTABLE_MULTISYMBOL", failedSlice: 2, correctedSymbols: 0 };
    };
    Bitwise.bitwiseTemporalDiscounting = () => { calls.push("decay"); };
    Bitwise.hdVectorECC_encode = () => { calls.push("encode"); };

    const memory = Object.create(WorkingMemory.prototype);
    const node = {
      sdr: { b: originalVector.slice() },
      ecc: originalParity.slice(),
      eccVersion: 2,
      timestamp: Date.now(),
      blf: 0.5,
    };
    memory.nodes = new Map([["damaged", node]]);
    memory.computeRationalActivation = () => 1;

    memory.decay();

    assert.deepEqual(calls, ["decode"], "an uncorrectable vector must not be decayed or re-encoded");
    assert.deepEqual([...node.sdr.b], [...originalVector]);
    assert.deepEqual([...node.ecc], [...originalParity]);
    assert.equal(node.eccDecodeFailures, 1);
  } finally {
    Bitwise.bitwiseTemporalDiscounting = originalTemporal;
    Bitwise.hdVectorECC_encode = originalEncode;
    Bitwise.hdVectorECC_decode = originalDecode;
  }
});


test("GraphManager marks parity-only single-symbol repairs dirty even when SDR data is unchanged", () => {
  const sdr = SDR.acquire();
  try {
    sdr.b.set(Uint32Array.from([
      0x10203040, 0x50607080, 0x91a2b3c4, 0xd5e6f708,
      0x11223344, 0x55667788, 0x99aabbcc, 0xddeeff01,
    ]));
    const originalData = sdr.b.slice();
    const parity = sdr.getECCParity();
    const originalParity = parity.slice();
    parity[3] ^= 0x5b;

    const node = { id: "parity-only", sdr, ecc: parity, eccVersion: 2 };
    const graph = Object.create(GraphManager.prototype);
    graph.nodes = new Map([[node.id, node]]);
    graph.dirtySet = new Set();
    graph.persistenceDirtySet = new Set();

    const result = graph.verifyAndRepairECC();

    assert.deepEqual(result, { generateCount: 0, repairCount: 1 });
    assert.deepEqual([...sdr.b], [...originalData]);
    assert.deepEqual([...node.ecc], [...originalParity]);
    assert.equal(graph.dirtySet.has(node.id), true);
    assert.equal(graph.persistenceDirtySet.has(node.id), true);
  } finally {
    SDR.release(sdr);
  }
});
