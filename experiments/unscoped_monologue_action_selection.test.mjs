import test from "node:test";
import assert from "node:assert/strict";

import { BitIntel } from "../src/BitIntel.js";
import { HierarchicalBinder } from "../src/HierarchicalBinder.js";
import { SDR } from "../src/core/structs.js";
import { registerLogicTools } from "../src/tools/LogicTools.js";

test("bit_inner_monologue turns a non-operational analogy into fs_read using a weak descriptor match and seed fallback", async t => {
  const saved = {
    dmn: BitIntel.dmn,
    sdm: BitIntel.sdm,
    findNeighbors: BitIntel.findNeighbors,
    deductor: BitIntel.deductor,
    grammar: BitIntel.grammar,
    inference: BitIntel.inference,
    truthValidator: BitIntel.truthValidator,
    sdrAcquire: SDR.acquire,
    sdrSimHash: SDR.simHash,
    sdrRelease: SDR.release,
    encodeSentenceSDR: HierarchicalBinder.encodeSentenceSDR,
  };
  const dreamSDR = { b: new Uint32Array(8), i: new Uint32Array(8) };
  const recalledSDR = { b: new Uint32Array(8), i: new Uint32Array(8) };
  const toolDescriptionSDR = { b: new Uint32Array(8), i: new Uint32Array(8) };
  const thoughtSDR = {
    b: new Uint32Array(8),
    i: new Uint32Array(8),
    hybridSimilarity(other) {
      assert.equal(other, toolDescriptionSDR);
      return 0.16; // Just above the production > 0.15 action threshold.
    },
  };
  const seedNode = {
    id: "graph-tme",
    lbl: "tme",
    sdr: { b: new Uint32Array(8), i: new Uint32Array(8) },
    oIds: [],
    act: 1,
    blf: 0.8,
  };
  const queuedTasks = [];
  const handlers = new Map();
  const forge = {
    agent: {
      graph: {
        nodes: new Map([[seedNode.id, seedNode]]),
      },
      generateSentence() {
        return "Tme clusters a semantic pattern.";
      },
      analogyEngine: {
        discoverAnalogy() {
          return {
            targetLabel: "heat",
            mappingRule: "isomorphic_analogy",
            similarity: 0.47,
          };
        },
      },
      metaprocess: {
        goalManager: {
          enqueueTask(description, tool, args) {
            queuedTasks.push({ description, tool, args });
          },
        },
      },
    },
    registry: new Map([
      ["fs_read", {
        desc: "Reads the full content of a text file from the Virtual File System (VFS).",
        argsDef: [{ name: "path", type: "string", desc: "The absolute path to the file" }],
      }],
    ]),
    _nat(name, fn) {
      handlers.set(name, fn);
    },
  };

  t.after(() => {
    BitIntel.dmn = saved.dmn;
    BitIntel.sdm = saved.sdm;
    BitIntel.findNeighbors = saved.findNeighbors;
    BitIntel.deductor = saved.deductor;
    BitIntel.grammar = saved.grammar;
    BitIntel.inference = saved.inference;
    BitIntel.truthValidator = saved.truthValidator;
    SDR.acquire = saved.sdrAcquire;
    SDR.simHash = saved.sdrSimHash;
    SDR.release = saved.sdrRelease;
    HierarchicalBinder.encodeSentenceSDR = saved.encodeSentenceSDR;
  });

  BitIntel.dmn = {
    state: new Uint32Array(8),
    seed() {},
    step() {},
  };
  BitIntel.sdm = {
    read() { return recalledSDR; },
    write() {},
  };
  BitIntel.findNeighbors = () => [seedNode];
  BitIntel.deductor = { async runEpistemicFlywheel() {} };
  BitIntel.grammar = null;
  BitIntel.inference = { suggestArgs() { return null; } };
  BitIntel.truthValidator = null;

  SDR.acquire = () => dreamSDR;
  SDR.simHash = () => toolDescriptionSDR;
  SDR.release = () => {};
  HierarchicalBinder.encodeSentenceSDR = () => thoughtSDR;

  registerLogicTools(forge);
  const innerMonologue = handlers.get("bit_inner_monologue");
  assert.equal(typeof innerMonologue, "function", "the real LogicTools handler must be registered");

  const result = await innerMonologue("");

  assert.match(result, /Tme clusters a semantic pattern/);
  assert.match(result, /Analogous to heat via isomorphic_analogy/);
  assert.match(result, /Action: fs_read\(tme\)/);
  assert.deepEqual(queuedTasks, [{
    description: "Operate fs_read on tme",
    tool: "fs_read",
    args: "tme",
  }]);
});
