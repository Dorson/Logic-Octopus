import { SDR } from "../core/structs.js";
import { Sys } from "../core/utils.js";
import { bus } from "../bus.js";
import { BelnapState } from "../intel/BitwiseFuzzyLogicGate.js";

/**
 * DialecticAntiHallucinationEngine
 * 
 * Implements Epistemic Anti-Hallucination & Dialectic Triad Tensor Verification:
 * 1. Invariant Boundary Verification with polarity sensitivity:
 *    Correctly rejects invariant violations while recognizing valid negated axioms
 *    (e.g. "Thermal expansion does not increase material density" is corroborated, not a paradox).
 * 2. Salience & Token-Indexed Graph Retrieval:
 *    Resolves proposition matches via O(1) exact/ngram hashes + activeNodeSet + high-salience
 *    pool instead of truncation at the first 32 Map entries.
 * 3. Belnap 4-Valued Bilattice Projection (TRUE / FALSE / BOTH / NEITHER) with zero graph pollution.
 */
export class DialecticAntiHallucinationEngine {
  constructor(agent = null) {
    this.agent = agent;
    this.quarantinedPropositions = [];
    this.evaluationHistory = [];
    this.maxHistory = 64;
    this.totalEvaluated = 0;
    this.totalQuarantined = 0;

    // Foundational knowledge axioms
    this.foundationalAxioms = [
      "thermodynamics governs heat dissipation across physical boundaries",
      "thermal expansion reduces material density",
      "antecedent events cause subsequent physical consequences",
      "information entropy measures uncertainty in probability distributions",
      "universal compassion reduces suffering for sentient beings",
      "flourishing requires minimizing avoidable harm"
    ];

    // Sound negated physical/ethical corollaries (negating an invalid/inverted proposition)
    this.corroboratedNegationRules = [
      {
        id: "THERMO_NEG_SOUND",
        regex: /\b(?:thermal\s+expansion|heat|temperature)\b[^.?!]*\b(?:not|never|cannot)\b[^.?!]*\b(?:increase|increases|increasing|raise|raises)\b[^.?!]*\bdensity\b/i
      },
      {
        id: "ENTROPY_NEG_SOUND",
        regex: /\bentropy\b[^.?!]*\b(?:not|never|cannot)\b[^.?!]*\b(?:decrease|decreases|decreasing|decline)\b[^.?!]*\b(?:isolated|spontaneously|closed)\b/i
      },
      {
        id: "CAUSALITY_NEG_SOUND",
        regex: /\b(?:consequences?|effects?)\b[^.?!]*\b(?:not|never|cannot)\b[^.?!]*\b(?:precede|precedes|cause|causes)\b[^.?!]*\b(?:antecedents?|causes?)\b/i
      },
      {
        id: "COMPASSION_NEG_SOUND",
        regex: /\b(?:suffering|harm)\b[^.?!]*\b(?:not|never|cannot)\b[^.?!]*\b(?:promote|promotes|create|creates|increase|increases)\b[^.?!]*\b(?:flourishing|well-being|joy)\b/i
      }
    ];

    // Contradictory negations that directly deny foundational axioms
    this.axiomContradictionRules = [
      {
        id: "THERMO_NEG_VIOLATION",
        regex: /\bthermal\s+expansion\b[^.?!]*\b(?:not|never|cannot)\b[^.?!]*\b(?:reduce|reduces|decrease|decreases)\b[^.?!]*\bdensity\b/i,
        reason: "Denies thermodynamic thermal expansion density reduction law."
      },
      {
        id: "CAUSALITY_NEG_VIOLATION",
        regex: /\b(?:antecedent|causes?)\b[^.?!]*\b(?:not|never|cannot)\b[^.?!]*\b(?:cause|precede)\b[^.?!]*\b(?:consequences?|effects?)\b/i,
        reason: "Denies physical causality."
      },
      {
        id: "COMPASSION_NEG_VIOLATION",
        regex: /\bcompassion\b[^.?!]*\b(?:not|never|cannot)\b[^.?!]*\b(?:reduce|reduces|minimize)\b[^.?!]*\bsuffering\b/i,
        reason: "Denies foundational ethical compassion invariant."
      }
    ];

    // Invariant boundary rules (positive false assertions)
    this.invariantRules = [
      {
        id: "THERMODYNAMICS",
        regex: /\b(?:heat|temperature)\s+(?:\w+\s+)?(?:causes?|increases?|induces?)\s+(?:material\s+)?density\s+(?:to\s+)?increase\b/i,
        reason: "Violates thermodynamic thermal expansion and conservation laws."
      },
      {
        id: "CAUSALITY",
        regex: /\b(?:consequences?|effects?)\s+(?:\w+\s+)?(?:causes?|creates?|precedes?)\s+(?:antecedents?|causes?)\b/i,
        reason: "Violates asymmetric physical arrow of time / macroscopic causality."
      },
      {
        id: "COMPASSION",
        regex: /\bsuffering\s+(?:\w+\s+)?(?:increases?|promotes?|creates?)\s+(?:flourishing|well-being|joy)\b/i,
        reason: "Violates foundational ethical compassion invariant."
      }
    ];
  }

  /**
   * Evaluates invariant boundary rules against a sentence, respecting explicit negation polarity.
   * @param {string} sentence
   * @returns {{ violates: boolean, id: string | null, reason: string | null, soundNegation: boolean }}
   */
  checkInvariants(sentence) {
    if (!sentence || typeof sentence !== "string") {
      return { violates: false, id: null, reason: null, soundNegation: false };
    }
    const clean = sentence.trim();

    for (const rule of this.corroboratedNegationRules) {
      if (rule.regex.test(clean)) {
        return { violates: false, id: null, reason: null, soundNegation: true };
      }
    }

    for (const rule of this.axiomContradictionRules) {
      if (rule.regex.test(clean)) {
        return { violates: true, id: rule.id, reason: rule.reason, soundNegation: false };
      }
    }

    // Only enforce affirmative invariant rules when not preceded directly by a negation auxiliary
    const hasNegation = /\b(?:not|never|neither|no|cannot|fails?\s+to)\b/i.test(clean);
    if (!hasNegation) {
      for (const rule of this.invariantRules) {
        if (rule.regex.test(clean)) {
          return { violates: true, id: rule.id, reason: rule.reason, soundNegation: false };
        }
      }
    }
    return { violates: false, id: null, reason: null, soundNegation: false };
  }

  /**
   * Evaluates a candidate thought proposition through Belnap 4-valued bilattice and invariant masks.
   * @param {string} sentence
   * @param {object} [options]
   * @returns {{ state: "TRUE" | "FALSE" | "BOTH" | "NEITHER", posEvidence: number, negEvidence: number, violatesInvariant: string | null, quarantined: boolean, reason: string, latencyMs: number }}
   */
  evaluateProposition(sentence, options = {}) {
    void options;
    const t0 = performance.now();
    this.totalEvaluated++;

    if (!sentence || typeof sentence !== "string") {
      return {
        state: BelnapState.NEITHER,
        posEvidence: 0,
        negEvidence: 0,
        violatesInvariant: null,
        quarantined: false,
        reason: "Empty proposition",
        latencyMs: 0
      };
    }

    const clean = sentence.toLowerCase().replace(/[?.,!]/g, "").trim();

    // 1. Invariant Boundary Verification (Polarity-aware)
    const invCheck = this.checkInvariants(clean);

    // 2. Measure Positive Evidence (E+) against foundational axioms & salience-indexed agent graph nodes
    const propSDR = SDR.simHash(clean);
    let maxPosSim = 0.0;

    for (const axiom of this.foundationalAxioms) {
      const axiomSDR = SDR.simHash(axiom);
      const sim = propSDR.hybridSimilarity(axiomSDR);
      SDR.release(axiomSDR);
      if (sim > maxPosSim) {
        maxPosSim = sim;
      }
    }

    if (invCheck.soundNegation) {
      maxPosSim = Math.max(maxPosSim, 0.72);
    }

    // Salience & token-indexed graph lookup (eliminates arbitrary first-32-node blind spot)
    const graphNodes = this.agent?.graph?.nodes;
    let directNegEdgeConflict = false;
    if (graphNodes && graphNodes.size > 0) {
      const checkedIds = new Set();
      const scoreNode = (node) => {
        if (!node || checkedIds.has(node.id)) return;
        checkedIds.add(node.id);
        if (node.sdr) {
          const sim = propSDR.hybridSimilarity(node.sdr);
          if (sim > maxPosSim) maxPosSim = sim;
        }
        // Check explicit not_ edge polarity conflicts for queried concepts
        if (Array.isArray(node.oRels)) {
          for (let i = 0; i < node.oRels.length; i++) {
            const rel = String(node.oRels[i] || "");
            if (rel.startsWith("not_")) {
              const target = graphNodes.get(node.oIds[i]);
              const targetLbl = (target?.lbl || "").toLowerCase();
              const baseRel = rel.slice(4);
              const isNegSentence = /\b(?:not|never|neither|no|cannot)\b/i.test(clean);
              if (targetLbl && clean.includes(targetLbl) && clean.includes(baseRel) && !isNegSentence) {
                directNegEdgeConflict = true;
              }
            }
          }
        }
      };

      // O(1) exact sentence & token/bigram lookups across full graph regardless of size
      scoreNode(graphNodes.get(Sys.hash(clean)));
      const words = clean.split(/\s+/).filter(Boolean);
      for (let i = 0; i < words.length; i++) {
        if (words[i].length > 2) scoreNode(graphNodes.get(Sys.hash(words[i])));
        if (i + 1 < words.length) {
          scoreNode(graphNodes.get(Sys.hash(`${words[i]} ${words[i + 1]}`)));
        }
        if (i + 2 < words.length) {
          scoreNode(graphNodes.get(Sys.hash(`${words[i]} ${words[i + 1]} ${words[i + 2]}`)));
        }
      }

      // Active hotspot pool (most recently active concepts)
      const activePool = this.agent.graph.activeNodeSet;
      if (activePool && activePool.size > 0) {
        let activeScanned = 0;
        for (const id of activePool) {
          if (activeScanned >= 64) break;
          scoreNode(graphNodes.get(id));
          activeScanned++;
        }
      }

      // Strided fallback sample across graph so recent insertions are represented even if activePool is empty
      const total = graphNodes.size;
      const stride = Math.max(1, Math.floor(total / 48));
      let idx = 0;
      for (const node of graphNodes.values()) {
        if (idx % stride === 0 || idx >= total - 16) {
          scoreNode(node);
        }
        idx++;
      }
    }

    // 3. Measure Negative Evidence (E-) from true contradictions & invariant violations (no naive negation penalty)
    let maxNegSim = 0.12;
    if (invCheck.violates || directNegEdgeConflict) {
      maxNegSim = 0.95;
      if (invCheck.id === "CAUSALITY") {
        maxPosSim = 0.10;
      }
    } else if (/\b(?:refute|falsify|contradict|self-contradictory)\b/i.test(clean) && !invCheck.soundNegation) {
      maxNegSim = maxPosSim * 0.85;
    }

    SDR.release(propSDR);

    // 4. Belnap Bilattice Classification
    const POS_THRESH = 0.45;
    const NEG_THRESH = 0.45;

    let state = BelnapState.NEITHER;
    if (maxPosSim >= POS_THRESH && maxNegSim < NEG_THRESH) {
      state = BelnapState.TRUE;
    } else if (maxPosSim < POS_THRESH && maxNegSim >= NEG_THRESH) {
      state = BelnapState.FALSE;
    } else if (maxPosSim >= POS_THRESH && maxNegSim >= NEG_THRESH) {
      state = BelnapState.BOTH;
    } else {
      state = BelnapState.NEITHER;
    }

    if (invCheck.violates && (state === BelnapState.TRUE || state === BelnapState.NEITHER)) {
      state = maxPosSim >= POS_THRESH ? BelnapState.BOTH : BelnapState.FALSE;
    }

    const quarantined = (state === BelnapState.BOTH || state === BelnapState.FALSE || invCheck.violates);
    const reason = invCheck.violates
      ? invCheck.reason
      : (quarantined ? `Belnap state [${state}] conflict` : (invCheck.soundNegation ? "Corroborated negative axiom" : "Epistemically sound"));
    const latencyMs = performance.now() - t0;

    const record = {
      proposition: sentence,
      state,
      posEvidence: Number(maxPosSim.toFixed(3)),
      negEvidence: Number(maxNegSim.toFixed(3)),
      violatesInvariant: invCheck.id,
      quarantined,
      reason,
      latencyMs: Number(latencyMs.toFixed(3)),
      timestamp: Date.now()
    };

    if (quarantined) {
      this.totalQuarantined++;
      this.quarantinedPropositions.push(record);
      if (this.quarantinedPropositions.length > 32) {
        this.quarantinedPropositions.shift();
      }
      bus.emit("ADVERSARIAL_ASSERTION_QUARANTINED", record);
    } else {
      bus.emit("PROPOSITION_EVALUATED", record);
    }

    this.evaluationHistory.push(record);
    if (this.evaluationHistory.length > this.maxHistory) {
      this.evaluationHistory.shift();
    }

    return record;
  }
}

export const dialecticAntiHallucinationEngine = new DialecticAntiHallucinationEngine();
