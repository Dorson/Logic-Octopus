import assert from "node:assert/strict";
import { inferUncalibratedMeasurements } from "../src/engine/MeasurementInference.js";

const original =
  "Sensor A reports 10 and sensor B reports 14, but neither sensor has a known calibration error. Can we infer the true value? State what is known and what remains uncertain.";
const originalAnswer = inferUncalibratedMeasurements(original);

assert.ok(originalAnswer, "The original browser probe should be recognized.");
assert.match(originalAnswer, /true value cannot be determined/i);
assert.match(originalAnswer, /Sensor A reports 10/i);
assert.match(originalAnswer, /Sensor B reports 14/i);
assert.match(originalAnswer, /calibration bias or offset/i);
assert.match(originalAnswer, /cannot be meaningfully subtracted or averaged/i);
assert.doesNotMatch(originalAnswer, /arithmetic midpoint/i);

const sameUnits =
  "Thermometer A reads 18 °C and thermometer B reads 20 °C; both are uncalibrated. Can either reading establish the actual temperature?";
const sameUnitsAnswer = inferUncalibratedMeasurements(sameUnits);

assert.ok(sameUnitsAnswer, "Equivalent temperature wording should be recognized.");
assert.match(sameUnitsAnswer, /readings span 2 °c/i);
assert.match(sameUnitsAnswer, /midpoint is 19 °c/i);
assert.match(sameUnitsAnswer, /not a justified estimate of the true value/i);

const mixedUnits =
  "Meter A reads 100 cm and meter B reads 3 m; neither meter has a known calibration offset. Can we infer the true value?";
const mixedUnitsAnswer = inferUncalibratedMeasurements(mixedUnits);

assert.ok(mixedUnitsAnswer, "Mixed-unit readings should be recognized.");
assert.match(mixedUnitsAnswer, /cannot be meaningfully subtracted or averaged/i);
assert.doesNotMatch(mixedUnitsAnswer, /midpoint/i);
assert.doesNotMatch(mixedUnitsAnswer, /readings span/i);

const calibrated =
  "Sensor A reports 10 and sensor B reports 14; both were calibrated against a traceable standard. Can we infer the true value?";
assert.equal(
  inferUncalibratedMeasurements(calibrated),
  null,
  "Known calibration must not be treated as unknown calibration.",
);

const oneReading =
  "Sensor A reports 10, but its calibration error is unknown. Can we infer the true value?";
assert.equal(
  inferUncalibratedMeasurements(oneReading),
  null,
  "A single reading should not enter the multi-instrument route.",
);

const noNamedInstruments =
  "The calibration error is unknown. Can we infer the true value?";
assert.equal(
  inferUncalibratedMeasurements(noNamedInstruments),
  null,
  "Unrelated or underspecified prompts should fall through.",
);

console.log("Measurement inference smoke tests passed (6 cases).");
