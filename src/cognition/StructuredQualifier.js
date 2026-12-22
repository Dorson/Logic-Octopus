export const STRUCTURED_QUALIFIER_TYPE = Object.freeze({
  MEASUREMENT_UNIT: "MEASUREMENT_UNIT",
  PHYSICAL_LOCATION: "PHYSICAL_LOCATION",
  UNKNOWN: "UNKNOWN",
});

const MEASUREMENT_UNIT_ALIASES = new Set([
  "knot", "knots",
  "meter per second", "meters per second", "metre per second", "metres per second",
  "m/s", "m s-1", "m s^-1",
  "kilometer per hour", "kilometers per hour", "kilometre per hour", "kilometres per hour",
  "km/h", "km h-1",
  "meter", "meters", "metre", "metres",
  "centimeter", "centimeters", "centimetre", "centimetres", "cm",
  "millimeter", "millimeters", "millimetre", "millimetres", "mm",
  "kilometer", "kilometers", "kilometre", "kilometres", "km",
  "pascal", "pascals", "pa",
  "kilopascal", "kilopascals", "kpa",
  "megapascal", "megapascals", "mpa",
  "psi", "bar", "bars", "millibar", "millibars", "atmosphere", "atmospheres",
  "degree celsius", "degrees celsius", "celsius", "°c",
  "degree", "degrees",
  "degree fahrenheit", "degrees fahrenheit", "fahrenheit", "°f",
  "kelvin", "kelvins",
  "psu", "practical salinity unit", "practical salinity units",
  "baud", "bauds", "baud rate",
  "bit per second", "bits per second", "bps", "kbps", "mbps", "gbps",
  "percent", "percentage", "%",
  "ppm", "ppb",
  "second", "seconds", "millisecond", "milliseconds",
  "minute", "minutes", "hour", "hours",
  "volt", "volts", "v",
  "ampere", "amperes", "amp", "amps",
  "watt", "watts", "w",
  "joule", "joules", "newton", "newtons",
  "revolution per minute", "revolutions per minute", "rpm",
  "liter per minute", "liters per minute", "litre per minute", "litres per minute",
  "l/min", "ml/min",
]);

const SPATIAL_PREPOSITIONS = new Set([
  "in", "at", "on", "inside", "outside", "within", "near", "beside",
  "under", "above", "below", "around", "across",
]);

// Deliberately conservative: a phrase is recognized as a place only when it
// contains an explicit place head. The preposition "in" alone is not enough.
const SPATIAL_PLACE_HEADS = new Set([
  "room", "laboratory", "lab", "station", "building", "facility",
  "factory", "warehouse", "chamber", "office", "hall", "field",
  "zone", "area", "plant", "campus", "floor", "basement", "roof",
  "tunnel", "bridge", "ship", "vessel", "city", "town", "country",
  "university", "hospital", "airport", "harbor", "harbour", "port",
  "garage", "workshop", "dock", "yard", "terminal", "depot",
  "observatory", "studio", "mine", "hangar", "platform", "control",
  "depository", "vault", "server", "engine",
]);

function normalizeQualifier(value) {
  return String(value || "")
    .toLowerCase()
    .replace(/[.!?,;]+$/g, "")
    .replace(/\s+/g, " ")
    .replace(/^(?:the|a|an)\s+/i, "")
    .trim();
}

function hasKnownPlaceHead(value) {
  const tokens = value.split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return false;
  const last = tokens[tokens.length - 1];
  if (SPATIAL_PLACE_HEADS.has(last)) return true;
  return tokens.length >= 2 && SPATIAL_PLACE_HEADS.has(tokens.slice(-2).join(" "));
}

/**
 * Conservatively classifies a structured assertion's trailing qualifier.
 *
 * A known unit is classified as MEASUREMENT_UNIT regardless of preposition.
 * A physical location requires both a spatial preposition and a known place
 * head (e.g. "in the engine room", "at the station"). Other phrases stay
 * UNKNOWN and must never satisfy a physical "where" question.
 */
export function classifyStructuredQualifier(locator, preposition = "") {
  const value = normalizeQualifier(locator);
  if (!value) {
    return Object.freeze({
      type: STRUCTURED_QUALIFIER_TYPE.UNKNOWN,
      normalizedValue: "",
      preposition: String(preposition || "").toLowerCase(),
    });
  }

  if (MEASUREMENT_UNIT_ALIASES.has(value)) {
    return Object.freeze({
      type: STRUCTURED_QUALIFIER_TYPE.MEASUREMENT_UNIT,
      normalizedValue: value,
      preposition: String(preposition || "").toLowerCase(),
    });
  }

  const prep = String(preposition || "").trim().toLowerCase();
  if (SPATIAL_PREPOSITIONS.has(prep) && hasKnownPlaceHead(value)) {
    return Object.freeze({
      type: STRUCTURED_QUALIFIER_TYPE.PHYSICAL_LOCATION,
      normalizedValue: value,
      preposition: prep,
    });
  }

  return Object.freeze({
    type: STRUCTURED_QUALIFIER_TYPE.UNKNOWN,
    normalizedValue: value,
    preposition: prep,
  });
}
