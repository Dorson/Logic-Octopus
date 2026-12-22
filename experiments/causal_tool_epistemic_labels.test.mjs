import test from "node:test";
import assert from "node:assert/strict";

import { registerLogicTools } from "../src/tools/LogicTools.js";
import { BitwiseDoCalculus } from "../src/intel/BitwiseDoCalculus.js";
import { NaturalLanguageSynthesizer } from "../src/cognition/NaturalLanguageSynthesizer.js";
import { SDR } from "../src/core/structs.js";
import { bus } from "../src/bus.js";

function registerTools(agent) {
  const registered = new Map();
  const forge = {
    agent,
    _nat(name, handler, description = "", argsDef = []) {
      registered.set(name, { name, handler, description, argsDef });
    }
  };
  registerLogicTools(forge);
  return registered;
}

test("abductive_disentangle adapter exposes an unverified hypothesis, not a causal effect", async () => {
  const agent = {
    abductiveEngine: {
      async abductiveDisentangle() {
        return {
          verdict: "UNVERIFIED_HYPOTHESIS",
          abducedConfounder: "grounds",
          causalScore: 0.123,
          evidenceStatus: "UNVERIFIED",
          structuralSupport: {
            candidateToTreatment: true,
            candidateToOutcome: false,
            commonParentFork: false
          },
          interventionPerformed: false,
          graphMutated: false,
          theoryRevised: false,
          explanation: "Similarity-ranked candidate only; no intervention or independent validation."
        };
      }
    }
  };
  const tools = registerTools(agent);
  const tool = tools.get("abductive_disentangle");
  assert.ok(tool);

  assert.match(tool.description, /read-only/i);
  assert.match(tool.description, /exploratory/i);
  assert.match(tool.description, /does not perform.*intervention/i);
  assert.match(tool.description, /does not validate.*causal/i);

  const output = await tool.handler("rainfall | erosion | grounds may explain the association");
  assert.match(output, /Verdict: UNVERIFIED_HYPOTHESIS/);
  assert.match(output, /Evidence Status: UNVERIFIED/);
  assert.match(output, /Exploratory Ranking Score: 0\.123/);
  assert.match(output, /Structural Common-Parent Fork: NO/);
  assert.match(output, /Intervention Performed: NO/);
  assert.match(output, /External Outcome Measured: NO/);
  assert.match(output, /Graph Mutated: NO/);
  assert.match(output, /World Models Revised: NO/);
  assert.doesNotMatch(output, /Causal Score|causal effect|do-calculus confirmed/i);
});

test("pearl_do_calculus_evaluate adapter explicitly labels model-only simulation", () => {
  let calls = 0;
  const agent = {
    doCalculus: {
      evaluateIntervention(targetX, value, outcomeY) {
        calls += 1;
        assert.deepEqual([targetX, value, outcomeY], ["rainfall", "high", "erosion"]);
        return {
          causalEffectScore: 0.418,
          modelDivergenceScore: 0.418,
          backdoorsBlocked: 2,
          poincareDist: 0.717,
          simulationStatus: "MODEL_SIMULATION_ONLY",
          interventionPerformed: false,
          externalOutcomeMeasured: false,
          independentEvidenceValidated: false,
          validationReceiptIssued: false,
          graphMutated: false
        };
      }
    }
  };
  const tools = registerTools(agent);
  const tool = tools.get("pearl_do_calculus_evaluate");
  assert.ok(tool);

  assert.match(tool.description, /model-based/i);
  assert.match(tool.description, /does not apply.*external system/i);
  assert.match(tool.description, /does not measure.*post-intervention outcome/i);
  assert.match(tool.description, /does not mint.*validation receipt/i);

  const output = tool.handler("rainfall | high | erosion");
  assert.equal(calls, 1);
  assert.match(output, /Result Type: MODEL_SIMULATION_ONLY/);
  assert.match(output, /Model Divergence Score: 0\.418/);
  assert.match(output, /Internal Model Parent Paths Examined: 2/);
  assert.match(output, /External Intervention Applied: NO/);
  assert.match(output, /External Outcome Measured: NO/);
  assert.match(output, /Independent Evidence Validated: NO/);
  assert.match(output, /Validation Receipt Issued: NO/);
  assert.match(output, /Shared Knowledge Graph Mutated: NO/);
  assert.doesNotMatch(output, /Interventional Analysis|Causal Impact Score|intervention confirmed/i);
});

test("BitwiseDoCalculus returns model-simulation status and never crystallizes its prediction into the shared graph", () => {
  const originalCrystallize = NaturalLanguageSynthesizer.crystallizeSentenceToLattice;
  const crystallized = [];
  const events = [];
  const unsubscribe = bus.on("SYS_LOG", event => {
    if (event?.type === "CAUSAL_SIMULATION" || event?.type === "PEARL") events.push(event);
  });
  NaturalLanguageSynthesizer.crystallizeSentenceToLattice = (...args) => {
    crystallized.push(args);
  };

  const makeSdr = (fill) => {
    const sdr = SDR.acquire();
    sdr.b.fill(fill >>> 0);
    return sdr;
  };

  const targetSdr = makeSdr(0xffffffff);
  const middleSdr = makeSdr(0xffffffff);
  const bridgeSdr = makeSdr(0xffffffff);
  const outcomeSdr = makeSdr(0x00000000);
  const interventionSdr = makeSdr(0xffffffff);
  const graphMutations = [];
  const graph = {
    nodes: new Map(),
    addNeighbor(...args) { graphMutations.push(["add", args]); },
    removeNeighbor(...args) { graphMutations.push(["remove", args]); }
  };
  const engine = new BitwiseDoCalculus({ agent: { graph } });
  engine.causalNodes.set("rainfall", {
    sdr: targetSdr,
    parents: new Set(["weather-front"]),
    children: new Set(["middle"])
  });
  engine.causalNodes.set("middle", {
    sdr: middleSdr,
    parents: new Set(["rainfall"]),
    children: new Set(["bridge"])
  });
  engine.causalNodes.set("bridge", {
    sdr: bridgeSdr,
    parents: new Set(["middle"]),
    children: new Set(["erosion"])
  });
  engine.causalNodes.set("erosion", {
    sdr: outcomeSdr,
    parents: new Set(["bridge"]),
    children: new Set()
  });

  let result = null;
  try {
    result = engine.evaluateIntervention("rainfall", interventionSdr, "erosion");

    assert.equal(result.simulationStatus, "MODEL_SIMULATION_ONLY");
    assert.equal(result.interventionPerformed, false);
    assert.equal(result.externalOutcomeMeasured, false);
    assert.equal(result.independentEvidenceValidated, false);
    assert.equal(result.validationReceiptIssued, false);
    assert.equal(result.graphMutated, false);
    assert.equal(result.modelDivergenceScore, result.causalEffectScore);
    assert.equal(Number.isFinite(result.modelDivergenceScore), true);
    assert.equal(result.modelDivergenceScore > 0.35, true, "fixture must exercise the prior graph-crystallization threshold");
    assert.equal(engine.simulationsEvaluated, 1);
    assert.equal(engine.interventionsExecuted, undefined);
    assert.equal(crystallized.length, 0);
    assert.deepEqual(graphMutations, []);
    assert.equal(events.length, 1);
    assert.equal(events[0].type, "CAUSAL_SIMULATION");
    assert.match(events[0].msg, /MODEL_SIMULATION_ONLY/);
    assert.match(events[0].msg, /no external intervention was performed/i);
    assert.match(events[0].msg, /no external outcome was measured/i);
  } finally {
    NaturalLanguageSynthesizer.crystallizeSentenceToLattice = originalCrystallize;
    unsubscribe();
    SDR.release(result?.outcomeSDR);
    SDR.release(targetSdr);
    SDR.release(middleSdr);
    SDR.release(bridgeSdr);
    SDR.release(outcomeSdr);
    SDR.release(interventionSdr);
  }
});
