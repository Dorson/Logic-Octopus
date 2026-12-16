import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { GraphManager } from "../src/memory/GraphManager.js";
import { bus } from "../src/bus.js";
import { semanticSpace } from "../src/core/SemanticSpace.js";
import { vocabularyManager } from "../src/cognition/VocabularyManager.js";
import { Profiler } from "../src/core/utils.js";

function watchCascadeEvents() {
  let sysLogEvents = 0;
  let beliefUpdatedEvents = 0;
  const offSysLog = bus.on("SYS_LOG", () => { sysLogEvents++; });
  const offBeliefUpdated = bus.on("BELIEF_UPDATED", () => { beliefUpdatedEvents++; });
  return {
    get sysLogEvents() { return sysLogEvents; },
    get beliefUpdatedEvents() { return beliefUpdatedEvents; },
    dispose() {
      offSysLog();
      offBeliefUpdated();
    },
  };
}

function makeFixtureGraph() {
  const graph = new GraphManager(null);
  const root = graph.add("!fixture-cascade-root", 0.5);
  const consequence = graph.add("!fixture-cascade-consequence", 0.5);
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
      try {
        graph.removeNode(root.id);
        graph.removeNode(consequence.id);
      } finally {
        graph.destroy();
      }
    },
  };
}

test("GraphManager teardown unregisters its global profiler callback idempotently", () => {
  const handlers = Profiler.stallEscapeHandlers;
  const before = handlers.size;
  const graph = new GraphManager(null);
  const handler = graph._profilerEscapeHandler;
  assert.equal(typeof handler, "function");
  assert.equal(handlers.size, before + 1);
  assert.equal(handlers.has(handler), true);

  graph.destroy();
  assert.equal(handlers.size, before);
  assert.equal(handlers.has(handler), false);

  graph.destroy();
  assert.equal(handlers.size, before);
});

test("AgentCore teardown releases its owned GraphManager registration", async () => {
  const source = await readFile(new URL("../src/agent/AgentCore.js", import.meta.url), "utf8");
  assert.match(source, /if \(this\.graph && typeof this\.graph\.destroy === "function"\)\s*\{\s*try \{ this\.graph\.destroy\(\); \}/);
});

test("detached diagnostic nodes do not mutate the shared vocabulary or placeholder store", () => {
  const wordCountBefore = semanticSpace.wordCount;
  const placeholderCountBefore = vocabularyManager.placeholderStore.size;
  const fixture = makeFixtureGraph();
  try {
    assert.equal(semanticSpace.wordCount, wordCountBefore);
    assert.equal(vocabularyManager.placeholderStore.size, placeholderCountBefore);
  } finally {
    fixture.dispose();
  }
  assert.equal(semanticSpace.wordCount, wordCountBefore);
  assert.equal(vocabularyManager.placeholderStore.size, placeholderCountBefore);
});

test("diagnostic GraphManager cascade updates beliefs without live workspace or bus publication", () => {
  const fixture = makeFixtureGraph();
  const events = watchCascadeEvents();
  try {
    const before = fixture.consequence.blf;
    const updated = fixture.graph.updateNodeBelief(
      fixture.root.id,
      0.95,
      true,
      {
        suppressWorkspace: true,
        suppressSentenceCrystallization: true,
        suppressEventBus: true,
      },
    );
    assert.equal(updated, true);
    assert.notEqual(fixture.consequence.blf, before);
    assert.equal(fixture.submissions, 0);
    assert.equal(events.sysLogEvents, 0);
    assert.equal(events.beliefUpdatedEvents, 0);
  } finally {
    events.dispose();
    fixture.dispose();
  }
});

test("normal GraphManager cascades still publish workspace and bus events", () => {
  const fixture = makeFixtureGraph();
  const events = watchCascadeEvents();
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
    assert.equal(events.sysLogEvents, 1);
    assert.equal(events.beliefUpdatedEvents, 1);
  } finally {
    events.dispose();
    fixture.dispose();
  }
});

test("500-year self-diagnostic uses a detached GraphManager with non-lexical fixture labels and destroys it", async () => {
  const source = await readFile(new URL("../src/agent/SelfTest.js", import.meta.url), "utf8");
  const start = source.indexOf('this.registerTest("500-Year Cascading Belief Propagation Test"');
  const end = source.indexOf('this.registerTest("Epistemic Context Isolation', start);
  assert.ok(start >= 0 && end > start);
  const testBody = source.slice(start, end);

  assert.match(testBody, /new GraphManager\(null\)/);
  assert.match(testBody, /!diagnostic-root-\$\{uid\}/);
  assert.match(testBody, /!diagnostic-consequence-\$\{uid\}/);
  assert.doesNotMatch(testBody, /agent\.graph\.(?:add|addNeighbor|updateNodeBelief)/);
  assert.match(testBody, /fixtureGraph\.updateNodeBelief\([\s\S]*?suppressWorkspace:\s*true/);
  assert.match(testBody, /suppressSentenceCrystallization:\s*true/);
  assert.match(testBody, /suppressEventBus:\s*true/);
  assert.match(testBody, /fixtureGraph\.removeNode\(root\.id\)/);
  assert.match(testBody, /fixtureGraph\.removeNode\(consequence\.id\)/);
  assert.match(testBody, /fixtureGraph\.destroy\(\)/);
});

test("diagnostic cascade suppresses SYS_LOG and BELIEF_UPDATED at the event source", async () => {
  const source = await readFile(new URL("../src/intel/CascadingBeliefPropagator.js", import.meta.url), "utf8");
  assert.match(source, /if \(!options\.suppressEventBus\)\s*\{[\s\S]*?bus\.emit\("SYS_LOG"/);
  assert.match(source, /if \(!options\.suppressEventBus\)\s*\{[\s\S]*?bus\.emit\("BELIEF_UPDATED"/);
});

test("GraphManager forwards optional cascade controls while preserving legacy call defaults", async () => {
  const source = await readFile(new URL("../src/memory/GraphManager.js", import.meta.url), "utf8");
  assert.match(source, /updateNodeBelief\(id, newBlf, triggerCascade = true, cascadeOptions = \{\}\)/);
  assert.match(source, /propagateCascade\(this, id, delta, cascadeOptions\)/);
});
