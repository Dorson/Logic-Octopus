import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { NaturalLanguageSynthesizer } from "../src/cognition/NaturalLanguageSynthesizer.js";

test("strict workspace narration reports missing evidence instead of adding generic filler", () => {
  const unknown = "quorvexium";
  const graph = { nodes: new Map() };
  const thought = NaturalLanguageSynthesizer.synthesizeFromGrammaticalCloud(
    unknown,
    graph,
    { domain: "global_workspace", focalContext: unknown, strictGrounding: true }
  );

  assert.match(thought, /do not yet have enough grounded evidence/i);
  assert.match(thought, /quorvexium/i);
  assert.doesNotMatch(
    thought,
    /state trajectories|coherent invariants|systemic causal models|adaptive convergence|causal regularity/i
  );
});

test("global workspace keeps narration ephemeral and retains its visible cognitive trace", async () => {
  const source = await readFile(
    new URL("../src/engine/GlobalWorkspaceOrchestrator.js", import.meta.url),
    "utf8"
  );
  const synthesisCall = source.indexOf("NaturalLanguageSynthesizer.synthesizeFromGrammaticalCloud(");
  const nextBlock = source.indexOf("bus.emit(\"SYS_LOG\"", synthesisCall);

  assert.ok(synthesisCall >= 0);
  assert.ok(nextBlock > synthesisCall);
  const synthesisBlock = source.slice(synthesisCall, nextBlock);
  assert.match(synthesisBlock, /strictGrounding:\s*true/);
  assert.doesNotMatch(synthesisBlock, /crystallizeSentenceToLattice/);
  assert.match(source, /ThoughtLogger\.appendScratchpad\(ignitionSentence\)/);
  assert.match(source, /this\.broadcast\(\)/);
});
