import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import {
  INGEST_PROVENANCE,
  TELEMETRY_TOOLS,
  canIngestWorldFactsFromTool,
  isTelemetryPayload,
  extractWorldFactsFromToolResult,
} from "../src/cognition/ProvenanceGate.js";

test("only external-source tools are admitted to semantic world-fact ingestion", () => {
  assert.equal(canIngestWorldFactsFromTool("web_search"), true);
  assert.equal(canIngestWorldFactsFromTool("web_fetch"), true);

  const internalAndOperationalTools = [
    "bit_dmn_dream",
    "bit_infer",
    "bit_minhash_sim",
    "pearl_d_separation_query",
    "loopy_belief_propagation_cascade",
    "nars_query",
    "bit_pathfind",
    "bit_holographic_decode",
    "fs_read",
    "fs_list",
    "fs_write",
    "UI_inspect",
    "env_explore",
    "self_test_run",
    "bit_sensory_sweep",
    "bit_browser_audit",
    "memory_recall",
    "memory_record",
    "unknown_tool",
  ];

  for (const tool of internalAndOperationalTools) {
    assert.equal(
      canIngestWorldFactsFromTool(tool),
      false,
      tool + " is not an external source of world facts"
    );
  }
});

test("telemetry-only tasks cannot ingest even when their tool is a web source", () => {
  assert.equal(canIngestWorldFactsFromTool("web_search", { telemetryOnly: true }), false);
  assert.equal(canIngestWorldFactsFromTool("web_fetch", { telemetryOnly: "yes" }), false);
  assert.equal(canIngestWorldFactsFromTool("web_search", { telemetryOnly: false }), true);
});

test("explicit internal-synthetic provenance is quarantined while user and world inputs remain admissible", () => {
  assert.equal(
    isTelemetryPayload("Generated Rule-30 chain: gray-headed -> grey-haired -> hoar", {
      provenance: INGEST_PROVENANCE.INTERNAL_SYNTHETIC,
    }),
    true
  );
  assert.equal(
    isTelemetryPayload("Mozilla HeadlessChrome renders WebRTC connections cleanly on Linux.", {
      provenance: INGEST_PROVENANCE.USER_INPUT,
    }),
    false
  );
  assert.equal(
    isTelemetryPayload("Understanding: a cognitive process involving conceptual models.", {
      provenance: INGEST_PROVENANCE.WORLD_FACT,
    }),
    false
  );
  assert.equal(TELEMETRY_TOOLS.has("bit_sensory_sweep"), true);
  assert.equal(TELEMETRY_TOOLS.has("bit_browser_audit"), true);
});

test("internal reasoning, generated output, and tool errors cannot be extracted as world facts", () => {
  const internalOutputs = [
    ["bit_dmn_dream", "Rule-30 Cellular Automata Vector mathematically generated logic stream: gray-headed -> grey-haired -> hoar"],
    ["bit_infer", "Bitwise Inference Engine chained [entropy] into: heat -> temperature rise -> entropy increase"],
    ["pearl_d_separation_query", "Usage: pearl_d_separation_query <X1,X2,...> | <Y1,Y2,...>"],
    ["loopy_belief_propagation_cascade", "Updated 68 associated concept beliefs with Bethe Free Energy 1.304"],
    ["bit_minhash_sim", "Args required: text1 | text2"],
    ["UI_inspect", "Current UI Inspection: BUTTON: PAUSE"],
    ["fs_read", "Scratchpad contents and internal plan"],
  ];

  for (const [tool, output] of internalOutputs) {
    assert.equal(
      extractWorldFactsFromToolResult(tool, output),
      "",
      tool + " output is not source-backed world knowledge"
    );
  }

  for (const error of [
    "Search Error: network unavailable",
    "Fetch Error: CORS blocked",
    "HTTP Error: 403",
    "Error: invalid tool arguments",
    "Fault: tool not found",
  ]) {
    assert.equal(extractWorldFactsFromToolResult("web_search", error), "");
    assert.equal(extractWorldFactsFromToolResult("web_fetch", error), "");
  }
});

test("web source extraction remains enabled and strips internal graph and VFS decorations", () => {
  const raw = [
    '[Search Results for "understanding"]:',
    '- [Wikipedia] "Understanding": A psychological process related to an abstract or physical object. (https://en.wikipedia.org/wiki/Understanding)',
    '- [Internal Graph Knowledge]: [Belief] (Belief: 85%)',
    '- [VFS Storage Files]: /memory/logs.txt',
  ].join("\n");

  const facts = extractWorldFactsFromToolResult("web_search", raw);
  assert.ok(facts.includes("Understanding: A psychological process"));
  assert.ok(!facts.includes("Internal Graph Knowledge"));
  assert.ok(!facts.includes("VFS Storage Files"));
  assert.ok(!facts.includes("https://"));
  assert.equal(extractWorldFactsFromToolResult("env_explore", raw), "");
});

test("ActionStreamEngine uses the closed source gate and has no generic observation-ingest fallback", async () => {
  const source = await readFile(
    new URL("../src/engine/ActionStreamEngine.js", import.meta.url),
    "utf8"
  );
  assert.match(source, /canIngestWorldFactsFromTool\(task\.tool,\s*task\)/);
  assert.doesNotMatch(source, /Observation from \$\{task\.tool\}/);
  assert.match(
    source,
    /this\._ingestEmpiricalActionOutcome\(task,\s*resStr,\s*success,\s*currentGoal,\s*preStateSDR\)/
  );
});
