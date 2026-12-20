import assert from "node:assert/strict";
import test from "node:test";
import {
  classifyStructuredQualifier,
  STRUCTURED_QUALIFIER_TYPE,
} from "../src/cognition/StructuredQualifier.js";

test("recognized measurement units remain typed as units even after an in-preposition", () => {
  for (const unit of [
    "knots",
    "meters per second",
    "kilopascals",
    "degrees celsius",
    "psu",
    "bauds",
  ]) {
    const result = classifyStructuredQualifier(unit, "in");
    assert.equal(result.type, STRUCTURED_QUALIFIER_TYPE.MEASUREMENT_UNIT, unit);
    assert.equal(result.normalizedValue, unit);
  }
});

test("explicit known place phrases are classified as physical locations", () => {
  for (const [preposition, place] of [
    ["in", "the engine room"],
    ["at", "the north station"],
    ["inside", "the laboratory"],
    ["within", "the control room"],
    ["near", "the airport"],
  ]) {
    const result = classifyStructuredQualifier(place, preposition);
    assert.equal(result.type, STRUCTURED_QUALIFIER_TYPE.PHYSICAL_LOCATION, place);
  }
});

test("the preposition in alone cannot promote an untyped phrase into a location", () => {
  for (const value of ["a medium", "the future", "a high rate", "unknown regionish label"]) {
    const result = classifyStructuredQualifier(value, "in");
    assert.equal(result.type, STRUCTURED_QUALIFIER_TYPE.UNKNOWN, value);
  }
});

test("known units are not misclassified as locations even with spatial prepositions", () => {
  assert.equal(
    classifyStructuredQualifier("knots", "at").type,
    STRUCTURED_QUALIFIER_TYPE.MEASUREMENT_UNIT,
  );
  assert.equal(
    classifyStructuredQualifier("meters per second", "inside").type,
    STRUCTURED_QUALIFIER_TYPE.MEASUREMENT_UNIT,
  );
});

test("missing and unrecognized values remain unknown", () => {
  assert.equal(classifyStructuredQualifier("", "in").type, STRUCTURED_QUALIFIER_TYPE.UNKNOWN);
  assert.equal(classifyStructuredQualifier(null, "").normalizedValue, "");
  assert.equal(classifyStructuredQualifier("blue").type, STRUCTURED_QUALIFIER_TYPE.UNKNOWN);
});

test("classifier returns immutable normalized metadata without mutating input", () => {
  const input = "The Engine Room";
  const result = classifyStructuredQualifier(input, "in");
  assert.deepEqual(result, {
    type: STRUCTURED_QUALIFIER_TYPE.PHYSICAL_LOCATION,
    normalizedValue: "engine room",
    preposition: "in",
  });
  assert.equal(input, "The Engine Room");
  assert.equal(Object.isFrozen(result), true);
});
