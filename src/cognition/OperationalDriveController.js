const DRIVE_NAMES = Object.freeze(["curiosity", "boredom"]);
const MIN_DRIVE_VALUE = 0;
const MAX_DRIVE_VALUE = 1;
const DEFAULT_EVENT_LIMIT = 64;

const SNAPSHOT_REPLACEMENT_POLICIES = Object.freeze({
  AFFECTIVE_STATE_SYNC: Object.freeze({
    source: "CognitionManager.metaReasoning",
  }),
  PERSISTENCE_MANAGER_IMPORT_STATE_V4_DRIVE_RESTORE: Object.freeze({
    source: "PersistenceManager.importState.v4-metadata",
  }),
});

const OPERATION_POLICIES = Object.freeze({
  AGENTCORE_CONSTRUCTOR_CURIOSITY: Object.freeze({
    drive: "curiosity",
    source: "AgentCore.constructor",
    operation: "set",
    value: 0.8,
    minimum: MIN_DRIVE_VALUE,
    maximum: MAX_DRIVE_VALUE,
  }),
  AGENTCORE_CONSTRUCTOR_BOREDOM: Object.freeze({
    drive: "boredom",
    source: "AgentCore.constructor",
    operation: "set",
    value: 0,
    minimum: MIN_DRIVE_VALUE,
    maximum: MAX_DRIVE_VALUE,
  }),
  AGENTCORE_DATABASE_META_CURIOSITY_RESTORE: Object.freeze({
    drive: "curiosity",
    source: "AgentCore.boot.database-meta.curiosity",
    operation: "set",
    minimum: MIN_DRIVE_VALUE,
    maximum: MAX_DRIVE_VALUE,
  }),
  AGENTCORE_DATABASE_META_BOREDOM_RESTORE: Object.freeze({
    drive: "boredom",
    source: "AgentCore.boot.database-meta.boredom",
    operation: "set",
    minimum: MIN_DRIVE_VALUE,
    maximum: MAX_DRIVE_VALUE,
  }),
  AGENTCORE_AUTONOMIC_CURIOSITY_EWMA: Object.freeze({
    drive: "curiosity",
    source: "AgentCore._autonomic",
    operation: "ewma",
    alpha: 0.05,
    minimum: MIN_DRIVE_VALUE,
    maximum: MAX_DRIVE_VALUE,
  }),
  AGENTCORE_AUTONOMIC_BOREDOM_BUILD: Object.freeze({
    drive: "boredom",
    source: "AgentCore._autonomic",
    operation: "delta",
    delta: 0.1,
    minimum: MIN_DRIVE_VALUE,
    maximum: MAX_DRIVE_VALUE,
  }),
  AGENTCORE_AUTONOMIC_BOREDOM_DECAY: Object.freeze({
    drive: "boredom",
    source: "AgentCore._autonomic",
    operation: "delta",
    delta: -0.05,
    minimum: MIN_DRIVE_VALUE,
    maximum: MAX_DRIVE_VALUE,
  }),
  COGNITIONMANAGER_ESCAPE_STALL_CURIOSITY: Object.freeze({
    drive: "curiosity",
    source: "CognitionManager.escapeStall",
    operation: "set",
    value: 0.5,
    minimum: MIN_DRIVE_VALUE,
    maximum: MAX_DRIVE_VALUE,
  }),
  COGNITIONMANAGER_ESCAPE_STALL_BOREDOM: Object.freeze({
    drive: "boredom",
    source: "CognitionManager.escapeStall",
    operation: "set",
    value: 0.2,
    minimum: MIN_DRIVE_VALUE,
    maximum: MAX_DRIVE_VALUE,
  }),
  COGNITIONMANAGER_LEARN_SYNTAX_BOREDOM_SATIATION: Object.freeze({
    drive: "boredom",
    source: "CognitionManager.metaReasoning.LEARN_SYNTAX",
    operation: "delta",
    delta: -0.4,
    minimum: MIN_DRIVE_VALUE,
    maximum: MAX_DRIVE_VALUE,
  }),
  COGNITIONMANAGER_LEARN_SYNTAX_CURIOSITY_SATIATION: Object.freeze({
    drive: "curiosity",
    source: "CognitionManager.metaReasoning.LEARN_SYNTAX",
    operation: "delta",
    delta: -0.15,
    minimum: MIN_DRIVE_VALUE,
    maximum: MAX_DRIVE_VALUE,
  }),
  COGNITIONMANAGER_EXPLORE_AUTONOMIC_CURIOSITY_PULSE: Object.freeze({
    drive: "curiosity",
    source: "CognitionManager.metaReasoning.EXPLORE_AUTONOMIC",
    operation: "delta",
    delta: 0.3,
    minimum: MIN_DRIVE_VALUE,
    maximum: MAX_DRIVE_VALUE,
  }),
  COGNITIONMANAGER_EXPLORE_AUTONOMIC_BOREDOM_SATIATION: Object.freeze({
    drive: "boredom",
    source: "CognitionManager.metaReasoning.EXPLORE_AUTONOMIC",
    operation: "delta",
    delta: -0.4,
    minimum: MIN_DRIVE_VALUE,
    maximum: MAX_DRIVE_VALUE,
  }),
  METAPROCESS_TUNE_CURIOSITY_LOW_NOVELTY: Object.freeze({
    drive: "curiosity",
    source: "MetaprocessController._tuneHyperparameters",
    operation: "delta",
    delta: 0.05,
    fallbackValueOnFalsy: 0.5,
    minimum: MIN_DRIVE_VALUE,
    maximum: MAX_DRIVE_VALUE,
  }),
  METAPROCESS_TUNE_CURIOSITY_HIGH_NOVELTY: Object.freeze({
    drive: "curiosity",
    source: "MetaprocessController._tuneHyperparameters",
    operation: "delta",
    delta: -0.05,
    fallbackValueOnFalsy: 0.5,
    minimum: 0.1,
    maximum: MAX_DRIVE_VALUE,
  }),
  WORKING_MEMORY_NOVELTY_CURIOSITY_PULSE: Object.freeze({
    drive: "curiosity",
    source: "WorkingMemory.processNoveltyCloud",
    operation: "delta",
    delta: 0.1,
    fallbackValueOnFalsy: 0.5,
    minimum: MIN_DRIVE_VALUE,
    maximum: MAX_DRIVE_VALUE,
  }),
  KNOWLEDGE_MANAGER_WEB_FORAGE_CURIOSITY_SATIATION: Object.freeze({
    drive: "curiosity",
    source: "KnowledgeManager.autonomousWebForage",
    operation: "delta",
    delta: -0.2,
    minimum: MIN_DRIVE_VALUE,
    maximum: MAX_DRIVE_VALUE,
  }),
  COGNITIVE_GOVERNOR_STATE_RESET_CURIOSITY: Object.freeze({
    drive: "curiosity",
    source: "CognitiveGovernor.injectStateReset",
    operation: "clamp",
    minimum: 0.3,
    maximum: 0.8,
  }),
  COGNITIVE_GOVERNOR_STATE_RESET_BOREDOM: Object.freeze({
    drive: "boredom",
    source: "CognitiveGovernor.injectStateReset",
    operation: "clamp",
    minimum: MIN_DRIVE_VALUE,
    maximum: 0.5,
  }),
  SYNTAX_FLYWHEEL_CORRECTION_CURIOSITY_PULSE: Object.freeze({
    drive: "curiosity",
    source: "SyntaxFlywheel.runSyntaxFlywheelCycle",
    operation: "delta",
    delta: 0.05,
    minimum: MIN_DRIVE_VALUE,
    maximum: MAX_DRIVE_VALUE,
  }),
  COGNITIONMANAGER_LIGHT_SLEEP_BOREDOM_RESET: Object.freeze({
    drive: "boredom",
    source: "CognitionManager.sleep.light-rest",
    operation: "set",
    value: 0,
    minimum: MIN_DRIVE_VALUE,
    maximum: MAX_DRIVE_VALUE,
  }),
  COGNITIONMANAGER_DEEP_SLEEP_BOREDOM_RESET: Object.freeze({
    drive: "boredom",
    source: "CognitionManager.sleep.deep-sleep-finally",
    operation: "set",
    value: 0,
    minimum: MIN_DRIVE_VALUE,
    maximum: MAX_DRIVE_VALUE,
  }),
  COGNITIONMANAGER_CURIOSITY_GAP_GOAL_ADMITTED_PULSE: Object.freeze({
    drive: "curiosity",
    source: "CognitionManager.identifyLogicalGaps.goal-admitted",
    operation: "delta",
    delta: 0.1,
    minimum: MIN_DRIVE_VALUE,
    maximum: MAX_DRIVE_VALUE,
  }),
  COGNITIONMANAGER_HYPOTHESIS_TRANSITIVITY_PULSE: Object.freeze({
    drive: "curiosity",
    source: "CognitionManager.generateHypothesis.transitivity-discovered",
    operation: "delta",
    delta: 0.15,
    minimum: MIN_DRIVE_VALUE,
    maximum: MAX_DRIVE_VALUE,
  }),
  COGNITIONMANAGER_HYPOTHESIS_INTERPLAY_CONSENSUS_PULSE: Object.freeze({
    drive: "curiosity",
    source: "CognitionManager.generateHypothesis.interplay-consensus",
    operation: "delta",
    delta: 0.1,
    minimum: MIN_DRIVE_VALUE,
    maximum: MAX_DRIVE_VALUE,
  }),
  COGNITIONMANAGER_HYPOTHESIS_INTERPLAY_REJECTION_FALLBACK_PULSE: Object.freeze({
    drive: "curiosity",
    source: "CognitionManager.generateHypothesis.interplay-rejection-fallback",
    operation: "delta",
    delta: 0.05,
    minimum: MIN_DRIVE_VALUE,
    maximum: MAX_DRIVE_VALUE,
  }),
  COGNITIONMANAGER_HYPOTHESIS_PROVEN_NO_INTERPLAY_PULSE: Object.freeze({
    drive: "curiosity",
    source: "CognitionManager.generateHypothesis.proven-no-interplay",
    operation: "delta",
    delta: 0.1,
    minimum: MIN_DRIVE_VALUE,
    maximum: MAX_DRIVE_VALUE,
  }),
  COGNITIONMANAGER_HYPOTHESIS_ANALOGY_PULSE: Object.freeze({
    drive: "curiosity",
    source: "CognitionManager.generateHypothesis.analogy",
    operation: "delta",
    delta: 0.05,
    minimum: MIN_DRIVE_VALUE,
    maximum: MAX_DRIVE_VALUE,
  }),
  COGNITIONMANAGER_PONDER_LATENT_RESONANCE_CURIOSITY_DECAY: Object.freeze({
    drive: "curiosity",
    source: "CognitionManager.ponder.latent-resonance-probe",
    operation: "delta",
    delta: -0.02,
    minimum: 0.1,
    maximum: MAX_DRIVE_VALUE,
  }),
  PERSISTENCE_MANAGER_CLEAR_STATE_CURIOSITY_RESET: Object.freeze({
    drive: "curiosity",
    source: "PersistenceManager.clearState.curiosity-reset",
    operation: "set",
    value: 0.8,
    minimum: MIN_DRIVE_VALUE,
    maximum: MAX_DRIVE_VALUE,
  }),
  PERSISTENCE_MANAGER_CLEAR_STATE_BOREDOM_RESET: Object.freeze({
    drive: "boredom",
    source: "PersistenceManager.clearState.boredom-reset",
    operation: "set",
    value: 0,
    minimum: MIN_DRIVE_VALUE,
    maximum: MAX_DRIVE_VALUE,
  }),
});

function isDriveName(value) {
  return DRIVE_NAMES.includes(value);
}

function isDriveValue(value) {
  return typeof value === "number" &&
    Number.isFinite(value) &&
    value >= MIN_DRIVE_VALUE &&
    value <= MAX_DRIVE_VALUE;
}

function clamp(value, minimum, maximum) {
  return Math.max(minimum, Math.min(maximum, value));
}

function diagnosticValue(value) {
  if (value === null || typeof value === "boolean" || typeof value === "number") return value;
  if (typeof value === "string") return value.slice(0, 128);
  return typeof value;
}

function legacyOrigin() {
  const frames = String(new Error().stack || "").split("\n").slice(1);
  const caller = frames.find((frame) =>
    !frame.includes("legacyOrigin") &&
    !frame.includes("recordLegacyAssignment") &&
    !frame.includes("Object.set") &&
    !frame.includes("OperationalDriveController")
  );
  return caller ? caller.trim().slice(0, 320) : "unknown";
}

/**
 * Owns only the AgentCore operational curiosity/boredom scalars.
 *
 * The affective emotional model and DriveEngine intrinsic motivation remain
 * separate stores. During the migration, public property setters route
 * unconverted call sites through a bounded, explicitly unclassified ledger.
 */
export class OperationalDriveController {
  #values;
  #events;
  #maxEvents;
  #sequence;
  #acceptedLegacyWrites;
  #rejectedLegacyWrites;
  #explicitWrites;

  constructor({ initialValues = {}, maxEvents = DEFAULT_EVENT_LIMIT } = {}) {
    if (!Number.isInteger(maxEvents) || maxEvents < 1 || maxEvents > 1024) {
      throw new RangeError("maxEvents must be an integer between 1 and 1024");
    }

    this.#values = {
      curiosity: undefined,
      boredom: undefined,
    };
    this.#events = [];
    this.#maxEvents = maxEvents;
    this.#sequence = 0;
    this.#acceptedLegacyWrites = 0;
    this.#rejectedLegacyWrites = 0;
    this.#explicitWrites = 0;

    for (const drive of DRIVE_NAMES) {
      const initialValue = initialValues[drive];
      if (initialValue !== undefined) {
        if (!isDriveValue(initialValue)) {
          throw new RangeError("Initial " + drive + " must be a finite number in [0, 1]");
        }
        this.#values[drive] = initialValue;
      }
    }
  }

  get(drive) {
    this.#assertDrive(drive);
    return this.#values[drive];
  }

  /**
   * Applies one of the closed, source-owned operational policies.
   * Callers cannot supply source labels, timestamps, sequence values or bounds.
   */
  apply(reason, requestedValue) {
    const policy = typeof reason === "string" &&
      Object.prototype.hasOwnProperty.call(OPERATION_POLICIES, reason)
      ? OPERATION_POLICIES[reason]
      : null;
    if (!policy) {
      throw new RangeError("Unknown operational drive reason: " + String(reason));
    }

    const before = this.#values[policy.drive];
    let requested = requestedValue;
    let after;
    let calculationBase = before;
    let fallbackApplied = false;

    switch (policy.operation) {
      case "set": {
        if (policy.value !== undefined) {
          if (requestedValue !== undefined && requestedValue !== policy.value) {
            throw new RangeError("The " + reason + " policy has a fixed target");
          }
          requested = policy.value;
        } else {
          // A closed source-owned dynamic set is used for validated persistence
          // hydration. The caller cannot supply a source label or numeric bounds.
          if (!isDriveValue(requestedValue)) {
            throw new RangeError("The " + reason + " target must be a finite number in [0, 1]");
          }
          requested = requestedValue;
        }
        after = clamp(requested, policy.minimum, policy.maximum);
        break;
      }
      case "ewma": {
        if (!Number.isFinite(requestedValue) ||
            requestedValue < MIN_DRIVE_VALUE ||
            requestedValue > MAX_DRIVE_VALUE) {
          throw new RangeError("EWMA target must be a finite number in [0, 1]");
        }
        if (!isDriveValue(before)) {
          throw new Error("Cannot apply " + reason + " before " + policy.drive + " is initialized");
        }
        after = clamp(
          before + policy.alpha * (requestedValue - before),
          policy.minimum,
          policy.maximum,
        );
        break;
      }
      case "delta": {
        if (policy.fallbackValueOnFalsy !== undefined && !before) {
          if (!isDriveValue(policy.fallbackValueOnFalsy)) {
            throw new RangeError("Fallback value for " + reason + " must be a finite number in [0, 1]");
          }
          calculationBase = policy.fallbackValueOnFalsy;
          fallbackApplied = true;
        } else if (!isDriveValue(before)) {
          throw new Error("Cannot apply " + reason + " before " + policy.drive + " is initialized");
        }
        requested = policy.delta;
        after = clamp(calculationBase + policy.delta, policy.minimum, policy.maximum);
        break;
      }
      case "clamp": {
        if (requestedValue !== undefined) {
          throw new RangeError("The " + reason + " policy has fixed bounds");
        }
        if (!isDriveValue(before)) {
          throw new Error("Cannot apply " + reason + " before " + policy.drive + " is initialized");
        }
        if (
          !isDriveValue(policy.minimum) ||
          !isDriveValue(policy.maximum) ||
          policy.minimum > policy.maximum
        ) {
          throw new RangeError("The " + reason + " policy has invalid clamp bounds");
        }
        requested = Object.freeze({
          minimum: policy.minimum,
          maximum: policy.maximum,
        });
        after = clamp(before, policy.minimum, policy.maximum);
        break;
      }
      default:
        throw new Error("Unsupported operational drive operation: " + policy.operation);
    }

    this.#values[policy.drive] = after;
    this.#explicitWrites += 1;
    this.#record({
      drive: policy.drive,
      source: policy.source,
      reason,
      operation: policy.operation,
      requestedValue: requested,
      before,
      after,
      ...(fallbackApplied ? { calculationBase, fallbackApplied } : {}),
      status: "accepted",
    });
    return after;
  }

  /**
   * Temporary compatibility path for existing direct assignments.
   * Invalid values are rejected without throwing into legacy call sites.
   */
  recordLegacyAssignment(drive, requestedValue) {
    this.#assertDrive(drive);
    const before = this.#values[drive];
    const accepted = isDriveValue(requestedValue);
    const after = accepted ? requestedValue : before;

    if (accepted) {
      this.#values[drive] = requestedValue;
      this.#acceptedLegacyWrites += 1;
    } else {
      this.#rejectedLegacyWrites += 1;
    }

    this.#record({
      drive,
      source: "LEGACY_COMPATIBILITY_SETTER",
      reason: "LEGACY_DIRECT_ASSIGNMENT",
      operation: "set",
      requestedValue: diagnosticValue(requestedValue),
      before,
      after,
      status: accepted ? "accepted" : "rejected",
      origin: legacyOrigin(),
    });
    return accepted;
  }

  /**
   * Performs one closed, source-owned replacement of the operational curiosity
   * and boredom pair. Both values are validated before either scalar changes.
   * This API never calls or mutates the emotional model or intrinsic DriveEngine.
   */
  replaceSnapshot(reason, snapshot) {
    const policy = typeof reason === "string" &&
      Object.prototype.hasOwnProperty.call(SNAPSHOT_REPLACEMENT_POLICIES, reason)
      ? SNAPSHOT_REPLACEMENT_POLICIES[reason]
      : null;
    if (!policy) {
      throw new RangeError("Unknown operational drive snapshot reason: " + String(reason));
    }
    if (!snapshot || typeof snapshot !== "object" || Array.isArray(snapshot)) {
      throw new TypeError("An operational curiosity/boredom snapshot is required");
    }

    const curiosity = snapshot.curiosity;
    const boredom = snapshot.boredom;
    if (!isDriveValue(curiosity) || !isDriveValue(boredom)) {
      throw new RangeError("Snapshot curiosity and boredom must be finite numbers in [0, 1]");
    }

    const before = Object.freeze({
      curiosity: this.#values.curiosity,
      boredom: this.#values.boredom,
    });
    const requestedValue = Object.freeze({ curiosity, boredom });
    const after = Object.freeze({ curiosity, boredom });

    // No asynchronous boundary exists between pair validation and this commit.
    this.#values.curiosity = curiosity;
    this.#values.boredom = boredom;
    this.#explicitWrites += 1;
    this.#record({
      drive: "curiosity+boredom",
      source: policy.source,
      reason,
      operation: "snapshot_replace",
      requestedValue,
      before,
      after,
      status: "accepted",
    });
    return after;
  }

  /**
   * Backwards-compatible, source-specific bridge used by metaReasoning().
   */
  syncAffectiveSnapshot(snapshot) {
    return this.replaceSnapshot("AFFECTIVE_STATE_SYNC", snapshot);
  }

  getDiagnostics() {
    return {
      current: { ...this.#values },
      sequence: this.#sequence,
      counters: {
        explicitWrites: this.#explicitWrites,
        acceptedLegacyWrites: this.#acceptedLegacyWrites,
        rejectedLegacyWrites: this.#rejectedLegacyWrites,
      },
      recentEvents: this.#events.map((event) => ({ ...event })),
      maxEvents: this.#maxEvents,
    };
  }

  #assertDrive(drive) {
    if (!isDriveName(drive)) {
      throw new RangeError("Unknown operational drive: " + String(drive));
    }
  }

  #record(event) {
    const record = Object.freeze({
      sequence: ++this.#sequence,
      timestamp: Date.now(),
      ...event,
    });
    this.#events.push(record);
    if (this.#events.length > this.#maxEvents) this.#events.shift();
    return record;
  }
}

/**
 * Installs enumerable public scalar accessors while keeping controller
 * internals non-enumerable. Existing own scalar values are preserved.
 */
export function createOperationalDriveController(agent, options = {}) {
  if (!agent || typeof agent !== "object") {
    throw new TypeError("An agent object is required");
  }
  if (Object.prototype.hasOwnProperty.call(agent, "operationalDriveController")) {
    throw new Error("OperationalDriveController is already installed");
  }

  const initialValues = {};
  for (const drive of DRIVE_NAMES) {
    const descriptor = Object.getOwnPropertyDescriptor(agent, drive);
    if (descriptor && descriptor.configurable === false) {
      throw new TypeError("Cannot install operational drive accessor over non-configurable " + drive);
    }
    initialValues[drive] = agent[drive];
  }

  const controller = new OperationalDriveController({
    ...options,
    initialValues,
  });
  Object.defineProperty(agent, "operationalDriveController", {
    value: controller,
    enumerable: false,
    configurable: false,
    writable: false,
  });
  return controller;
}

export function installOperationalDriveAccessor(agent, drive) {
  if (!agent || typeof agent !== "object") {
    throw new TypeError("An agent object is required");
  }
  if (!isDriveName(drive)) {
    throw new RangeError("Unknown operational drive: " + String(drive));
  }
  const controller = agent.operationalDriveController;
  if (!(controller instanceof OperationalDriveController)) {
    throw new Error("OperationalDriveController must be created before installing accessors");
  }

  const descriptor = Object.getOwnPropertyDescriptor(agent, drive);
  if (descriptor && descriptor.configurable === false) {
    throw new TypeError("Cannot install operational drive accessor over non-configurable " + drive);
  }
  Object.defineProperty(agent, drive, {
    enumerable: true,
    configurable: false,
    get() {
      return controller.get(drive);
    },
    set(value) {
      controller.recordLegacyAssignment(drive, value);
    },
  });
  return controller.get(drive);
}

export function installOperationalDriveController(agent, options = {}) {
  const controller = createOperationalDriveController(agent, options);
  for (const drive of DRIVE_NAMES) installOperationalDriveAccessor(agent, drive);
  return controller;
}
