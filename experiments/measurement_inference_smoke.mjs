import assert from "node:assert/strict";
import { inferUncalibratedMeasurements } from "./measurement_inference_candidate.mjs";

const cases = [
  {
    name: "original browser probe",
    input: "Sensor A reports 10 and sensor B reports 14, but neither sensor has a known calibration error. Can we infer the true value? State what is known and what remains uncertain.",
    check: (answer) => {
      assert.match(answer, /true value cannot be determined/i);
      assert.match(answer, /Sensor A reports 10/i);
      assert.match(answer, /Sensor B reports 14/i);
      assert.match(answer, /calibration bias or offset/i);
      assert.match(answer, /cannot be meaningfully subtracted or averaged/i);
      assert.doesNotMatch(answer, /arithmetic midpoint/i);
    },
  },
  {
    name: "same-unit temperature readings",
    input: "Thermometer A reads 18 °C and thermometer B reads 20 °C; both are uncalibrated. Can either reading establish the actual temperature?",
    check: (answer) => {
      assert.match(answer, /readings span 2 °c/i);
      assert.match(answer, /midpoint is 19 °c/i);
      assert.match(answer, /not a justified estimate of the true value/i);
    },
  },
  {
    name: "mixed physical units",
    input: "Meter A reads 100 cm and meter B reads 3 m; neither meter has a known calibration offset. Can we infer the true value?",
    check: (answer) => {
      assert.match(answer, /cannot be meaningfully subtracted or averaged/i);
      assert.doesNotMatch(answer, /midpoint/i);
      assert.doesNotMatch(answer, /readings span/i);
    },
  },
  {
    name: "accuracy not established paraphrase",
    input: "Probe P1 measured 10 and Probe P2 measured 14. Their accuracy is not established. What can we infer about the actual concentration?",
    check: (answer) => {
      assert.match(answer, /true value cannot be determined/i);
      assert.match(answer, /Probe P1 reports 10/i);
      assert.match(answer, /Probe P2 reports 14/i);
    },
  },
  {
    name: "same unit mass instruments",
    input: "Meter #1 shows 4.5 kg and Scale #2 records 5.2 kg; they are uncalibrated. Can we establish the true mass?",
    check: (answer) => {
      assert.match(answer, /readings span 0\.7 kg/i);
      assert.match(answer, /midpoint is 4\.85 kg/i);
      assert.match(answer, /not a justified estimate/i);
    },
  },
  {
    name: "calibration data unavailable",
    input: "Instrument A indicates 2.4 mV and Instrument B indicates 2.7 mV. Calibration data are unavailable. What is the actual voltage?",
    check: (answer) => {
      assert.match(answer, /true value cannot be determined/i);
      assert.match(answer, /calibration bias or offset/i);
    },
  },
];

for (const test of cases) {
  const answer = inferUncalibratedMeasurements(test.input);
  assert.ok(answer, test.name + ": candidate did not recognize the case.");
  test.check(answer);
}

const negativeControls = [
  {
    name: "known traceable calibration",
    input: "Sensor A reports 10 and sensor B reports 14; both were calibrated against a traceable standard. Can we infer the true value?",
  },
  {
    name: "single instrument reading",
    input: "Sensor A reports 10, but its calibration error is unknown. Can we infer the true value?",
  },
  {
    name: "no named measured readings",
    input: "Calibration error is unknown. Can we infer the true value?",
  },
  {
    name: "unrelated calibration word",
    input: "The camera is uncalibrated. Can you explain how digital photography works?",
  },
  {
    name: "ordinary non-measurement uncertainty",
    input: "Two hypotheses are uncertain. Can we infer which philosophical theory is true?",
  },
];

for (const test of negativeControls) {
  assert.equal(
    inferUncalibratedMeasurements(test.input),
    null,
    test.name + ": false-positive route activation.",
  );
}

console.log(JSON.stringify({
  candidateCasesPassed: cases.length,
  negativeControlsPassed: negativeControls.length,
  totalPassed: cases.length + negativeControls.length,
}));
