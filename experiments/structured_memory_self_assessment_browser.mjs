import { chromium } from "playwright";
import fs from "node:fs/promises";
import path from "node:path";

const target = (process.env.PAGES_URL || "http://logic-octopus.localhost:4173/").replace(/\/?$/, "/");
const reportPath = process.env.STRUCTURED_QA_BROWSER_REPORT || "artifacts/qa/structured-memory-self-assessment-browser.json";
const bootTimeoutMs = Number(process.env.STRUCTURED_QA_BOOT_TIMEOUT_MS) || 30000;
const callTimeoutMs = Number(process.env.STRUCTURED_QA_CALL_TIMEOUT_MS) || 8000;

async function settle(operation, label, timeoutMs = 5000) {
  let timer;
  const task = Promise.resolve().then(operation).then(() => true, error => {
    console.error("[structured-qa-browser] " + label + " failed:", error?.message || error);
    return true;
  });
  try {
    return await Promise.race([task, new Promise(resolve => { timer = setTimeout(() => resolve(false), timeoutMs); })]);
  } finally { clearTimeout(timer); }
}

async function runCase(browser, fixture) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  const pageErrors = [];
  page.on("pageerror", error => pageErrors.push(String(error?.message || error)));
  let phase = "page.goto";
  try {
    await page.goto(target, { waitUntil: "domcontentloaded", timeout: 20000 });
    phase = "agent boot";
    await page.waitForFunction(() => Boolean(window.Octopus?._booted && window.Octopus?.knowledge && window.Octopus?.qaEngine), null, { timeout: bootTimeoutMs });
    phase = "ephemeral setup and assessment";
    const result = await page.evaluate(async ({ fixture, callTimeoutMs }) => {
      const agent = window.Octopus;
      if (!agent?.knowledge || !agent?.qaEngine) throw new Error("KnowledgeManager or CompositionalQAEngine is unavailable.");
      window.isPaused = true;
      try { agent.workerBridge?.pause?.(); } catch (_) {}
      const statement = "The engine reduces entropy.";
      if (fixture.seed === "exact") {
        agent.knowledge.ingestStructuredAssertion(statement, 0.8);
      } else if (fixture.seed === "mismatch") {
        agent.knowledge.ingestStructuredAssertion("The engine reduces gravity.", 0.8);
      } else if (fixture.seed === "conflict") {
        agent.knowledge.ingestStructuredAssertion(statement, 0.8);
        agent.knowledge.ingestStructuredAssertion("The engine reduces gravity.", 0.8);
      } else if (fixture.seed === "denial") {
        agent.knowledge.ingestStructuredAssertion("The engine does not reduce entropy.", 0.8);
      } else if (fixture.seed === "lookup-error") {
        agent.knowledge.answerQuestionFromMemory = () => { throw new Error("synthetic read fault"); };
      }
      const original = agent.qaEngine.answerQuestion.bind(agent.qaEngine);
      let tensorFallbackCalls = 0;
      agent.qaEngine.answerQuestion = (...args) => { tensorFallbackCalls++; return original(...args); };
      let timer;
      let assessment;
      try {
        assessment = await Promise.race([
          Promise.resolve().then(() => agent.qaEngine.autonomousVerifyAssertion(statement)),
          new Promise((_, reject) => { timer = setTimeout(() => reject(new Error("assessment exceeded " + callTimeoutMs + " ms")), callTimeoutMs); }),
        ]);
      } finally { clearTimeout(timer); }
      return {
        verificationStatus: assessment?.verificationStatus || null,
        retrievalSource: assessment?.retrievalSource || null,
        structuredMemorySource: assessment?.structuredMemorySource || null,
        internallyConsistent: assessment?.internallyConsistent === true,
        retrievalMatchesExpected: assessment?.retrievalMatchesExpected === true,
        verified: assessment?.verified === true,
        independentEvidence: assessment?.independentEvidence === true,
        tensorFallbackCalls,
      };
    }, { fixture, callTimeoutMs });
    return { id: fixture.id, result, pageErrors, phase };
  } catch (error) {
    return { id: fixture.id, error: String(error?.message || error), pageErrors, phase };
  } finally {
    const closed = await settle(() => page.close(), fixture.id + " page close");
    if (!closed) console.warn("[structured-qa-browser] page close exceeded 5000ms for " + fixture.id);
  }
}

const fixtures = [
  { id: "exact-prior-positive", seed: "exact", expectedStatus: "INTERNAL_CONSISTENCY_ONLY", expectedSource: "structured-memory", expectedFallbacks: 0, expectedConsistent: true },
  { id: "different-prior-object", seed: "mismatch", expectedStatus: "INTERNAL_MEMORY_MISMATCH", expectedSource: "structured-memory", expectedFallbacks: 0, expectedConsistent: false },
  { id: "conflicting-positive-objects", seed: "conflict", expectedStatus: "INTERNAL_MEMORY_CONFLICT", expectedSource: "structured-memory", expectedFallbacks: 0, expectedConsistent: false },
  { id: "prior-denial", seed: "denial", expectedStatus: "INTERNAL_MEMORY_DENIAL", expectedSource: "structured-memory", expectedFallbacks: 0, expectedConsistent: false },
  { id: "no-prior-memory", seed: "none", expectedStatus: "INTERNAL_CONSISTENCY_ONLY", expectedSource: "tensor", expectedFallbacks: 1, expectedConsistent: null },
  { id: "lookup-error", seed: "lookup-error", expectedStatus: "INTERNAL_MEMORY_LOOKUP_FAILED", expectedSource: "structured-memory", expectedFallbacks: 0, expectedConsistent: false },
];

const browser = await chromium.launch({ headless: true, args: ["--no-sandbox", "--disable-dev-shm-usage"] });
const results = [];
let exitCode = 0;
try {
  for (const fixture of fixtures) {
    console.log("[structured-qa-browser] running " + fixture.id);
    const run = await runCase(browser, fixture);
    const ok = !run.error &&
      run.result.verificationStatus === fixture.expectedStatus &&
      run.result.retrievalSource === fixture.expectedSource &&
      run.result.tensorFallbackCalls === fixture.expectedFallbacks &&
      (fixture.expectedConsistent === null || run.result.internallyConsistent === fixture.expectedConsistent) &&
      run.result.verified === false &&
      run.result.independentEvidence === false &&
      run.pageErrors.length === 0;
    results.push({ id: fixture.id, pass: ok, error: run.error || null, phase: run.phase, result: run.result || null, pageErrors: run.pageErrors });
    if (!ok) exitCode = 1;
    console.log("[structured-qa-browser] " + fixture.id + ": " + (ok ? "PASS" : "FAIL"));
  }
} catch (error) {
  console.error("[structured-qa-browser] fatal:", error?.stack || error);
  exitCode = 1;
} finally {
  await fs.mkdir(path.dirname(reportPath), { recursive: true });
  const report = { generatedAt: new Date().toISOString(), targetOrigin: new URL(target).origin, design: "Real Chromium browser test against the booted application. Each scenario uses a fresh browser page and ephemeral in-memory graph. The expected claim is never written by the self-assessment under test; the setup seed is prior structured memory. All outcomes must remain unverified and not independently evidenced.", results, passed: results.filter(x => x.pass).length, failed: results.filter(x => !x.pass).length };
  await fs.writeFile(reportPath, JSON.stringify(report, null, 2));
  console.log("[structured-qa-browser-report] " + JSON.stringify({ passed: report.passed, failed: report.failed, report: reportPath }));
  const closed = await settle(() => browser.close(), "Chromium shutdown");
  if (!closed) {
    console.error("[structured-qa-browser] Chromium shutdown exceeded 5000ms after report capture; exiting with recorded test result.");
    process.exit(exitCode);
  }
}
if (exitCode) process.exitCode = exitCode;
