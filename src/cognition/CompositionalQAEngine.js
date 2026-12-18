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
  answerQuestion(question, tensorOrFact, candidatePool = null) {
    const t0 = performance.now();
    this.totalQueriesExecuted++;

    // 1. Resolve knowledge tensor and cleanup candidates
    let factTensor = null;
    let ownTensor = false;

    if (typeof tensorOrFact === "string") {
      const encoded = this.tensorEngine.encodeSentenceToTensor(tensorOrFact);
      factTensor = encoded.tensor;
      ownTensor = true;
    } else if (tensorOrFact && tensorOrFact instanceof SDR) {
      factTensor = tensorOrFact;
    } else {
      factTensor = SDR.acquire();
      ownTensor = true;
    }

    const query = this.decomposeQuestion(question);
    let rawUnbound = null;

    // 2. Perform exact bitwise unbinding based on target role
    if (query.targetRole === "OBJECT") {
      const sSDR = SDR.simHash(query.anchors.subject || "");
      const vSDR = SDR.simHash(query.anchors.verb || "");
      rawUnbound = SemanticTensorPathEngine.unbindObject(factTensor, sSDR, vSDR);
      SDR.release(sSDR);
      SDR.release(vSDR);
    } else if (query.targetRole === "SUBJECT") {
      const vSDR = SDR.simHash(query.anchors.verb || "");
      const oSDR = SDR.simHash(query.anchors.object || "");
      rawUnbound = SemanticTensorPathEngine.unbindSubject(factTensor, vSDR, oSDR);
      SDR.release(vSDR);
      SDR.release(oSDR);
    } else if (query.targetRole === "LOCATOR") {
      const sSDR = SDR.simHash(query.anchors.subject || "");
      const vSDR = SDR.simHash(query.anchors.verb || "");
      const oSDR = SDR.simHash(query.anchors.object || "");
      rawUnbound = SemanticTensorPathEngine.unbindLocator(factTensor, sSDR, vSDR, oSDR);
      SDR.release(sSDR);
      SDR.release(vSDR);
      SDR.release(oSDR);
    } else {
      // Fallback unbind object
      const sSDR = SDR.simHash(query.anchors.subject || "");
      const vSDR = SDR.simHash(query.anchors.verb || "");
      rawUnbound = SemanticTensorPathEngine.unbindObject(factTensor, sSDR, vSDR);
      SDR.release(sSDR);
      SDR.release(vSDR);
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
    if (this.agent?.graph?.nodes) {
      let count = 0;
      for (const node of this.agent.graph.nodes.values()) {
        if (node && ((node.flags || 0) & 64) === 0 && isValidQACandidate(node.lbl)) {
          candidates.add(node.lbl.trim());
          count++;
          if (count > 64) break;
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
   * It rejects parses without explicit S/V/O token roles or with modifier/locator
   * roles that the current triple unbinders cannot invert exactly.
   *
   * @param {string} sentence
   * @returns {object|null}
   */
  autonomousVerifyAssertion(sentence) {
    if (!sentence || typeof sentence !== "string") {
      return null;
    }

    const primaryClause = sentence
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
    } else if (
      String(parsed.modifier || "").trim() ||
      String(parsed.locator || "").trim()
    ) {
      // The current tensor unbind methods do not cancel optional modifier/locator
      // components. Do not query a representation known to be contaminated.
      ineligibleReason = "OPTIONAL_ROLE_UNBINDING_NOT_SUPPORTED";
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

    // Deterministic object-role probing only. Locator probing remains disabled
    // until the locator unbinder is corrected for optional modifier roles.
    const question = "What does " + parsed.subject + " " + baseVerb + "?";
    const expected = String(parsed.object).trim();

    const normalize = (value) => String(value || "")
      .toLowerCase()
      .replace(/\s+/g, " ")
      .trim();

    // Prefer a pre-existing, typed subject-predicate memory when one is available.
    // Sentence crystallization does not create these SVO edges, so this lookup
    // reads prior structured memory rather than the sentence currently assessed.
    // A structured conflict or denial must stop here; tensor cleanup must not
    // silently select one side or turn a denial into positive support.
    const knowledge = this.agent?.knowledge;
    if (typeof knowledge?.answerQuestionFromMemory === "function") {
      const memoryStartedAt = performance.now();
      let memoryResult = null;
      try {
        memoryResult = knowledge.answerQuestionFromMemory(question);
      } catch (error) {
        this.totalQueriesExecuted++;
        return emitAssessment({
          assertion: sentence,
          normalizedAssertion: primaryClause,
          reconstructionScope: normalized.reconstructionScope,
          removedPresentationLabels: normalized.removedPresentationLabels,
          removedLeadingClauses: normalized.removedLeadingClauses,
          removedModifiers: normalized.removedModifiers,
          removedLocator: normalized.removedLocator,
          question,
          expectedAnswer: expected,
          retrievedAnswer: "",
          parseEligible: true,
          retrievalMatchesExpected: false,
          internallyConsistent: false,
          independentEvidence: false,
          verificationStatus: "INTERNAL_MEMORY_LOOKUP_FAILED",
          verified: false,
          reason: `Prior structured-memory lookup failed; tensor fallback was withheld to avoid masking an incomplete memory result: ${error?.message || error}`,
          similarity: null,
          latencyMs: Number((performance.now() - memoryStartedAt).toFixed(3)),
          retrievalSource: "structured-memory",
        });
      }

      if (memoryResult) {
        this.totalQueriesExecuted++;
        const latencyMs = Number((performance.now() - memoryStartedAt).toFixed(3));
        const source = String(memoryResult.source || "unknown");
        const memorySubjectMatches = normalize(memoryResult.subject) === normalize(parsed.subject);
        const memoryVerbMatches = [
          normalize(parsed.verb),
          normalize(baseVerb),
        ].includes(normalize(memoryResult.verb));

        const emitStructuredResult = ({
          status,
          retrievedAnswer = "",
          retrievalMatchesExpected = false,
          internallyConsistent = false,
          reason,
        }) => {
          if (internallyConsistent) this.successfulInternalConsistencyChecks++;
          return emitAssessment({
            assertion: sentence,
            normalizedAssertion: primaryClause,
            reconstructionScope: normalized.reconstructionScope,
            removedPresentationLabels: normalized.removedPresentationLabels,
            removedLeadingClauses: normalized.removedLeadingClauses,
            removedModifiers: normalized.removedModifiers,
            removedLocator: normalized.removedLocator,
            question,
            expectedAnswer: expected,
            retrievedAnswer,
            parseEligible: true,
            retrievalMatchesExpected,
            internallyConsistent,
            independentEvidence: false,
            verificationStatus: status,
            verified: false,
            reason,
            similarity: null,
            latencyMs,
            retrievalSource: "structured-memory",
            structuredMemorySource: source,
          });
        };

        if (memoryResult.conflict === true || source.includes("conflict") || memoryResult.reconciled === true) {
          return emitStructuredResult({
            status: "INTERNAL_MEMORY_CONFLICT",
            reason: "Prior structured memory contains multiple or context-scoped claims; tensor fallback was withheld rather than selecting one claim. This is internal memory, not independent evidence.",
          });
        }

        if (memoryResult.polarity === "negative" || source === "structured-memory-negative") {
          return emitStructuredResult({
            status: "INTERNAL_MEMORY_DENIAL",
            retrievedAnswer: normalize(memoryResult.object),
            reason: "Prior structured memory contains a denial for this predicate; it is not positive support for the assertion. Tensor fallback was withheld. This is internal memory, not independent evidence.",
          });
        }

        if (source === "structured-memory" && memoryResult.polarity === "positive") {
          const retrievedAnswer = normalize(memoryResult.object);
          const retrievalMatchesExpected =
            memorySubjectMatches &&
            memoryVerbMatches &&
            retrievedAnswer === normalize(expected);
          return emitStructuredResult({
            status: retrievalMatchesExpected ? "INTERNAL_CONSISTENCY_ONLY" : "INTERNAL_MEMORY_MISMATCH",
            retrievedAnswer,
            retrievalMatchesExpected,
            internallyConsistent: retrievalMatchesExpected,
            reason: retrievalMatchesExpected
              ? "A unique prior structured-memory assertion matches this core SVO claim. This is internal consistency only, not independent evidence of external truth."
              : "Prior structured memory contains a different object or role binding for this predicate. Tensor fallback was withheld rather than guessing another answer.",
          });
        }

        // Do not ignore a non-null but unfamiliar memory result and fall back to
        // tensor similarity: it may represent a scoped, partial, or future conflict.
        return emitStructuredResult({
          status: "INTERNAL_MEMORY_UNRESOLVED",
          reason: `Prior structured memory returned an unsupported result type (${source}); tensor fallback was withheld. This is not external verification.`,
        });
      }
    }

    // No prior structured memory exists for this subject-predicate query.
    // Preserve the established tensor route as a fallback, without promoting it
    // to independent evidence.
    const res = this.answerQuestion(question, primaryClause);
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
      normalizedAssertion: primaryClause,
      reconstructionScope: normalized.reconstructionScope,
      removedPresentationLabels: normalized.removedPresentationLabels,
      removedLeadingClauses: normalized.removedLeadingClauses,
      removedModifiers: normalized.removedModifiers,
      removedLocator: normalized.removedLocator,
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
      latencyMs: res.latencyMs,
      retrievalSource: "tensor",
    });
  }

}

export const compositionalQAEngine = new CompositionalQAEngine();
