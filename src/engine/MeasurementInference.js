/**
 * Conservative inference for multiple instrument readings with unknown calibration.
 * Explicitly convertible units are normalized for comparison; a midpoint is
 * never treated as proof of the underlying true value.
 */
const INSTRUMENT_READING_PATTERN =
  /\b((?:sensor|instrument|meter|thermometer|scale|gauge|probe|detector|monitor|device)\s*#?[a-z0-9][a-z0-9_-]*)\s+(?:reports?|reads?|measur(?:e|es|ed|ing)|records?|shows?|indicates?|displays?)\s*(-?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?)(?:\s*(°\s*[cfk]|degrees?\s*(?:celsius|fahrenheit|kelvin)|kpa|pa|bar|psi|mmhg|kg|g|mg|km|cm|mm|m|mv|v|ma|a|hz|%)(?![a-z]))?/gi;
const UNKNOWN_CALIBRATION_PATTERN =
  /\b(?:uncalibrat\w*|not\s+(?:yet\s+)?calibrat\w*|never\s+calibrat\w*|without\s+(?:known\s+)?calibrat\w*|no\s+(?:known\s+)?calibrat\w*(?:\s+(?:data|error|offset|uncertainty|information))?|neither\b.{0,100}\b(?:calibrat\w*|accuracy|precision|error)\b|(?:calibrat\w*|accuracy|precision|measurement\s+error|error\s+bounds?)\b.{0,50}\b(?:unknown|unspecified|not\s+known|not\s+established|unavailable|missing|not\s+provided)\b|calibrat\w*(?:\s+(?:data|information|error|offset|uncertainty))?\s+(?:is|are)?\s*(?:unavailable|missing|not\s+provided)\b)/i;
const TRUE_VALUE_QUESTION_PATTERN =
  /\b(?:true\s+value|actual\b|infer(?:red|ence)?|estimate|establish|accurate|accuracy|which\s+(?:reading|sensor|instrument)|what\s+can\s+we\s+conclude)\b/i;
const UNIT_INFO = {
  km: { dimension: "length", factor: 1000, offset: 0, canonical: "m" },
  m: { dimension: "length", factor: 1, offset: 0, canonical: "m" },
  cm: { dimension: "length", factor: 0.01, offset: 0, canonical: "m" },
  mm: { dimension: "length", factor: 0.001, offset: 0, canonical: "m" },
  kg: { dimension: "mass", factor: 1, offset: 0, canonical: "kg" },
  g: { dimension: "mass", factor: 0.001, offset: 0, canonical: "kg" },
  mg: { dimension: "mass", factor: 0.000001, offset: 0, canonical: "kg" },
  v: { dimension: "voltage", factor: 1, offset: 0, canonical: "v" },
  mv: { dimension: "voltage", factor: 0.001, offset: 0, canonical: "v" },
  pa: { dimension: "pressure", factor: 1, offset: 0, canonical: "pa" },
  kpa: { dimension: "pressure", factor: 1000, offset: 0, canonical: "pa" },
  "°c": { dimension: "temperature", factor: 1, offset: 273.15, canonical: "k" },
  "°f": { dimension: "temperature", factor: 5 / 9, offset: 255.3722222222, canonical: "k" },
  "°k": { dimension: "temperature", factor: 1, offset: 0, canonical: "k" },
};
const DISPLAY_UNIT = { m: "m", kg: "kg", v: "V", pa: "Pa", k: "K" };

function formatNumber(value) {
  if (!Number.isFinite(value)) return String(value);
  return Number.isInteger(value) ? String(value) : String(Number(value.toFixed(6)));
}
function normalizeUnit(unit) {
  const normalized = unit.replace(/\s+/g, "").toLowerCase();
  if (normalized === "degrees celsius") return "°c";
  if (normalized === "degrees fahrenheit") return "°f";
  if (normalized === "degrees kelvin") return "°k";
  return normalized;
}
function convertReading(reading) {
  const info = UNIT_INFO[reading.unit];
  return info ? { ...reading, dimension: info.dimension, canonicalValue: reading.value * info.factor + info.offset, canonicalUnit: info.canonical } : null;
}

/**
 * Handles explicit multi-instrument readings with unknown calibration.
 * Unit normalization compares displayed readings; it does not correct unknown
 * offsets or establish ground truth.
 */
export function inferUncalibratedMeasurements(input) {
  if (typeof input !== "string" || input.length > 4000) return null;
  if (!UNKNOWN_CALIBRATION_PATTERN.test(input) || !TRUE_VALUE_QUESTION_PATTERN.test(input)) return null;
  const readingPattern = new RegExp(INSTRUMENT_READING_PATTERN.source, INSTRUMENT_READING_PATTERN.flags);
  const readings = Array.from(input.matchAll(readingPattern)).slice(0, 8).map((match) => ({
    instrument: match[1].trim(),
    rawValue: match[2],
    value: Number(match[2]),
    unit: normalizeUnit(match[3] || ""),
  })).filter((reading) => Number.isFinite(reading.value));
  if (readings.length < 2) return null;

  const reported = readings.map((reading) =>
    reading.instrument + " reports " + reading.rawValue + (reading.unit ? " " + reading.unit : "")
  ).join("; ");
  const converted = readings.map(convertReading);
  const compatible = converted.every(Boolean) &&
    converted.every((reading) => reading.dimension === converted[0].dimension);

  let comparisonNote = "The readings cannot be compared quantitatively without confirmed compatible units and measurement scales.";
  let midpointNote = "";
  if (compatible) {
    const unit = converted[0].canonicalUnit;
    const canonicalValues = converted.map((reading) => reading.canonicalValue);
    const displayUnit = DISPLAY_UNIT[unit] || unit;
    const allSameUnit = readings.every((reading) => reading.unit === readings[0].unit);
    const values = allSameUnit ? readings.map((reading) => reading.value) : canonicalValues;
    const spread = formatNumber(Math.max(...values) - Math.min(...values));
    const midpoint = formatNumber(values.reduce((sum, value) => sum + value, 0) / values.length);
    if (allSameUnit) {
      comparisonNote = "The readings span " + spread + " " + readings[0].unit + ".";
      midpointNote = " Their arithmetic midpoint is " + midpoint + " " + readings[0].unit +
        ", but that is only a summary of the readings—not a justified estimate of the true value.";
    } else {
      const normalized = values.map((value) => formatNumber(value) + " " + displayUnit).join(" and ");
      comparisonNote = "After unit conversion, the reported readings are " + normalized +
        " (a displayed-value span of " + spread + " " + displayUnit + ").";
      midpointNote = " Their arithmetic midpoint is " + midpoint + " " + displayUnit +
        ", but that is only a summary of the converted readings—not a justified estimate of the true value.";
    }
  }
  return "No. The true value is not established. " + reported + ". " + comparisonNote +
    midpointNote + " Calibration offsets, precision, and measurement errors remain unknown; " +
    "traceable calibration or validated error bounds are needed before estimating the true value.";
}
