/**
 * Validate the minimum grounded inputs declared by a ToolForge tool.
 * Multi-argument native tools use the same pipe-separated convention as their
 * handlers. No values are inferred or fabricated by this validator.
 */
export function validateToolArguments(tool, args) {
  const fields = Array.isArray(tool?.argsDef) ? tool.argsDef : [];
  if (fields.length === 0) {
    return { valid: true, missing: [], requiredCount: 0, providedCount: 0 };
  }

  const raw = args === null || args === undefined ? "" : String(args).trim();
  const values = fields.length === 1
    ? [raw]
    : (raw.includes("|") ? raw.split("|").map((value) => value.trim()) : [raw]);

  const missing = [];
  let requiredCount = 0;
  for (let index = 0; index < fields.length; index += 1) {
    const field = fields[index];
    const definition = field && typeof field === "object"
      ? field
      : { name: typeof field === "string" ? field : `argument ${index + 1}` };
    const hasDefault = Object.prototype.hasOwnProperty.call(definition, "default");
    const required = definition.required !== false && definition.optional !== true && !hasDefault;
    if (!required) continue;

    requiredCount += 1;
    if (!(values[index] || "").trim()) {
      missing.push(definition.name || definition.label || `argument ${index + 1}`);
    }
  }

  return {
    valid: missing.length === 0,
    missing,
    requiredCount,
    providedCount: values.filter((value) => Boolean((value || "").trim())).length,
  };
}

export function formatMissingToolArguments(toolName, validation) {
  const missing = Array.isArray(validation?.missing) ? validation.missing : [];
  const label = missing.length ? missing.join(", ") : "required input";
  return `Fault: Missing required argument(s) for ${toolName}: ${label}. Supply non-empty values in declared order; separate multiple arguments with " | ".`;
}
