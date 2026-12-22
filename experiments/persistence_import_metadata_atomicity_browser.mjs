#!/usr/bin/env node
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { chromium } from "playwright";

const TARGET_URL = process.env.PERSISTENCE_IMPORT_BROWSER_URL ||
  "http://127.0.0.1:4173/experiments/persistence_import_metadata_atomicity_browser.html";
const OUT_PATH = process.env.PERSISTENCE_IMPORT_BROWSER_OUT ||
  "artifacts/persistence-import/persistence-import-atomicity-browser.json";
const TIMEOUT_MS = Math.max(5_000, Math.min(60_000, Number(process.env.PERSISTENCE_IMPORT_BROWSER_TIMEOUT_MS) || 30_000));

const browserErrors = [];
const browser = await chromium.launch({ headless: true });
try {
  const page = await browser.newPage();
  page.setDefaultTimeout(TIMEOUT_MS);
  page.on("pageerror", error => browserErrors.push(String(error?.stack || error)));
  page.on("console", message => {
    if (message.type() === "error") browserErrors.push("console: " + message.text());
  });

  const response = await page.goto(TARGET_URL, { waitUntil: "domcontentloaded" });
  if (!response || !response.ok()) {
    throw new Error("Persistence fixture page failed to load: HTTP " + (response?.status() ?? "no response"));
  }

  const evidence = await page.evaluate(async () => {
    const [{ PersistenceManager }, { BinaryPacker }, { BitIntel }] = await Promise.all([
      import("/src/agent/PersistenceManager.js"),
      import("/src/core/BinaryPacker.js"),
      import("/src/BitIntel.js"),
    ]);

    const originalAdjacencyImport = BitIntel.adjMatrix.importBinary;
    const originalInferenceImport = BitIntel.inference.import;
    const originalConsoleError = console.error;
    const invalidCases = [
      { name: "boredom_nan", values: { curiosity: 0.91, boredom: Number.NaN } },
      { name: "boredom_positive_infinity", values: { curiosity: 0.91, boredom: Number.POSITIVE_INFINITY } },
      { name: "boredom_negative_infinity", values: { curiosity: 0.91, boredom: Number.NEGATIVE_INFINITY } },
      { name: "curiosity_nan", values: { curiosity: Number.NaN, boredom: 0.46 } },
      { name: "curiosity_positive_infinity", values: { curiosity: Number.POSITIVE_INFINITY, boredom: 0.46 } },
      { name: "curiosity_negative_infinity", values: { curiosity: Number.NEGATIVE_INFINITY, boredom: 0.46 } },
      { name: "curiosity_below_range", values: { curiosity: -0.01, boredom: 0.46 } },
      { name: "curiosity_above_range", values: { curiosity: 1.01, boredom: 0.46 } },
      { name: "boredom_below_range", values: { curiosity: 0.73, boredom: -0.01 } },
      { name: "boredom_above_range", values: { curiosity: 0.73, boredom: 1.01 } },
      { name: "later_fitness_nan", values: { curiosity: 0.91, boredom: 0.82, fitness: Number.NaN } },
    ];

    function makeAgent() {
      const emotions = { curiosity: 0.2, boredom: 0.1 };
      const nodes = new Map([["preserve-me", { id: "preserve-me" }]]);
      let clearCalls = 0;
      let rebuildCalls = 0;
      const agent = {
        emotions,
        coherence: 0.31,
        preservation: 0.32,
        entropy: 0.33,
        shifts: 0.34,
        generation: 7,
        mutations: 8,
        fitness: 0.35,
        graph: {
          nodes,
          dirtyLSH: false,
          clearNodes() {
            clearCalls += 1;
            nodes.clear();
          },
          async rebuildLSH() {
            rebuildCalls += 1;
          },
        },
      };
      for (const field of ["curiosity", "boredom"]) {
        Object.defineProperty(agent, field, {
          enumerable: true,
          configurable: false,
          get() {
            return emotions[field];
          },
          set(value) {
            emotions[field] = value;
          },
        });
      }
      return {
        agent,
        nodes,
        get clearCalls() { return clearCalls; },
        get rebuildCalls() { return rebuildCalls; },
      };
    }

    function buildV4File(overrides = {}) {
      const metadata = {
        curiosity: 0.73,
        coherence: 0.7,
        preservation: 0.2,
        boredom: 0.46,
        entropy: 0.4,
        shifts: 0.1,
        generation: 4,
        mutations: 2,
        fitness: 0.8,
        ...overrides,
      };
      const packer = new BinaryPacker(256);
      packer.writeUint32(4);
      packer.writeFloat64(metadata.curiosity);
      packer.writeFloat64(metadata.coherence);
      packer.writeFloat64(metadata.preservation);
      packer.writeFloat64(metadata.boredom);
      packer.writeFloat64(metadata.entropy);
      packer.writeFloat64(metadata.shifts);
      packer.writeUint32(metadata.generation);
      packer.writeUint32(metadata.mutations);
      packer.writeFloat64(metadata.fitness);
      packer.writeUint32(0);
      packer.writeString("{}");

      const addrs = new Uint8Array(
        BitIntel.sdm.addrs.buffer,
        BitIntel.sdm.addrs.byteOffset,
        BitIntel.sdm.addrs.byteLength,
      ).slice();
      const counters = new Uint8Array(
        BitIntel.sdm.counters.buffer,
        BitIntel.sdm.counters.byteOffset,
        BitIntel.sdm.counters.byteLength,
      ).slice();
      return new File([packer.getBuffer(), addrs, counters], "logic-octopus-v4.bin", {
        type: "application/octet-stream",
      });
    }

    const results = [];
    BitIntel.adjMatrix.importBinary = () => {};
    BitIntel.inference.import = () => {};
    console.error = () => {};
    try {
      for (const testCase of invalidCases) {
        const fixture = makeAgent();
        const before = {
          curiosity: fixture.agent.curiosity,
          boredom: fixture.agent.boredom,
          coherence: fixture.agent.coherence,
          preservation: fixture.agent.preservation,
          entropy: fixture.agent.entropy,
          shifts: fixture.agent.shifts,
          generation: fixture.agent.generation,
          mutations: fixture.agent.mutations,
          fitness: fixture.agent.fitness,
        };

        await new PersistenceManager(fixture.agent).importState(buildV4File(testCase.values));

        const after = {
          curiosity: fixture.agent.curiosity,
          boredom: fixture.agent.boredom,
          coherence: fixture.agent.coherence,
          preservation: fixture.agent.preservation,
          entropy: fixture.agent.entropy,
          shifts: fixture.agent.shifts,
          generation: fixture.agent.generation,
          mutations: fixture.agent.mutations,
          fitness: fixture.agent.fitness,
        };
        const unchanged = JSON.stringify(after) === JSON.stringify(before);
        const passed = unchanged &&
          fixture.agent.curiosity === fixture.agent.emotions.curiosity &&
          fixture.agent.boredom === fixture.agent.emotions.boredom &&
          fixture.clearCalls === 0 &&
          fixture.rebuildCalls === 0 &&
          fixture.nodes.has("preserve-me");
        results.push({
          name: testCase.name,
          passed,
          stateUnchanged: unchanged,
          clearCalls: fixture.clearCalls,
          rebuildCalls: fixture.rebuildCalls,
          sentinelPreserved: fixture.nodes.has("preserve-me"),
        });
      }

      const valid = makeAgent();
      await new PersistenceManager(valid.agent).importState(buildV4File());
      const validPassed =
        valid.agent.curiosity === 0.73 &&
        valid.agent.boredom === 0.46 &&
        valid.agent.curiosity === valid.agent.emotions.curiosity &&
        valid.agent.boredom === valid.agent.emotions.boredom &&
        valid.agent.coherence === 0.7 &&
        valid.agent.preservation === 0.2 &&
        valid.agent.entropy === 0.4 &&
        valid.agent.shifts === 0.1 &&
        valid.agent.generation === 4 &&
        valid.agent.mutations === 2 &&
        valid.agent.fitness === 0.8 &&
        valid.clearCalls === 1 &&
        valid.rebuildCalls === 1 &&
        valid.nodes.size === 0;

      return {
        schema: "logic-octopus.persistence-import-atomicity-browser",
        schemaVersion: 1,
        fixtureUrl: location.href,
        invalidCases: results,
        invalidCaseCount: results.length,
        invalidPassedCount: results.filter(result => result.passed).length,
        validImport: { passed: validPassed, clearCalls: valid.clearCalls, rebuildCalls: valid.rebuildCalls },
        passed: results.every(result => result.passed) && validPassed,
      };
    } finally {
      BitIntel.adjMatrix.importBinary = originalAdjacencyImport;
      BitIntel.inference.import = originalInferenceImport;
      console.error = originalConsoleError;
    }
  });

  const report = {
    ...evidence,
    generatedAt: new Date().toISOString(),
    browserVersion: browser.version(),
    targetUrl: TARGET_URL,
    browserErrors,
    passed: evidence.passed && browserErrors.length === 0,
  };

  await mkdir(path.dirname(OUT_PATH), { recursive: true });
  await writeFile(OUT_PATH, JSON.stringify(report, null, 2) + "\n");
  console.log(JSON.stringify({
    report: OUT_PATH,
    passed: report.passed,
    invalidCaseCount: report.invalidCaseCount,
    invalidPassedCount: report.invalidPassedCount,
    validImportPassed: report.validImport.passed,
    browserErrors: report.browserErrors.length,
  }, null, 2));

  if (!report.passed) process.exitCode = 1;
} catch (error) {
  const failure = {
    schema: "logic-octopus.persistence-import-atomicity-browser",
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    passed: false,
    error: error?.stack || error?.message || String(error),
    browserErrors,
  };
  await mkdir(path.dirname(OUT_PATH), { recursive: true });
  await writeFile(OUT_PATH, JSON.stringify(failure, null, 2) + "\n");
  console.error("[persistence-import-atomicity-browser] FAIL:", error);
  process.exitCode = 1;
} finally {
  await browser.close();
}
