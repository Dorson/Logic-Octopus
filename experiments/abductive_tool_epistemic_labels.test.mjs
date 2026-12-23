import test from "node:test";
import assert from "node:assert/strict";

import { registerLogicTools } from "../src/tools/LogicTools.js";

function getAbductiveTool(result) {
  const agent = {
    abductiveEngine: {
      async abductiveDisentangle(treatment, outcome, premise) {
        assert.deepEqual([treatment, outcome, premise], [
          "rainfall",
          "erosion",
          "grounds may explain the association",
        ]);
        return result;
      },
    },
  };
  const registered = new Map();
  registerLogicTools({
    agent,
    _nat(name, handler, description = "", argsDef = []) {
      registered.set(name, { name, handler, description, argsDef });
    },
  });
  const tool = registered.get("abductive_disentangle");
  assert.ok(tool, "abductive_disentangle must be registered");
  return tool;
}

test("abductive_disentangle labels observational output as unverified and read-only", async () => {
  const tool = getAbductiveTool({
    verdict: "UNVERIFIED_HYPOTHESIS",
    abducedConfounder: "grounds",
    causalScore: 0.123,
    evidenceStatus: "UNVERIFIED",
    structuralSupport: {
      candidateToTreatment: true,
      candidateToOutcome: false,
      commonParentFork: false,
    },
    interventionPerformed: false,
    externalOutcomeMeasured: false,
    graphMutated: false,
    theoryRevised: false,
    explanation: "Similarity-ranked candidate only; no intervention or independent validation.",
  });

  assert.match(tool.description, /read-only/i);
  assert.match(tool.description, /exploratory/i);
  assert.match(tool.description, /unverified/i);
  assert.match(tool.description, /not a causal effect or probability/i);
  assert.match(tool.description, /does not perform an intervention/i);
  assert.match(tool.description, /does not measure an external outcome/i);
  assert.match(tool.description, /does not independently validate/i);
  assert.match(tool.description, /does not mutate causal graph edges/i);
  assert.match(tool.description, /does not revise World Models/i);

  const output = await tool.handler(
    "rainfall | erosion | grounds may explain the association",
  );
  assert.match(output, /Verdict: UNVERIFIED_HYPOTHESIS/);
  assert.match(output, /Evidence Status: UNVERIFIED/);
  assert.match(output, /Exploratory Ranking Score: 0\.123/);
  assert.match(output, /Structural Common-Parent Fork: NO/);
  assert.match(output, /Intervention Performed: NO/);
  assert.match(output, /External Outcome Measured: NO/);
  assert.match(output, /Graph Mutated: NO/);
  assert.match(output, /World Models Revised: NO/);
  assert.match(output, /no intervention or independent validation/i);
  assert.doesNotMatch(output, /Causal Score|Causal Impact Score|causal probability/i);
});

test("abductive_disentangle adapter fails closed on incomplete engine telemetry", async () => {
  const tool = getAbductiveTool({
    verdict: "UNRESOLVED",
    abducedConfounder: null,
    evidenceStatus: "UNVERIFIED",
    structuralSupport: null,
    interventionPerformed: false,
    graphMutated: false,
    theoryRevised: false,
    explanation: "No validated causal conclusion is available.",
  });
  const output = await tool.handler(
    "rainfall | erosion | grounds may explain the association",
  );

  assert.match(output, /Verdict: UNRESOLVED/);
  assert.match(output, /Abduced Confounder: None/);
  assert.match(output, /Exploratory Ranking Score: N\/A/);
  assert.match(output, /Structural Common-Parent Fork: NO/);
  assert.match(output, /Intervention Performed: NO/);
  assert.match(output, /External Outcome Measured: NO/);
  assert.match(output, /Graph Mutated: NO/);
  assert.match(output, /World Models Revised: NO/);
});
