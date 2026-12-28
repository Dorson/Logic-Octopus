import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { groundAutonomousThoughtAction } from "../src/cognition/AutonomousThoughtActionGrounder.js";
import { ActionStreamEngine } from "../src/engine/ActionStreamEngine.js";
import { ToolForge } from "../src/ToolForge.js";

const scratchpad = {
  argsDef: [{ name: "path", type: "string" }],
  category: "VFS",
};
const directoryList = {
  argsDef: [{ name: "path", type: "string" }],
  category: "VFS",
};
const fileWrite = {
  argsDef: [{ name: "path" }, { name: "content" }],
  category: "VFS",
};
const webSearch = {
  argsDef: [{ name: "query" }],
  category: "WEB",
};

function ground(proposal, thought, tools = new Map([
  ["fs_read", scratchpad],
  ["fs_list", directoryList],
  ["fs_write", fileWrite],
  ["web_search", webSearch],
  ["fs_delete", { argsDef: [{ name: "path" }], category: "VFS" }],
])) {
  return groundAutonomousThoughtAction({
    thought,
    actionStream: {
      groundGoalToAction(input) {
        assert.equal(input, thought);
        return proposal;
      },
    },
    registry: tools,
    availableVfsPaths: ["/memory/scratchpad.txt", "/goals/active.json"],
  });
}

test("semantic descriptor proximity cannot turn an ordinary analogy into an fs_read action", () => {
  const thought = "Tme clusters with heat through a weak structural analogy.";
  const action = ground({
    tool: "fs_read",
    args: "tme",
    confidence: 0.34,
    rationale: "Grounded via semantic reranking to [fs_read] (match 0.34)",
  }, thought);
  assert.equal(action, null);
});

test("semantic reranking remains non-executable even when it invents a valid-looking existing path", () => {
  const thought = "Heat has a useful relationship with thermal energy.";
  const action = ground({
    tool: "fs_read",
    args: "/memory/scratchpad.txt",
    confidence: 0.72,
    rationale: "Grounded via semantic reranking to [fs_read] (match 0.72)",
  }, thought);
  assert.equal(action, null);
});

test("explicit read intent is admitted only for an existing path named in the thought", () => {
  const thought = "Read file /memory/scratchpad.txt to inspect the existing note.";
  const action = ground({
    tool: "fs_read",
    args: "/memory/scratchpad.txt",
    confidence: 0.95,
    rationale: "Grounded file read directive for /memory/scratchpad.txt",
  }, thought);
  assert.deepEqual(action, {
    tool: "fs_read",
    args: "/memory/scratchpad.txt",
    confidence: 0.95,
    rationale: "Grounded file read directive for /memory/scratchpad.txt",
  });
});

test("explicit read alias is admitted only when its mapped VFS file exists", () => {
  const thought = "Review scratchpad.txt before continuing.";
  const action = ground({
    tool: "fs_read",
    args: "/memory/scratchpad.txt",
    confidence: 0.95,
    rationale: "Grounded file read directive for /memory/scratchpad.txt",
  }, thought);
  assert.equal(action?.tool, "fs_read");
  assert.equal(action?.args, "/memory/scratchpad.txt");
});

test("explicit file-read intent cannot enqueue a nonexistent target", () => {
  const thought = "Read file /memory/missing-notes.txt.";
  const action = ground({
    tool: "fs_read",
    args: "/memory/missing-notes.txt",
    confidence: 0.95,
    rationale: "Grounded file read directive for /memory/missing-notes.txt",
  }, thought);
  assert.equal(action, null);
});

test("explicit directory intent can remain an autonomous filesystem action", () => {
  const thought = "List directory /memory to inspect the local memory inventory.";
  const action = ground({
    tool: "fs_list",
    args: "/memory",
    confidence: 0.95,
    rationale: "Grounded directory list directive for /memory",
  }, thought);
  assert.equal(action?.tool, "fs_list");
  assert.equal(action?.args, "/memory");
});

test("a conceptual list is not interpreted as a filesystem directory request", () => {
  const thought = "A list of concepts can reveal an analogy between thermal models and memory.";
  const action = ground({
    tool: "fs_list",
    args: "/of",
    confidence: 0.95,
    rationale: "Grounded directory list directive for /of",
  }, thought);
  assert.equal(action, null);
});

test("a natural-language request to list ideas cannot open a made-up directory", () => {
  const thought = "List the advantages of associative memory.";
  const action = ground({
    tool: "fs_list",
    args: "/the",
    confidence: 0.95,
    rationale: "Grounded directory list directive for /the",
  }, thought);
  assert.equal(action, null);
});

test("directory listing requires both an explicit target and a directory present in the VFS", () => {
  const thought = "List directory /missing";
  const action = ground({
    tool: "fs_list",
    args: "/missing",
    confidence: 0.95,
    rationale: "Grounded directory list directive for /missing",
  }, thought);
  assert.equal(action, null);
});

test("a named existing directory remains available without a literal slash path", () => {
  const thought = "Catalog memory directory for active artifacts.";
  const action = ground({
    tool: "fs_list",
    args: "/memory",
    confidence: 0.95,
    rationale: "Grounded directory list directive for /memory",
  }, thought);
  assert.equal(action?.tool, "fs_list");
  assert.equal(action?.args, "/memory");
});

test("the explicit active-and-completed-goals audit maps to its existing VFS record", () => {
  const thought = "Audit active and completed goal records in VFS.";
  const action = ground({
    tool: "fs_read",
    args: "/goals/active.json",
    confidence: 0.90,
    rationale: "Grounded goals storage audit directive",
  }, thought);
  assert.equal(action?.tool, "fs_read");
  assert.equal(action?.args, "/goals/active.json");
});

test("unclassified filesystem operations fail closed even with explicit tool syntax", () => {
  const thought = "fs_delete(/memory/scratchpad.txt)";
  const action = ground({
    tool: "fs_delete",
    args: "/memory/scratchpad.txt",
    confidence: 0.98,
    rationale: "Function syntax execution for tool [fs_delete]",
  }, thought);
  assert.equal(action, null);
});

test("an explicit web inquiry remains executable with grounded query arguments", () => {
  const thought = "Search for recent research about associative memory indexing.";
  const action = ground({
    tool: "web_search",
    args: "associative memory indexing",
    confidence: 0.88,
    rationale: "Grounded web search inquiry for associative memory indexing",
  }, thought);
  assert.equal(action?.tool, "web_search");
  assert.equal(action?.args, "associative memory indexing");
});

test("low-confidence and fallback-only tool matches do not become autonomous actions", () => {
  const thought = "Explore a surprising relationship between heat and memory.";
  assert.equal(ground({
    tool: "web_search",
    args: "heat memory",
    confidence: 0.62,
    rationale: "Grounded web search inquiry for heat memory",
  }, thought), null);
  assert.equal(ground({
    tool: "env_explore",
    args: "",
    confidence: 0.1,
    rationale: "Default fallback",
  }, thought), null);
});

test("argument contracts are still enforced before an explicit action is queued", () => {
  const thought = "Search for research about semantic memory.";
  assert.equal(ground({
    tool: "web_search",
    args: "",
    confidence: 0.88,
    rationale: "Grounded web search inquiry for semantic memory",
  }, thought), null);
});

test("VFS writes require explicit target path and non-empty content", () => {
  const thought = "Write file /memory/notes.txt: store the verified measurements.";
  const action = ground({
    tool: "fs_write",
    args: "/memory/notes.txt | store the verified measurements",
    confidence: 0.95,
    rationale: "Grounded file write directive for /memory/notes.txt",
  }, thought);
  assert.equal(action?.tool, "fs_write");
  assert.equal(action?.args, "/memory/notes.txt | store the verified measurements");
});

test("production inner monologue delegates action selection to the explicit grounder", async () => {
  const source = await readFile(
    new URL("../src/tools/LogicTools.js", import.meta.url),
    "utf8",
  );
  const actionStart = source.indexOf("// 7. ACTION ALIGNMENT WITH REGISTERED TOOLS");
  const returnStart = source.indexOf("const returnMsg =", actionStart);
  assert.ok(actionStart >= 0 && returnStart > actionStart);
  const actionBlock = source.slice(actionStart, returnStart);

  assert.match(actionBlock, /groundAutonomousThoughtAction/);
  assert.match(actionBlock, /actionStream:\s*forge\.agent\?\.actionStream/);
  assert.match(actionBlock, /availableVfsPaths:\s*VFS\.list\("\/"\)/);
  assert.doesNotMatch(actionBlock, /bestOverlap\s*>\s*0\.15/);
  assert.doesNotMatch(actionBlock, /suggestArgs\(actionHash,\s*thoughtSDR\)\s*\|\|\s*seedNode\.lbl/);
  assert.doesNotMatch(actionBlock, /Explore concept:/);
});


test("real ActionStreamEngine broad directory matcher is bounded by the autonomous action gate", () => {
  const previousRegistry = ToolForge.registry;
  const registry = new Map([
    ["fs_list", { argsDef: [{ name: "path" }] }],
    ["fs_read", { argsDef: [{ name: "path" }] }],
  ]);
  ToolForge.registry = registry;

  try {
    const actionStream = new ActionStreamEngine({});
    const availableVfsPaths = ["/memory/scratchpad.txt", "/goals/active.json"];
    const evaluate = (thought) => ({
      proposal: actionStream.groundGoalToAction(thought),
      action: groundAutonomousThoughtAction({
        thought,
        actionStream,
        registry,
        availableVfsPaths,
      }),
    });

    const analogy = evaluate(
      "A list of concepts can reveal an analogy between thermal models and memory."
    );
    assert.equal(analogy.proposal.tool, "fs_list");
    assert.equal(analogy.proposal.args, "/of");
    assert.equal(analogy.action, null);

    const listIdeas = evaluate("List the advantages of associative memory.");
    assert.equal(listIdeas.proposal.tool, "fs_list");
    assert.equal(listIdeas.proposal.args, "/the");
    assert.equal(listIdeas.action, null);

    const explicitDirectory = evaluate("List directory /memory to inspect the local memory inventory.");
    assert.equal(explicitDirectory.proposal.tool, "fs_list");
    assert.equal(explicitDirectory.action?.tool, "fs_list");
    assert.equal(explicitDirectory.action?.args, "/memory");

    const goalsAudit = evaluate("Audit active and completed goal records in VFS.");
    assert.equal(goalsAudit.proposal.tool, "fs_read");
    assert.equal(goalsAudit.proposal.args, "/goals/active.json");
    assert.equal(goalsAudit.action?.tool, "fs_read");
    assert.equal(goalsAudit.action?.args, "/goals/active.json");

    const scratchpadReview = evaluate("Review scratchpad.txt before continuing.");
    assert.equal(scratchpadReview.proposal.tool, "fs_read");
    assert.equal(scratchpadReview.action?.tool, "fs_read");
    assert.equal(scratchpadReview.action?.args, "/memory/scratchpad.txt");
  } finally {
    ToolForge.registry = previousRegistry;
  }
});
