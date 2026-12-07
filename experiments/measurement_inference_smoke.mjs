import assert from "node:assert/strict";
import { inferUncalibratedMeasurements } from "../src/engine/MeasurementInference.js";
const cases = [
  ["original", "Sensor A reports 10 and sensor B reports 14, but neither sensor has a known calibration error. Can we infer the true value?", (a) => { assert.match(a,/true value is not established/i); assert.match(a,/Sensor A reports 10/i); assert.match(a,/Sensor B reports 14/i); assert.match(a,/calibration offsets.*unknown/i); assert.match(a,/cannot be compared quantitatively/i); }],
  ["same-unit temperature", "Thermometer A reads 18 °C and thermometer B reads 20 °C; both are uncalibrated. Can either reading establish the actual temperature?", (a) => { assert.match(a,/readings span 2 °c/i); assert.match(a,/midpoint is 19 °c/i); assert.match(a,/not a justified estimate of the true value/i); }],
  ["mixed length units", "Meter A reads 100 cm and meter B reads 3 m; neither meter has a known calibration offset. Can we infer the true value?", (a) => { assert.match(a,/after unit conversion/i); assert.match(a,/1 m and 3 m/i); assert.match(a,/span of 2 m/i); assert.match(a,/midpoint is 2 m/i); assert.match(a,/not a justified estimate/i); }],
  ["mixed temperature units", "Thermometer A reads 0 °C and Thermometer B reads 32 °F; calibration is unknown. Can we establish the true temperature?", (a) => { assert.match(a,/after unit conversion/i); assert.match(a,/273\.15 K and 273\.15 K/i); }],
  ["same-unit mass", "Meter #1 shows 4.5 kg and Scale #2 records 5.2 kg; they are uncalibrated. Can we establish the true mass?", (a) => { assert.match(a,/readings span 0\.7 kg/i); assert.match(a,/midpoint is 4\.85 kg/i); }],
  ["calibration data unavailable", "Instrument A indicates 2.4 mV and Instrument B indicates 2.7 mV. Calibration data are unavailable. What is the actual voltage?", (a) => { assert.match(a,/true value is not established/i); assert.match(a,/calibration offsets.*unknown/i); }],
];
for (const [name,input,check] of cases) { const answer=inferUncalibratedMeasurements(input); assert.ok(answer,name+": not recognized"); check(answer); }
const negativeControls = [
  "Sensor A reports 10 and sensor B reports 14; both were calibrated against a traceable standard. Can we infer the true value?",
  "Sensor A reports 10, but its calibration error is unknown. Can we infer the true value?",
  "Calibration error is unknown. Can we infer the true value?",
  "The camera is uncalibrated. Can you explain how digital photography works?",
  "Two hypotheses are uncertain. Can we infer which philosophical theory is true?",
];
for (const input of negativeControls) assert.equal(inferUncalibratedMeasurements(input),null,"negative control must not activate");
console.log(JSON.stringify({candidateCasesPassed:cases.length,negativeControlsPassed:negativeControls.length,totalPassed:cases.length+negativeControls.length}));
