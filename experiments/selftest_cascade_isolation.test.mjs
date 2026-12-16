import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { SDR } from "../src/core/structs.js";
import { CascadingBeliefPropagator } from "../src/intel/CascadingBeliefPropagator.js";

function makeFixtureGraph() {
  const rootId = "fixture-root";
  const consequenceId = "fixture-consequence";
  const root = {
    id: rootId,
    lbl: "fixture root concept",
    sdr: SDR.simHash("fixture root concept"),
    blf: 0.5,
    act: 0,
    level: 0,
    oIds: [consequenceId],
    oNames: ["fixture consequence concept"],
    oRels: ["causes"],
  };
  const consequence = {
    id: consequenceId,
    lbl: "fixture consequence concept",
    sdr: SDR.simHash("fixture consequence concept"),
    blf: 0.5,
    act: 0,
    level: 0,
    oIds: [],
    oNames: [],
    oRels: [],
  };
  let submissions = 0;
  return {
    graph: {
      nodes: new Map([[rootId, root], [consequenceId, consequence]]),
      bitIntel: null,
      dirtySet: new Set(),
      markDirty(id) {
        this.dirtySet.add(id);
      },
      updateMicroFeatures(node) {
        if (!node?.sdr) return;
        node.sdr.setMicroFeature(0, node.blf > 0.8);
        node.sdr.setMicroFeature(1, (node.act || 0) > 0.8);
      },
      agent: {
        globalWorkspace: {
          submitCandidate() {
            submissions++;
          },
        },
      },
    },
    root,
    consequence,
    get submissions() { return submissions; },
    dispose() {
      SDR.release(root.sdr);
      SDR.release(consequence.sdr);
    },
  };
}

test("diagnostic cascade still propagates belief inside a detached fixture", () => {
  const fixture = makeFixtureGraph();
  try {
    const before = fixture.consequence.blf;
    const result = CascadingBeliefPropagator.propagateCascade(
      fixture.graph,
      fixture.root.id,
      0.45,
      { suppressWorkspace: true, suppressSentenceCrystallization: true },
    );
    assert.ok(result.updatedNodes >= 2);
    assert.notEqual(fixture.consequence.blf, before);
    assert.equal(fixture.submissions, 0);
  } finally {
    fixture.dispose();
  }
});

test("normal belief cascades still publish major shifts to Global Workspace", () => {
  const fixture = makeFixtureGraph();
  try {
    const result = CascadingBeliefPropagator.propagateCascade(
      fixture.graph,
      fixture.root.id,
      0.45,
      { suppressSentenceCrystallization: true },
    );
    assert.ok(result.updatedNodes >= 2);
    assert.equal(fixture.submissions, 1);
  } finally {
    fixture.dispose();
  }
});

test("500-year self-diagnostic no longer mutates the production graph", async () => {
  const source = await readFile(new URL("../src/agent/SelfTest.js", import.meta.url), "utf8");
  const start = source.indexOf('this.registerTest("500-Year Cascading Belief Propagation Test"');
  const end = source.indexOf('this.registerTest("Epistemic Context Isolation', start);
  assert.ok(start >= 0 && end > start);
  const testBody = source.slice(start, end);

  assert.doesNotMatch(testBody, /agent\.graph\.(?:add|addNeighbor|updateNodeBelief)/);
  assert.match(testBody, /const fixtureGraph\s*=\s*\{/);
  assert.match(testBody, /suppressWorkspace:\s*true/);
  assert.match(testBody, /suppressSentenceCrystallization:\s*true/);
  assert.match(testBody, /SDR\.release\(root\.sdr\)/);
  assert.match(testBody, /SDR\.release\(consequence\.sdr\)/);
});
