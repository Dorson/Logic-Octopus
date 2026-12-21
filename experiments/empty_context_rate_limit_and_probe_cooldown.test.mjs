import test from "node:test";
import assert from "node:assert/strict";

import { bus } from "../src/bus.js";
import { SDR } from "../src/core/structs.js";
import { ContextualTruthValidator } from "../src/intel/ContextualTruthValidator.js";
import { MetaCuriosityCurriculumEngine } from "../src/cognition/MetaCuriosityCurriculumEngine.js";
import { ThoughtLogger } from "../src/cognition/ThoughtLogger.js";

test("ContextualTruthValidator globally rate-limits empty-context inconclusive LOGIC logs across distinct concepts", () => {
  const originalNow = Date.now;
  let fakeNow = 100_000;
  Date.now = () => fakeNow;

  const logicLogs = [];
  const off = bus.on("SYS_LOG", (payload) => {
    if (payload?.type === "LOGIC") logicLogs.push(payload.msg);
  });

  const validator = new ContextualTruthValidator({ ctxSDR: null });
  try {
    const concepts = [
      "quantum lattice resonance",
      "thermal gradient drift",
      "acoustic wave damping",
      "magnetic flux inversion",
      "optical phase dispersion",
      "capillary pressure equilibrium",
    ];

    for (const concept of concepts) {
      const res = validator.validateTruthAndContext(concept, "global");
      assert.equal(res.epistemicStatus, "INTERNAL_CONTEXT_INCONCLUSIVE");
      assert.equal(res.claimTruthStatus, "UNVERIFIED");
      assert.equal(res.independentEvidenceValidated, false);
      assert.equal(res.isGlobalValid, false);
      fakeNow += 1_000;
    }

    assert.equal(
      logicLogs.length,
      1,
      `Expected only 1 empty-global LOGIC log across 6 distinct concepts within 30s, got ${logicLogs.length}`
    );

    // After the 30s global cooldown expires, a subsequent empty-global audit emits again.
    fakeNow += 31_000;
    const afterCooldown = validator.validateTruthAndContext("barometric shear stability", "global");
    assert.equal(afterCooldown.epistemicStatus, "INTERNAL_CONTEXT_INCONCLUSIVE");
    assert.equal(logicLogs.length, 2, "Expected empty-global LOGIC log after 30s cooldown elapsed");

    // Populating global context immediately clears the cooldown; non-empty statuses log immediately.
    const ctxSDR = SDR.sequence(["alpha", "beta", "gamma", "delta"]);
    validator.agent = { ctxSDR };
    try {
      const populated = validator.validateTruthAndContext("completely unrelated concept zzz", "global");
      assert.notEqual(
        populated.reasoning.includes("global context is empty"),
        true,
        "Populated context should not report empty global context"
      );
      assert.equal(
        logicLogs.length,
        3,
        "Populating global context must immediately clear empty-context throttling"
      );

      // An inconsistent verdict is never throttled even inside the 30s window.
      const prevCount = logicLogs.length;
      const conflictRes = validator.validateTruthAndContext("totally orthogonal token qqq", "global");
      if (conflictRes.epistemicStatus === "INTERNAL_CONTEXT_INCONSISTENT") {
        assert.equal(
          logicLogs.length,
          prevCount + 1,
          "INTERNAL_CONTEXT_INCONSISTENT must never be throttled"
        );
      }

      // Clearing global context again starts fresh without inheriting the old timestamp.
      validator.agent = { ctxSDR: null };
      const freshEmptyCount = logicLogs.length;
      const emptyAgain = validator.validateTruthAndContext("fresh empty check concept", "global");
      assert.equal(emptyAgain.epistemicStatus, "INTERNAL_CONTEXT_INCONCLUSIVE");
      assert.equal(
        logicLogs.length,
        freshEmptyCount + 1,
        "First empty-global check after context was previously populated must log immediately"
      );
    } finally {
      SDR.release(ctxSDR);
    }
  } finally {
    off();
    validator.destroy();
    Date.now = originalNow;
  }
});

test("MetaCuriosityCurriculumEngine applies per-target cooldown to CURRICULUM_PROBE logs without suppressing probe returns", () => {
  const originalNow = Date.now;
  const originalLog = ThoughtLogger.log;
  let fakeNow = 500_000;
  Date.now = () => fakeNow;

  const probeLogs = [];
  const emittedProbes = [];
  ThoughtLogger.log = (type, msg, category) => {
    if (type === "CURRICULUM_PROBE") probeLogs.push({ msg, category });
  };
  const off = bus.on("CURRICULUM_PROBE_GENERATED", (probe) => {
    emittedProbes.push(probe);
  });

  const engine = new MetaCuriosityCurriculumEngine(null);
  try {
    // Repeated invalid-label fallbacks resolve to "Thermal Dissipation Boundary".
    for (let i = 0; i < 6; i++) {
      const probe = engine.generateCuriosityProbe(`tool:probe_${i}`);
      assert.equal(probe.targetNode, "Thermal Dissipation Boundary");
      assert.ok(probe.query.length > 0);
      fakeNow += 2_000;
    }

    assert.equal(emittedProbes.length, 6, "All probe events must still be emitted");
    assert.equal(engine.generatedProbeCount, 6, "Probe counter must still increment");
    assert.equal(
      probeLogs.length,
      1,
      `Expected 1 CURRICULUM_PROBE log for repeated fallback target inside 30s cooldown, got ${probeLogs.length}`
    );

    // A distinct valid target logs immediately without waiting for the fallback cooldown.
    const distinct = engine.generateCuriosityProbe("Synaptic Plasticity Rewiring");
    assert.equal(distinct.targetNode, "Synaptic Plasticity Rewiring");
    assert.equal(probeLogs.length, 2, "Distinct curiosity target must log immediately");

    // Once the 30s cooldown expires, the fallback target can log again.
    fakeNow += 31_000;
    const afterCooldown = engine.generateCuriosityProbe("file:tmp_123");
    assert.equal(afterCooldown.targetNode, "Thermal Dissipation Boundary");
    assert.equal(probeLogs.length, 3, "Target must log again after cooldown expires");
  } finally {
    off();
    ThoughtLogger.log = originalLog;
    Date.now = originalNow;
  }
});
