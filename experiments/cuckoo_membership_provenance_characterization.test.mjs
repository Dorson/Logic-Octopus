import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

import { BitwiseEpistemicCuckoo } from "../src/intel/BitwiseEpistemicCuckoo.js";
import { registerLogicTools } from "../src/tools/LogicTools.js";

const sourcePaths = {
  structs: "../src/core/structs.js",
  cognition: "../src/agent/CognitionManager.js",
  synthesis: "../src/cognition/KnowledgeSynthesizer.js",
  consistency: "../src/engine/ConsistencyEngine.js",
  assumption: "../src/engine/AssumptionVerificationEngine.js",
};

const sources = Object.fromEntries(
  await Promise.all(
    Object.entries(sourcePaths).map(async ([name, path]) => [
      name,
      await readFile(new URL(path, import.meta.url), "utf8"),
    ]),
  ),
);

// These are baseline-characterization assertions, not desired product behavior.
// They intentionally record the current unsafe semantics before the production fix.
// The follow-up implementation commit must replace them with fail-closed contract tests.

test("baseline: an untrusted string defaults into the EMPIRICAL membership tier", () => {
  const cuckoo = new BitwiseEpistemicCuckoo(128);
  const statement = "an internally generated claim without external corroboration";

  assert.equal(cuckoo.registerFact(statement), true);
  assert.equal(cuckoo.verifyFact(statement, "EMPIRICAL"), true);
  assert.equal(cuckoo.verifyFact(statement, "AXIOMATIC"), false);
});

test("baseline: a caller-selected AXIOMATIC tier accepts an arbitrary string", () => {
  const cuckoo = new BitwiseEpistemicCuckoo(128);
  const statement = "caller supplied axiom without authenticated provenance";

  assert.equal(cuckoo.registerFact(statement, "AXIOMATIC"), true);
  assert.equal(cuckoo.verifyFact(statement, "AXIOMATIC"), true);
});

test("baseline: filter membership is returned and worded as epistemic verification", () => {
  const cuckoo = new BitwiseEpistemicCuckoo(128);
  const statement = "filter member is not independently validated";
  assert.equal(cuckoo.registerFact(statement, "EMPIRICAL"), true);

  const result = cuckoo.evaluateEpistemicPresence(statement, "ANY");

  assert.equal(result.verified, true);
  assert.equal(result.matchedTier, "EMPIRICAL");
  assert.match(result.verificationSentence, /confirmed as verified/i);
});

test("baseline: public query tool labels a Cuckoo membership hit VERIFIED", () => {
  const cuckoo = new BitwiseEpistemicCuckoo(128);
  const statement = "membership is not proof of claim truth";
  assert.equal(cuckoo.registerFact(statement, "AXIOMATIC"), true);

  const tools = new Map();
  registerLogicTools({
    agent: { epistemicCuckoo: cuckoo },
    _nat(name, handler, description = "", argsDef = []) {
      tools.set(name, { name, handler, description, argsDef });
    },
  });

  const query = tools.get("epistemic_cuckoo_query");
  assert.ok(query, "epistemic_cuckoo_query must be registered");
  const output = query.handler(statement + " | AXIOMATIC");

  assert.match(output, /VERIFIED \(Present in Cuckoo Filter\)/);
});

test("baseline: the native registration tool lets caller text choose AXIOMATIC", () => {
  const calls = [];
  const tools = new Map();
  registerLogicTools({
    agent: {
      epistemicCuckoo: {
        registerFact(statement, tier) {
          calls.push({ statement, tier });
          return true;
        },
      },
    },
    _nat(name, handler, description = "", argsDef = []) {
      tools.set(name, { name, handler, description, argsDef });
    },
  });

  const register = tools.get("epistemic_cuckoo_register");
  assert.ok(register, "epistemic_cuckoo_register must be registered");
  register.handler("untrusted free text | AXIOMATIC");

  assert.deepEqual(calls, [
    { statement: "untrusted free text", tier: "AXIOMATIC" },
  ]);
});

test("baseline: internal node and MDL meta-concept paths write to EMPIRICAL", () => {
  assert.match(
    sources.cognition,
    /n\.act > 0\.8 && n\.blf > 0\.8[\s\S]{0,300}epistemicCuckoo\.registerFact\(n\.lbl\)/,
  );
  assert.match(
    sources.synthesis,
    /cuckoo\.registerFact\(metaName,\s*"EMPIRICAL"\)/,
  );
  assert.match(
    sources.synthesis,
    /cuckoo\.registerFact\(clusterHash,\s*"EMPIRICAL"\)/,
  );
});

test("baseline: AXIOMATIC membership directly controls entrenchment and assumption coherence", () => {
  assert.match(
    sources.consistency,
    /verifyFact\(clean,\s*"AXIOMATIC"\)\)\s*\{\s*return 1\.0/,
  );
  assert.match(
    sources.assumption,
    /verifyFact\(assumptionText\.toLowerCase\(\),\s*"AXIOMATIC"\)\)\s*\{\s*subsystemScores\.epistemicCoherence = Math\.max\(subsystemScores\.epistemicCoherence,\s*1\.0\)/,
  );
});

test("baseline: the membership structure stores only 16-bit fingerprints", async () => {
  assert.match(sources.structs, /this\.buckets = new Uint16Array/);
  assert.match(sources.structs, /_fingerprint\(hash\)\s*\{\s*let fp = hash & 0xFFFF/);
});
