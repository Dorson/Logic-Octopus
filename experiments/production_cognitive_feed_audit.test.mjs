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
  assert.match(source, /agent\.bus\.on\("AUTONOMOUS_QA_ASSESSED"/);
  assert.match(source, /agent\.bus\.on\("AUTONOMOUS_QA_SKIPPED"/);
  assert.match(source, /qaSkippedSummaries/);
  assert.match(source, /qaSkippedSummaryCount/);
  assert.match(source, /qaCandidateDispositionCount/);
  assert.match(source, /thoughtChainQaDispositionComplete/);
  assert.match(source, /allCurrentThoughtChainsAreSkippedOutsideSvoQa/);
  assert.match(source, /qaTelemetryHasNoOverflow/);
  assert.match(source, /skippedNarrativeQaEventsAreWellFormed/);
  assert.match(source, /narrativeSummariesNeverReachTheSvoVerifier/);
  assert.match(source, /scalarSeries/);
  assert.match(source, /dialogueEvents/);
  assert.match(source, /metricsEvents/);
  assert.match(source, /qaAssessments/);
  assert.match(source, /verificationStatus/);
  assert.match(source, /normalizedAssertion/);
  assert.match(source, /reconstructionScope/);
  assert.match(source, /removedPresentationLabels/);
  assert.match(source, /coreSvoScopeCount/);
  assert.match(source, /normalizedWrapperCount/);
  assert.match(source, /retrievalSource: String\(event\.retrievalSource \|\| "not-attempted"\)/);
  assert.match(source, /structuredMemorySource: String\(event\.structuredMemorySource \|\| ""\)/);
  assert.match(source, /retrievalSourceCounts/);
  assert.match(source, /structuredMemorySourceCounts/);
  assert.match(source, /structuredMemoryAssessmentCount/);
  assert.match(source, /tensorFallbackAssessmentCount/);
  assert.match(source, /retrievalMatchCount/);
  assert.match(source, /retrievalMismatchCount/);
  assert.match(source, /noUnfoundedVerificationClaims/);
  assert.match(source, /liveFeed\.qaAssessments\.every/);
  assert.match(source, /uiParameters/);
  assert.match(source, /contextDiagnostics/);
  assert.match(source, /contextPopcount/);
  assert.match(source, /previousContextPopcount/);
  assert.match(source, /workingContextPopcount/);
  assert.match(source, /adjacencyDiagnostics/);
  assert.match(source, /adjacencyAccessorsAvailable/);
  assert.match(source, /adjacencyIntegrity/);
  assert.match(source, /asymmetricUndirectedArcCount/);
  assert.match(source, /undirectedSelfLoopCount/);
  assert.match(source, /adjacencySymmetryAndParity/);
  assert.match(source, /logicalEdgeCountIsInteger/);
  assert.match(source, /logicalUndirectedEdges/);
  assert.match(source, /storedUndirectedArcs/);
  assert.match(source, /directedEdges/);
  assert.match(source, /edgeCountInvariant/);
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
  assert.match(source, /actionCounterEventCount/);
  assert.match(source, /initialActionCounters/);
  assert.match(source, /automatedActionCounterConsistent/);
  assert.match(source, /latestActionCounterEventCount === agentCount/);
  assert.match(source, /agentAutoActCount -\s+liveFeed\.initialActionCounters\.agentAutoActCount/);
  assert.match(source, /allEvents/);
  assert.match(source, /observationMode:\s*"read-only-multichannel"/);
  assert.doesNotMatch(source, /\bagent\.ingest\s*\(/);
  assert.doesNotMatch(source, /\bgoalManager\.addGoal\s*\(/);
  assert.doesNotMatch(source, /\b(?:this\.)?enqueueTask\s*\(/);
  assert.doesNotMatch(source, /\.groundGoalToAction\s*\(/);
  assert.doesNotMatch(source, /\.handleUser\s*\(/);
  assert.doesNotMatch(source, /\.click\s*\(/);
});


test("production feed report separates exact tested source SHA from workflow merge SHA", async () => {
  const source = await readFile(
    new URL("./production_cognitive_feed_audit.mjs", import.meta.url),
    "utf8"
  );
  assert.match(source, /const HEAD_SHA = process\.env\.COGNITIVE_SOURCE_SHA \|\| process\.env\.GITHUB_SHA \|\| null/);
  assert.match(source, /const WORKFLOW_SHA = process\.env\.GITHUB_SHA \|\| null/);
  assert.match(source, /commitSha:\s*HEAD_SHA/);
  assert.match(source, /workflowSha:\s*WORKFLOW_SHA/);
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

test("UI coalesces immediate ActionStream counter events into one animation frame", async () => {
  const ui = await readFile(new URL("../src/UI.js", import.meta.url), "utf8");
  const stream = await readFile(new URL("../src/engine/ActionStreamEngine.js", import.meta.url), "utf8");
  assert.match(ui, /SYS_ACTION_COUNTER/);
  assert.match(ui, /_pendingActionCount = count/);
  assert.match(ui, /if \(this\._actionCountFramePending\) return/);
  assert.match(stream, /recordAutomatedAction\(this\.agent, "action_stream"\)/);
});


test("production audit waits for the rendered Auto Actions displays to match the model count", async () => {
  const source = await readFile(new URL("./production_cognitive_feed_audit.mjs", import.meta.url), "utf8");
  assert.match(source, /const maxUiCounterSettleFrames = 12/);
  assert.match(source, /detailedElement !== null/);
  assert.match(source, /detailed === count/);
  assert.match(source, /compactElement === null \|\| compact === count/);
  assert.match(source, /frames >= maxUiCounterSettleFrames/);
  assert.match(source, /sample\(t, \{ settled, frames \}\)/);
  assert.match(source, /uiCounterSettled: uiCounterReadiness\.settled === true/);
  assert.match(source, /sample\.actionCounterDiagnostics\?\.uiCounterSettled === true/);
});
