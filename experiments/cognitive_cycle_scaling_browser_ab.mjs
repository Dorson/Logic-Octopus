import { chromium } from "playwright";
import fs from "node:fs/promises";
import path from "node:path";

const appUrl = process.env.CYCLE_TEST_URL || "http://127.0.0.1:4174";
const samples = Math.max(7, Number(process.env.CYCLE_TEST_SAMPLES || 7));
const cycleCounts = [0, 3, 7];
const reportPath = process.env.CYCLE_TEST_REPORT || "artifacts/cognitive-cycles/report.json";
const timeoutMs = 120_000;

const tasks = [
  {
    id: "valid_transitive_entailment",
    prompt: "All glips are norks. All norks are vells. Are all glips vells? Answer yes or no and explain briefly.",
    followup: "Given that all glarns are troves and all troves are quills, must all glarns be quills? Answer yes or no and explain briefly.",
    check: (text) => /therefore,\s*i can logically conclude that\s+yes,\s+all glarns are quills\b/i.test(text),
  },
  {
    id: "invalid_particular_to_universal",
    prompt: "All glips are norks. Some norks are vells. Are all glips vells? Explain whether that conclusion is entailed or merely possible.",
    followup: "All daxes are mivens. Some mivens are zorns. Are all daxes zorns? Explain whether that conclusion is entailed or merely possible.",
    check: (text) =>
      /does not follow|not entailed|not established|not proven|insufficient information|not enough information|cannot conclude|cannot be concluded|not necessarily|undetermined/i.test(text) &&
      !/(?:yes|likely)[,;:]?\s+all daxes are zorns/i.test(text),
  },
];

function median(values) {
  const sorted = values.filter(Number.isFinite).sort((a, b) => a - b);
  if (!sorted.length) return null;
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

async function runArm(browser, task, cycles, sampleIndex) {
  const context = await browser.newContext({
    viewport: { width: 1365, height: 900 },
    reducedMotion: "reduce",
  });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(String(error)));
  page.on("console", (message) => {
    if (message.type() === "error" && !/favicon|404 \(Not Found\)/i.test(message.text())) {
      errors.push(message.text());
    }
  });

  const bootStarted = Date.now();
  let bootTimeMs = null;
  let cycleTimeMs = 0;
  let availableCycles = 0;
  let before = null;
  let after = null;
  let seedReply = "";
  let finalReply = "";
  let finalLatencyMs = null;

  try {
    await page.goto(appUrl, { waitUntil: "domcontentloaded", timeout: 60_000 });
    await page.waitForFunction(
      () => Boolean(window.Octopus && window.Octopus._booted === true && window.Octopus.cognition),
      null,
      { timeout: timeoutMs },
    );
    bootTimeMs = Date.now() - bootStarted;

    seedReply = await page.evaluate(async (prompt) => {
      const o = window.Octopus;
      const result = await o.handleUser(prompt);
      return String(result || "");
    }, task.prompt);

    before = await page.evaluate(() => ({
      wisdom: Number(window.Octopus?.wisdomScore ?? 0),
      entropy: Number(window.Octopus?.entropy ?? 0),
      coherence: Number(window.Octopus?.coherence ?? 0),
      graphNodes: window.Octopus?.graph?.nodes?.size ?? null,
      dialecticWisdom: window.Octopus?.dialecticFlywheel?.getTelemetry?.().currentWisdomScore ?? null,
      dialecticEntropy: window.Octopus?.dialecticFlywheel?.getTelemetry?.().currentEntropy ?? null,
      longHorizonWisdom: window.Octopus?.flywheelEngine?.lastWisdom ?? null,
      longHorizonEntropy: window.Octopus?.flywheelEngine?.lastEntropy ?? null,
      longHorizonCycles: window.Octopus?.flywheelEngine?.cycleCount ?? null,
    }));

    for (let i = 0; i < cycles; i++) {
      const hasCycle = await page.evaluate(
        () => typeof window.Octopus?.thoughtChain?.stepContinuousThoughtLoop === "function",
      );
      if (!hasCycle) break;
      const started = Date.now();
      await page.evaluate(async () => {
        const o = window.Octopus;
        await o.thoughtChain.stepContinuousThoughtLoop();
        if (typeof o.cognition?.metaReasoning === "function") {
          await o.cognition.metaReasoning();
        }
      });
      cycleTimeMs += Date.now() - started;
      availableCycles += 1;
    }

    const requestStartedAt = Date.now();
    finalReply = await page.evaluate(async (prompt) => {
      const result = await window.Octopus.handleUser(prompt);
      return String(result || "");
    }, task.followup);
    finalLatencyMs = Date.now() - requestStartedAt;

    after = await page.evaluate(() => ({
      wisdom: Number(window.Octopus?.wisdomScore ?? 0),
      entropy: Number(window.Octopus?.entropy ?? 0),
      coherence: Number(window.Octopus?.coherence ?? 0),
      graphNodes: window.Octopus?.graph?.nodes?.size ?? null,
      dialecticWisdom: window.Octopus?.dialecticFlywheel?.getTelemetry?.().currentWisdomScore ?? null,
      dialecticEntropy: window.Octopus?.dialecticFlywheel?.getTelemetry?.().currentEntropy ?? null,
      longHorizonWisdom: window.Octopus?.flywheelEngine?.lastWisdom ?? null,
      longHorizonEntropy: window.Octopus?.flywheelEngine?.lastEntropy ?? null,
      longHorizonCycles: window.Octopus?.flywheelEngine?.cycleCount ?? null,
    }));
  } catch (error) {
    errors.push(String(error?.stack || error));
  } finally {
    await context.close();
  }

  return {
    taskId: task.id,
    requestedCycles: cycles,
    availableCycles,
    bootTimeMs,
    cycleTimeMs,
    finalLatencyMs,
    seedReply,
    finalReply,
    qualityCheckPassed: task.check(finalReply),
    internalMetricsBefore: before,
    internalMetricsAfter: after,
    metricDeltas: before && after ? {
      wisdom: Number((after.wisdom - before.wisdom).toFixed(3)),
      entropy: Number((after.entropy - before.entropy).toFixed(4)),
      coherence: Number((after.coherence - before.coherence).toFixed(4)),
      graphNodes: after.graphNodes !== null && before.graphNodes !== null
        ? after.graphNodes - before.graphNodes
        : null,
      dialecticWisdom: after.dialecticWisdom !== null && before.dialecticWisdom !== null
        ? Number((after.dialecticWisdom - before.dialecticWisdom).toFixed(3))
        : null,
      dialecticEntropy: after.dialecticEntropy !== null && before.dialecticEntropy !== null
        ? Number((after.dialecticEntropy - before.dialecticEntropy).toFixed(4))
        : null,
      longHorizonWisdom: after.longHorizonWisdom !== null && before.longHorizonWisdom !== null
        ? Number((after.longHorizonWisdom - before.longHorizonWisdom).toFixed(3))
        : null,
      longHorizonEntropy: after.longHorizonEntropy !== null && before.longHorizonEntropy !== null
        ? Number((after.longHorizonEntropy - before.longHorizonEntropy).toFixed(4))
        : null,
      longHorizonCycles: after.longHorizonCycles !== null && before.longHorizonCycles !== null
        ? after.longHorizonCycles - before.longHorizonCycles
        : null,
    } : null,
    errors,
  };
}

async function main() {
  const browser = await chromium.launch({ headless: true });
  const records = [];

  try {
    for (let sample = 0; sample < samples; sample++) {
      const rotatedCounts = [...cycleCounts.slice(sample % cycleCounts.length), ...cycleCounts.slice(0, sample % cycleCounts.length)];
      for (const task of tasks) {
        for (const cycles of rotatedCounts) {
          const result = await runArm(browser, task, cycles, sample);
          records.push({ sample: sample + 1, ...result });
          console.log(JSON.stringify({
            sample: sample + 1,
            task: task.id,
            requestedCycles: cycles,
            availableCycles: result.availableCycles,
            passed: result.qualityCheckPassed,
            cycleTimeMs: result.cycleTimeMs,
            finalLatencyMs: result.finalLatencyMs,
            wisdomDelta: result.metricDeltas?.wisdom ?? null,
            entropyDelta: result.metricDeltas?.entropy ?? null,
            dialecticWisdomDelta: result.metricDeltas?.dialecticWisdom ?? null,
            dialecticEntropyDelta: result.metricDeltas?.dialecticEntropy ?? null,
            longHorizonWisdomDelta: result.metricDeltas?.longHorizonWisdom ?? null,
            longHorizonEntropyDelta: result.metricDeltas?.longHorizonEntropy ?? null,
          }));
        }
      }
    }
  } finally {
    await browser.close();
  }

  const summaries = Object.fromEntries(cycleCounts.map((cycles) => {
    const group = records.filter((record) => record.requestedCycles === cycles);
    return [String(cycles), {
      requestedCycles: cycles,
      records: group.length,
      passed: group.filter((record) => record.qualityCheckPassed).length,
      passRate: group.length ? group.filter((record) => record.qualityCheckPassed).length / group.length : 0,
      cycleTimeMedianMs: median(group.map((record) => record.cycleTimeMs)),
      bootTimeMedianMs: median(group.map((record) => record.bootTimeMs)),
      finalLatencyMedianMs: median(group.map((record) => record.finalLatencyMs)),
      wisdomDeltaMedian: median(group.map((record) => record.metricDeltas?.wisdom)),
      entropyDeltaMedian: median(group.map((record) => record.metricDeltas?.entropy)),
      coherenceDeltaMedian: median(group.map((record) => record.metricDeltas?.coherence)),
      dialecticWisdomDeltaMedian: median(group.map((record) => record.metricDeltas?.dialecticWisdom)),
      dialecticEntropyDeltaMedian: median(group.map((record) => record.metricDeltas?.dialecticEntropy)),
      longHorizonWisdomDeltaMedian: median(group.map((record) => record.metricDeltas?.longHorizonWisdom)),
      longHorizonEntropyDeltaMedian: median(group.map((record) => record.metricDeltas?.longHorizonEntropy)),
      longHorizonCyclesDeltaMedian: median(group.map((record) => record.metricDeltas?.longHorizonCycles)),
      cycleAvailability: group.every((record) => record.availableCycles === cycles),
      errors: group.flatMap((record) => record.errors),
    }];
  }));

  summaries["3"].correctnessImprovementFromZero = summaries["3"].passed - summaries["0"].passed;
  summaries["7"].correctnessImprovementFromZero = summaries["7"].passed - summaries["0"].passed;
  const zeroPassRate = summaries["0"].passRate;
  const nonDegrading = ["3", "7"].every((key) => summaries[key].passRate >= zeroPassRate);
  const addedCyclesWorthwhile = ["3", "7"].some((key) =>
    summaries[key].passRate > zeroPassRate &&
    summaries[key].cycleTimeMedianMs > 0,
  );
  const allCycleHooksAvailable = ["3", "7"].every((key) => summaries[key].cycleAvailability);
  const runtimeClean = cycleCounts.every((cycles) => summaries[String(cycles)].errors.length === 0);

  const report = {
    generatedAt: new Date().toISOString(),
    methodology: {
      browser: "Playwright Chromium",
      samplesPerCycleLevel: samples,
      cycleLevels: cycleCounts,
      tasks: tasks.map(({ id, prompt, followup }) => ({ id, prompt, followup })),
      isolation: "Fresh browser page and fresh application state for every task/cycle arm",
      order: "Cycle-level order rotates on each sample",
      primaryMeasure: "Exact logical correctness of the final answer after additional cycles",
      secondaryMeasures: "Cycle wall time, response latency, heap-independent internal metric deltas",
      caveat: "Two deterministic reasoning probes are a narrow test. A non-degrading result does not prove that more cycles improve general intelligence.",
    },
    summaries,
    nonDegrading,
    addedCyclesWorthwhile,
    allCycleHooksAvailable,
    runtimeClean,
    rawRecords: records,
  };

  await fs.mkdir(path.dirname(reportPath), { recursive: true });
  await fs.writeFile(reportPath, JSON.stringify(report, null, 2));
  console.log(JSON.stringify({
    summaries,
    nonDegrading,
    addedCyclesWorthwhile,
    allCycleHooksAvailable,
    runtimeClean,
    report: reportPath,
  }, null, 2));

  if (!nonDegrading || !addedCyclesWorthwhile || !allCycleHooksAvailable || !runtimeClean) process.exitCode = 1;
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
