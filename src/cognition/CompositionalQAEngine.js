import { SDR } from "../core/structs.js";
import { bus } from "../bus.js";
import { BitwiseGrammarClassifier, bitwiseGrammarClassifier } from "./BitwiseGrammarClassifier.js";
import { SemanticTensorPathEngine, semanticTensorPathEngine } from "./SemanticTensorPathEngine.js";

/**
 * CompositionalQAEngine
 * 
 * Implements Phase 644 of the Cognitive Architecture Roadmap:
 * Compositional Question Answering via Exact Bitwise Tensor Unbinding.
 * 
 * 1. Wh-Question Role Decomposition:
 *    Parses questions ("What does X Y?", "Who Y Z?", "Where does X Y Z?") into target roles and anchor SDRs.
 * 2. Exact Bitwise Tensor Unbinding:
 *    Executes O(1) bitwise unbinding:
 *    - Target = OBJECT:  O = ror(Tensor ⊕ rol(S, 1) ⊕ rol(V, 2), 3)
 *    - Target = SUBJECT: S = ror(Tensor ⊕ rol(V, 2) ⊕ rol(O, 3), 1)
 *    - Target = LOCATOR: L = ror(Tensor ⊕ rol(S, 1) ⊕ rol(V, 2) ⊕ rol(O, 3), 5)
 * 3. Associative Clean-Up Memory:
 *    Performs maximum-overlap bitwise retrieval against semantic graph nodes and vocabulary.
 * 4. Autonomous Thought Assessment:
 *    Performs internal tensor-reconstruction checks only. It never establishes external truth
 *    without independent evidence from a separate source.
 */
export class CompositionalQAEngine {
  constructor(agent = null, tensorEngine = null, classifier = null) {
    this.agent = agent;
    this.tensorEngine = tensorEngine || semanticTensorPathEngine;
    this.classifier = classifier || bitwiseGrammarClassifier || new BitwiseGrammarClassifier();
    this.qaHistory = [];
    this.maxHistory = 64;
    this.totalQueriesExecuted = 0;
    this.successfulInternalConsistencyChecks = 0;
  }

  /**
   * Decomposes a natural language Wh-question into target role and query anchors.
   * @param {string} question
   * @returns {{ targetRole: "OBJECT" | "SUBJECT" | "LOCATOR" | "MODIFIER", anchors: { subject?: string; verb?: string; object?: string; locator?: string } }}
   */
  decomposeQuestion(question) {
    if (!question || typeof question !== "string") {
      return { targetRole: "OBJECT", anchors: {} };
    }

    const clean = question.replace(/[?,!]/g, "").replace(/(?<!\d)\.|\.(?!\d)/g, "").trim();
    const tokens = clean.split(/\s+/);
    const firstWord = (tokens[0] || "").toLowerCase();

    let defaultRole = "OBJECT";
    if (firstWord === "where") {
      defaultRole = "LOCATOR";
    } else if (firstWord === "who") {
      defaultRole = "SUBJECT";
    } else if (firstWord === "how") {
      defaultRole = "MODIFIER";
    }

    // Pattern 1: "Where does [Subject] [Verb] [Object]?" -> Target = LOCATOR
    const whereMatch = clean.match(/^where\s+(?:does|do|did|can)\s+(.+?)\s+([a-z]+)\s+(.+)$/i);
    if (whereMatch && whereMatch[1] && whereMatch[2] && whereMatch[3]) {
      const subject = whereMatch[1].trim();
      const rawVerb = whereMatch[2].trim().toLowerCase();
      const verb = rawVerb.endsWith("s") ? rawVerb : `${rawVerb}s`;
      const object = whereMatch[3].trim();
      return { targetRole: "LOCATOR", anchors: { subject, verb, object } };
    }

    // Pattern 2: "What does [Subject] [Verb]?" -> Target = OBJECT
    const doesMatch = clean.match(/^(?:what|where)\s+(?:does|do|did|can|will)\s+(.+?)\s+([a-z]+)$/i);
    if (doesMatch && doesMatch[1] && doesMatch[2]) {
      const subject = doesMatch[1].trim();
      const rawVerb = doesMatch[2].trim().toLowerCase();
      const verb = rawVerb.endsWith("s") ? rawVerb : (rawVerb.endsWith("e") ? `${rawVerb}s` : (rawVerb === "measure" ? "measures" : `${rawVerb}s`));
      return { targetRole: "OBJECT", anchors: { subject, verb } };
    }

    // Pattern 3: "What [Verb] [Object]?" or "Who [Verb] [Object]?" -> Target = SUBJECT
    const subjectMatch = clean.match(/^(?:what|who)\s+([a-z]+(?:s|es|ed|ing))\s+(.+)$/i);
    if (subjectMatch && subjectMatch[1] && subjectMatch[2]) {
      const verb = subjectMatch[1].trim();
      const object = subjectMatch[2].trim();
      return { targetRole: "SUBJECT", anchors: { verb, object } };
    }

    // Pattern 4: Fallback through grammar classifier
    const parsed = this.classifier.classifySentence(clean);
    return {
      targetRole: defaultRole,
      anchors: {
        subject: parsed.subject,
        verb: parsed.verb,
        object: parsed.object,
        locator: parsed.locator
      }
    };
  }

  /**
   * Resolves a natural language Wh-question against a knowledge tensor or source fact sentence.
   * @param {string} question
   * @param {SDR|string} tensorOrFact Source fact SDR tensor or source sentence
   * @param {string[]} [candidatePool] Optional list of concept candidates for clean-up memory
   * @returns {{ targetRole: string, bestMatchConcept: string, similarity: number, answerSentence: string, latencyMs: number, entropy: number }}
   */
  answerQuestion(question, tensorOrFact, candidatePool = null, roleContext = null) {
    const t0 = performance.now();
    this.totalQueriesExecuted++;

    // 1. Resolve knowledge tensor and cleanup candidates
    let factTensor = null;
    let ownTensor = false;
    let encodedStructure = null;

    if (typeof tensorOrFact === "string") {
      const encoded = this.tensorEngine.encodeSentenceToTensor(tensorOrFact);
      factTensor = encoded.tensor;
      encodedStructure = encoded.structure || null;
      ownTensor = true;
    } else if (tensorOrFact && tensorOrFact instanceof SDR) {
      factTensor = tensorOrFact;
    } else {
      factTensor = SDR.acquire();
      ownTensor = true;
    }

    const query = this.decomposeQuestion(question);
    let rawUnbound = null;

    // A role context is valid only for the exact sentence used to construct the
    // tensor. Autonomous assertion assessment passes the classifier result that
    // it has already checked; direct string callers use the tensor encoder's
    // own structure. SDR-only callers retain triple-only behavior unless they
    // explicitly provide the matching role context.
    const sourceRoles = roleContext || encodedStructure || query.anchors || {};
    const sSDR = SDR.simHash(sourceRoles.subject || query.anchors.subject || "");
    const vSDR = SDR.simHash(sourceRoles.verb || query.anchors.verb || "");
    const oSDR = SDR.simHash(sourceRoles.object || query.anchors.object || "");
    const mSDR = sourceRoles.modifier ? SDR.simHash(sourceRoles.modifier) : null;
    const lSDR = sourceRoles.locator ? SDR.simHash(sourceRoles.locator) : null;

    // 2. Perform exact bitwise unbinding, cancelling every optional role that
    // was present when the source tensor was encoded. All allocated role SDRs
    // are released even if an inverse operation throws.
    try {
      if (query.targetRole === "OBJECT") {
        rawUnbound = SemanticTensorPathEngine.unbindObject(factTensor, sSDR, vSDR, mSDR, lSDR);
      } else if (query.targetRole === "SUBJECT") {
        rawUnbound = SemanticTensorPathEngine.unbindSubject(factTensor, vSDR, oSDR, mSDR, lSDR);
      } else if (query.targetRole === "LOCATOR") {
        rawUnbound = SemanticTensorPathEngine.unbindLocator(factTensor, sSDR, vSDR, oSDR, mSDR);
      } else if (query.targetRole === "MODIFIER") {
        rawUnbound = SemanticTensorPathEngine.unbindModifier(factTensor, sSDR, vSDR, oSDR, lSDR);
      } else {
        rawUnbound = SemanticTensorPathEngine.unbindObject(factTensor, sSDR, vSDR, mSDR, lSDR);
      }
    } finally {
      SDR.release(sSDR);
      SDR.release(vSDR);
      SDR.release(oSDR);
      if (mSDR) SDR.release(mSDR);
      if (lSDR) SDR.release(lSDR);
    }

    // 3. Assemble clean-up memory candidate pool
    const candidates = new Set();
    if (Array.isArray(candidatePool)) {
      for (const c of candidatePool) {
        if (c && typeof c === "string") candidates.add(c.trim());
      }
    }

    // Inject active clean nominal graph nodes from agent (reject structural/VFS IDs and flags & 64)
    const isValidQACandidate = (lbl) => {
      if (!lbl || typeof lbl !== "string") return false;
      const tr = lbl.trim();
      if (tr.length < 3 || tr.length > 64) return false;
      if (/_/.test(tr) || /\d$/.test(tr)) return false;
      if (/^(?:file:|tool:|affordance:|macro_|syn_|bit_|oct_|sentence:|flywheel_|meta_domain|invariant_|octet_forest|concept\s*\(|hash_)/i.test(tr)) {
        return false;
      }
      if (/^(?:fulfill|fulfills|fulfilled|fulfil|assess|assesses|assessed|nuclear|internal|external|reciprocal|socrates|plato|aristotle|sheldon|allah)$/i.test(tr)) {
        return false;
      }
      return true;
    };
    let graphCandidateCount = 0;
    if (this.agent?.graph && typeof this.agent.graph.search === "function") {
      // Query the graph with the reconstructed role vector. The former path
      // admitted the first 64 nodes by insertion order, which was not a nearest
      // neighbor search and could starve relevant concepts outside that prefix.
      const graphMatches = this.agent.graph.search(rawUnbound, 64);
      if (Array.isArray(graphMatches)) {
        for (const node of graphMatches) {
          if (!node || ((node.flags || 0) & 64) !== 0 || !isValidQACandidate(node.lbl)) continue;
          candidates.add(node.lbl.trim());
          graphCandidateCount++;
        }
      }
    }

    // Add baseline epistemic concepts
    const BASELINE_CONCEPTS = [
      "heat dissipation", "solar radiation", "oceanic currents",
      "suffering", "sentient networks", "neural plasticity",
      "synaptic connections", "uncertainty", "thermodynamics",
      "entropy", "gravity", "friction", "momentum", "kinetic energy",
      "compassion", "consciousness", "resonance", "coherence"
    ];
    for (const b of BASELINE_CONCEPTS) {
      candidates.add(b);
    }

    // Independently measure tensor role round-trip fidelity before associative
    // candidate search. This only tests whether the encoder and inverse rotations
    // agree on the same input role; it is not evidence that the role is true.
    const targetRoleKey = String(query.targetRole || "OBJECT").toLowerCase();
    const targetRoleText = String(sourceRoles[targetRoleKey] || "").trim();
    let roleReconstructionSimilarity = null;
    if (targetRoleText) {
      const targetRoleSDR = SDR.simHash(targetRoleText);
      try {
        roleReconstructionSimilarity = Number(
          targetRoleSDR.hybridSimilarity(rawUnbound).toFixed(4),
        );
      } finally {
        SDR.release(targetRoleSDR);
      }
    }

    // 4. Associative Clean-Up Memory Matching (Maximum Overlap Search)
    let bestConcept = "unknown";
    let bestSim = -1.0;

    for (const cand of candidates) {
      const candSDR = SDR.simHash(cand);
      const sim = candSDR.hybridSimilarity(rawUnbound);
      SDR.release(candSDR);

      if (sim > bestSim) {
        bestSim = sim;
        bestConcept = cand;
      }
    }

    const entropy = SemanticTensorPathEngine.computeSDREntropy(rawUnbound);
    const latencyMs = performance.now() - t0;

    // 5. Synthesize Natural Language Answer
    let answerSentence = "";
    if (query.targetRole === "OBJECT") {
      answerSentence = `${query.anchors.subject || "It"} ${query.anchors.verb || "acts on"} ${bestConcept}.`;
    } else if (query.targetRole === "SUBJECT") {
      answerSentence = `${bestConcept} ${query.anchors.verb || "acts on"} ${query.anchors.object || "the target"}.`;
    } else if (query.targetRole === "LOCATOR") {
      answerSentence = `${query.anchors.subject || "It"} ${query.anchors.verb || "operates"} ${query.anchors.object || ""} in ${bestConcept}.`;
    } else {
      answerSentence = `The resolved concept is ${bestConcept}.`;
    }

    const record = {
      question,
      targetRole: query.targetRole,
      bestMatchConcept: bestConcept,
      similarity: Number(bestSim.toFixed(4)),
      answerSentence,
      latencyMs: Number(latencyMs.toFixed(3)),
      entropy: Number(entropy.toFixed(4)),
      roleReconstructionSimilarity,
      graphCandidateCount,
      retrievalCandidateCount: candidates.size,
      timestamp: Date.now()
    };

    this.qaHistory.push(record);
    if (this.qaHistory.length > this.maxHistory) {
      this.qaHistory.shift();
    }

    bus.emit("COMPOSITIONAL_QA_ANSWERED", record);

    // Clean up allocated SDRs
    if (ownTensor && factTensor) {
      SDR.release(factTensor);
    }
    SDR.release(rawUnbound);

    return record;
  }

  /**
   * Performs a bounded internal reconstruction assessment of an assertion.
   *
   * This method deliberately does NOT verify external truth. It only compares a
   * tensor-unbound answer with internally retrieved memory candidates.
   * It rejects parses without explicit S/V/O token roles or supported finite verbs.
   * Optional modifier/locator fillers are cancelled by exact role-aware unbinding.
   *
   * @param {string} sentence
   * @returns {object|null}
   */
  autonomousVerifyAssertion(sentence) {
    if (!sentence || typeof sentence !== "string") {
      return null;
    }

    const primaryClause = sentence
      // Strip only known presentation labels; the hypothesis clause itself is
      // preserved verbatim for parsing and tensor reconstruction.
      .replace(/^\s*(?:(?:internally supported hypothesis|conceptual analogy)\s*:\s*|candidate dialectic synthesis\s*\(\s*not factually resolved\s*\)\s*:\s*)+/i, "")
      .replace(/\s*\(Cloud Coherence:[^)]*\)/gi, "")
      .replace(/\s*Decision reached via\s+[^.?!]+\.?/gi, "")
      .trim()
      .replace(/[.!?]+$/, "");

    const parsed = this.classifier.classifySentence(primaryClause || sentence);
    const roles = new Set(
      (Array.isArray(parsed?.tokens) ? parsed.tokens : [])
        .map((token) => String(token?.role || "").toUpperCase()),
    );

    let ineligibleReason = "";
    if (!parsed || typeof parsed !== "object") {
      ineligibleReason = "NO_PARSE";
    } else if (
      !String(parsed.subject || "").trim() ||
      !String(parsed.verb || "").trim() ||
      !String(parsed.object || "").trim()
    ) {
      ineligibleReason = "MISSING_SVO_SLOT";
    } else if (!roles.has("SUBJECT") || !roles.has("VERB") || !roles.has("OBJECT")) {
      ineligibleReason = "NO_EXPLICIT_SVO_TOKEN_ROLES";
    } else if (/(?:ed|ing)$/i.test(String(parsed.verb).trim())) {
      // The heuristic parser may label participles/gerunds as finite verbs.
      ineligibleReason = "AMBIGUOUS_NONFINITE_VERB";
    } else if (/^(?:is|are|was|were|be)$/i.test(String(parsed.verb).trim())) {
      ineligibleReason = "COPULAR_QUESTION_FORM_NOT_SUPPORTED";
    }

    const emitAssessment = (assessment) => {
      bus.emit("AUTONOMOUS_QA_ASSESSED", assessment);
      return assessment;
    };

    if (ineligibleReason) {
      return emitAssessment({
        assertion: sentence,
        question: "",
        expectedAnswer: parsed?.object || "",
        retrievedAnswer: "",
        parseEligible: false,
        internallyConsistent: false,
        independentEvidence: false,
        verificationStatus: "INELIGIBLE_PARSE",
        verified: false,
        reason: ineligibleReason,
        similarity: null,
        latencyMs: 0,
      });
    }

    // Convert a third-person finite verb to its base form for "does" questions.
    const lemmatizeVerb = (rawV) => {
      const v = String(rawV || "").trim().toLowerCase();
      const irregular = {
        has: "have",
        does: "do",
        goes: "go",
        focuses: "focus",
        gases: "gas",
      };
      if (irregular[v]) return irregular[v];
      if (v.endsWith("ies") && v.length > 4) return v.slice(0, -3) + "y";
      if (/(?:sses|[sc]hes|xes|zes|oes)$/.test(v)) return v.slice(0, -2);
      if (
        v.endsWith("s") &&
        !v.endsWith("ss") &&
        !v.endsWith("us") &&
        !v.endsWith("is") &&
        v.length > 2
      ) {
        return v.slice(0, -1);
      }
      return v;
    };

    const baseVerb = lemmatizeVerb(parsed.verb);
    if (!baseVerb || /\s/.test(baseVerb)) {
      return emitAssessment({
        assertion: sentence,
        question: "",
        expectedAnswer: parsed.object,
        retrievedAnswer: "",
        parseEligible: false,
        internallyConsistent: false,
        independentEvidence: false,
        verificationStatus: "INELIGIBLE_PARSE",
        verified: false,
        reason: "UNSUPPORTED_VERB_FORM",
        similarity: null,
        latencyMs: 0,
      });
    }

    // Deterministic object-role probing uses exact optional-role cancellation
    // when the assertion includes a modifier or locator.
    const question = "What does " + parsed.subject + " " + baseVerb + "?";
    const expected = String(parsed.object).trim();

    // Do not seed cleanup memory with the answer being tested. The graph and
    // baseline concepts remain internal retrieval sources, not independent evidence.
    const res = this.answerQuestion(question, primaryClause, null, parsed);
    const normalize = (value) => String(value || "")
      .toLowerCase()
      .replace(/\s+/g, " ")
      .trim();
    const retrievalMatchesExpected = normalize(res.bestMatchConcept) === normalize(expected);

    // This subsystem has no external evidence input. Therefore no result from it
    // may set verified=true, regardless of exact retrieval or similarity score.
    const internallyConsistent =
      retrievalMatchesExpected &&
      Number.isFinite(res.similarity) &&
      res.similarity >= 0.70;
    if (internallyConsistent) {
      this.successfulInternalConsistencyChecks++;
    }

    return emitAssessment({
      assertion: sentence,
      question,
      expectedAnswer: expected,
      retrievedAnswer: res.bestMatchConcept,
      parseEligible: true,
      retrievalMatchesExpected,
      internallyConsistent,
      independentEvidence: false,
      verificationStatus: "INTERNAL_CONSISTENCY_ONLY",
      verified: false,
      reason: "Internal tensor reconstruction is not independent evidence of external truth.",
      similarity: res.similarity,
      roleReconstructionSimilarity: res.roleReconstructionSimilarity,
      graphCandidateCount: res.graphCandidateCount,
      retrievalCandidateCount: res.retrievalCandidateCount,
      latencyMs: res.latencyMs,
    });
  }

}

export const compositionalQAEngine = new CompositionalQAEngine();
