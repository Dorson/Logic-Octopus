import { Sys, Bitwise } from "../core/utils.js";
import { SDR } from "../core/structs.js";
import { NaturalLanguageSynthesizer } from "../cognition/NaturalLanguageSynthesizer.js";

/**
 * BitwiseNARS (Non-Axiomatic Reasoning System)
 * Implements Pei Wang's Non-Axiomatic Logic (NAL-1 through NAL-6) for Hyperdimensional Bitwise Spaces.
 * Operates under the Assumption of Insufficient Knowledge and Resources (AIKR).
 * Natively supports:
 * - Truth-Value Calculus <frequency, confidence> (f, c) & Evidential Weight (w+, w-)
 * - Syllogistic Inference: Deduction, Induction, Abduction, Exemplification, Comparison, Analogy, Resemblance
 * - Structural & Transformational Rules: Conversion, Contraposition, Negation
 * - Compound Term Algebra: Extensional/Intensional Intersections (∩, ∪), Differences (\), Statement Terms (⇒, ⇔)
 * - Higher-Order Inference: Detachment (Modus Ponens), Modus Tollens, Hypothetical Syllogisms
 * - Hyperdimensional SDR Bridge Discovery: LSH & Poincaré-guided intermediate concept discovery
 * - AIKR Priority Bag with activation-based concept attention and forgetting
 */
export class BitwiseNARS {
  constructor(agent = null, options = {}) {
    this.agent = agent;
    this.conceptMemory = new Map(); // Concept ID -> NARS Concept
    this.maxConcepts = options.maxConcepts || 512;
    
    // NAL parameters
    this.k = options.k || 1.0; // Evidential horizon constant
    this.confidenceCap = 0.999;
    this.minConfidenceThreshold = 0.02;
  }

  destroy() {
    for (const concept of this.conceptMemory.values()) {
      if (concept.sdr) {
        try { SDR.release(concept.sdr); } catch (e) {}
      }
    }
    this.conceptMemory.clear();
  }

  /**
   * Initializes or gets a NARS concept with SDR and priority properties.
   * @param {string} id
   * @param {SDR|null} sdr
   * @returns {Object} Concept node
   */
  _getConcept(id, sdr = null) {
    if (!this.conceptMemory.has(id)) {
      // AIKR Bag eviction if capacity exceeded
      if (this.conceptMemory.size >= this.maxConcepts) {
        this._evictLowestPriorityConcept();
      }

      let conceptSDR = null;
      if (sdr && sdr.b) {
        conceptSDR = sdr.clone();
      } else if (this.agent?.semanticSpace) {
        const ctxSdr = this.agent.semanticSpace.getContextVector(id);
        conceptSDR = ctxSdr ? ctxSdr.clone() : SDR.simHash(id);
        if (ctxSdr && ctxSdr.isTemporary) {
          SDR.release(ctxSdr);
        }
      } else {
        conceptSDR = SDR.simHash(id);
      }

      this.conceptMemory.set(id, {
        id,
        sdr: conceptSDR,
        links: new Map(), // Outgoing inheritance links: TargetID -> TruthValue {f, c, rel}
        inLinks: new Map(), // Incoming inheritance links: SourceID -> TruthValue {f, c, rel}
        similarities: new Map(), // Outgoing similarity links: TargetID -> TruthValue {f, c}
        implications: new Map(), // Outgoing implication links: TargetID -> TruthValue {f, c}
        equivalences: new Map(), // Outgoing equivalence links: TargetID -> TruthValue {f, c}
        priority: 0.8,
        durability: 0.9,
        activation: 1.0,
        quality: 0.7,
        lastAccessed: Date.now(),
        compoundType: null, // null | "intersection" | "union" | "difference" | "negation" | "implication"
        components: [],
      });
    }

    const concept = this.conceptMemory.get(id);
    concept.activation = Math.min(1.0, concept.activation + 0.1);
    concept.lastAccessed = Date.now();
    return concept;
  }

  /**
   * AIKR Bag Eviction: removes the lowest priority concept when memory cap is reached.
   */
  _evictLowestPriorityConcept() {
    let lowestId = null;
    let lowestPriority = Infinity;

    for (const [id, c] of this.conceptMemory.entries()) {
      const p = c.priority * c.durability * c.activation;
      if (p < lowestPriority) {
        lowestPriority = p;
        lowestId = id;
      }
    }

    if (lowestId) {
      const c = this.conceptMemory.get(lowestId);
      if (c && c.sdr) {
        try { SDR.release(c.sdr); } catch (e) {}
      }
      this.conceptMemory.delete(lowestId);
    }
  }

  /**
   * Adds an evidential statement S -> P <f, c> (Inheritance), S <-> P <f, c> (Similarity), or S ==> P <f, c> (Implication).
   * @param {string} subjectId
   * @param {string} predicateId
   * @param {number} f Frequency [0.0 - 1.0]
   * @param {number} c Confidence [0.0 - 1.0]
   * @param {SDR|null} sdrSubj
   * @param {SDR|null} sdrPred
   * @param {string} relation "inheritance" | "similarity" | "implication" | "equivalence"
   */
  addStatement(subjectId, predicateId, f, c, sdrSubj = null, sdrPred = null, relation = "inheritance") {
    if (!subjectId || !predicateId || subjectId === predicateId) return;

    const sub = this._getConcept(subjectId, sdrSubj);
    const pred = this._getConcept(predicateId, sdrPred);

    const clampedF = Math.max(0.0, Math.min(1.0, Number(f) || 0.5));
    const clampedC = Math.max(0.0, Math.min(this.confidenceCap, Number(c) || 0.5));

    if (relation === "similarity") {
      const existing = sub.similarities.get(predicateId);
      const rev = existing ? this.revision(existing, { f: clampedF, c: clampedC }) : { f: clampedF, c: clampedC };
      sub.similarities.set(predicateId, rev);
      pred.similarities.set(subjectId, rev);
    } else if (relation === "implication") {
      const existing = sub.implications.get(predicateId);
      const rev = existing ? this.revision(existing, { f: clampedF, c: clampedC }) : { f: clampedF, c: clampedC };
      sub.implications.set(predicateId, rev);
    } else if (relation === "equivalence") {
      const existing = sub.equivalences.get(predicateId);
      const rev = existing ? this.revision(existing, { f: clampedF, c: clampedC }) : { f: clampedF, c: clampedC };
      sub.equivalences.set(predicateId, rev);
      pred.equivalences.set(subjectId, rev);
    } else {
      // Default: Inheritance S --> P
      const existing = sub.links.get(predicateId);
      if (existing) {
        const rev = this.revision(existing, { f: clampedF, c: clampedC });
        sub.links.set(predicateId, rev);
        pred.inLinks.set(subjectId, rev);
      } else {
        const tv = { f: clampedF, c: clampedC };
        sub.links.set(predicateId, tv);
        pred.inLinks.set(subjectId, tv);
      }
    }
  }

  // ==========================================
  // NAL TRUTH-VALUE CALCULUS & SYLLOGISMS
  // ==========================================

  /**
   * Helper: converts confidence c to evidence weight w = k * c / (1 - c).
   */
  c2w(c) {
    return (this.k * c) / (1.0 - c + 1e-9);
  }

  /**
   * Helper: converts evidence weight w to confidence c = w / (w + k).
   */
  w2c(w) {
    return Math.min(this.confidenceCap, w / (w + this.k));
  }

  /**
   * Computes NAL Expectation e = c * (f - 0.5) + 0.5.
   */
  getExpectation(tv) {
    if (!tv) return 0.5;
    return tv.c * (tv.f - 0.5) + 0.5;
  }

  expectation(tv) {
    return this.getExpectation(tv);
  }

  /**
   * NAL Revision Rule: (f1, c1) ⊕ (f2, c2)
   * Combines two independent pieces of evidence.
   */
  revision(tv1, tv2) {
    if (!tv1) return tv2;
    if (!tv2) return tv1;
    const w1 = this.c2w(tv1.c);
    const w2 = this.c2w(tv2.c);
    const w = w1 + w2;
    if (w <= 0) return { f: 0.5, c: 0.0 };
    const f = (w1 * tv1.f + w2 * tv2.f) / w;
    const c = this.w2c(w);
    return { f: Math.max(0, Math.min(1, f)), c: Math.max(0, Math.min(this.confidenceCap, c)) };
  }

  /**
   * NAL Deduction Rule: M->P <f1,c1>, S->M <f2,c2> => S->P <f, c>
   */
  deduction(tv_mp, tv_sm) {
    if (!tv_mp || !tv_sm) return null;
    const f = tv_mp.f * tv_sm.f;
    const c = tv_mp.c * tv_sm.c * f;
    return { f: Math.max(0, Math.min(1, f)), c: Math.max(0, Math.min(this.confidenceCap, c)) };
  }

  /**
   * NAL Induction Rule: M->P <f1,c1>, M->S <f2,c2> => S->P <f, c>
   */
  induction(tv_mp, tv_ms) {
    if (!tv_mp || !tv_ms) return null;
    const w = tv_ms.f * tv_ms.c * tv_mp.c;
    const f = tv_mp.f;
    const c = this.w2c(w);
    return { f: Math.max(0, Math.min(1, f)), c: Math.max(0, Math.min(this.confidenceCap, c)) };
  }

  /**
   * NAL Abduction Rule: P->M <f1,c1>, S->M <f2,c2> => S->P <f, c>
   */
  abduction(tv_pm, tv_sm) {
    if (!tv_pm || !tv_sm) return null;
    const w = tv_pm.f * tv_pm.c * tv_sm.c;
    const f = tv_sm.f;
    const c = this.w2c(w);
    return { f: Math.max(0, Math.min(1, f)), c: Math.max(0, Math.min(this.confidenceCap, c)) };
  }

  /**
   * NAL Exemplification Rule: S->M <f1,c1>, M->P <f2,c2> => P->S <f, c>
   */
  exemplification(tv_sm, tv_mp) {
    if (!tv_sm || !tv_mp) return null;
    const w = tv_sm.f * tv_sm.c * tv_mp.f * tv_mp.c;
    const f = 1.0;
    const c = this.w2c(w);
    return { f: Math.max(0, Math.min(1, f)), c: Math.max(0, Math.min(this.confidenceCap, c)) };
  }

  /**
   * NAL Comparison (Similarity) Rule: S->M <f1,c1>, P->M <f2,c2> => S<->P <f, c>
   */
  comparison(tv_sm, tv_pm) {
    if (!tv_sm || !tv_pm) return null;
    const denom = tv_sm.f + tv_pm.f - (tv_sm.f * tv_pm.f);
    const f0 = denom > 1e-9 ? (tv_sm.f * tv_pm.f) / denom : 0.5;
    const w = denom * tv_sm.c * tv_pm.c;
    const c = this.w2c(w);
    return { f: Math.max(0, Math.min(1, f0)), c: Math.max(0, Math.min(this.confidenceCap, c)) };
  }

  /**
   * NAL Analogy Rule: S->M <f1,c1>, M<->P <f2,c2> => S->P <f, c>
   */
  analogy(tv_sm, tv_mp_sim) {
    if (!tv_sm || !tv_mp_sim) return null;
    const f = tv_sm.f * tv_mp_sim.f;
    const c = tv_sm.c * tv_mp_sim.c * tv_mp_sim.f;
    return { f: Math.max(0, Math.min(1, f)), c: Math.max(0, Math.min(this.confidenceCap, c)) };
  }

  /**
   * NAL Resemblance Rule: S<->M <f1,c1>, M<->P <f2,c2> => S<->P <f, c>
   */
  resemblance(tv_sm_sim, tv_mp_sim) {
    if (!tv_sm_sim || !tv_mp_sim) return null;
    const f = tv_sm_sim.f * tv_mp_sim.f;
    const w = (tv_sm_sim.f + tv_mp_sim.f - (tv_sm_sim.f * tv_mp_sim.f)) * tv_sm_sim.c * tv_mp_sim.c;
    const c = this.w2c(w);
    return { f: Math.max(0, Math.min(1, f)), c: Math.max(0, Math.min(this.confidenceCap, c)) };
  }

  /**
   * NAL Conversion Rule: S->P <f, c> => P->S <1.0, c_conv>
   */
  conversion(tv) {
    if (!tv) return null;
    const w = tv.f * this.c2w(tv.c);
    const c = this.w2c(w);
    return { f: 1.0, c: Math.max(0, Math.min(this.confidenceCap, c)) };
  }

  /**
   * NAL Contraposition Rule: S->P <f, c> => ¬P->¬S <1-f, c_contra>
   */
  contraposition(tv) {
    if (!tv) return null;
    const w = (1.0 - tv.f) * this.c2w(tv.c);
    const c = this.w2c(w);
    return { f: 0.0, c: Math.max(0, Math.min(this.confidenceCap, c)) };
  }

  /**
   * NAL Detachment (Modus Ponens): E1 <f1, c1> and (E1 ==> E2) <f2, c2> => E2 <f, c>
   */
  detachment(tv_premise, tv_impl) {
    if (!tv_premise || !tv_impl) return null;
    const f = tv_premise.f * tv_impl.f;
    const c = tv_premise.c * tv_impl.c * f;
    return { f: Math.max(0, Math.min(1, f)), c: Math.max(0, Math.min(this.confidenceCap, c)) };
  }

  /**
   * NAL Modus Tollens: ¬E2 <f1, c1> and (E1 ==> E2) <f2, c2> => ¬E1 <f, c>
   */
  modusTollens(tv_not_e2, tv_impl) {
    if (!tv_not_e2 || !tv_impl) return null;
    const f = tv_not_e2.f * (1.0 - tv_impl.f);
    const c = tv_not_e2.c * tv_impl.c * (1.0 - tv_impl.f);
    return { f: Math.max(0, Math.min(1, f)), c: Math.max(0, Math.min(this.confidenceCap, c)) };
  }

  /**
   * NAL Hypothetical Syllogism: (A ==> B) <f1, c1> and (B ==> C) <f2, c2> => (A ==> C) <f, c>
   */
  hypotheticalSyllogism(tv_ab, tv_bc) {
    if (!tv_ab || !tv_bc) return null;
    const f = tv_ab.f * tv_bc.f;
    const c = tv_ab.c * tv_bc.c * f;
    return { f: Math.max(0, Math.min(1, f)), c: Math.max(0, Math.min(this.confidenceCap, c)) };
  }

  // ==========================================
  // COMPOUND TERM ALGEBRA (NAL-3 & NAL-4)
  // ==========================================

  /**
   * Creates an Extensional Intersection compound term: (A ∩ B)
   * Represents the concept containing items that belong to both A and B.
   * Derives bitwise AND/superposition in VSA space and establishes canonical inheritance links.
   */
  createIntersection(idA, idB) {
    const cA = this._getConcept(idA);
    const cB = this._getConcept(idB);
    const idInter = `(${idA} ∩ ${idB})`;

    if (!this.conceptMemory.has(idInter)) {
      // VSA Bitwise AND
      const interSDR = SDR.acquire();
      for (let i = 0; i < 8; i++) {
        interSDR.b[i] = (cA.sdr.b[i] & cB.sdr.b[i]) >>> 0;
      }
      // If bitwise AND has low population, fallback to VSA superposed sparsified
      if (interSDR.popcount() < 8) {
        SDR.release(interSDR);
        const superposed = SDR.superposeSparsify([cA.sdr, cB.sdr], 32);
        this._getConcept(idInter, superposed);
        SDR.release(superposed);
      } else {
        this._getConcept(idInter, interSDR);
        SDR.release(interSDR);
      }

      const cInter = this.conceptMemory.get(idInter);
      cInter.compoundType = "intersection";
      cInter.components = [idA, idB];

      // Canonical NAL-3 Structural Axioms: (A ∩ B) --> A <1.0, 0.99>, (A ∩ B) --> B <1.0, 0.99>
      this.addStatement(idInter, idA, 1.0, 0.99);
      this.addStatement(idInter, idB, 1.0, 0.99);
    }

    return idInter;
  }

  /**
   * Creates an Intensional Intersection (Union) compound term: (A ∪ B)
   * Represents the concept containing traits shared by either A or B.
   * Derives bitwise OR in VSA space and establishes canonical inheritance links.
   */
  createUnion(idA, idB) {
    const cA = this._getConcept(idA);
    const cB = this._getConcept(idB);
    const idUnion = `(${idA} ∪ ${idB})`;

    if (!this.conceptMemory.has(idUnion)) {
      // VSA Bitwise OR
      const unionSDR = SDR.acquire();
      for (let i = 0; i < 8; i++) {
        unionSDR.b[i] = (cA.sdr.b[i] | cB.sdr.b[i]) >>> 0;
      }
      unionSDR.sparsify(32);
      this._getConcept(idUnion, unionSDR);
      SDR.release(unionSDR);

      const cUnion = this.conceptMemory.get(idUnion);
      cUnion.compoundType = "union";
      cUnion.components = [idA, idB];

      // Canonical NAL-3 Structural Axioms: A --> (A ∪ B) <1.0, 0.99>, B --> (A ∪ B) <1.0, 0.99>
      this.addStatement(idA, idUnion, 1.0, 0.99);
      this.addStatement(idB, idUnion, 1.0, 0.99);
    }

    return idUnion;
  }

  /**
   * Creates an Extensional Difference compound term: (A \ B)
   * Represents the concept containing items in A that are not in B.
   */
  createDifference(idA, idB) {
    const cA = this._getConcept(idA);
    const cB = this._getConcept(idB);
    const idDiff = `(${idA} \\ ${idB})`;

    if (!this.conceptMemory.has(idDiff)) {
      const diffSDR = SDR.acquire();
      for (let i = 0; i < 8; i++) {
        diffSDR.b[i] = (cA.sdr.b[i] & (~cB.sdr.b[i])) >>> 0;
      }
      if (diffSDR.popcount() < 4) {
        // High overlap: synthesize difference via contrastive bitflip
        for (let i = 0; i < 8; i++) {
          diffSDR.b[i] = (cA.sdr.b[i] ^ cB.sdr.b[i]) >>> 0;
        }
      }
      diffSDR.sparsify(24);
      this._getConcept(idDiff, diffSDR);
      SDR.release(diffSDR);

      const cDiff = this.conceptMemory.get(idDiff);
      cDiff.compoundType = "difference";
      cDiff.components = [idA, idB];

      // Structural Axiom: (A \ B) --> A <1.0, 0.99>
      this.addStatement(idDiff, idA, 1.0, 0.99);
    }

    return idDiff;
  }

  /**
   * Creates a Negation compound term: (¬A)
   */
  createNegation(idA) {
    const cA = this._getConcept(idA);
    const idNeg = `(¬${idA})`;

    if (!this.conceptMemory.has(idNeg)) {
      const negSDR = SDR.acquire();
      for (let i = 0; i < 8; i++) {
        negSDR.b[i] = (~cA.sdr.b[i]) >>> 0;
      }
      negSDR.sparsify(32);
      this._getConcept(idNeg, negSDR);
      SDR.release(negSDR);

      const cNeg = this.conceptMemory.get(idNeg);
      cNeg.compoundType = "negation";
      cNeg.components = [idA];
    }

    return idNeg;
  }

  // ==========================================
  // HYPERDIMENSIONAL BRIDGE DISCOVERY & MULTI-STEP REASONING
  // ==========================================

  /**
   * Discovers intermediate bridge concepts M in hyperdimensional space when direct relational links are sparse.
   * Uses Poincaré hyperbolic distance and hybrid cosine similarity to find concepts that sit midway between S and P.
   * @param {string} subjectId
   * @param {string} predicateId
   * @param {number} maxCandidates
   * @returns {Array<{ conceptId: string, sSim: number, pSim: number, resonance: number }>}
   */
  findSemanticBridges(subjectId, predicateId, maxCandidates = 3) {
    const sub = this.conceptMemory.get(subjectId);
    const pred = this.conceptMemory.get(predicateId);
    if (!sub || !pred || !sub.sdr || !pred.sdr) return [];

    const candidates = [];

    for (const [id, c] of this.conceptMemory.entries()) {
      if (id === subjectId || id === predicateId || !c.sdr) continue;

      const sSim = sub.sdr.hybridSimilarity(c.sdr);
      const pSim = pred.sdr.hybridSimilarity(c.sdr);
      
      const sDist = Bitwise.poincareDistance(sub.sdr.b, c.sdr.b);
      const pDist = Bitwise.poincareDistance(pred.sdr.b, c.sdr.b);
      
      const pResonance = (1.0 / (1.0 + sDist)) * (1.0 / (1.0 + pDist));
      const resonance = (sSim * pSim * 0.5) + (pResonance * 0.5);

      if (sSim > 0.25 && pSim > 0.25) {
        candidates.push({ conceptId: id, sSim, pSim, resonance });
      }
    }

    candidates.sort((a, b) => b.resonance - a.resonance);
    return candidates.slice(0, maxCandidates);
  }

  /**
   * Queries statement S -> P (or S <-> P, S ==> P) and executes multi-step non-axiomatic reasoning:
   * 1. Direct statement check
   * 2. Direct similarity check
   * 3. Forward Syllogistic Deduction (S -> M -> P)
   * 4. Abductive Syllogism (S -> M, P -> M => S -> P)
   * 5. Inductive Syllogism (M -> S, M -> P => S -> P)
   * 6. Analogical Syllogism (S -> M, M <-> P => S -> P)
   * 7. Higher-Order Implication Detachment (S ==> P)
   * 8. Hyperdimensional Semantic Bridge Synthesis
   * @param {string} subjectId
   * @param {string} predicateId
   * @param {number} maxDepth
   * @returns {Object|null} Truth value { f, c, explanation }
   */
  query(subjectId, predicateId, maxDepth = 3) {
    const tv = this._reason(subjectId, predicateId, maxDepth, new Set());
    if (!tv) return null;

    const expectation = this.getExpectation(tv);
    const expLabel = expectation > 0.7 ? "strongly inherits" : expectation > 0.5 ? "plausibly inherits" : "weakly inherits";
    const judgmentSentence = `Non-Axiomatic Judgment: "${subjectId}" ${expLabel} from "${predicateId}" (Frequency: ${(tv.f * 100).toFixed(1)}%, Confidence: ${(tv.c * 100).toFixed(1)}%, Expectation: ${expectation.toFixed(2)}).`;

    if (tv.c > 0.4 && this.agent?.graph) {
      NaturalLanguageSynthesizer.crystallizeSentenceToLattice(
        judgmentSentence,
        this.agent.graph,
        { blf: tv.c, nars: true }
      );
    }

    return {
      ...tv,
      expectation,
      judgmentSentence,
    };
  }

  queryInheritance(subjectId, predicateId, maxDepth = 3) {
    return this.query(subjectId, predicateId, maxDepth);
  }

  _reason(s, p, depth, visited) {
    if (depth <= 0) return null;
    const sub = this.conceptMemory.get(s);
    const pred = this.conceptMemory.get(p);
    if (!sub || !pred) return null;

    // 1. Direct inheritance statement
    if (sub.links.has(p)) {
      return sub.links.get(p);
    }

    // 2. Direct similarity statement: S <-> P implies S --> P <f, c_sim>
    if (sub.similarities.has(p)) {
      const simTv = sub.similarities.get(p);
      return { f: simTv.f, c: simTv.c * 0.95 };
    }

    let accumulatedTv = null;
    visited.add(s);

    // 3. Forward Syllogistic Deduction: S -> M and M -> P
    for (const [m, tv_sm] of sub.links.entries()) {
      if (visited.has(m)) continue;
      const mid = this.conceptMemory.get(m);
      if (!mid) continue;

      let tv_mp = mid.links.get(p);
      if (!tv_mp && depth > 1) {
        tv_mp = this._reason(m, p, depth - 1, visited);
      }

      if (tv_mp && tv_mp.c > 0) {
        const ded = this.deduction(tv_mp, tv_sm);
        if (ded && ded.c >= this.minConfidenceThreshold) {
          accumulatedTv = this.revision(accumulatedTv, ded);
        }
      }
    }

    // 4. Analogical Reasoning: S -> M and M <-> P => S -> P
    for (const [m, tv_sm] of sub.links.entries()) {
      if (visited.has(m)) continue;
      const mid = this.conceptMemory.get(m);
      if (mid && mid.similarities.has(p)) {
        const tv_mp_sim = mid.similarities.get(p);
        const anal = this.analogy(tv_sm, tv_mp_sim);
        if (anal && anal.c >= this.minConfidenceThreshold) {
          accumulatedTv = this.revision(accumulatedTv, anal);
        }
      }
    }

    // 5. Abductive Syllogism: S -> M and P -> M => S -> P
    for (const [m, tv_sm] of sub.links.entries()) {
      if (pred.links.has(m)) {
        const tv_pm = pred.links.get(m);
        const abd = this.abduction(tv_pm, tv_sm);
        if (abd && abd.c >= this.minConfidenceThreshold) {
          accumulatedTv = this.revision(accumulatedTv, abd);
        }
      }
    }

    // 6. Inductive Syllogism: M -> S and M -> P => S -> P
    if (sub.inLinks) {
      for (const [m, tv_ms] of sub.inLinks.entries()) {
        const mid = this.conceptMemory.get(m);
        if (mid && mid.links.has(p)) {
          const tv_mp = mid.links.get(p);
          const ind = this.induction(tv_mp, tv_ms);
          if (ind && ind.c >= this.minConfidenceThreshold) {
            accumulatedTv = this.revision(accumulatedTv, ind);
          }
        }
      }
    }

    // 7. Higher-Order Implication Detachment: S ==> P
    if (sub.implications.has(p)) {
      const implTv = sub.implications.get(p);
      const premiseTv = { f: 1.0, c: 0.9 }; // Default assumption of premise validity
      const det = this.detachment(premiseTv, implTv);
      if (det && det.c >= this.minConfidenceThreshold) {
        accumulatedTv = this.revision(accumulatedTv, det);
      }
    }

    // 8. Hyperdimensional Bridge Discovery (if symbolic graph is disconnected)
    if ((!accumulatedTv || accumulatedTv.c < 0.3) && depth >= 2) {
      const bridges = this.findSemanticBridges(s, p, 2);
      for (const bridge of bridges) {
        const m = bridge.conceptId;
        if (visited.has(m)) continue;
        
        // Synthesize virtual evidential link weighted by SDR hybrid similarity
        const virtualSM = { f: 1.0, c: Math.min(0.8, bridge.sSim * 0.9) };
        const virtualMP = { f: 1.0, c: Math.min(0.8, bridge.pSim * 0.9) };
        const bridgeDed = this.deduction(virtualMP, virtualSM);
        if (bridgeDed && bridgeDed.c >= this.minConfidenceThreshold) {
          accumulatedTv = this.revision(accumulatedTv, bridgeDed);
        }
      }
    }

    visited.delete(s);
    return (accumulatedTv && accumulatedTv.c > 0) ? accumulatedTv : null;
  }

  /**
   * Queries similarity S <-> P and executes comparison / resemblance inference.
   */
  querySimilarity(subjectId, predicateId) {
    const sub = this.conceptMemory.get(subjectId);
    const pred = this.conceptMemory.get(predicateId);
    if (!sub || !pred) return null;

    if (sub.similarities.has(predicateId)) {
      return sub.similarities.get(predicateId);
    }

    // Derive comparison from common predicates: S -> M and P -> M
    let accumulatedTv = null;
    for (const [m, tv_sm] of sub.links.entries()) {
      if (pred.links.has(m)) {
        const tv_pm = pred.links.get(m);
        const comp = this.comparison(tv_sm, tv_pm);
        if (comp && comp.c >= this.minConfidenceThreshold) {
          accumulatedTv = this.revision(accumulatedTv, comp);
        }
      }
    }

    // Modulate with Hyperdimensional SDR Cosine Similarity
    if (sub.sdr && pred.sdr) {
      const sdrSim = sub.sdr.hybridSimilarity(pred.sdr);
      const sdrTv = { f: sdrSim, c: 0.5 };
      accumulatedTv = this.revision(accumulatedTv, sdrTv);
    }

    return accumulatedTv;
  }

  /**
   * Non-Axiomatic Backward Question & Query-Driven Inference (NAL-5 & NAL-6, Pei Wang 2006, 2013).
   * Inverts forward deduction, induction, abduction, and detachment to derive sub-questions and answers
   * under the Assumption of Insufficient Knowledge and Resources (AIKR).
   * 
   * @param {string} subjectId Query subject
   * @param {string} predicateId Query predicate
   * @param {Object} [options] Options: { maxDepth, minConfidence, budget }
   * @returns {{ answered: boolean, truthValue: { f: number, c: number }|null, expectation: number, derivationTree: Array<Object>, candidatePaths: number }}
   */
  solveBackwardQuery(subjectId, predicateId, options = {}) {
    const maxDepth = options.maxDepth !== undefined ? options.maxDepth : 3;
    const minConfidence = options.minConfidence !== undefined ? options.minConfidence : this.minConfidenceThreshold;
    const initialBudget = options.budget || 1.0;

    const sub = this.conceptMemory.get(subjectId);
    const pred = this.conceptMemory.get(predicateId);
    if (!sub || !pred) {
      return { answered: false, truthValue: null, expectation: 0.5, derivationTree: [], candidatePaths: 0 };
    }

    // 1. Direct declarative check
    if (sub.links.has(predicateId)) {
      const directTv = sub.links.get(predicateId);
      return {
        answered: true,
        truthValue: directTv,
        expectation: this.getExpectation(directTv),
        derivationTree: [{ type: "DIRECT_FACT", statement: `${subjectId} -> ${predicateId}`, tv: directTv }],
        candidatePaths: 1
      };
    }

    // 2. Backward search through concept memory
    const derivationTree = [];
    let accumulatedTv = null;
    let pathsFound = 0;
    const visited = new Set([subjectId]);

    const backwardDerive = (currSub, currPred, depth, budget) => {
      if (depth <= 0 || budget < 0.1) return;

      const currSubConcept = this.conceptMemory.get(currSub);
      const currPredConcept = this.conceptMemory.get(currPred);
      if (!currSubConcept || !currPredConcept) return;

      // Rule A: Backward Deduction via Intermediate M where M -> currPred is known
      // To answer ? currSub -> currPred, find M such that M -> currPred is known, and query ? currSub -> M
      if (currPredConcept.inLinks) {
        for (const [m, tv_mp] of currPredConcept.inLinks.entries()) {
          if (visited.has(m) || m === currSub || m === currPred) continue;

          const mConcept = this.conceptMemory.get(m);
          if (mConcept && currSubConcept.links.has(m)) {
            const tv_sm = currSubConcept.links.get(m);
            const dedTv = this.deduction(tv_mp, tv_sm);
            if (dedTv && dedTv.c >= minConfidence) {
              pathsFound++;
              accumulatedTv = this.revision(accumulatedTv, dedTv);
              derivationTree.push({
                type: "BACKWARD_DEDUCTION",
                intermediate: m,
                premise1: `${m} -> ${currPred}`,
                premise1_tv: tv_mp,
                premise2: `${currSub} -> ${m}`,
                premise2_tv: tv_sm,
                derived_tv: dedTv
              });
            }
          } else if (depth > 1) {
            // Recursive sub-question generation
            visited.add(m);
            backwardDerive(currSub, m, depth - 1, budget * 0.7);
            visited.delete(m);
          }
        }
      }

      // Rule B: Backward Induction via Shared Specific Instance M (currSub <- M and M -> currPred)
      if (currSubConcept.inLinks) {
        for (const [m, tv_ms] of currSubConcept.inLinks.entries()) {
          if (visited.has(m) || m === currSub || m === currPred) continue;

          const mConcept = this.conceptMemory.get(m);
          if (mConcept && mConcept.links.has(currPred)) {
            const tv_mp = mConcept.links.get(currPred);
            const indTv = this.induction(tv_mp, tv_ms);
            if (indTv && indTv.c >= minConfidence) {
              pathsFound++;
              accumulatedTv = this.revision(accumulatedTv, indTv);
              derivationTree.push({
                type: "BACKWARD_INDUCTION",
                intermediate: m,
                premise1: `${m} -> ${currPred}`,
                premise1_tv: tv_mp,
                premise2: `${m} -> ${currSub}`,
                premise2_tv: tv_ms,
                derived_tv: indTv
              });
            }
          }
        }
      }

      // Rule C: Backward Abduction via Shared General Category M (currSub -> M and currPred -> M)
      for (const [m, tv_sm] of currSubConcept.links.entries()) {
        if (visited.has(m) || m === currSub || m === currPred) continue;

        if (currPredConcept.links.has(m)) {
          const tv_pm = currPredConcept.links.get(m);
          const abdTv = this.abduction(tv_sm, tv_pm);
          if (abdTv && abdTv.c >= minConfidence) {
            pathsFound++;
            accumulatedTv = this.revision(accumulatedTv, abdTv);
            derivationTree.push({
              type: "BACKWARD_ABDUCTION",
              intermediate: m,
              premise1: `${currSub} -> ${m}`,
              premise1_tv: tv_sm,
              premise2: `${currPred} -> ${m}`,
              premise2_tv: tv_pm,
              derived_tv: abdTv
            });
          }
        }
      }

      // Rule D: Higher-Order Implication Detachment: (currSub ==> currPred)
      if (currSubConcept.implications && currSubConcept.implications.has(currPred)) {
        const implTv = currSubConcept.implications.get(currPred);
        const assumedPremise = { f: 1.0, c: 0.9 };
        const detTv = this.detachment(assumedPremise, implTv);
        if (detTv && detTv.c >= minConfidence) {
          pathsFound++;
          accumulatedTv = this.revision(accumulatedTv, detTv);
          derivationTree.push({
            type: "IMPLICATION_DETACHMENT",
            premise: `${currSub} ==> ${currPred}`,
            impl_tv: implTv,
            derived_tv: detTv
          });
        }
      }
    };

    backwardDerive(subjectId, predicateId, maxDepth, initialBudget);

    const answered = accumulatedTv !== null && accumulatedTv.c >= minConfidence;
    const narsSentence = answered
      ? `Non-Axiomatic Logic (NAL) Backward Inference: Derived truth value <f=${accumulatedTv.f.toFixed(2)}, c=${accumulatedTv.c.toFixed(2)}> (Expectation: ${this.getExpectation(accumulatedTv).toFixed(3)}) for "${subjectId} -> ${predicateId}" across ${pathsFound} derivation paths.`
      : `Non-Axiomatic Logic (NAL) Backward Inference: Insufficient evidence for statement "${subjectId} -> ${predicateId}".`;

    const targetGraph = options.graph || this.agent?.graph;
    if (targetGraph && answered) {
      NaturalLanguageSynthesizer.crystallizeSentenceToLattice(
        narsSentence,
        targetGraph,
        { blf: accumulatedTv.c, narsInference: true }
      );
    }

    return {
      answered,
      truthValue: accumulatedTv,
      expectation: this.getExpectation(accumulatedTv),
      derivationTree,
      candidatePaths: pathsFound,
      narsSentence
    };
  }

  /**
   * Non-Axiomatic Goal Derivation & Backward Planning Engine (NAL-5 & NAL-6).
   * Given a target goal statement ! G (or ! S -> P), derives necessary precondition sub-goals
   * through backward causal and implicational chaining under AIKR.
   * 
   * @param {string} goalSubject Goal Subject ID
   * @param {string} goalPredicate Goal Predicate / State ID
   * @param {Object} [options] Configuration options (maxDepth, targetConfidence)
   * @returns {{ planFound: boolean, goalStatus: string, subGoals: Array<Object>, planSteps: Array<Object>, expectedConfidence: number }}
   */
  solveBackwardGoal(goalSubject, goalPredicate, options = {}) {
    const maxDepth = options.maxDepth || 4;
    const targetConfidence = options.targetConfidence || 0.7;

    // Check if goal is already satisfied in memory
    const existing = this.queryInheritance(goalSubject, goalPredicate, 1);
    if (existing && existing.f >= 0.8 && existing.c >= targetConfidence) {
      return {
        planFound: true,
        goalStatus: "ALREADY_SATISFIED",
        subGoals: [],
        planSteps: [{ step: "VERIFY", statement: `${goalSubject} -> ${goalPredicate}`, tv: existing }],
        expectedConfidence: existing.c
      };
    }

    const subGoals = [];
    const planSteps = [];
    const visited = new Set();

    const deriveSubGoals = (currSub, currPred, depth) => {
      if (depth <= 0) return false;

      const subConcept = this.conceptMemory.get(currSub);
      if (!subConcept) return false;

      // Look for implication links (Precondition ==> Goal)
      // Check all concepts that imply this goal
      for (const [candidateId, candidate] of this.conceptMemory.entries()) {
        if (candidate.implications && (candidate.implications.has(currSub) || candidate.implications.has(currPred))) {
          const targetKey = candidate.implications.has(currSub) ? currSub : currPred;
          const implTv = candidate.implications.get(targetKey);

          if (implTv.f >= 0.7 && implTv.c >= 0.5 && !visited.has(candidateId)) {
            visited.add(candidateId);
            const subGoalItem = {
              subGoalId: candidateId,
              target: targetKey,
              implication: `${candidateId} ==> ${targetKey}`,
              implication_tv: implTv,
              priority: implTv.f * implTv.c
            };
            subGoals.push(subGoalItem);

            planSteps.push({
              step: "EXECUTE_PRECONDITION",
              action: `Achieve ${candidateId}`,
              enables: `${targetKey}`,
              confidence: implTv.c
            });

            // Recurse to solve sub-goal preconditions
            deriveSubGoals(candidateId, "active", depth - 1);
            return true;
          }
        }
      }

      // Check inheritance transitivity: currSub -> M and M -> currPred
      if (subConcept.links) {
        for (const [m, tv_sm] of subConcept.links.entries()) {
          if (!visited.has(m)) {
            visited.add(m);
            const predConcept = this.conceptMemory.get(currPred);
            if (predConcept && (predConcept.inLinks.has(m) || predConcept.links.has(m))) {
              planSteps.push({
                step: "TRANSITIVE_BRIDGE",
                intermediate: m,
                path: `${currSub} -> ${m} -> ${currPred}`,
                confidence: tv_sm.c
              });
              return true;
            }
          }
        }
      }

      return false;
    };

    const planFound = deriveSubGoals(goalSubject, goalPredicate, maxDepth);

    return {
      planFound: planFound || subGoals.length > 0,
      goalStatus: planFound ? "PLAN_SYNTHESIZED" : "GOAL_UNRESOLVED",
      subGoals,
      planSteps,
      expectedConfidence: subGoals.length > 0 ? subGoals[0].priority : 0.5
    };
  }
}

