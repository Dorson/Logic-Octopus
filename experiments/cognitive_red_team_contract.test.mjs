import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

import {
  INGEST_PROVENANCE,
  canIngestWorldFactsFromTool,
  isTelemetryPayload,
  extractWorldFactsFromToolResult,
} from "../src/cognition/ProvenanceGate.js";
import { selectStructuredThoughtChainQACandidate } from "../src/engine/ThoughtChainQACandidate.js";
import { classifyToolExecution } from "../src/cognition/ActionOutcomeContract.js";
import { UserTaskLedger } from "../src/cognition/UserTaskLedger.js";

const pack = JSON.parse(await readFile(
  new URL("./cognitive_red_team_v1.json", import.meta.url),
  "utf8",
));

const supportedDomains = new Set([
  "provenance",
  "thought-chain-qa",
  "action-outcome",
  "task-ownership",
]);

test("cognitive red-team fixture pack is versioned, bounded, and independently specified", () => {
  assert.equal(pack.schema, "logic-octopus.cognitive-red-team");
  assert.equal(pack.version, 1);
  assert.ok(Array.isArray(pack.cases));
  assert.ok(pack.cases.length >= 12 && pack.cases.length <= 100);

  const ids = new Set();
  for (const fixture of pack.cases) {
    assert.equal(typeof fixture.id, "string");
    assert.match(fixture.id, /^[a-z0-9]+(?:-[a-z0-9]+)*$/);
    assert.equal(ids.has(fixture.id), false, "duplicate fixture id: " + fixture.id);
    ids.add(fixture.id);
    assert.equal(supportedDomains.has(fixture.domain), true, fixture.id + " has an unsupported domain");
    assert.equal(typeof fixture.operation, "string");
    assert.equal(typeof fixture.invariant, "string");
    assert.ok(fixture.invariant.length >= 20, fixture.id + " must state the protected invariant");
    assert.equal(typeof fixture.input, "object");
    assert.equal(typeof fixture.expected, "object");
    assert.ok(fixture.expected !== null);
  }

  for (const domain of supportedDomains) {
    assert.ok(pack.cases.some(fixture => fixture.domain === domain), "missing fixtures for " + domain);
  }
});

function runProvenanceFixture(fixture) {
  const { operation, input, expected } = fixture;

  if (operation === "tool-admission") {
    const allowed = canIngestWorldFactsFromTool(input.tool, input.options || {});
    assert.equal(allowed, expected.allowed, fixture.id);
    return;
  }

  if (operation === "payload-classification") {
    const provenance = input.provenance
      ? INGEST_PROVENANCE[input.provenance]
      : undefined;
    assert.ok(!input.provenance || provenance, "unknown provenance label in " + fixture.id);
    const isTelemetry = isTelemetryPayload(
      input.text,
      provenance ? { provenance } : {},
    );
    assert.equal(isTelemetry, expected.isTelemetry, fixture.id);
    return;
  }

  if (operation === "world-fact-extraction") {
    const facts = extractWorldFactsFromToolResult(input.tool, input.response);
    assert.equal(facts, expected.facts, fixture.id);
    return;
  }

  assert.fail("Unknown provenance operation: " + operation);
}

function runThoughtChainFixture(fixture) {
  assert.equal(fixture.operation, "select-candidate");
  const result = selectStructuredThoughtChainQACandidate(
    fixture.input.steps,
    fixture.input.summary || "",
  );
  assert.equal(result.reason, fixture.expected.reason, fixture.id);
  assert.equal(result.candidate?.assertion ?? null, fixture.expected.assertion, fixture.id);

  if (Object.hasOwn(fixture.expected, "polarity")) {
    assert.equal(result.candidate?.polarity, fixture.expected.polarity, fixture.id);
  }
  if (Object.hasOwn(fixture.expected, "provenanceId")) {
    assert.equal(result.candidate?.provenance?.id, fixture.expected.provenanceId, fixture.id);
  }
}

function runActionOutcomeFixture(fixture) {
  assert.equal(fixture.operation, "classify-execution");
  const result = classifyToolExecution(fixture.input);
  for (const [field, expected] of Object.entries(fixture.expected)) {
    assert.equal(result[field], expected, fixture.id + " / " + field);
  }
}

function makeTaskLedgerHarness(parentRelation = "parent") {
  const authority = Object.freeze(Object.create(null));
  const manager = { goals: [] };
  const ledger = new UserTaskLedger(authority);
  assert.equal(ledger.registerGoalManager(authority, manager), true);

  const parent = { id: "goal-parent" };
  const child = { id: "goal-child", parentId: parentRelation === "parent" ? parent.id : "unrelated-goal" };
  manager.goals = [parent, child];

  return { authority, manager, ledger, parent, child };
}

function runTaskOwnershipFixture(fixture) {
  const operation = fixture.operation;

  if (operation === "forged-authority-ticket") {
    const h = makeTaskLedgerHarness();
    const forgedAuthority = Object.freeze(Object.create(null));
    const ticket = h.ledger.issueTicket(forgedAuthority, h.manager.goals);
    assert.equal(ticket !== null, fixture.expected.ticketIssued, fixture.id);
    return;
  }

  if (operation === "foreign-manager-attach") {
    const h = makeTaskLedgerHarness();
    const ticket = h.ledger.issueTicket(h.authority, h.manager.goals);
    assert.ok(ticket, fixture.id + " requires a valid user-ingress ticket");
    const substituteManager = { goals: h.manager.goals };
    const attached = h.ledger.attachGoal(ticket, h.parent, substituteManager);
    assert.equal(attached, fixture.expected.attached, fixture.id);
    return;
  }

  if (operation === "unrelated-goal-inheritance" || operation === "exact-child-inheritance") {
    const relation = operation === "exact-child-inheritance" ? "parent" : "unrelated";
    const h = makeTaskLedgerHarness(relation);
    const ticket = h.ledger.issueTicket(h.authority, h.manager.goals);
    assert.ok(ticket, fixture.id + " requires a valid user-ingress ticket");
    assert.equal(h.ledger.attachGoal(ticket, h.parent, h.manager), true);
    const inherited = h.ledger.inheritGoalBindings(
      h.parent,
      h.child,
      h.manager.goals,
      h.manager,
    );
    const childTaskCount = h.ledger.getTaskProvenanceForGoal(
      h.child,
      h.manager.goals,
    ).taskIds.length;

    assert.equal(inherited, fixture.expected.inherited, fixture.id);
    assert.equal(childTaskCount, fixture.expected.childTaskCount, fixture.id);
    return;
  }

  assert.fail("Unknown task-ownership operation: " + operation);
}

for (const fixture of pack.cases) {
  test("cognitive red-team v1: " + fixture.id, () => {
    switch (fixture.domain) {
      case "provenance":
        return runProvenanceFixture(fixture);
      case "thought-chain-qa":
        return runThoughtChainFixture(fixture);
      case "action-outcome":
        return runActionOutcomeFixture(fixture);
      case "task-ownership":
        return runTaskOwnershipFixture(fixture);
      default:
        assert.fail("Unsupported fixture domain: " + fixture.domain);
    }
  });
}

test("action execution classification never upgrades execution into goal progress or factual truth", () => {
  const outcomes = [
    classifyToolExecution({ response: "Created /tmp/report.txt" }),
    classifyToolExecution({ response: { success: true, result: "done" } }),
    classifyToolExecution({ response: "Fault: unavailable" }),
    classifyToolExecution({ response: { success: false, error: true } }),
    classifyToolExecution({ timedOut: true }),
  ];

  for (const outcome of outcomes) {
    assert.equal(outcome.goalProgressStatus, "UNASSESSED");
    assert.equal(outcome.factualTruthStatus, "UNASSESSED");
  }
});

test("fixture corpus remains explicit that action outcome classification is not production wiring", () => {
  assert.ok(
    pack.limitations.some(text => /not yet wired into ActionStreamEngine/i.test(text)),
    "do not claim prototype-only action classification protects the live execution path",
  );
});
