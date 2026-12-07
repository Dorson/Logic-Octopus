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
 * 4. Autonomous Thought Verification:
 *    Self-queries synthesized propositions during focused thought loops to verify epistemic integrity.
 */
export class CompositionalQAEngine {
  constructor(agent = null, tensorEngine = null, classifier = null) {
    this.agent = agent;
    this.tensorEngine = tensorEngine || semanticTensorPathEngine;
    this.classifier = classifier || bitwiseGrammarClassifier || new BitwiseGrammarClassifier();
    this.qaHistory = [];
    this.maxHistory = 64;
    this.totalQueriesExecuted = 0;
    this.successfulVerifications = 0;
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
   * Autonomous self-verification:
   * Generates a probing Wh-question from an asserted sentence, tests exact unbinding against its tensor,
   * and confirms epistemic validity.
   * @param {string} sentence
   * @returns {{ question: string, expectedAnswer: string, retrievedAnswer: string, verified: boolean, similarity: number, latencyMs: number }}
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
    if (!parsed.subject || !parsed.verb || !parsed.object) {
      return null;
    }

    // Formulate a probing Wh-question for the object or locator using base-lemma verb after "does"
    const lemmatizeVerb = (rawV) => {
      const v = String(rawV || "").trim().toLowerCase();
      if (!v) return "act";
      const irr = { is: "be", are: "be", has: "have", does: "do", goes: "go", focuses: "focus", gases: "gas" };
      if (irr[v]) return irr[v];
      if (v.endsWith("ies") && v.length > 4) return v.slice(0, -3) + "y";
      if (/(?:sses|[sc]hes|xes|zes|oes)$/.test(v)) return v.slice(0, -2);
      if (v.endsWith("s") && !v.endsWith("ss") && !v.endsWith("us") && !v.endsWith("is") && v.length > 2) return v.slice(0, -1);
      return v;
    };
    const baseVerb = lemmatizeVerb(parsed.verb);
    let question = "";
    let expected = "";
    if (parsed.locator && Math.random() < 0.35) {
      question = `Where does ${parsed.subject} ${baseVerb} ${parsed.object}?`;
      expected = parsed.locator;
    } else {
      // Standard object query
      question = `What does ${parsed.subject} ${baseVerb}?`;
      expected = parsed.object;
    }

    const res = this.answerQuestion(question, sentence, [expected, parsed.subject, parsed.object, parsed.locator].filter(Boolean));
    const verified = res.bestMatchConcept.toLowerCase() === expected.toLowerCase() || res.similarity >= 0.70;

    if (verified) {
      this.successfulVerifications++;
    }

    const result = {
      assertion: sentence,
      question,
      expectedAnswer: expected,
      retrievedAnswer: res.bestMatchConcept,
      verified,
      similarity: res.similarity,
      latencyMs: res.latencyMs
    };

    bus.emit("AUTONOMOUS_QA_VERIFIED", result);
    return result;
  }
}

export const compositionalQAEngine = new CompositionalQAEngine();
