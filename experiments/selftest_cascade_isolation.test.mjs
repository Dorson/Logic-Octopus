import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { GraphManager } from "../src/memory/GraphManager.js";

function makeFixtureGraph() {
  const graph = new GraphManager(null);
  const root = graph.add("fixture cascade root", 0.5);
  const consequence = graph.add("fixture cascade consequence", 0.5);
  graph.addNeighbor(root, consequence.id, consequence.lbl, "causes");

  let submissions = 0;
  graph.agent = {
    globalWorkspace: {
      submitCandidate() {
        submissions++;
      },
    },
  };
  return {
    graph,
    root,
    consequence,
    get submissions() { return submissions; },
    dispose() {
      graph.removeNode(root.id);
      graph.removeNode(consequence.id);
    },
  };
}

test("diagnostic GraphManager cascade updates dependent belief without live workspace publication", () => {
  const fixture = makeFixtureGraph();
  try {
    const before = fixture.consequence.blf;
    const updated = fixture.graph.updateNodeBelief(
      fixture.root.id,
      0.95,
      true,
      { suppressWorkspace: true, suppressSentenceCrystallization: true },
    );
    assert.equal(updated, true);
    assert.notEqual(fixture.consequence.blf, before);
    assert.equal(fixture.submissions, 0);
  } finally {
    fixture.dispose();
  }
});

test("normal GraphManager cascades still publish major shifts to Global Workspace", () => {
  const fixture = makeFixtureGraph();
  try {
    const updated = fixture.graph.updateNodeBelief(
      fixture.root.id,
      0.95,
      true,
      { suppressSentenceCrystallization: true },
    );
    assert.equal(updated, true);
    assert.notEqual(fixture.consequence.blf, 0.5);
    assert.equal(fixture.submissions, 1);
  } finally {
    fixture.dispose();
  }
});

test("500-year self-diagnostic uses a detached GraphManager and cleans up fixture nodes", async () => {
  const source = await readFile(new URL("../src/agent/SelfTest.js", import.meta.url), "utf8");
  const start = source.indexOf('this.registerTest("500-Year Cascading Belief Propagation Test"');
  const end = source.indexOf('this.registerTest("Epistemic Context Isolation', start);
  assert.ok(start >= 0 && end > start);
  const testBody = source.slice(start, end);

  assert.match(testBody, /new GraphManager\(null\)/);
  assert.doesNotMatch(testBody, /agent\.graph\.(?:add|addNeighbor|updateNodeBelief)/);
  assert.match(testBody, /fixtureGraph\.updateNodeBelief\([\s\S]*?suppressWorkspace:\s*true/);
  assert.match(testBody, /suppressSentenceCrystallization:\s*true/);
  assert.match(testBody, /fixtureGraph\.removeNode\(root\.id\)/);
  assert.match(testBody, /fixtureGraph\.removeNode\(consequence\.id\)/);
});

test("GraphManager forwards optional cascade controls while preserving legacy call defaults", async () => {
  const source = await readFile(new URL("../src/memory/GraphManager.js", import.meta.url), "utf8");
  assert.match(source, /updateNodeBelief\(id, newBlf, triggerCascade = true, cascadeOptions = \{\}\)/);
  assert.match(source, /propagateCascade\(this, id, delta, cascadeOptions\)/);
});
