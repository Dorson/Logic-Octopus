import test from "node:test";
import assert from "node:assert/strict";
import { installLiveCognitiveSelectorObserver } from "./live_cognitive_selector_observer.mjs";

function setup({ maxEvents = 20, maxCandidatesPerBatch = 96, maxRankedCandidates = 64, candidateCount = 1 } = {}) {
  const oldWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
  const calls = { gather: 0, evaluate: 0, select: 0, chain: 0, hypothesis: 0, tools: 0 };
  const provenance = new WeakMap();
  const graphNode = {
    id: "graph-node-1", lbl: "graph frontier item", oIds: ["target-1", "target-2", "missing-target"],
    oNames: ["causal target", "associated target", "missing target"],
    oRels: ["causes", "assoc", "synonymous_octet"],
  };
  const graphNodes = new Map([
    ["one", {}], [graphNode.id, graphNode], ["target-1", {}], ["target-2", {}],
  ]);
  const candidates = Array.from({ length: candidateCount }, (_, index) => {
    const candidate = Object.freeze({
      seed: index ? "Graph frontier item " + index : "Investigate airflow calibration against active user goal",
      type: "EMPIRICAL_GROUNDING", source: "SPOOFED", producer: "SPOOFED",
      ...(index ? {
        node: graphNode,
        structuredCausalHypothesis: {
          claimId: "fact:graph frontier item:causes:positive:causal target",
          subject: "graph frontier item", verb: "causes", object: "causal target",
          locator: "", polarity: "positive", source: "structured",
          epistemicStatus: "UNVERIFIED_STRUCTURED_ASSUMPTION", independentEvidence: false,
        },
      } : {}),
    });
    provenance.set(candidate, Object.freeze({
      candidateId: "trusted-" + index, batchId: "batch-7", candidateIndex: index,
      source: "AUTONOMOUS", producer: index ? "GRAPH_FRONTIER" : "ACTIVE_GOAL",
      taskId: index ? null : "task-17", taskIds: index ? [] : ["task-17"], taskGoalId: index ? null : "goal-1",
    }));
    return candidate;
  });
  const selector = {
    minUsefulWorkThreshold: 0.32,
    getCandidateProvenance(candidate) { return provenance.get(candidate) || null; },
    gatherCandidateInquiries(...args) { calls.gather++; this.gatherArgs = args; return candidates; },
    evaluateCandidateInquiries(items, ...args) {
      calls.evaluate++; this.evaluationArgs = [items, ...args];
      return items.map((item, index) => ({
        ...item, compositeScore: 0.91 - index / 100, expectedEvidenceGain: 0.62,
        epistemicUncertainty: 0.71, curiosityDrive: 0.21, verificationYield: 0.5,
        goalAlignment: 0.83, taskContextAlignment: 0.76, circularityScore: 0.12,
        circularityPenalty: 0, orthogonalOverlapPenalty: 0.04, superficialPenaltyScale: 0,
        mdlEval: { policyId: "MDL_PARATAXIS", efe: 0.2, compressionRatioPct: 25, semanticFidelityPct: 94 },
        sdr: { b: new Uint8Array(32).fill(255) },
      }));
    },
    selectNextInquiry(...args) {
      calls.select++; this.selectArgs = args;
      const candidates = this.gatherCandidateInquiries({ unchanged: true });
      const best = this.evaluateCandidateInquiries(candidates)[0];
      const inquiry = Object.freeze({
        seed: best.seed, rawSeed: best.seed, type: best.type,
        compositeScore: best.compositeScore, expectedEvidenceGain: best.expectedEvidenceGain,
        epistemicUncertainty: best.epistemicUncertainty, curiosityDrive: best.curiosityDrive,
        verificationYield: best.verificationYield, goalAlignment: best.goalAlignment,
        taskContextAlignment: best.taskContextAlignment, circularityScore: best.circularityScore,
        circularityPenalty: best.circularityPenalty, orthogonalOverlapPenalty: best.orthogonalOverlapPenalty,
        superficialPenaltyScale: best.superficialPenaltyScale, sdr: best.sdr,
      });
      provenance.set(inquiry, provenance.get(candidates[0]));
      return { hasUsefulWork: true, inquiry, reason: "HIGH_EVIDENCE_INQUIRY_SELECTED", topScore: best.compositeScore };
    },
  };
  let resolveOriginal;
  const originalPromise = new Promise(resolve => { resolveOriginal = resolve; });
  const hypothesisResult = Object.freeze({ hypothesisProbe: "preserved-result" });
  const cognitionManager = {
    _generateHypothesis(...args) {
      calls.hypothesis++;
      this.hypothesisArgs = args;
      if (args[0] && args[0].shouldThrow) throw args[0].error;
      if (args[0] && args[0].stopBeforeEvaluation) return undefined;
      const candidate = Object.freeze({
        seed: "Investigate relationship between alpha and graph frontier item",
        concept: graphNode.lbl,
        node: graphNode,
        type: "CAUSAL_TEST",
        sdr: { b: new Uint8Array(32).fill(1) },
      });
      this.evaluatedHypothesis = selector.evaluateCandidateInquiries([candidate]);
      return hypothesisResult;
    },
  };
  const chain = { formulateThoughtChain(...args) { calls.chain++; this.chainArgs = args; return originalPromise; } };
  const tunerCalls = [];
  const metaTuner = {
    currentRegime: "INITIALIZING",
    params: { usefulWorkThreshold: 0.25 },
    history: [],
    totalAdjustments: 0,
    recordStep(evidenceGain, entropyDelta, metadata = {}) {
      const row = { evidenceGain, entropyDelta, metadata };
      tunerCalls.push(row);
      this.history.push(row);
      return row;
    },
  };
  const capture = {
    startedAt: performance.now(), sysLog: [], qaAssessments: [], qaSkippedSummaries: [],
    cognitivePolicy: { hookAvailability: {} },
  };
  globalThis.window = {
    Octopus: {
      thoughtSelector: selector, thoughtChain: chain, cognition: cognitionManager, curiosity: 0.21, boredom: 0.97,
      dialogue: { activeSubject: "test subject" },
      metaprocess: { goalManager: { goals: [{ id: "goal-1", desc: "test goal", drive: "user_task", priority: 0.9 }] } },
      graph: { nodes: graphNodes },
      metaLearner: { dynamicMetaTuner: metaTuner },
      shifts: 0,
    },
    __liveCognitiveOutputTest: capture,
  };
  const installation = installLiveCognitiveSelectorObserver({ maxEvents, maxCandidatesPerBatch, maxRankedCandidates, maxSeedChars: 80 });
  return {
    selector, chain, cognitionManager, hypothesisResult, graphNodes, calls, candidates, capture,
    metaTuner, tunerCalls, installation, originalPromise, resolveOriginal,
    restore() { if (oldWindow) Object.defineProperty(globalThis, "window", oldWindow); else delete globalThis.window; },
  };
}

test("meta-tuner observer delegates once and preserves the measured zero input", () => {
  const env = setup();
  try {
    assert.equal(env.installation.installed, true);
    const result = env.metaTuner.recordStep(0, -0.045, {
      status: "VERIFIED",
      type: "EMPIRICAL_GROUNDING",
      seed: "checked zero-gain outcome",
    });
    assert.equal(env.tunerCalls.length, 1);
    assert.equal(env.metaTuner.history.length, 1);
    assert.equal(result.evidenceGain, 0);
    const trace = env.capture.cognitivePolicy.selectorTrace;
    assert.equal(trace.metaTunerObservations.length, 1);
    assert.equal(trace.metaTunerObservations[0].source, "EPISTEMIC_INQUIRY");
    assert.equal(trace.metaTunerObservations[0].evidenceGain, 0);
    assert.equal(trace.metaTunerObservations[0].metadata.status, "VERIFIED");
    assert.equal(trace.instrumentationErrors.length, 0);
  } finally { env.restore(); }
});

test("CognitionManager hypothesis probe records direct causal-labelled evaluation without changing execution", () => {
  const env = setup({ candidateCount: 2 });
  try {
    assert.equal(env.installation.installed, true);
    assert.equal(env.installation.hookAvailability.cognitionManagerHypothesis, true);
    const args = [{ deterministicProbe: true }];
    const returned = env.cognitionManager._generateHypothesis(...args);
    assert.equal(returned, env.hypothesisResult);
    assert.equal(env.calls.hypothesis, 1);
    assert.equal(env.cognitionManager.hypothesisArgs[0], args[0]);
    assert.equal(env.calls.evaluate, 1);
    const trace = env.capture.cognitivePolicy.selectorTrace;
    assert.equal(trace.cognitionManagerHypothesisCalls.length, 1);
    assert.equal(trace.cognitionManagerHypothesisCalls[0].directCandidateEvaluationDelta, 1);
    assert.equal(trace.cognitionManagerHypothesisCalls[0].threw, false);
    assert.equal(trace.cognitionManagerHypothesisCalls[0].graphNodeDelta, 0);
    assert.equal(trace.cognitionManagerHypothesisCalls[0].shiftDelta, 0);
    assert.equal(trace.cognitionManagerHypothesisEvaluations.length, 1);
    const direct = trace.cognitionManagerHypothesisEvaluations[0].evaluations[0];
    assert.equal(direct.input.type, "CAUSAL_TEST");
    assert.match(direct.input.seed, /^Investigate relationship between /);
    assert.equal(direct.input.structuredCausalHypothesis, null);
    assert.deepEqual(direct.input.graphSupport.outgoingRelationTypes, ["causes", "assoc", "synonymous_octet"]);
    assert.equal(direct.evaluation.type, "CAUSAL_TEST");
    assert.equal(direct.evaluation.isMerelyInterestingAssociation, false);
    assert.deepEqual([...env.candidates[1].node.oIds], ["target-1", "target-2", "missing-target"]);
    assert.deepEqual([...env.candidates[1].node.oRels], ["causes", "assoc", "synonymous_octet"]);
    assert.equal(env.capture.cognitivePolicy.selectorTrace.instrumentationErrors.length, 0);
  } finally { env.restore(); }
});

test("CognitionManager hypothesis probe distinguishes an early return from selector evaluation", () => {
  const env = setup();
  try {
    assert.equal(env.cognitionManager._generateHypothesis({ stopBeforeEvaluation: true }), undefined);
    const trace = env.capture.cognitivePolicy.selectorTrace;
    assert.equal(trace.cognitionManagerHypothesisCalls.length, 1);
    assert.equal(trace.cognitionManagerHypothesisCalls[0].threw, false);
    assert.equal(trace.cognitionManagerHypothesisCalls[0].directCandidateEvaluationDelta, 0);
    assert.equal(trace.cognitionManagerHypothesisEvaluations.length, 0);
    assert.equal(env.calls.evaluate, 0);
    assert.equal(trace.instrumentationErrors.length, 0);
  } finally { env.restore(); }
});

test("CognitionManager hypothesis probe preserves thrown errors and records the failure", () => {
  const env = setup();
  try {
    const expected = new Error("hypothesis probe sentinel");
    assert.throws(
      () => env.cognitionManager._generateHypothesis({ shouldThrow: true, error: expected }),
      error => error === expected
    );
    const trace = env.capture.cognitivePolicy.selectorTrace;
    assert.equal(trace.cognitionManagerHypothesisCalls.length, 1);
    assert.equal(trace.cognitionManagerHypothesisCalls[0].threw, true);
    assert.equal(trace.cognitionManagerHypothesisCalls[0].error, expected.message);
    assert.equal(trace.cognitionManagerHypothesisCalls[0].directCandidateEvaluationDelta, 0);
    assert.equal(trace.instrumentationErrors.length, 0);
  } finally { env.restore(); }
});

test("trusted provenance, score decomposition and selection-to-chain lineage are captured", async () => {
  const env = setup();
  try {
    assert.equal(env.installation.installed, true);
    const args = { marker: "selection" };
    const selection = env.selector.selectNextInquiry(args);
    assert.equal(env.selector.selectArgs[0], args);
    assert.equal(env.calls.select, 1);
    assert.equal(env.calls.gather, 1);
    assert.equal(env.calls.evaluate, 1);
    const options = { marker: "chain-options" };
    const returned = env.chain.formulateThoughtChain(selection.inquiry.seed, options);
    assert.equal(returned, env.originalPromise);
    assert.equal(env.chain.chainArgs[1], options);
    assert.equal(env.calls.tools, 0);
    env.resolveOriginal({
      success: true, chainId: 42, verificationStatus: "INTERNAL_SUPPORT",
      internalProgressScore: 0.77, mindChangedCount: 0,
      toolsSelected: ["EPISTEMIC_GAP", "CAUSAL_LOGIC"],
      conclusion: "internally supported, not independently verified",
      nextThoughtSeed: "find independent evidence", elapsedMs: 42,
    });
    await env.originalPromise;
    await Promise.resolve();
    const trace = env.capture.cognitivePolicy.selectorTrace;
    assert.equal(trace.candidateBatches[0].candidates[0].candidateId, "trusted-0");
    assert.equal(trace.candidateBatches[0].candidates[0].producer, "ACTIVE_GOAL");
    assert.equal(trace.candidateBatches[0].candidates[0].source, "AUTONOMOUS");
    assert.notEqual(trace.candidateBatches[0].candidates[0].source, "SPOOFED");
    assert.equal(trace.evaluationBatches[0].rankedCandidates[0].taskContextAlignment, 0.76);
    assert.equal(trace.selections[0].selected.candidateId, "trusted-0");
    assert.equal(trace.selections[0].selected.taskId, "task-17");
    assert.equal(trace.selections[0].selected.goalAlignment, 0.83);
    assert.equal(trace.selections[0].selected.curiosityDrive, 0.21);
    assert.equal(trace.selections[0].selected.verificationYield, 0.5);
    assert.equal(trace.selections[0].linkedChainId, 42);
    assert.equal(trace.thoughtChains[0].selectionId, trace.selections[0].selectionId);
    assert.equal(trace.thoughtChains[0].selectedProducer, "ACTIVE_GOAL");
    assert.equal(trace.thoughtChains[0].verificationStatus, "INTERNAL_SUPPORT");
    assert.deepEqual(trace.thoughtChains[0].toolsSelected, ["EPISTEMIC_GAP", "CAUSAL_LOGIC"]);
    assert.equal(trace.instrumentationErrors.length, 0);
    assert.equal(JSON.stringify(trace).includes("255,255,255"), false);
  } finally { env.restore(); }
});

test("bounded graph-support telemetry records outgoing relation types and target existence without mutation", () => {
  const env = setup({ candidateCount: 2 });
  try {
    const graphNode = env.candidates[1].node;
    const before = {
      ids: [...graphNode.oIds],
      names: [...graphNode.oNames],
      relations: [...graphNode.oRels],
    };
    env.selector.gatherCandidateInquiries();
    const batch = env.capture.cognitivePolicy.selectorTrace.candidateBatches[0];
    const candidate = batch.candidates.find(item => item.producer === "GRAPH_FRONTIER");
    assert.ok(candidate);
    assert.deepEqual(candidate.structuredCausalHypothesis, {
      claimId: "fact:graph frontier item:causes:positive:causal target",
      subject: "graph frontier item", verb: "causes", object: "causal target",
      locator: "", polarity: "positive", source: "structured",
      epistemicStatus: "UNVERIFIED_STRUCTURED_ASSUMPTION", independentEvidence: false,
    });
    assert.deepEqual(candidate.graphSupport, {
      nodeId: "graph-node-1",
      nodeLabel: "graph frontier item",
      activeGraphNode: true,
      outgoingRelationCount: 3,
      outgoingRelationTypes: ["causes", "assoc", "synonymous_octet"],
      outgoingTargets: [
        { exists: true, label: "causal target", relation: "causes" },
        { exists: true, label: "associated target", relation: "assoc" },
        { exists: false, label: "missing target", relation: "synonymous_octet" },
      ],
      truncatedTargetCount: 0,
    });
    env.selector.evaluateCandidateInquiries(env.candidates);
    const ranked = env.capture.cognitivePolicy.selectorTrace.evaluationBatches[0].rankedCandidates
      .find(item => item.producer === "GRAPH_FRONTIER");
    assert.deepEqual(ranked.graphSupport, candidate.graphSupport);
    assert.deepEqual(ranked.structuredCausalHypothesis, candidate.structuredCausalHypothesis);
    assert.deepEqual(graphNode.oIds, before.ids);
    assert.deepEqual(graphNode.oNames, before.names);
    assert.deepEqual(graphNode.oRels, before.relations);
    assert.equal(env.capture.cognitivePolicy.selectorTrace.instrumentationErrors.length, 0);
  } finally { env.restore(); }
});

test("capture limits are enforced and truncation is counted", () => {
  const env = setup({ maxEvents: 1, maxCandidatesPerBatch: 2, maxRankedCandidates: 1, candidateCount: 4 });
  try {
    env.selector.gatherCandidateInquiries();
    env.selector.gatherCandidateInquiries();
    env.selector.evaluateCandidateInquiries(env.candidates);
    env.selector.evaluateCandidateInquiries(env.candidates);
    const trace = env.capture.cognitivePolicy.selectorTrace;
    assert.equal(trace.candidateBatches.length, 1);
    assert.equal(trace.evaluationBatches.length, 1);
    assert.equal(trace.droppedEvents.candidateBatches, 1);
    assert.equal(trace.droppedEvents.evaluationBatches, 1);
    assert.equal(trace.droppedCandidates.gathered, 4);
    assert.equal(trace.droppedCandidates.evaluated, 6);
    assert.equal(trace.candidateBatches[0].candidates.length, 2);
    assert.equal(trace.evaluationBatches[0].rankedCandidates.length, 1);
  } finally { env.restore(); }
});

test("wrappers preserve this, arguments, original results and do not call tools", async () => {
  const env = setup();
  try {
    const marker = { exact: true };
    const list = env.selector.gatherCandidateInquiries(marker);
    assert.equal(list, env.candidates);
    assert.equal(env.selector.gatherArgs[0], marker);
    const context = Object.freeze({ semanticContext: true });
    env.selector.evaluateCandidateInquiries(list, context);
    assert.equal(env.selector.evaluationArgs[0], list);
    assert.equal(env.selector.evaluationArgs[1], context);
    const selected = env.selector.selectNextInquiry({ pass: 1 });
    const promise = env.chain.formulateThoughtChain(selected.inquiry.seed, { preserve: true });
    assert.equal(promise, env.originalPromise);
    assert.equal(env.calls.gather, 2);
    assert.equal(env.calls.evaluate, 2);
    assert.equal(env.calls.select, 1);
    assert.equal(env.calls.chain, 1);
    assert.equal(env.calls.tools, 0);
    env.resolveOriginal({ success: true, chainId: 1, toolsSelected: [] });
    await env.originalPromise;
    await Promise.resolve();
    assert.equal(env.capture.cognitivePolicy.selectorTrace.instrumentationErrors.length, 0);
  } finally { env.restore(); }
});

test("repeat installation is idempotent and missing hooks stay visible", () => {
  const env = setup();
  try {
    const second = installLiveCognitiveSelectorObserver();
    assert.equal(second.alreadyInstalled, true);
    assert.equal(second.installed, true);
    env.selector.gatherCandidateInquiries();
    assert.equal(env.capture.cognitivePolicy.selectorTrace.candidateBatches.length, 1);
  } finally { env.restore(); }
});
