import { SemanticCuckooFilter, SDR } from "../core/structs.js";
import { bus } from "../bus.js";

/**
 * Approximate Cuckoo membership index.
 *
 * A membership hit is only a matching fingerprint in a bounded probabilistic
 * index. It does not establish claim truth, independent evidence, or an axiom.
 *
 * Untrusted runtime content is admitted to PROVISIONAL only. The AXIOMATIC and
 * EMPIRICAL indexes are reserved until separate, claim-scoped trusted admission
 * contracts exist; a caller-supplied tier string is not such a contract.
 */
export class BitwiseEpistemicCuckoo {
  constructor(capacity = 4096) {
    this.capacity = capacity;
    // No trusted admission path is enabled yet, so reserve tiny empty indexes
    // for the closed tiers and dedicate the configured capacity budget to the
    // only writable index. This keeps repeated internal registration from
    // saturating a quarter-sized provisional partition prematurely.
    this.filters = {
      AXIOMATIC: new SemanticCuckooFilter(1, 4),
      EMPIRICAL: new SemanticCuckooFilter(1, 4),
      PROVISIONAL: new SemanticCuckooFilter(capacity, 4),
    };
    this.membershipInsertions = 0;
    this.sdrMembershipInsertions = 0;
  }

  _toKey(item) {
    if (!item) return null;
    if (typeof item === "string") return item;
    if (item instanceof SDR || (item.b && item.b.length === 8)) {
      return `SDR_${item.hash()}_${item.popcount()}`;
    }
    return String(item);
  }

  /**
   * Records an approximate provisional membership hint.
   * This operation does not register or validate a fact.
   */
  registerMembership(item) {
    const key = this._toKey(item);
    if (!key) return false;

    const provisionalFilter = this.filters.PROVISIONAL;
    // The filter is itself approximate; using its membership check here keeps
    // repeated autonomous writes idempotent without introducing an unbounded
    // exact-string side table. A fingerprint collision may suppress a hint,
    // which is acceptable for this non-authoritative cache/index.
    if (provisionalFilter.contains(key)) return false;

    const added = provisionalFilter.add(key);
    if (added) {
      this.membershipInsertions = provisionalFilter.count;
      if (item instanceof SDR) this.sdrMembershipInsertions++;
      bus.emit("SYS_LOG", {
        type: "CDN",
        msg: `Cuckoo membership index: stored PROVISIONAL fingerprint "${key.slice(0, 36)}"`,
      });
    }
    return added;
  }

  /**
   * Compatibility entry point. Untrusted callers may write provisional
   * membership only; AXIOMATIC and EMPIRICAL admission is fail-closed.
   */
  registerFact(fact, tier = "PROVISIONAL") {
    if (tier !== "PROVISIONAL") {
      bus.emit("SYS_LOG", {
        type: "WARN",
        msg: `Cuckoo membership index rejected unauthenticated tier "${String(tier)}"; only PROVISIONAL membership is available.`,
      });
      return false;
    }
    return this.registerMembership(fact);
  }

  /**
   * Checks approximate fingerprint membership in one index or all indexes.
   * A positive result is not evidence that the proposition is true.
   */
  hasMembership(item, tier = "ANY") {
    const key = this._toKey(item);
    if (!key) return false;

    if (tier !== "ANY") {
      return Boolean(this.filters[tier]?.contains(key));
    }

    return this.filters.AXIOMATIC.contains(key) ||
      this.filters.EMPIRICAL.contains(key) ||
      this.filters.PROVISIONAL.contains(key);
  }

  /**
   * @deprecated Compatibility alias for approximate membership only.
   * Never interpret this boolean as factual verification.
   */
  verifyFact(fact, tier = "ANY") {
    return this.hasMembership(fact, tier);
  }

  contains(fact, tier = "ANY") {
    return this.hasMembership(fact, tier);
  }

  lookup(fact, tier = "ANY") {
    return this.hasMembership(fact, tier);
  }

  /**
   * Reports index membership while explicitly leaving claim truth unverified.
   */
  evaluateEpistemicPresence(fact, tier = "ANY") {
    const key = this._toKey(fact);
    if (!key) {
      const membershipSentence = "Cuckoo membership lookup skipped: invalid input.";
      return {
        membershipFound: false,
        matchedTier: null,
        verified: false,
        independentEvidenceValidated: false,
        claimTruthStatus: "UNVERIFIED",
        membershipSentence,
        verificationSentence: membershipSentence,
      };
    }

    const tiers = tier === "ANY"
      ? ["AXIOMATIC", "EMPIRICAL", "PROVISIONAL"]
      : [tier];
    const matchedTier = tiers.find(candidate =>
      Boolean(this.filters[candidate]?.contains(key))
    ) || null;
    const membershipFound = matchedTier !== null;
    const statement = typeof fact === "string" ? fact : key;
    const membershipSentence = membershipFound
      ? `Cuckoo membership index contains a matching fingerprint for "${statement}" in [${matchedTier}]. This lookup does not validate claim truth or independent evidence.`
      : `Cuckoo membership index has no matching fingerprint for "${statement}". This does not disprove the claim.`;

    return {
      membershipFound,
      matchedTier,
      verified: false,
      independentEvidenceValidated: false,
      claimTruthStatus: "UNVERIFIED",
      membershipSentence,
      verificationSentence: membershipSentence,
    };
  }

  hasSDRMembership(sdr, tier = "ANY") {
    return this.hasMembership(sdr, tier);
  }

  /** @deprecated Compatibility alias for SDR membership, not verification. */
  verifySDR(sdr, tier = "ANY") {
    return this.hasSDRMembership(sdr, tier);
  }

  registerSDR(sdr, tier = "PROVISIONAL") {
    return this.registerFact(sdr, tier);
  }

  evictFact(fact, tier = "ANY") {
    const key = this._toKey(fact);
    if (!key) return false;

    let deleted = false;
    if (tier !== "ANY") {
      deleted = Boolean(this.filters[tier]?.delete(key));
    } else {
      deleted = this.filters.PROVISIONAL.delete(key) ||
        this.filters.EMPIRICAL.delete(key);
    }

    if (deleted) this.membershipInsertions = Math.max(0, this.membershipInsertions - 1);
    return deleted;
  }

  decayProvisional() {
    // Restore the same capacity partition used at construction: only the
    // provisional tier is writable until trusted admission is implemented.
    this.filters.PROVISIONAL = new SemanticCuckooFilter(this.capacity, 4);
    this.membershipInsertions = this.filters.AXIOMATIC.count + this.filters.EMPIRICAL.count;
    this.sdrMembershipInsertions = 0;
    bus.emit("SYS_LOG", {
      type: "CDN",
      msg: "Cuckoo membership index: cleared provisional membership hints; trusted indexes unchanged.",
    });
  }

  clear() {
    this.filters.AXIOMATIC = new SemanticCuckooFilter(1, 4);
    this.filters.EMPIRICAL = new SemanticCuckooFilter(1, 4);
    this.filters.PROVISIONAL = new SemanticCuckooFilter(this.capacity, 4);
    this.membershipInsertions = 0;
    this.sdrMembershipInsertions = 0;
  }
}
