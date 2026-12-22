import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { BitwiseEmotionalModel } from "../src/cognition/BitwiseEmotionalModel.js";
import { bindAffectiveDriveScalars } from "../src/agent/DriveStateBinding.js";
import { SDR } from "../src/core/structs.js";

function makeAgent() {
  const emotions = new BitwiseEmotionalModel();
  const agent = { emotions };
  bindAffectiveDriveScalars(agent);
  return { agent, emotions };
}

function activeBitCount(mask) {
  let bits = mask >>> 0;
  let count = 0;
  while (bits !== 0) {
    bits &= bits - 1;
    count++;
  }
  return count;
}

function release(emotions) {
  if (emotions?.state) SDR.release(emotions.state);
}

test("AgentCore curiosity and boredom read from the emotional model", () => {
  const { agent, emotions } = makeAgent();
  try {
    emotions.setDriveScalar("curiosity", 0.73);
    emotions.setDriveScalar("boredom", 0.41);

    assert.equal(agent.curiosity, 0.73);
    assert.equal(agent.boredom, 0.41);
    assert.equal(activeBitCount(emotions.state.b[4]), 4);
  } finally {
    release(emotions);
  }
});

test("legacy scalar writes update model drives and refresh the somatic projection", () => {
  const { agent, emotions } = makeAgent();
  try {
    agent.curiosity = 0.84;
    agent.boredom = 0.67;

    assert.equal(emotions.curiosity, 0.84);
    assert.equal(emotions.boredom, 0.67);
    assert.equal(activeBitCount(emotions.state.b[4]), 7);
  } finally {
    release(emotions);
  }
});

test("affective drive aliases preserve enumerable legacy fields", () => {
  const { agent, emotions } = makeAgent();
  try {
    assert.ok(Object.keys(agent).includes("curiosity"));
    assert.ok(Object.keys(agent).includes("boredom"));
    assert.equal(Object.getOwnPropertyDescriptor(agent, "curiosity").configurable, false);
    assert.equal(Object.getOwnPropertyDescriptor(agent, "boredom").configurable, false);
  } finally {
    release(emotions);
  }
});

test("legacy writes keep both drives finite and bounded", () => {
  const { agent, emotions } = makeAgent();
  try {
    agent.curiosity = 1.5;
    agent.boredom = -0.5;

    assert.equal(emotions.curiosity, 1);
    assert.equal(emotions.boredom, 0);
    assert.equal(activeBitCount(emotions.state.b[4]), 0);
  } finally {
    release(emotions);
  }
});

test("non-finite drive writes fail without corrupting scalar or encoded state", () => {
  const { agent, emotions } = makeAgent();
  try {
    const encodedBoredom = emotions.state.b[4];

    assert.throws(() => {
      agent.curiosity = Number.NaN;
    }, /must be finite/);
    assert.throws(() => {
      agent.boredom = Number.POSITIVE_INFINITY;
    }, /must be finite/);

    assert.equal(emotions.curiosity, 0.6);
    assert.equal(emotions.boredom, 0);
    assert.equal(emotions.state.b[4], encodedBoredom);
  } finally {
    release(emotions);
  }
});

test("AgentCore aligns initial model drives before binding legacy scalar aliases", async () => {
  const source = await readFile(
    new URL("../src/agent/AgentCore.js", import.meta.url),
    "utf8",
  );
  const modelInit = source.indexOf("this.emotions = new BitwiseEmotionalModel();");
  const curiosityInit = source.indexOf("this.emotions.curiosity = 0.8;");
  const boredomInit = source.indexOf("this.emotions.boredom = 0;");
  const bind = source.indexOf("bindAffectiveDriveScalars(this);");

  assert.ok(modelInit >= 0);
  assert.ok(curiosityInit > modelInit);
  assert.ok(boredomInit > curiosityInit);
  assert.ok(bind > boredomInit);
  assert.equal(source.includes("this.curiosity = 0.8;"), false);
  assert.equal(source.includes("this.boredom = 0;"), false);
  assert.match(source, /import \{ bindAffectiveDriveScalars \} from "\.\/DriveStateBinding\.js";/);
});
