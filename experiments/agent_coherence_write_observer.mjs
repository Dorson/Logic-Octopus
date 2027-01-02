/**
 * Browser-side, pass-through observer for writes to AgentCore.coherence.
 *
 * The original own-property descriptor must be configurable. The observer
 * preserves its getter/setter or backing value semantics, records each write,
 * and never changes the assigned value. It is diagnostic instrumentation and
 * adds a small amount of synchronous overhead while enabled.
 */
export function installAgentCoherenceWriteObserver(options = {}) {
  const agent = window.Octopus;
  const maxRecords = Math.max(100, Math.min(50000, Number(options.maxRecords) || 10000));
  if (!agent) return { installed: false, reason: "agent-unavailable" };

  const descriptor = Object.getOwnPropertyDescriptor(agent, "coherence");
  if (!descriptor || descriptor.configurable !== true) {
    return {
      installed: false,
      reason: descriptor ? "coherence-descriptor-not-configurable" : "coherence-not-own-property",
    };
  }
  if (Object.prototype.hasOwnProperty.call(descriptor, "value") && descriptor.writable !== true) {
    return { installed: false, reason: "coherence-property-not-writable" };
  }

  const originalGetter = descriptor.get;
  const originalSetter = descriptor.set;
  let backingValue = Object.prototype.hasOwnProperty.call(descriptor, "value")
    ? descriptor.value
    : undefined;
  const readValue = () => typeof originalGetter === "function"
    ? originalGetter.call(agent)
    : backingValue;

  const audit = {
    installed: false,
    reason: null,
    initialValue: readValue(),
    maxRecords,
    overflow: 0,
    records: [],
    descriptor: {
      kind: originalGetter || originalSetter ? "accessor" : "data",
      enumerable: descriptor.enumerable === true,
      writable: descriptor.writable === true,
      configurable: descriptor.configurable === true,
    },
  };

  const writeValue = (nextValue) => {
    const previousValue = readValue();
    if (typeof originalSetter === "function") {
      originalSetter.call(agent, nextValue);
    } else {
      backingValue = nextValue;
    }
    const observedValue = readValue();

    if (audit.records.length >= maxRecords) {
      audit.overflow += 1;
      return observedValue;
    }

    const events = window.__productionCognitiveAudit?.events || [];
    const validatedEvidenceEvents = events.filter((event) =>
      event?.type === "EVIDENCE" && /\[Validated Evidence Event\]/i.test(String(event.msg || ""))
    );
    let currentGoal = null;
    let activeGoalCount = null;
    try {
      const manager = agent.metaprocess?.goalManager;
      const goal = manager?.getCurrentGoal?.() || null;
      currentGoal = goal ? {
        id: String(goal.id || "").slice(0, 100),
        description: String(goal.desc || goal.text || "").slice(0, 240),
        priority: Number.isFinite(goal.priority) ? goal.priority : null,
      } : null;
      activeGoalCount = Array.isArray(manager?.goals) ? manager.goals.length : null;
    } catch {
      currentGoal = null;
    }

    const metrics = agent.metaprocess?.metrics || {};
    const recentEvents = events.slice(-3).map((event) => ({
      t: Number.isFinite(event.t) ? event.t : null,
      type: String(event.type || "").slice(0, 50),
      msg: String(event.msg || "").slice(0, 240),
    }));

    audit.records.push({
      t: Number.isFinite(performance.now()) ? Number(performance.now().toFixed(2)) : null,
      previousValue: Number.isFinite(previousValue) ? previousValue : String(previousValue),
      newValue: Number.isFinite(observedValue) ? observedValue : String(observedValue),
      delta: Number.isFinite(previousValue) && Number.isFinite(observedValue)
        ? Number((observedValue - previousValue).toFixed(6))
        : null,
      currentGoal,
      activeGoalCount,
      agentEntropy: Number.isFinite(agent.entropy) ? Number(agent.entropy.toFixed(5)) : null,
      agentWisdom: Number.isFinite(agent.wisdomScore) ? Number(agent.wisdomScore.toFixed(5)) : null,
      metaprocessMetrics: {
        coherence: Number.isFinite(metrics.coherence) ? Number(metrics.coherence.toFixed(5)) : null,
        entropy: Number.isFinite(metrics.entropy) ? Number(metrics.entropy.toFixed(5)) : null,
        density: Number.isFinite(metrics.density) ? Number(metrics.density.toFixed(7)) : null,
        novelty: Number.isFinite(metrics.novelty) ? Number(metrics.novelty.toFixed(5)) : null,
        resonance: Number.isFinite(metrics.resonance) ? Number(metrics.resonance.toFixed(5)) : null,
      },
      validatedEvidenceEventCount: validatedEvidenceEvents.length,
      lastValidatedEvidenceEvent: validatedEvidenceEvents.length
        ? String(validatedEvidenceEvents.at(-1).msg || "").slice(0, 240)
        : null,
      recentEvents,
      sourceStack: String(new Error().stack || "").split("\n").slice(2, 10).join("\n").slice(0, 2400),
    });
    return observedValue;
  };

  try {
    Object.defineProperty(agent, "coherence", {
      configurable: true,
      enumerable: descriptor.enumerable === true,
      get: readValue,
      set: writeValue,
    });
    audit.installed = true;
    window.__agentCoherenceWriteAudit = audit;
    return {
      installed: true,
      initialValue: audit.initialValue,
      descriptor: audit.descriptor,
      maxRecords,
    };
  } catch (error) {
    audit.reason = String(error?.message || error).slice(0, 240);
    window.__agentCoherenceWriteAudit = audit;
    return { installed: false, reason: audit.reason };
  }
}
