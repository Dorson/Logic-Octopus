import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

test("service-worker app-shell cache lookup tolerates Vary metadata on static assets", async () => {
  const source = await readFile(
    new URL("../public/sw.js", import.meta.url),
    "utf8",
  );
  assert.match(source, /cache\.match\(request,\s*\{[\s\S]*ignoreSearch:\s*true,[\s\S]*ignoreVary:\s*true/);
  assert.match(source, /const networkFirst = \[/);
  assert.match(source, /if \(cached\) return cached/);
});

test("production cognitive feed audit is observational and cannot mutate live cognition", async () => {
  const source = await readFile(
    new URL("./production_cognitive_feed_audit.mjs", import.meta.url),
    "utf8"
  );
  assert.match(source, /agent\.bus\.on\("SYS_LOG"/);
  assert.match(source, /agent\.bus\.on\("SYS_DLG"/);
  assert.match(source, /agent\.bus\.on\("SYS_METRICS"/);
  assert.match(source, /agent\.bus\.on\("SYS_ACTION_COUNTER"/);
  assert.match(source, /actionCounterEvents/);
  assert.match(source, /initialActionCounters/);
  assert.match(source, /latestActionCounterEventCount === agentCount/);
  assert.match(source, /bus\.on\("SYS_ACTION_COUNTER"/);
  assert.match(source, /SYS_ACTION_COUNTER/);
  assert.match(source, /agent\.bus\.on\("AUTONOMOUS_QA_ASSESSED"/);
  assert.match(source, /scalarSeries/);
  assert.match(source, /dialogueEvents/);
  assert.match(source, /metricsEvents/);
  assert.match(source, /qaAssessments/);
  assert.match(source, /verificationStatus/);
  assert.match(source, /noUnfoundedVerificationClaims/);
  assert.match(source, /liveFeed\.qaAssessments\.every/);
  assert.match(source, /uiParameters/);
  assert.match(source, /contextDiagnostics/);
  assert.match(source, /contextPopcount/);
  assert.match(source, /previousContextPopcount/);
  assert.match(source, /workingContextPopcount/);
  assert.match(source, /metaprocessMetrics/);
  assert.match(source, /metricTick/);
  assert.match(source, /schedulerTaskStats/);
  assert.match(source, /"metaprocessMetrics"/);
  assert.match(source, /runCount: Number\(task\.runCount/);
  assert.match(source, /emotionalState/);
  assert.match(source, /modelLastUpdateAgeMs/);
  assert.match(source, /driveState/);
  assert.match(source, /schedulerTaskCount: schedulerTasks\.length/);
  assert.match(source, /ui-nodes-mind/);
  assert.match(source, /ui-auto-acts-mind/);
  assert.match(source, /actionCounterDiagnostics/);
  assert.match(source, /actionStreamTotalActionsExecuted/);
  assert.match(source, /requestAnimationFrame\(\(\) => requestAnimationFrame/);
  assert.match(source, /await window\.__productionCognitiveAudit\.takeSample\(0\)/);
  assert.match(source, /automatedActionCounterConsistent/);
  assert.match(source, /agentCount >= streamCount/);
  assert.match(source, /uiCount === agentCount/);
  assert.match(source, /allEvents/);
  assert.match(source, /observationMode:\s*"read-only-multichannel"/);
  assert.doesNotMatch(source, /\bagent\.ingest\s*\(/);
  assert.doesNotMatch(source, /\bgoalManager\.addGoal\s*\(/);
  assert.doesNotMatch(source, /\b(?:this\.)?enqueueTask\s*\(/);
  assert.doesNotMatch(source, /\.groundGoalToAction\s*\(/);
  assert.doesNotMatch(source, /\.handleUser\s*\(/);
  assert.doesNotMatch(source, /\.click\s*\(/);
});


test("UI renders immediate ActionStream counter events independently of the periodic metrics tick", async () => {
  const ui = await readFile(new URL("../src/UI.js", import.meta.url), "utf8");
  const actionStream = await readFile(new URL("../src/engine/ActionStreamEngine.js", import.meta.url), "utf8");
  assert.match(ui, /bus\.on\("SYS_ACTION_COUNTER", \(\{ count \}\) => this\._updActionCount\(count\)\)/);
  assert.match(ui, /_updActionCount\(count\)/);
  assert.match(ui, /_pendingActionCount = count/);
  assert.match(ui, /if \(this\._actionCountFramePending\) return/);
  assert.match(ui, /this\._actionCountFramePending = true/);
  assert.match(ui, /ui-auto-acts-mind/);
  assert.match(ui, /ui-auto-acts/);
  assert.match(actionStream, /recordAutomatedAction\(this\.agent, "action_stream"\)/);
});


test("all action-count producers use the canonical event-emitting counter helper", async () => {
  const [counter, stream, reasoning, commands] = await Promise.all([
    readFile(new URL("../src/agent/AutomatedActionCounter.js", import.meta.url), "utf8"),
    readFile(new URL("../src/engine/ActionStreamEngine.js", import.meta.url), "utf8"),
    readFile(new URL("../src/engine/ReasoningEngine.js", import.meta.url), "utf8"),
    readFile(new URL("../src/engine/CommandProcessor.js", import.meta.url), "utf8"),
  ]);
  assert.match(counter, /agent\.autoActCount = next/);
  assert.match(counter, /bus\.emit\("SYS_ACTION_COUNTER"/);
  assert.match(stream, /recordAutomatedAction\(this\.agent, "action_stream"\)/);
  assert.match(reasoning, /recordAutomatedAction\(this\.agent, "reasoning_engine"\)/);
  assert.match(commands, /recordAutomatedAction\(this\.agent, "command_processor"\)/);
  assert.doesNotMatch(stream, /this\.agent\.autoActCount\+\+/);
  assert.doesNotMatch(reasoning, /this\.agent\.autoActCount\+\+/);
  assert.doesNotMatch(commands, /this\.agent\.autoActCount\+\+/);
});
