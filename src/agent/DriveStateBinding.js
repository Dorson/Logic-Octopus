const AFFECTIVE_DRIVE_FIELDS = Object.freeze(["curiosity", "boredom"]);

/**
 * Keep the legacy AgentCore drive fields backed by the authoritative
 * BitwiseEmotionalModel state. Existing modules may continue reading and
 * writing agent.curiosity / agent.boredom, but those writes can no longer
 * create a stale scalar copy that disagrees with agent.emotions.
 *
 * Values are kept finite and within the drive domain [0, 1].
 */
export function bindAffectiveDriveScalars(agent) {
  if (
    !agent ||
    typeof agent !== "object" ||
    !agent.emotions ||
    typeof agent.emotions.setDriveScalar !== "function"
  ) {
    throw new TypeError("AgentCore requires an emotional model with setDriveScalar() before binding affective drives");
  }

  for (const field of AFFECTIVE_DRIVE_FIELDS) {
    if (!Number.isFinite(agent.emotions[field])) {
      throw new TypeError("Emotional model field " + field + " must start finite");
    }

    const existing = Object.getOwnPropertyDescriptor(agent, field);
    if (existing && existing.configurable === false) {
      throw new TypeError("Cannot bind non-configurable AgentCore drive field " + field);
    }

    Object.defineProperty(agent, field, {
      configurable: false,
      enumerable: existing ? existing.enumerable : true,
      get() {
        return this.emotions[field];
      },
      set(value) {
        if (!Number.isFinite(value)) {
          throw new TypeError("AgentCore drive field " + field + " must be finite");
        }
        this.emotions.setDriveScalar(field, value);
      },
    });
  }

  return agent;
}
