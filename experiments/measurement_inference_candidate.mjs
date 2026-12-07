/**
 * Experimental candidate: conservative handling of multiple readings when
 * calibration/error information is explicitly missing.
 *
 * This file lives under experiments/ and is copied into a disposable CI build.
 * It is never imported by the production application checkout.
 */

const INSTRUMENT_READING_PATTERN =
  /\b((?:sensor|instrument|meter|thermometer|scale|gauge|probe|detector|monitor|device)\s*#?[a-z0-9][a-z0-9_-]*)\s+(?:reports?|reads?|measur(?:e|es|ed|ing)|records?|shows?|indicates?|displays?)\s*(-?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?)(?:\s*(°\s*[cfk]|degrees?\s*(?:celsius|fahrenheit|kelvin)|kpa|pa|bar|psi|mmhg|kg|g|mg|km|cm|mm|m|mv|v|ma|a|hz|%)(?![a-z]))?/gi;

const UNKNOWN_CALIBRATION_PATTERN =
  /\b(?:uncalibrat\w*|not\s+(?:yet\s+)?calibrat\w*|never\s+calibrat\w*|without\s+(?:known\s+)?calibrat\w*|no\s+(?:known\s+)?calibrat\w*(?:\s+(?:data|error|offset|uncertainty|information))?|neither\b.{0,100}\b(?:calibrat\w*|accuracy|precision|error)\b|(?:calibrat\w*|accuracy|precision|measurement\s+error|error\s+bounds?)\b.{0,50}\b(?:unknown|unspecified|not\s+known|not\s+established|unavailable|missing|not\s+provided)\b|calibrat\w*(?:\s+(?:data|information|error|offset|uncertainty))?\s+(?:is|are)?\s*(?:unavailable|missing|not\s+provided)\b)/i;

const TRUE_VALUE_QUESTION_PATTERN =
  /\b(?:true\s+value|actual\b|infer(?:red|ence)?|estimate|establish|accurate|accuracy|which\s+(?:reading|sensor|instrument)|what\s+can\s+we\s+conclude)\b/i;

function formatNumber(value) {
  if (!Number.isFinite(value)) return String(value);
  return Number.isInteger(value) ? String(value) : String(Number(value.toFixed(6)));
}

/**
 * Return a cautious answer when two or more named instruments report values
 * and calibration/error information is explicitly unknown.
 *
 * This heuristic is intentionally experimental. It does not claim that every
 * uncalibrated-measurement question is parsed, and should not be promoted unless
 * adversarial paraphrase and negative-control suites pass.
 *
 * @param {string} input
 * @returns {string|null}
 */
export function inferUncalibratedMeasurements(input) {
  if (typeof input !== "string" || input.length > 4000) return null;
  if (!UNKNOWN_CALIBRATION_PATTERN.test(input)) return null;
  if (!TRUE_VALUE_QUESTION_PATTERN.test(input)) return null;

  const readingPattern = new RegExp(
    INSTRUMENT_READING_PATTERN.source,
    INSTRUMENT_READING_PATTERN.flags,
  );
  const readings = Array.from(input.matchAll(readingPattern))
    .slice(0, 8)
    .map((match) => ({
      instrument: match[1].trim(),
      rawValue: match[2],
      value: Number(match[2]),
      unit: (match[3] || "").replace(/\s+/g, "").toLowerCase(),
    }))
    .filter((reading) => Number.isFinite(reading.value));

  if (readings.length < 2) return null;

  const reported = readings
    .map((reading) => reading.instrument + " reports " + reading.rawValue +
      (reading.unit ? " " + reading.unit : ""))
    .join("; ");
  const values = readings.map((reading) => reading.value);
  const sameExplicitUnit = readings.every((reading) => reading.unit) &&
    readings.every((reading) => reading.unit === readings[0].unit);

  let comparisonNote =
    "Without confirmed matching measurement scales and units, the reported numbers cannot be meaningfully subtracted or averaged.";
  let midpointNote = "";
  if (sameExplicitUnit) {
    const midpoint = formatNumber(values.reduce((sum, value) => sum + value, 0) / values.length);
    const numericSpread = formatNumber(Math.max(...values) - Math.min(...values));
    comparisonNote = "The readings span " + numericSpread + " " + readings[0].unit + ".";
    midpointNote = " Their arithmetic midpoint is " + midpoint +
      " " + readings[0].unit + ", but that is only a summary of the readings—not a justified estimate of the true value.";
  }

  return [
    "No. The true value cannot be determined from these readings alone.",
    "Known: " + reported + ". " + comparisonNote,
    "Unknown: each instrument's calibration bias or offset, precision, and random measurement error. The readings may share an error or have different errors, and the true value could lie outside the reported range.",
    midpointNote,
    "A defensible estimate would require traceable calibration information or independently established error distributions, plus appropriate assumptions about how the measurement errors relate."
  ].filter(Boolean).join(" ");
}
