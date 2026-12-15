function monotonicNow() {
  if (typeof performance !== "undefined" && typeof performance.now === "function") {
    return performance.now();
  }
  return Date.now();
}

function vectorWords(sdr) {
  const bits = sdr && sdr.b;
  if (!bits || typeof bits.length !== "number") return null;
  return Array.from(bits, value => {
    const number = Number(value);
    return Number.isFinite(number) ? number >>> 0 : null;
  });
}

function scalar(value) {
  const number = Number(value);
  return Number.isFinite(number) ? Number(number.toPrecision(8)) : null;
}

/**
 * Exact signature for an autonomous hypothesis review.
 * Only local evidence that can change the proposal is included; the global
 * workspace context is intentionally excluded because consensus itself shifts it.
 */
export function createHypothesisProposalSignature({
  hypothesis = "",
  proofResult = "",
  subjectId = "",
  objectId = "",
  referenceId = "",
  commonNeighborIds = [],
  subjectSdr = null,
  objectSdr = null,
  referenceSdr = null,
  beliefs = [],
} = {}) {
  return JSON.stringify({
    version: 1,
    hypothesis: String(hypothesis),
    proofResult: String(proofResult),
    subjectId: String(subjectId),
    objectId: String(objectId),
    referenceId: String(referenceId),
    commonNeighborIds: Array.from(commonNeighborIds, value => String(value)).sort(),
    vectors: [
      vectorWords(subjectSdr),
      vectorWords(objectSdr),
      vectorWords(referenceSdr),
    ],
    beliefs: Array.from(beliefs, scalar),
  });
}

/**
 * Single-flight and bounded cooldown gate for identical proven hypotheses.
 *
 * It suppresses only the expensive repeated peer review. It does not cache a
 * consensus result, mutate premises, or suppress proposals whose local evidence
 * signature changes. A failed submission releases its reservation immediately.
 */
export class HypothesisProposalGate {
  constructor({ windowMs = 30_000, maxEntries = 512, clock = monotonicNow } = {}) {
    if (!Number.isFinite(windowMs) || windowMs < 1) {
      throw new TypeError("windowMs must be a positive finite number");
    }
    if (!Number.isInteger(maxEntries) || maxEntries < 1) {
      throw new TypeError("maxEntries must be a positive integer");
    }
    if (typeof clock !== "function") {
      throw new TypeError("clock must be a function");
    }

    this.windowMs = windowMs;
    this.maxEntries = maxEntries;
    this.clock = clock;
    this.entries = new Map();
    this.nextToken = 1;
    this.metrics = {
      requests: 0,
      allowed: 0,
      suppressedInFlight: 0,
      suppressedCooldown: 0,
      committed: 0,
      released: 0,
      evicted: 0,
      overflowAllowed: 0,
    };
  }

  reserve(signature) {
    const key = String(signature ?? "");
    if (!key) throw new TypeError("proposal signature must be non-empty");
    const now = this.clock();
    if (!Number.isFinite(now)) throw new TypeError("clock must return a finite number");
    this.metrics.requests++;

    const existing = this.entries.get(key);
    if (existing) {
      this.entries.delete(key);
      this.entries.set(key, existing);
      if (existing.status === "pending") {
        existing.suppressedCount++;
        this.metrics.suppressedInFlight++;
        return {
          allowed: false,
          reason: "in-flight",
          suppressedCount: existing.suppressedCount,
        };
      }
      const elapsed = now - existing.completedAt;
      if (elapsed >= 0 && elapsed < this.windowMs) {
        existing.suppressedCount++;
        this.metrics.suppressedCooldown++;
        return {
          allowed: false,
          reason: "cooldown",
          suppressedCount: existing.suppressedCount,
        };
      }
      this.entries.delete(key);
    }

    if (this.entries.size >= this.maxEntries) {
      let evictableKey = null;
      for (const [candidateKey, entry] of this.entries) {
        if (entry.status === "completed") {
          evictableKey = candidateKey;
          break;
        }
      }
      if (evictableKey !== null) {
        this.entries.delete(evictableKey);
        this.metrics.evicted++;
      } else {
        // Fail open when every slot is owned by pending work. Never evict an
        // in-flight reservation just to make the dedupe cache look effective.
        this.metrics.overflowAllowed++;
        this.metrics.allowed++;
        return {
          allowed: true,
          reservation: { key, token: this.nextToken++, tracked: false },
        };
      }
    }

    const token = this.nextToken++;
    this.entries.set(key, {
      token,
      status: "pending",
      reservedAt: now,
      completedAt: null,
      suppressedCount: 0,
    });
    this.metrics.allowed++;
    return {
      allowed: true,
      reservation: { key, token, tracked: true },
    };
  }

  commit(reservation) {
    if (!reservation || !reservation.tracked) return false;
    const entry = this.entries.get(reservation.key);
    if (!entry || entry.token !== reservation.token || entry.status !== "pending") {
      return false;
    }
    const now = this.clock();
    if (!Number.isFinite(now)) throw new TypeError("clock must return a finite number");
    entry.status = "completed";
    entry.completedAt = now;
    this.metrics.committed++;
    return true;
  }

  release(reservation) {
    if (!reservation || !reservation.tracked) return false;
    const entry = this.entries.get(reservation.key);
    if (!entry || entry.token !== reservation.token || entry.status !== "pending") {
      return false;
    }
    this.entries.delete(reservation.key);
    this.metrics.released++;
    return true;
  }

  clear() {
    this.entries.clear();
  }

  getMetrics() {
    return {
      ...this.metrics,
      entriesTracked: this.entries.size,
      windowMs: this.windowMs,
      maxEntries: this.maxEntries,
    };
  }
}


/**
 * Start the proposal cooldown only when the peer review actually resolves.
 * A rejection/error releases the reservation so an immediate retry is not
 * blocked by a failed review.
 */
export function settleHypothesisProposalReservation(gate, reservation, proposal) {
  return Promise.resolve(proposal).then(
    (result) => {
      gate.commit(reservation);
      return result;
    },
    (error) => {
      gate.release(reservation);
      throw error;
    }
  );
}
