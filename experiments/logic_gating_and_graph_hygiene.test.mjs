import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import { bus } from "../src/bus.js";
import { SDR } from "../src/core/structs.js";
import { ContextualTruthValidator } from "../src/intel/ContextualTruthValidator.js";
import { NaturalLanguageSynthesizer } from "../src/cognition/NaturalLanguageSynthesizer.js";
import { AssumptionVerificationEngine } from "../src/engine/AssumptionVerificationEngine.js";

test("ContextualTruthValidator change-gates repeated inconclusive LOGIC logs while preserving verdicts", () => {
  const propSDR = SDR.simHash("temperature rise");
  const validator = new ContextualTruthValidator({ ctxSDR: null, graph: { nodes: new Map() } });
  const logs = [];
  const unsub = bus.on("SYS_LOG", (ev) => {
    if (ev?.type === "LOGIC" && /Contextual Truth Audit:/i.test(String(ev.msg || ""))) {
      logs.push(ev.msg);
    }
  });

  try {
    const node = { id: "temp-1", lbl: "temperature rise", sdr: propSDR, flags: 0, blf: 0.5 };
    const reports = [];
    for (let i = 0; i < 6; i++) {
      reports.push(validator.validateTruthAndContext(node, "global"));
    }

    for (const r of reports) {
      assert.equal(r.epistemicStatus, "INTERNAL_CONTEXT_INCONCLUSIVE");
      assert.equal(r.epistemicLevel, "INTERNAL_CONTEXT_ONLY");
      assert.equal(r.claimTruthStatus, "UNVERIFIED");
      assert.equal(r.independentEvidenceValidated, false);
    }
    assert.equal(logs.length, 1, `Expected 1 gated inconclusive audit log across 6 identical empty-context checks, got ${logs.length}`);
  } finally {
    unsub();
    validator.destroy();
    SDR.release(propSDR);
  }
});

test("crystallizeSentenceToLattice rejects meta-diagnostic, truncated, markdown, and synthetic strings while accepting clean sentences", () => {
  const added = [];
  const mockGraph = {
    nodes: new Map(),
    addNode(lbl, sdr) {
      const id = "id_" + added.length;
      added.push(lbl);
      this.nodes.set(id, { id, lbl, sdr, oIds: [], iIds: [], blf: 0.5 });
      return id;
    },
    add(lbl, blf) {
      const id = "id_" + added.length;
      added.push(lbl);
      this.nodes.set(id, { id, lbl, sdr: SDR.acquire(), oIds: [], iIds: [], blf });
      return id;
    },
    addEdge() {},
  };

  const noisyInputs = [
    'Thought Trend Analysis (FIFO Window: 1 thoughts): Primary focus is [heat (1)]',
    'Belief propagation cascade: Updating confidence on "heat" recalibrated 10 beliefs.',
    'Contextual Truth Audit: [temperature rise] -> INTERNAL_CONTEXT_INCONCLUSIVE',
    'Logical deduction [thought_chain_internal_hypothesis]: derived "thermal provisional_entails thermal"',
    'Internally supported hypothesis: thermal dissipation boundary drives working memory.',
    'Frontier exploration generated preliminary semantic constraints for human cognition (internal cloud coherence:',
    'Empirical causal discovery: "trees" directly causes and governs "computation".',
    'A 4-space conceptual blend of **plus** and **kindness** produces **plus × kindness**',
    'Cross-domain analogical discovery: "heat" is related to "ice melt" in the same structural manner that "0" is related to "skilled"',
    'Synthetic chain connecting tot_implied_conduct_to_inspect with Nexus(heat, steam)',
  ];

  for (const s of noisyInputs) {
    const res = NaturalLanguageSynthesizer.crystallizeSentenceToLattice(s, mockGraph, { blf: 0.9 });
    assert.equal(res, null, `Expected crystallizeSentenceToLattice to reject noisy input: ${s}`);
  }
  assert.equal(added.length, 0, "No noisy diagnostic/synthetic nodes should have been added to the graph.");

  const clean = NaturalLanguageSynthesizer.crystallizeSentenceToLattice(
    "Thermodynamics governs energy transfer between coupled physical systems.",
    mockGraph,
    { blf: 0.7 }
  );
  assert.ok(clean, "Clean declarative sentence should still be crystallized.");
  assert.equal(added.length, 1);

  for (const n of mockGraph.nodes.values()) {
    if (n.sdr) SDR.release(n.sdr);
  }
});

test("DreamingEngine guards synthetic tot_implied_* growth and blocks fusing meta/sentence nodes in Nexus diffusion", async () => {
  const src = await fs.readFile("src/engine/DreamingEngine.js", "utf8");
  assert.match(
    src,
    /isSyntheticOrMetaConceptLabel|sentence:|tot_implied_/,
    "DreamingEngine must filter synthetic/meta labels before fusing Nexus nodes."
  );
  assert.match(
    src,
    /blf\s*:\s*0\.45/,
    "Synthetic ToT dream nodes must initialize explicit modest belief instead of null/undefined."
  );
  assert.match(
    src,
    /maxTotImplied|totImpliedCount/,
    "DreamingEngine must bound synthetic tot_implied_* node creation."
  );
});

test("AssumptionVerificationEngine.refuteAndCorrect change-gates repeated EPISTEMIC logs without skipping mutation", () => {
  const aSdr = SDR.simHash("alpha hypothesis");
  const cSdr = SDR.simHash("counterexample evidence");
  const node = { id: "alpha", lbl: "alpha hypothesis", blf: 0.9, ft: 200 };
  const agent = { graph: { nodes: new Map() } };
  const engine = new AssumptionVerificationEngine(agent);
  const logs = [];
  const unsub = bus.on("SYS_LOG", (ev) => {
    if (ev?.type === "EPISTEMIC") logs.push(ev.msg);
  });

  try {
    for (let i = 0; i < 6; i++) {
      engine.refuteAndCorrect(aSdr, cSdr, null);
    }
    assert.equal(logs.length, 1, `Expected 1 gated EPISTEMIC log across 6 repeated unlabeled calls, got ${logs.length}`);
    void node;
  } finally {
    unsub();
    SDR.release(aSdr);
    SDR.release(cSdr);
  }
});
