import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { assessAffectiveDriveParity } from "./affective_drive_parity_contract.mjs";

const sample = (agentCuriosity, modelCuriosity, agentBoredom, modelBoredom, t = 0) => ({
  t,
  emotionalState: {
    agentCuriosity,
    modelCuriosity,
    agentBoredom,
    modelBoredom,
  },
});

test("affective drive parity accepts complete synchronized samples", () => {
  const result = assessAffectiveDriveParity([
    sample(0.8, 0.8, 0, 0, 0),
    sample(0.1, 0.1, 1, 1, 5_000),
    sample(0.4378, 0.4378, 0.7212, 0.7212, 10_000),
  ]);

  assert.equal(result.passed, true);
  assert.equal(result.sampleCount, 3);
  assert.equal(result.validSampleCount, 3);
  assert.equal(result.incompleteSampleCount, 0);
  assert.equal(result.curiosityMismatchCount, 0);
  assert.equal(result.boredomMismatchCount, 0);
  assert.deepEqual(result.mismatches, []);
});

test("affective drive parity independently detects curiosity and boredom divergence", () => {
  const result = assessAffectiveDriveParity([
    sample(0.7, 0.6, 0.2, 0.2, 1_000),
    sample(0.3, 0.3, 0.95, 1, 2_000),
    sample(0.4, 0.4, 0.5, 0.5, 3_000),
  ]);

  assert.equal(result.passed, false);
  assert.equal(result.sampleCount, 3);
  assert.equal(result.validSampleCount, 3);
  assert.equal(result.curiosityMismatchCount, 1);
  assert.equal(result.boredomMismatchCount, 1);
  assert.equal(result.mismatches.length, 2);
  assert.deepEqual(result.mismatches.map((item) => item.index), [0, 1]);
});

test("affective drive parity fails closed for empty, missing and non-finite samples", () => {
  for (const input of [
    [],
    null,
    [null],
    [{}],
    [sample(0.5, 0.5, 0, Number.NaN)],
    [sample(0.5, Number.POSITIVE_INFINITY, 0, 0)],
  ]) {
    const result = assessAffectiveDriveParity(input);
    assert.equal(result.passed, false);
  }

  const mixed = assessAffectiveDriveParity([
    sample(0.5, 0.5, 0.2, 0.2),
    { t: 1, emotionalState: { agentCuriosity: 0.5 } },
  ]);
  assert.equal(mixed.passed, false);
  assert.equal(mixed.validSampleCount, 1);
  assert.equal(mixed.incompleteSampleCount, 1);
});

test("live production feed audit turns drive divergence into a blocking gate", async () => {
  const source = await readFile(
    new URL("./production_cognitive_feed_audit.mjs", import.meta.url),
    "utf8",
  );

  assert.match(source, /import \{ assessAffectiveDriveParity \} from "\.\/affective_drive_parity_contract\.mjs";/);
  assert.match(source, /const affectiveDriveParity = assessAffectiveDriveParity\(liveFeed\.scalarSeries\)/);
  assert.match(source, /affectiveDriveStateSynchronized: affectiveDriveParity\.passed/);
  assert.match(source, /affectiveDriveParity,/);
});
