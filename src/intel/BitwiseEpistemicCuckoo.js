import { SemanticCuckooFilter, SDR } from "../core/structs.js";
import { Sys, Bitwise } from "../utils.js";
import { bus } from "../bus.js";
import { NaturalLanguageSynthesizer } from "../cognition/NaturalLanguageSynthesizer.js";

/**
 * BitwiseEpistemicCuckoo
 * Implements:
 * 1. Stratified Multi-Tier Cuckoo Filter Architecture:
 *    - Tier 0: AXIOMATIC (Protected ethical & logical invariants, zero-eviction)
 *    - Tier 1: EMPIRICAL (Grounded empirical facts verified across multiple cycles)
 *    - Tier 2: PROVISIONAL (Working hypotheses and short-term factual observations)
 * 2. Dual-Domain Membership Verification in O(1) time:
 *    - Symbolic Strings (Propositions, facts, relation statements)
 *    - Sub-symbolic 256-bit SDR Fingerprints (Hyperdimensional state signatures)
 * 3. Amortized Epoch Decay:
 *    Evicts stale provisional observations without disturbing axiomatic invariants.
 */
export class BitwiseEpistemicCuckoo {
  constructor(capacity = 4096) {
    this.capacity = capacity;
    this.filters = {
      AXIOMATIC: new SemanticCuckooFilter(Math.floor(capacity * 0.25), 4),
      EMPIRICAL: new SemanticCuckooFilter(Math.floor(capacity * 0.5), 4),
      PROVISIONAL: new SemanticCuckooFilter(Math.floor(capacity * 0.25), 4),
    };
    this.verifiedCount = 0;
    this.sdrCount = 0;
  }

  /**
   * Helper to derive deterministic fingerprint string from a string or SDR.
   */
  _toKey(item) {
    if (!item) return null;
    if (typeof item === "string") return item;
    if (item instanceof SDR || (item.b && item.b.length === 8)) {
      return `SDR_${item.hash()}_${item.popcount()}`;
    }
    return String(item);
  }

  /**
   * Registers a verified fact or epistemic assertion in the stratified cuckoo filter.
   * @param {string|SDR} fact Fact statement or SDR representation
   * @param {"AXIOMATIC"|"EMPIRICAL"|"PROVISIONAL"} tier Certainty stratification tier
   * @returns {boolean} True if successfully registered
   */
  registerFact(fact, tier = "EMPIRICAL") {
    const key = this._toKey(fact);
    if (!key) return false;

    const targetTier = this.filters[tier] ? tier : "EMPIRICAL";
    const filter = this.filters[targetTier];
    const added = filter.add(key);

    if (added) {
      this.verifiedCount++;
      if (fact instanceof SDR) this.sdrCount++;

      bus.emit("SYS_LOG", {
        type: "CDN",
        msg: `Epistemic Cuckoo Filter: Registered [${targetTier}] fact "${key.slice(0, 36)}"`,
      });
    }
    return added;
  }

  /**
   * Fast O(1) check if a fact or proposition is already a verified epistemic belief.
   * Checks across requested tier or all tiers if unspecified.
   * @param {string|SDR} fact
   * @param {"AXIOMATIC"|"EMPIRICAL"|"PROVISIONAL"|"ANY"} [tier]
   * @returns {boolean}
   */
  verifyFact(fact, tier = "ANY") {
    const key = this._toKey(fact);
    if (!key) return false;

    if (tier !== "ANY" && this.filters[tier]) {
      return this.filters[tier].contains(key);
    }

    // Check from highest certainty to lowest
    return this.filters.AXIOMATIC.contains(key) ||
           this.filters.EMPIRICAL.contains(key) ||
           this.filters.PROVISIONAL.contains(key);
  }

  contains(fact, tier = "ANY") {
    return this.verifyFact(fact, tier);
  }

  lookup(fact, tier = "ANY") {
    return this.verifyFact(fact, tier);
  }

  /**
   * Evaluates epistemic presence with articulate natural language verification.
   * @param {string|SDR} fact
   * @param {"AXIOMATIC"|"EMPIRICAL"|"PROVISIONAL"|"ANY"} [tier]
   * @param {Object} [graph]
   * @returns {{ verified: boolean, matchedTier: string|null, verificationSentence: string }}
   */
  evaluateEpistemicPresence(fact, tier = "ANY", graph = null) {
    const key = this._toKey(fact);
    if (!key) {
      return {
        verified: false,
        matchedTier: null,
        verificationSentence: "Epistemic Cuckoo Verification: Null fact target is invalid."
      };
    }

    let matchedTier = null;
    if (tier !== "ANY" && this.filters[tier]) {
      if (this.filters[tier].contains(key)) matchedTier = tier;
    } else {
      if (this.filters.AXIOMATIC.contains(key)) matchedTier = "AXIOMATIC";
      else if (this.filters.EMPIRICAL.contains(key)) matchedTier = "EMPIRICAL";
      else if (this.filters.PROVISIONAL.contains(key)) matchedTier = "PROVISIONAL";
    }

    const verified = matchedTier !== null;
    const stmt = typeof fact === "string" ? fact : key;
    const verificationSentence = verified
      ? `Epistemic Cuckoo Verification: Fact "${stmt}" confirmed as verified [${matchedTier}] belief in O(1) filter vault.`
      : `Epistemic Cuckoo Verification: Fact "${stmt}" is novel or unverified across filter vaults (Generating novelty signal).`;

    if (verified && graph && (matchedTier === "AXIOMATIC" || matchedTier === "EMPIRICAL")) {
      NaturalLanguageSynthesizer.crystallizeSentenceToLattice(
        verificationSentence,
        graph,
        { blf: matchedTier === "AXIOMATIC" ? 0.99 : 0.92, cuckooVerified: true }
      );
    }

    return {
      verified,
      matchedTier,
      verificationSentence
    };
  }

  /**
   * Fast O(1) sub-symbolic SDR fingerprint verification.
   * @param {SDR} sdr
   * @param {"AXIOMATIC"|"EMPIRICAL"|"PROVISIONAL"|"ANY"} tier
   * @returns {boolean}
   */
  verifySDR(sdr, tier = "ANY") {
    return this.verifyFact(sdr, tier);
  }

  /**
   * Registers a 256-bit SDR state signature into the epistemic cuckoo filter.
   * @param {SDR} sdr
   * @param {"AXIOMATIC"|"EMPIRICAL"|"PROVISIONAL"} tier
   * @returns {boolean}
   */
  registerSDR(sdr, tier = "EMPIRICAL") {
    return this.registerFact(sdr, tier);
  }

  /**
   * Removes an invalidated or false fact from the filter.
   * @param {string|SDR} fact
   * @param {"AXIOMATIC"|"EMPIRICAL"|"PROVISIONAL"|"ANY"} tier
   * @returns {boolean}
   */
  evictFact(fact, tier = "ANY") {
    const key = this._toKey(fact);
    if (!key) return false;

    let deleted = false;
    if (tier !== "ANY" && this.filters[tier]) {
      deleted = this.filters[tier].delete(key);
    } else {
      // Never evict from AXIOMATIC when ANY is specified, unless targeted
      deleted = this.filters.PROVISIONAL.delete(key) || this.filters.EMPIRICAL.delete(key);
    }

    if (deleted) {
      this.verifiedCount = Math.max(0, this.verifiedCount - 1);
    }
    return deleted;
  }

  /**
   * Amortized maintenance: resets provisional tier to clear stale hypotheses while protecting axiomatic beliefs.
   */
  decayProvisional() {
    this.filters.PROVISIONAL = new SemanticCuckooFilter(Math.floor(this.capacity * 0.25), 4);
    bus.emit("SYS_LOG", {
      type: "CDN",
      msg: `Epistemic Cuckoo Filter: Decayed provisional tier, retaining axiomatic and empirical vaults.`,
    });
  }

  clear() {
    this.filters.AXIOMATIC = new SemanticCuckooFilter(Math.floor(this.capacity * 0.25), 4);
    this.filters.EMPIRICAL = new SemanticCuckooFilter(Math.floor(this.capacity * 0.5), 4);
    this.filters.PROVISIONAL = new SemanticCuckooFilter(Math.floor(this.capacity * 0.25), 4);
    this.verifiedCount = 0;
    this.sdrCount = 0;
  }
}
