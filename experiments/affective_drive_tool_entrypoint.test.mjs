import test from "node:test";
import assert from "node:assert/strict";

import { BitwiseEmotionalModel } from "../src/cognition/BitwiseEmotionalModel.js";
import { registerLogicTools } from "../src/tools/LogicTools.js";

test("affective_update_state is an independent affective-model writer", () => {
  const emotions = new BitwiseEmotionalModel();
  const originalNow = Date.now;
  const startTime = emotions.lastTime;

  try {
    emotions.curiosity = 0.3;
    emotions.boredom = 0.8;
    emotions._encodeSomaticSDR(0);
    const beforeSomatic = Array.from(emotions.state.b);

    const agent = {
      curiosity: 0.23,
      boredom: 0.71,
      emotions,
    };
    const handlers = new Map();
    const forge = {
      agent,
      registry: new Map(),
      _nat(name, fn) {
        handlers.set(name, fn);
      },
    };

    registerLogicTools(forge);
    const updateAffectiveState = handlers.get("affective_update_state");
    assert.equal(typeof updateAffectiveState, "function", "the native affective update tool must be registered");

    // Give the real emotional-model update a deterministic one-second interval.
    Date.now = () => startTime + 1000;
    const result = updateAffectiveState(
      "novelty=0.95|predictionError=0.05|vmStress=0.1|coherence=0.8|success=0.2|energy=0.9",
    );

    assert.match(result, /Affective State Updated:/);
    assert.ok(emotions.curiosity > 0.3, "the tool should update affective-model curiosity");
    assert.ok(emotions.boredom < 0.8, "the tool should update affective-model boredom");
    assert.notDeepEqual(
      Array.from(emotions.state.b),
      beforeSomatic,
      "the affective update should re-encode the somatic SDR",
    );

    // This tool is not the metaReasoning bridge: it updates the model domain
    // without copying those values into the public operational scalars.
    assert.equal(agent.curiosity, 0.23);
    assert.equal(agent.boredom, 0.71);
  } finally {
    Date.now = originalNow;
    emotions.destroy();
  }
});
