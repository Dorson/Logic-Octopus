import { BitwiseSemanticCloud } from "../intel/BitwiseSemanticCloud.js";
import { SDR } from "../core/structs.js";
import { bus } from "../bus.js";
import { Sys, Bitwise } from "../utils.js";
import { BitIntel } from "../BitIntel.js";
import { MathEngine } from "../engine/MathEngine.js";
import { NaturalLanguageSynthesizer } from "./NaturalLanguageSynthesizer.js";
import { bitwiseGrammarClassifier } from "./BitwiseGrammarClassifier.js";

/**
 * Aho-Corasick Multi-Pattern Automaton for O(N + M + Z) Dictionary Matching.
 * Constructs a trie with BFS failure transitions and output merges.
 */
export class AhoCorasickMatcher {
  constructor(dictionary = []) {
    this.root = { children: new Map(), fail: null, outputs: [] };
    this.build(dictionary);
  }

  build(dictionary) {
    this.root = { children: new Map(), fail: null, outputs: [] };
    if (!Array.isArray(dictionary) || dictionary.length === 0) return;

    // 1. Build Trie
    for (const item of dictionary) {
      const pattern = (typeof item === "string" ? item : item?.pattern || "").toLowerCase();
      if (!pattern) continue;
      let curr = this.root;
      for (let i = 0; i < pattern.length; i++) {
        const char = pattern[i];
        if (!curr.children.has(char)) {
          curr.children.set(char, { children: new Map(), fail: null, outputs: [] });
        }
        curr = curr.children.get(char);
      }
      curr.outputs.push(typeof item === "string" ? { pattern, meta: null } : item);
    }

    // 2. Build Failure Links (BFS)
    const queue = [];
    for (const [char, child] of this.root.children.entries()) {
      child.fail = this.root;
      queue.push(child);
    }

    let head = 0;
    while (head < queue.length) {
      const currNode = queue[head++];
      for (const [char, childNode] of currNode.children.entries()) {
        queue.push(childNode);
        let failState = currNode.fail;
        while (failState && !failState.children.has(char)) {
          failState = failState.fail;
        }
        childNode.fail = (failState && failState.children.has(char)) ? failState.children.get(char) : this.root;
        if (childNode.fail && childNode.fail.outputs.length > 0) {
          childNode.outputs.push(...childNode.fail.outputs);
        }
      }
    }
  }

  search(text) {
    if (!text || typeof text !== "string" || !this.root) return [];
    const clean = text.toLowerCase();
    const matches = [];
    let curr = this.root;

    for (let i = 0; i < clean.length; i++) {
      const char = clean[i];
      while (curr && curr !== this.root && !curr.children.has(char)) {
        curr = curr.fail;
      }
      if (curr && curr.children.has(char)) {
        curr = curr.children.get(char);
      } else {
        curr = this.root;
      }
      if (curr && curr.outputs.length > 0) {
        for (const item of curr.outputs) {
          const pat = typeof item === "string" ? item : item.pattern;
          matches.push({ ...item, pattern: pat, index: i - pat.length + 1 });
        }
      }
    }
    return matches;
  }
}

/**
 * DialogueManager
 * Implements:
 * 1. Bayesian Dialogue State Tracking (DST):
 *    Recursively tracks slot belief distributions P(slot = value | evidence) with Bayesian updates
 *    and Shannon entropy measurement to quantify slot uncertainty/ambiguity.
 * 2. Frame-Semantic Slot Extractor & Anaphora Resolver:
 *    Combines dependency-parse frame semantics, path lexers, and anaphora resolution
 *    (resolving "it", "that file", "the topic" to most probable historical entities).
 * 3. Multi-Turn Exponentially Decayed Intent Superposition:
 *    Superposes historical intent vectors with exponential temporal decay and k-winners sparsification.
 * 4. Hyperdimensional Poincaré Speech-Act Centroid Classification:
 *    Categorizes dialogue speech acts in hyperbolic geometric space.
 */
export class DialogueManager {
  constructor(agent) {
    this.agent = agent;
    this.history = []; // Array of { role: 'USER'|'AGENT', text: string, timestamp: number, intentSDR: SDR, speechAct: string }
    this.currentIntent = null; // SDR representing current overarching intent
    this.maxHistory = 20;

    // Bayesian Dialogue State Tracking (DST)
    // Maps slotKey -> Map(value -> { confidence: number, count: number, lastSeen: number })
    this.slotBeliefs = new Map();
    this.slots = new Map(); // Active MAP (Maximum A Posteriori) slot assignments

    this.slotRegistry = {
      query: [/\bsearch for\s+(.+)/i, /\bfind\s+(.+)/i, /\blook up\s+(.+)/i, /\bquery\s+(.+)/i],
      filename: [
        /\bsave to\s+(.+)/i,
        /\bwrite to\s+(.+)/i,
        /\bcreate file\s+(.+)/i,
        /\binto\s+(.+)/i,
      ],
      topic: [/\babout\s+(.+)/i, /\bon the topic of\s+(.+)/i, /\bregarding\s+(.+)/i, /\bexplain\s+(.+)/i, /\bwhat is\s+(.+)/i, /\btell me about\s+(.+)/i],
      target: [/\bat\s+(.+)/i, /\bto\s+(.+)/i, /\bfor\s+(.+)/i],
      concept: [/\bdefine\s+(.+)/i, /\bconcept of\s+(.+)/i, /\bmeaning of\s+(.+)/i],
      action: [/\bhow to\s+(.+)/i, /\bcan you\s+(.+)/i, /\bplease\s+(.+)/i],
      conceptA: [/\bcompare\s+([a-zA-Z0-9_-]+)\s+(?:and|with|to)\s+([a-zA-Z0-9_-]+)/i, /\bdifference between\s+([a-zA-Z0-9_-]+)\s+and\s+([a-zA-Z0-9_-]+)/i],
      mathExpression: [
        /calculate\s+([0-9\s\+\-\*\/\^\%\(\)\.a-z]+)/i,
        /compute\s+([0-9\s\+\-\*\/\^\%\(\)\.a-z]+)/i,
        /evaluate\s+([0-9\s\+\-\*\/\^\%\(\)\.a-z]+)/i,
        /math\s+([0-9\s\+\-\*\/\^\%\(\)\.a-z]+)/i,
        /what is\s+([0-9\s\+\-\*\/\^\%\(\)\.]*(?:[0-9]+|\b(?:plus|minus|times|divided by|sqrt)\b)[0-9\s\+\-\*\/\^\%\(\)\.]*)/i,
        /how much is\s+([0-9\s\+\-\*\/\^\%\(\)\.]*(?:[0-9]+|\b(?:plus|minus|times|divided by|sqrt)\b)[0-9\s\+\-\*\/\^\%\(\)\.]*)/i,
      ],
      equation: [
        /solve (.*)/i,
        /find solutions? for (.*)/i,
        /roots? of (.*)/i,
      ],
      analogyQuery: [
        /([a-zA-Z0-9_\-\s]+)\s+is to\s+([a-zA-Z0-9_\-\s]+)\s+as\s+([a-zA-Z0-9_\-\s]+)\s+is to\s*(?:what|\?|something)?/i,
        /(?:solve\s+(?:the\s+)?analogy:?\s*)?([a-zA-Z0-9_\-\s]+)\s*:\s*([a-zA-Z0-9_\-\s]+)\s*::\s*([a-zA-Z0-9_\-\s]+)\s*:\s*(?:\?|what|[a-zA-Z0-9_\-\s]+)/i,
        /(?:what is an? )?analogy for (.*)/i,
        /analogous to (.*)/i,
      ],
      blendQuery: [
        /(?:conceptual\s+)?blend\s+(?:of\s+)?([a-zA-Z0-9_\-\s]+)\s+(?:and|with)\s+([a-zA-Z0-9_\-\s]+)/i,
        /blend concepts?\s+([a-zA-Z0-9_\-\s]+)\s+and\s+([a-zA-Z0-9_\-\s]+)/i,
      ],
    };

    // Precomputed Hyperdimensional Speech-Act Centroids
    this.speechActCentroids = {
      GREETING: SDR.simHash("hi hello hey greetings good morning good afternoon good evening welcome salutations"),
      QUESTION_VERIFICATION: SDR.simHash("is are can do does will would should has have verify correct check true false valid"),
      QUESTION_EXPLANATION: SDR.simHash("what why how explain describe tell me details reason underlying mechanism meaning"),
      COMPARE: SDR.simHash("compare contrast difference between versus distinction similarity"),
      ANALOGY: SDR.simHash("analogy proportional analogy is to as solve analogy structure mapping metaphor simile correspondence"),
      CONCEPT_BLEND: SDR.simHash("conceptual blend blending blend concepts fauconnier turner emergence composite hybrid integration"),
      PHILOSOPHICAL: SDR.simHash("consciousness free will sentience qualia meaning existence ethics moral mind soul purpose"),
      INTROSPECTION: SDR.simHash("introspect telemetry memory health load fitness thoughts metacognition internal status"),
      CALCULATION: SDR.simHash("calculate compute solve evaluate math arithmetic equation formula plus minus times divided sqrt sum algebra"),
      DIRECTIVE: SDR.simHash("please make add create run build execute delete update set start stop load implement fix"),
      CLARIFICATION: SDR.simHash("i mean rather to clarify specifically in other words refine rectify correction"),
      ASSERTION: SDR.simHash("it is statement fact observation property theorem definition axiom note")
    };

    // Precompiled Aho-Corasick Multi-Pattern Matchers for fast O(N) token/phrase scanning
    this.speechActMatcher = new AhoCorasickMatcher([
      { pattern: "hello", act: "GREETING" },
      { pattern: "hi", act: "GREETING" },
      { pattern: "hey", act: "GREETING" },
      { pattern: "greetings", act: "GREETING" },
      { pattern: "good morning", act: "GREETING" },
      { pattern: "good afternoon", act: "GREETING" },
      { pattern: "good evening", act: "GREETING" },
      { pattern: "who are you", act: "IDENTITY" },
      { pattern: "what are you", act: "IDENTITY" },
      { pattern: "what is your name", act: "IDENTITY" },
      { pattern: "your identity", act: "IDENTITY" },
      { pattern: "what is your purpose", act: "PURPOSE" },
      { pattern: "what is your mission", act: "PURPOSE" },
      { pattern: "what is your primary objective", act: "PURPOSE" },
      { pattern: "primary objective", act: "PURPOSE" },
      { pattern: "your primary objective", act: "PURPOSE" },
      { pattern: "what are your goals", act: "PURPOSE" },
      { pattern: "your goals", act: "PURPOSE" },
      { pattern: "what can you do", act: "CAPABILITY" },
      { pattern: "your capabilities", act: "CAPABILITY" },
      { pattern: "how are you", act: "STATUS" },
      { pattern: "system status", act: "STATUS" },
      { pattern: "telemetry", act: "STATUS" },
      { pattern: "introspection", act: "STATUS" },
      { pattern: "compare", act: "COMPARE" },
      { pattern: "difference between", act: "COMPARE" },
      { pattern: "solve analogy", act: "ANALOGY" },
      { pattern: "is to", act: "ANALOGY" },
      { pattern: "conceptual blend", act: "CONCEPT_BLEND" },
      { pattern: "blend concepts", act: "CONCEPT_BLEND" },
      { pattern: "consciousness", act: "PHILOSOPHICAL" },
      { pattern: "free will", act: "PHILOSOPHICAL" },
      { pattern: "qualia", act: "PHILOSOPHICAL" },
      { pattern: "thank you", act: "GRATITUDE" },
      { pattern: "thanks", act: "GRATITUDE" },
      { pattern: "i mean", act: "CLARIFICATION" },
      { pattern: "in other words", act: "CLARIFICATION" },
      { pattern: "to clarify", act: "CLARIFICATION" },
      { pattern: "calculate", act: "CALCULATION" },
      { pattern: "compute", act: "CALCULATION" },
      { pattern: "solve", act: "CALCULATION" },
    ]);

    this.slotTriggerMatcher = new AhoCorasickMatcher([
      { pattern: "search for", slot: "query" },
      { pattern: "find", slot: "query" },
      { pattern: "look up", slot: "query" },
      { pattern: "query", slot: "query" },
      { pattern: "save to", slot: "filename" },
      { pattern: "write to", slot: "filename" },
      { pattern: "create file", slot: "filename" },
      { pattern: "into", slot: "filename" },
      { pattern: "about", slot: "topic" },
      { pattern: "on the topic of", slot: "topic" },
      { pattern: "regarding", slot: "topic" },
      { pattern: "explain", slot: "topic" },
      { pattern: "tell me about", slot: "topic" },
      { pattern: "define", slot: "concept" },
      { pattern: "concept of", slot: "concept" },
      { pattern: "meaning of", slot: "concept" },
      { pattern: "how to", slot: "action" },
      { pattern: "can you", slot: "action" },
      { pattern: "please", slot: "action" },
    ]);
  }

  addTurn(role, text) {
    return this.recordTurn(role, text);
  }

  updateSlots(text) {
    return this.extractSlots(text);
  }

  /**
   * Frank & Goodman Rational Speech Acts (RSA) Pragmatic Listener & Speaker Inversion:
   * Resolves communicative pragmatic implicatures and unspoken intentional states:
   * 1. Literal Listener: L_0(s | u) proportional to L(u, s) * P(s)
   * 2. Pragmatic Speaker: S_1(u | s) proportional to exp(alpha * (ln L_0(s | u) - Cost(u)))
   * 3. Pragmatic Listener: L_1(s | u) proportional to S_1(u | s) * P(s)
   * 
   * @param {string|SDR} utterance Observed communicative utterance u
   * @param {Array<{ id: string, label: string, sdr?: SDR, prior?: number }>} candidateStates Candidate world states / intentions s
   * @param {Object} [options] Configuration { alpha?: number, candidateUtterances?: string[] }
   * @returns {{ pragmaticPosterior: Map<string, number>, literalPosterior: Map<string, number>, bestState: Object, pragmaticImplicatureScore: number, explanation: string }}
   */
  evaluateRationalSpeechAct(utterance, candidateStates = [], options = {}) {
    if (!candidateStates || candidateStates.length === 0) {
      return {
        pragmaticPosterior: new Map(),
        literalPosterior: new Map(),
        bestState: null,
        pragmaticImplicatureScore: 0,
        explanation: "No candidate states provided for RSA pragmatic inference."
      };
    }

    const alpha = options.alpha !== undefined ? options.alpha : 2.5; // Rationality optimality parameter
    const uSDR = typeof utterance === "string" ? SDR.simHash(utterance) : utterance;
    const uText = typeof utterance === "string" ? utterance : "utterance";
    const releaseUSDR = typeof utterance === "string";

    // 1. Literal Listener L_0(s | u)
    const literalScores = new Map();
    let literalSum = 0;

    for (const state of candidateStates) {
      const stateSDR = state.sdr || SDR.simHash(state.label || state.id);
      const releaseStateSDR = !state.sdr;

      // Semantic truth / compatibility: hybrid cosine and Poincaré distance
      const cosSim = uSDR.cosine(stateSDR);
      const pDist = Bitwise.poincareDistance(uSDR.b, stateSDR.b);
      const pSim = 1.0 / (1.0 + pDist);
      const semanticMeaning = Math.max(0.01, 0.5 * cosSim + 0.5 * pSim);

      const prior = state.prior !== undefined ? Math.max(0.01, state.prior) : 1.0 / candidateStates.length;
      const unnormL0 = semanticMeaning * prior;
      literalScores.set(state.id, unnormL0);
      literalSum += unnormL0;

      if (releaseStateSDR) SDR.release(stateSDR);
    }

    // Normalize L_0 distribution
    const literalPosterior = new Map();
    for (const [id, score] of literalScores.entries()) {
      literalPosterior.set(id, score / Math.max(1e-6, literalSum));
    }

    // 2. Pragmatic Speaker S_1(u | s) across candidate utterances
    const candidateUtterances = options.candidateUtterances || [uText, "general statement", "direct question", "specific request"];
    const utteranceSDRs = candidateUtterances.map(u => ({ text: u, sdr: SDR.simHash(u), cost: Math.log(u.length + 1) * 0.1 }));

    // Compute S_1(u | s) for our target utterance u across each candidate state s
    const pragmaticScores = new Map();
    let pragmaticSum = 0;

    for (const state of candidateStates) {
      const stateSDR = state.sdr || SDR.simHash(state.label || state.id);
      const releaseStateSDR = !state.sdr;

      // S_1 normalization denominator across all possible utterances for this state
      let speakerNormalizer = 0;
      let targetUtteranceUtility = 0;

      for (const candU of utteranceSDRs) {
        const cosSim = candU.sdr.cosine(stateSDR);
        const pDist = Bitwise.poincareDistance(candU.sdr.b, stateSDR.b);
        const pSim = 1.0 / (1.0 + pDist);
        const meaning = Math.max(0.01, 0.5 * cosSim + 0.5 * pSim);

        const l0Score = meaning;
        const utility = Math.log(Math.max(1e-6, l0Score)) - candU.cost;
        const speakerWeight = Math.exp(alpha * utility);
        speakerNormalizer += speakerWeight;

        if (candU.text === uText) {
          targetUtteranceUtility = speakerWeight;
        }
      }

      const s1Probability = targetUtteranceUtility / Math.max(1e-6, speakerNormalizer);
      const prior = state.prior !== undefined ? Math.max(0.01, state.prior) : 1.0 / candidateStates.length;
      const unnormL1 = s1Probability * prior;

      pragmaticScores.set(state.id, unnormL1);
      pragmaticSum += unnormL1;

      if (releaseStateSDR) SDR.release(stateSDR);
    }

    for (const u of utteranceSDRs) SDR.release(u.sdr);

    // 3. Pragmatic Listener L_1(s | u)
    const pragmaticPosterior = new Map();
    let bestStateId = null;
    let maxPragmaticProb = -1;

    for (const [id, score] of pragmaticScores.entries()) {
      const prob = score / Math.max(1e-6, pragmaticSum);
      pragmaticPosterior.set(id, prob);
      if (prob > maxPragmaticProb) {
        maxPragmaticProb = prob;
        bestStateId = id;
      }
    }

    const bestState = candidateStates.find(s => s.id === bestStateId) || candidateStates[0];
    const literalProbOfBest = literalPosterior.get(bestStateId) || 0;
    const implicatureGain = maxPragmaticProb - literalProbOfBest;

    const explanation = `RSA Pragmatic Inference: Utterance "${uText.length > 30 ? uText.substring(0, 27) + "..." : uText}" resolved to intended state '${bestState.label || bestState.id}' with pragmatic confidence ${(maxPragmaticProb * 100).toFixed(1)}% (Implicature Gain: ${implicatureGain >= 0 ? "+" : ""}${(implicatureGain * 100).toFixed(1)}%).`;

    if (releaseUSDR) SDR.release(uSDR);

    return {
      pragmaticPosterior,
      literalPosterior,
      bestState,
      pragmaticImplicatureScore: maxPragmaticProb,
      implicatureGain,
      explanation
    };
  }

  /**
   * Updates Bayesian slot belief distribution P(slot = value | evidence)
   * @param {string} slot Slot identifier
   * @param {string} value Extracted candidate value
   * @param {number} likelihood Observational likelihood P(e | v)
   */
  updateSlotBelief(slot, value, likelihood = 0.8) {
    if (!slot || !value) return;
    const cleanVal = value.trim();
    if (!cleanVal) return;
    if (slot !== "mathExpression" && !/[a-zA-Z]{2,}/.test(cleanVal)) return;
    if (
      (slot === "topic" || slot === "concept" || slot === "subject") &&
      (/^(?:it|its|they|them|their|theirs|this|that|these|those|the former|the topic|the concept|the file|the subject|entity|context)$/i.test(cleanVal) ||
        /^(?:it|its|they|them|their|theirs|this|that|these|those)\s+/i.test(cleanVal))
    ) {
      return;
    }

    if (!this.slotBeliefs.has(slot)) {
      this.slotBeliefs.set(slot, new Map());
    }

    const valueDist = this.slotBeliefs.get(slot);
    const prior = valueDist.get(cleanVal)?.confidence || 0.1;
    
    // Recursive Bayes Rule: P(v | e) = (P(e|v) * P(v)) / Z
    const unnormalizedPosterior = likelihood * prior;
    valueDist.set(cleanVal, {
      confidence: unnormalizedPosterior,
      count: (valueDist.get(cleanVal)?.count || 0) + 1,
      lastSeen: Date.now(),
    });

    // Normalize belief distribution across all candidate values for this slot
    let sum = 0;
    for (const entry of valueDist.values()) {
      sum += entry.confidence;
    }
    if (sum > 0) {
      let maxProb = 0;
      let mapVal = null;
      for (const [val, entry] of valueDist.entries()) {
        entry.confidence = entry.confidence / sum;
        if (entry.confidence > maxProb) {
          maxProb = entry.confidence;
          mapVal = val;
        }
      }
      // Assign MAP (Maximum A Posteriori) value to active slots
      if (mapVal && maxProb > 0.3) {
        this.slots.set(slot, mapVal);
      }
    }
  }

  /**
   * Authoritatively promotes a confirmed non-pronoun subject as the active referent
   * for cross-turn dialogue anaphora resolution and structured memory routing.
   * @param {string} subject
   * @param {number} [likelihood]
   */
  setActiveSubject(subject, likelihood = 0.96) {
    if (!subject || typeof subject !== "string") return null;
    const raw = subject.trim().replace(/^(?:the|a|an)\s+/i, "").trim();
    const clean = NaturalLanguageSynthesizer.sanitizeConceptLabel(raw);
    if (!clean || !/[a-zA-Z]{2,}/.test(clean)) return null;
    if (
      /^(?:it|its|they|them|their|theirs|this|that|these|those|the former|the topic|the concept|the file|the subject|entity|context)$/i.test(clean) ||
      /^(?:it|its|they|them|their|theirs|this|that|these|those)\s+/i.test(clean)
    ) {
      return null;
    }

    const currentTopic = String(this.slots.get("topic") || "").toLowerCase();
    const currentSubject = String(this.slots.get("subject") || "").toLowerCase();
    if (currentTopic && currentTopic !== clean.toLowerCase()) {
      this.slotBeliefs.delete("topic");
    }
    if (currentSubject && currentSubject !== clean.toLowerCase()) {
      this.slotBeliefs.delete("subject");
    }

    this.updateSlotBelief("subject", clean, likelihood);
    this.updateSlotBelief("topic", clean, likelihood);
    return clean;
  }

  getSlot(slot) {
    return this.slots.get(slot) || null;
  }

  getSlotBelief(slot) {
    const val = this.slots.get(slot);
    if (!val) return null;
    const dist = this.slotBeliefs.get(slot);
    const confidence = dist ? dist.get(val)?.confidence || 0 : 0;
    return { value: val, confidence };
  }

  /**
   * Computes Shannon Entropy H(Slot) = -sum(P(v) * log2(P(v))) over slot belief distribution.
   * High entropy indicates high ambiguity or conflicting information.
   * @param {string} slot 
   * @returns {number} Entropy in bits
   */
  getSlotEntropy(slot) {
    const valueDist = this.slotBeliefs.get(slot);
    if (!valueDist || valueDist.size === 0) return 0;

    let h = 0;
    for (const entry of valueDist.values()) {
      const p = entry.confidence;
      if (p > 1e-6) {
        h -= p * Math.log2(p);
      }
    }
    return h;
  }

  /**
   * Classifies the primary speech act of a natural language utterance.
   * Employs Aho-Corasick multi-pattern scanning, structural syntactic cues, and Poincaré hyperbolic centroid classification.
   * Categories: GREETING, IDENTITY, CAPABILITY, STATUS, GRATITUDE, QUESTION_EXPLANATION, QUESTION_VERIFICATION, DIRECTIVE, CLARIFICATION, ASSERTION
   */
  classifySpeechAct(text) {
    if (!text || typeof text !== "string") return "ASSERTION";
    const clean = text.trim().toLowerCase();

    // Fast O(N) Aho-Corasick Multi-Pattern Dictionary Match (Maximal Match / Longest Prefix Match)
    if (this.speechActMatcher) {
      const acMatches = this.speechActMatcher.search(clean);
      if (acMatches.length > 0) {
        const prefixMatches = acMatches.filter(m => m.index === 0 && m.act);
        if (prefixMatches.length > 0) {
          prefixMatches.sort((a, b) => (b.pattern ? b.pattern.length : 0) - (a.pattern ? a.pattern.length : 0));
          return prefixMatches[0].act;
        }
      }
    }

    // Fast-path structural syntactic cues
    if (/^(hi|hello|hey|greetings|good\s+(morning|afternoon|evening|day)|howdy|salutations)\b/i.test(clean)) {
      return "GREETING";
    }
    if (/^(who are you|what are you|what is your name|who created you|tell me about yourself|your identity)\b/i.test(clean)) {
      return "IDENTITY";
    }
    if (
      /^(?:what\s+(?:is|are)\s+(?:your|the)?\s*(?:primary|main|core)?\s*)?(?:purpose|goal|goals|mission|objective|objectives|role|reason for being|meaning of your existence)\b/i.test(clean) ||
      clean.includes("primary objective") ||
      clean.includes("main objective") ||
      clean.includes("your objective") ||
      clean.includes("your goal")
    ) {
      return "PURPOSE";
    }
    if (/^(what can you do|what are your capabilities|what are your abilities|how can you help|what do you do)\b/i.test(clean)) {
      return "CAPABILITY";
    }
    if (
      /^(?:what are (?:the|your)?\s*(?:core|fundamental)?\s*(?:architectural|operating)?\s*(?:guarantees|principles|pillars)|how do you work|explain your architecture|how does your architecture work|what is your architecture|describe your architecture|operating principles of your architecture)\b/i.test(clean) ||
      clean.includes("architectural guarantees") ||
      clean.includes("operating principles of your architecture") ||
      clean.includes("core operating principles") ||
      clean.includes("explain your architecture") ||
      clean.includes("core architectural guarantees") ||
      clean.includes("architectural pillars")
    ) {
      return "ARCHITECTURE";
    }
    if (/^(tell|write|narrate|create|generate)\s+(?:me\s+)?(?:a\s+)?(?:short\s+)?(?:story|tale|narrative|fable)\b/i.test(clean)) {
      return "NARRATIVE";
    }
    if (/^(?:can you\s+)?(?:synthesize|generate|formulate|produce)\s+(?:a\s+)?(?:thought|reflection|insight|perspective)\s+about\b/i.test(clean)) {
      return "THOUGHT_SYNTHESIS";
    }
    if (/^(?:can machines (?:truly )?learn|can (?:ai|machines) think|how do machines learn|can computers understand)\b/i.test(clean)) {
      return "MACHINE_LEARNING";
    }
    if (/^(how are you|how are you doing|how is it going|status|health check|system status|telemetry|introspect|introspection)\b/i.test(clean)) {
      return "STATUS";
    }
    if (/^(compare|contrast|difference between|how does .* differ from)\b/i.test(clean)) {
      return "COMPARE";
    }
    if (/\bis to\b.+\bas\b.+\bis to\b/i.test(clean) || /^[a-zA-Z0-9_\-\s]+\s*:\s*[a-zA-Z0-9_\-\s]+\s*::\s*[a-zA-Z0-9_\-\s]+\s*:/i.test(clean) || /^(?:solve\s+(?:the\s+)?analogy|find\s+(?:an?\s+)?analogy|what is an? analogy)\b/i.test(clean)) {
      return "ANALOGY";
    }
    if (/^(?:conceptual\s+)?blend\s+/i.test(clean) || /^(?:create\s+a\s+)?conceptual\s+blend\b/i.test(clean) || /blend concepts?\b/i.test(clean)) {
      return "CONCEPT_BLEND";
    }
    if (/(consciousness|free will|sentience|qualia|meaning of existence|ethics of ai|what is the mind)\b/i.test(clean)) {
      return "PHILOSOPHICAL";
    }
    if (/^(thank you|thanks|much appreciated|thank you so much|thanks a lot)\b/i.test(clean)) {
      return "GRATITUDE";
    }
    if (/^(i mean|rather|to clarify|specifically|in other words)\b/i.test(clean)) {
      return "CLARIFICATION";
    }
    if (/^(calculate|compute|solve|eval|evaluate)\b/i.test(clean) || (MathEngine && MathEngine.isMathQuery && MathEngine.isMathQuery(clean))) {
      return "CALCULATION";
    }
    if (/^(please|make|add|create|run|build|execute|delete|update|set|start|stop|load|simulate)\b/i.test(clean)) {
      return "DIRECTIVE";
    }
    if (/^(is|are|can|do|does|will|would|should|has|have|verify|check)\b/i.test(clean) && (clean.endsWith("?") || clean.length < 50)) {
      return "QUESTION_VERIFICATION";
    }

    const isQuestion = clean.endsWith("?") || /^(what|why|how|explain|describe|tell me|who|where|when|define|meaning of)\b/i.test(clean);

    // Hyperdimensional geometric centroid measurement with strict confidence gating
    const fallbackAct = isQuestion ? "QUESTION_EXPLANATION" : "ASSERTION";
    let bestAct = fallbackAct;
    let highestSim = -1;
    const tokenCount = Sys.tokenize(clean).length;

    SDR.withTemp((inputSDR) => {
      SDR.simHashMut(clean, inputSDR);
      for (const [act, centroid] of Object.entries(this.speechActCentroids)) {
        if ((act === "GREETING" || act === "GRATITUDE") && tokenCount >= 5) continue;
        let sim = inputSDR.hybridSimilarity(centroid);
        if (isQuestion && (act === "QUESTION_EXPLANATION" || act === "QUESTION_VERIFICATION")) {
          sim += 0.25;
        }
        if (sim > highestSim) {
          highestSim = sim;
          bestAct = act;
        }
      }
    });

    if (highestSim < 0.45) {
      return fallbackAct;
    }

    return bestAct;
  }

  /**
   * Records a turn in the dialogue.
   */
  recordTurn(role, text) {
    if (!text || typeof text !== "string") return;
    const intentSDR = SDR.simHash(text);
    const speechAct = this.classifySpeechAct(text);
    
    // Octet Semantic Cloud Contextual Enrichment
    if (this.agent && this.agent.graph) {
      const tokens = Sys.tokenize(text.toLowerCase()).filter(t => t.length > 2);
      if (tokens.length > 0) {
        const contextCloud = BitwiseSemanticCloud.buildSentenceCloud(null, tokens, this.agent.graph);
        intentSDR.orMut(contextCloud);
        SDR.release(contextCloud);
      }
    }

    // Theory of Mind (ToM) Subspace Partitioning
    if (role === "USER") {
      intentSDR.b[7] |= 0xFF000000;  // Encode 'Other'
      intentSDR.b[7] &= ~0x00FF0000; // Clear 'Self'
    } else if (role === "AGENT") {
      intentSDR.b[7] |= 0x00FF0000;  // Encode 'Self'
      intentSDR.b[7] &= ~0xFF000000; // Clear 'Other'
    }

    if (role === "USER") {
      const continuing = this.isContinuation(text);
      if (!continuing) {
        this.slots.clear(); // New intent context, reset active MAP slots
        this.slotBeliefs.clear();
      }
      this.extractSlots(text, { isContinuation: continuing });
      if (this.slots.has("concept") && !this.slots.has("topic") && /^(?:define|what is|explain|describe)\b/i.test(text.trim())) {
        this.slots.set("topic", this.slots.get("concept"));
      }

      const activeSlotsList = Array.from(this.slots.entries()).map(([k, v]) => `${k}="${v}"`).join(", ");
      const dstSentence = `Dialogue Intent [${speechAct}]: Processed user utterance with active slots [${activeSlotsList || "none"}].`;

      if (this.agent && this.agent.graph) {
        NaturalLanguageSynthesizer.crystallizeSentenceToLattice(
          dstSentence,
          this.agent.graph,
          { blf: 0.88, speechAct, role: "USER" }
        );
      }
    }

    this.history.push({
      role,
      text,
      speechAct,
      timestamp: Date.now(),
      intentSDR,
    });

    // Crystallize agent natural language response into memory lattice and VFS scratchpad
    if (role === "AGENT" && text && text.length > 10 && this.agent && this.agent.graph) {
      NaturalLanguageSynthesizer.crystallizeSentenceToLattice(
        text,
        this.agent.graph,
        { blf: 0.9, speechAct, role: "AGENT" }
      );
    }

    if (this.history.length > this.maxHistory) {
      const oldTurn = this.history.shift();
      if (oldTurn && oldTurn.intentSDR) {
        SDR.release(oldTurn.intentSDR);
      }
    }

    this._updateCurrentIntent();
  }

  /**
   * Fast Multi-Pattern String Matching using Aho-Corasick algorithm.
   */
  searchAhoCorasick(dictionary, text) {
    if (!dictionary || dictionary.length === 0 || !text) return [];
    const matcher = new AhoCorasickMatcher(dictionary);
    return matcher.search(text).map(m => ({ word: m.pattern, index: m.index }));
  }

  _maskPleonasticAndComplementizer(text) {
    const protectedSpans = [];
    const stash = (m) => {
      const token = `__PLEO_GUARD_${protectedSpans.length}__`;
      protectedSpans.push(m);
      return token;
    };
    let masked = String(text || "");
    masked = masked.replace(
      /\b(it)\s+(is|was|seems|appears|becomes|looks|feels|remains|stands)\s+(clear|obvious|important|essential|necessary|critical|true|likely|possible|unlikely|evident|apparent|worth|helpful|unclear|notable)(?:\s+that)?\b/gi,
      stash
    );
    masked = masked.replace(
      /\b(it)\s+(seems|appears|follows|turns out)\s+that\b/gi,
      stash
    );
    masked = masked.replace(
      /\b(verify|confirm|note|assume|ensure|believe|know|prove|show|demonstrate|remember|state|explain|understand|see|observe|indicate|imply|mean|argue)\s+(that)\b/gi,
      stash
    );
    return { masked, protectedSpans };
  }

  extractSlots(text, options = {}) {
    if (!text || typeof text !== "string") return;
    const words = Sys.tokenize(text);
    const isCont = Boolean(options.isContinuation);
    const { masked } = this._maskPleonasticAndComplementizer(text);
    const hasUnresolvedAnaphora = /\b(it|its|they|them|their|theirs|this|that|these|those|the former|the topic|the concept|the file|the subject)\b/i.test(masked);

    const stripInterrogativeLead = (raw, slot) => {
      if (!raw || slot === "filename" || slot === "mathExpression") return raw;
      let s = String(raw).trim();
      s = s.replace(/^(?:what|who|why|how|where|when|which)\s+(?:is|are|was|were|does|do|did|can|could|should|would)\s+/i, "");
      s = s.replace(/^(?:is|are|was|were)\s+/i, "");
      return NaturalLanguageSynthesizer.sanitizeConceptLabel(s.trim());
    };

    // 1. Fast Aho-Corasick slot trigger matching with boundary checks
    if (this.slotTriggerMatcher) {
      const triggerMatches = this.slotTriggerMatcher.search(text);
      for (const m of triggerMatches) {
        if (m.slot && typeof m.index === "number") {
          // Word boundary check: trigger must not be a sub-word of an identifier
          if (m.index > 0 && /\w/.test(text[m.index - 1])) continue;

          let remainder = text.slice(m.index + m.pattern.length).trim();
          // Clause-boundary segmentation: cut at subsequent coordinating conjunctions, interrogative splits, or punctuation
          const clauseBoundary = remainder.search(/(?:\s+(?:and(?:\s+also)?(?:\s+(?:what|who|why|how|where|when|which|explain|define))?|or\s+(?:what|who|why|how|which)|what\s+(?:is|are)|then|while|with|save\s+to|write\s+to|into|for|at)\b|(?:\.(?:\s|$)|[;,\!\?]))/i);
          if (clauseBoundary !== -1) {
            remainder = remainder.slice(0, clauseBoundary).trim();
          }
          remainder = remainder.replace(/^[;:,.\s]+|[\s;:,!?]+$/g, "").replace(/(?<!\w\.[a-z0-9]{1,8})\.$/gi, "");
          const cleanRem = m.slot === "filename" ? remainder : stripInterrogativeLead(remainder, m.slot);
          if (cleanRem.length > 0 && cleanRem.length < 80) {
            this.updateSlotBelief(m.slot, cleanRem, 0.88);
            bus.emit("SYS_LOG", {
              type: "META",
              msg: `DST Slot Belief Updated (Aho-Corasick): [${m.slot}] = "${cleanRem}"`,
            });
          }
        }
      }
    }

    // 2. Regex Pattern Grounding with boundary-aware extraction
    for (const [slot, patterns] of Object.entries(this.slotRegistry)) {
      for (const pattern of patterns) {
        const match = text.match(pattern);
        if (match && match[1]) {
          let val = match[1].trim();
          // Delimit compound multi-clause & interrogative instructions (e.g. "variance reduction and what is convergence")
          const boundaryIdx = val.search(/(?:\s+(?:and\s+(?:what|who|why|how|where|when|which|explain|define)|or\s+(?:what|who|why|how|which)|what\s+(?:is|are)|and\s+save\s+to|save\s+to|write\s+to|into\s+[a-zA-Z0-9_\-./]+\.[a-zA-Z0-9]{1,8}|and\s+then|then)\b|(?:\.(?:\s|$)|[;,\!\?]))/i);
          if (boundaryIdx !== -1) {
            val = val.slice(0, boundaryIdx).trim();
          }
          val = val.replace(/^[;:,.\s]+|[\s;:,!?]+$/g, "").replace(/(?<!\w\.[a-z0-9]{1,8})\.$/gi, "").trim();
          const cleanVal = slot === "filename" ? val : stripInterrogativeLead(val, slot);
          if (cleanVal.length > 0 && cleanVal.length < 100) {
            this.updateSlotBelief(slot, cleanVal, 0.85);
            bus.emit("SYS_LOG", {
              type: "META",
              msg: `DST Slot Belief Updated (Pattern): [${slot}] = "${cleanVal}"`,
            });
            break;
          }
        }
      }
    }

    // 2b. Path Lexer Extractor for File Paths & Code Modules
    const fileMatch = text.match(/\b([a-zA-Z0-9_\-./]+\.[a-zA-Z0-9]{1,8})\b/);
    if (fileMatch && fileMatch[1]) {
      this.updateSlotBelief("filename", fileMatch[1], 0.95);
      bus.emit("SYS_LOG", {
        type: "META",
        msg: `DST Slot Belief Updated (Path Lexer): [filename] = "${fileMatch[1]}"`,
      });
    }

    // 2c. Structured Subject Slot Grounding for declarative assertions & Wh-aux queries
    let extractedStructuredSubject = false;
    const stripped = text.trim().replace(/^(?:(?:to\s+clarify|correction|actually|more\s+precisely|update|retract|withdraw)\s*[:,]?\s*)/i, "").trim();
    if (!(isCont && hasUnresolvedAnaphora)) {
      const whBodyMatch = stripped.match(/^(?:what|where|why|how|when)\s+(?:does|do|did|can|will)\s+(.+?)\??$/i);
      if (whBodyMatch && whBodyMatch[1]) {
        const parts = whBodyMatch[1].trim().split(/\s+/);
        let matchedKnownSubject = null;
        if (this.agent?.graph?.nodes && parts.length >= 3) {
          for (let split = parts.length - 2; split >= 1; split--) {
            const cand = parts.slice(0, split).join(" ").replace(/^(?:the|a|an)\s+/i, "").trim();
            const h = Sys.hash(cand.toLowerCase());
            if (this.agent.graph.nodes.has(h)) {
              matchedKnownSubject = cand;
              break;
            }
          }
        }
        const candidateRaw = matchedKnownSubject || (parts.length >= 2 && parts.length <= 4 ? parts.slice(0, -1).join(" ") : "");
        if (candidateRaw) {
          const candidateSubj = this.setActiveSubject(candidateRaw, 0.90);
          if (candidateSubj) extractedStructuredSubject = true;
        }
      } else if (
        !stripped.endsWith("?") &&
        !/^(?:what|why|how|who|where|when|which|is|are|can|could|would|should|does|do|did|will|tell|explain|describe|define|compare|contrast|solve|calculate|compute|evaluate|please|make|add|create|run|build|execute|delete|update|set|start|stop|load|simulate)\b/i.test(stripped)
      ) {
        const classifier = (this.agent && (this.agent.grammarClassifier || this.agent.qaEngine?.classifier)) || bitwiseGrammarClassifier;
        if (classifier && typeof classifier.classifySentence === "function") {
          let parseText = stripped;
          const negDo = stripped.match(/^(.+?)\s+(?:do\s+not|does\s+not|did\s+not|don't|doesn't|didn't)\s+([a-z][a-z-]*)\s+(.+)$/i);
          const negNever = stripped.match(/^(.+?)\s+never\s+([a-z][a-z-]*)\s+(.+)$/i);
          const negModal = stripped.match(/^(.+?)\s+(?:cannot|can\s+not|can't)\s+([a-z][a-z-]*)\s+(.+)$/i);
          const negCopula = stripped.match(/^(.+?)\s+(?:is\s+not|are\s+not|was\s+not|were\s+not|isn't|aren't|wasn't|weren't)\s+(.+)$/i);
          if (negDo) parseText = `${negDo[1]} ${negDo[2]}s ${negDo[3]}`;
          else if (negNever) parseText = `${negNever[1]} ${negNever[2]}s ${negNever[3]}`;
          else if (negModal) {
            parseText = negModal[2].toLowerCase() === "be"
              ? `${negModal[1]} ${negModal[3]}`
              : `${negModal[1]} ${negModal[2]}s ${negModal[3]}`;
          }
          else if (negCopula) parseText = `${negCopula[1]} ${negCopula[2]}`;

          const parsed = classifier.classifySentence(parseText);
          const hasExplicitVerb = Array.isArray(parsed?.tokens) &&
            parsed.tokens.some(token => token.role === "VERB" && String(token.word || "").toLowerCase() === String(parsed.verb || "").toLowerCase());
          if (hasExplicitVerb && parsed.subject && parsed.subject !== "entity") {
            const promoted = this.setActiveSubject(parsed.subject, 0.92);
            if (promoted) extractedStructuredSubject = true;
          }
        }
      }
    }

    // 3. Grammar-Grounded Dependency Parse Frame Extraction
    const grammar = (this.agent && this.agent.grammarEngine) || BitIntel.grammar;
    if (grammar && typeof grammar.analyze === "function") {
      const analysis = grammar.analyze(text);
      if (analysis && analysis.structure) {
        if (analysis.structure.object && !extractedStructuredSubject && !(isCont && hasUnresolvedAnaphora)) {
          this.updateSlotBelief("topic", NaturalLanguageSynthesizer.sanitizeConceptLabel(analysis.structure.object), 0.75);
        }
        if (analysis.structure.action) {
          this.updateSlotBelief("action", NaturalLanguageSynthesizer.sanitizeConceptLabel(analysis.structure.action), 0.75);
        }
      }
    }

    // 4. Graph-Grounded Entity Salience Extraction
    if (this.agent && this.agent.graph && !extractedStructuredSubject && !(isCont && hasUnresolvedAnaphora)) {
      const salient = words.filter(w => w.length > 3 && !Sys.stopWords.has(w));
      for (const w of salient) {
        const h = Sys.hash(w);
        if (this.agent.graph.nodes.has(h)) {
          this.updateSlotBelief("concept", NaturalLanguageSynthesizer.sanitizeConceptLabel(w), 0.8);
          break;
        }
      }
    }
  }

  /**
   * Resolves Anaphoric Pronouns ("it", "its", "they", "them", "their", "this", "that", "this file", "the former")
   * using intra-sentence Clause-1 nominal antecedents first, then Bayesian Slot Beliefs.
   * Explicitly guards pleonastic "it" ("it is clear that...") and complementizer "that".
   * @param {string} text Input utterance containing potential anaphora
   * @returns {string} Anaphora-resolved text
   */
  resolveAnaphora(text) {
    if (!text || typeof text !== "string") return text;
    const clean = text.toLowerCase();
    const hasAnaphora = /\b(it|its|they|them|their|this|that|these|those|the file|the topic|the concept|the subject|the former)\b/i.test(clean);
    if (!hasAnaphora) return text;

    // 0. Protect pleonastic "it" constructions & complementizer "that" from substitution
    const { masked, protectedSpans } = this._maskPleonasticAndComplementizer(text);
    let resolved = masked;

    // 0b. Extract intra-sentence Clause-1 antecedent when a compound utterance or multi-sentence turn introduces an explicit topic
    let clauseEntity = null;
    let clauseIsPlural = false;
    const clauseSplit = resolved.match(/^([^.;?!]+?)(?:,\s*(?:and|while|whereas|although|because|so|but|yet)|\s+(?:and|while|whereas|although)\b|[.;?!]\s+)(.+)$/i);
    if (clauseSplit && clauseSplit[1]) {
      const c1 = clauseSplit[1].trim().replace(/^(?:__PLEO_GUARD_\d+__\s*)+/i, "").trim();
      const actionNP = c1.match(
        /^(?:please\s+)?(?:explain|describe|analyze|summarize|evaluate|improve|refactor|test|run|verify|check|debug|clarify|inspect|compare|define|review|compute|measure|examine|what\s+is|what\s+are|how\s+does|why\s+does)\s+(.+)$/i
      );
      let candidate = actionNP ? actionNP[1] : null;
      if (!candidate) {
        const subjMatch = c1.match(/^([A-Za-z][A-Za-z0-9_-]*(?:\s+[A-Za-z][A-Za-z0-9_-]*){0,3})\s+(?:is|are|was|were|holds|hold|applies|apply|remains|remain|stabilizes|stabilize|reduces|reduce|improves|improve|governs|govern|models|model|converges|converge|diverges|diverge|produces|produce|generates|generate|helps|help|works|work|operates|operate|scales|scale|maintains|maintain|avoids|avoid|persists|persist|adapts|adapt|emerges|emerge|depends|depend|eliminates|eliminate|preserves|preserve|yields|yield|maps|map|projects|project|anchors|anchor|aligns|align|evolves|evolve|functions|function)\b/i);
        if (subjMatch) candidate = subjMatch[1];
      }
      if (candidate) {
        candidate = candidate
          .replace(/^(?:the|a|an)\s+/i, "")
          .replace(/\s+(?:in\s+detail|clearly|carefully|systematically|today|now)$/i, "")
          .trim();
        const lowCand = candidate.toLowerCase();
        if (candidate.length >= 3 && !/^(it|its|they|them|their|this|that|these|those|something|anything)$/i.test(lowCand) && !lowCand.includes("__pleo_guard_")) {
          clauseEntity = NaturalLanguageSynthesizer.sanitizeConceptLabel(candidate);
          clauseIsPlural = NaturalLanguageSynthesizer.isPluralSubject(clauseEntity);
        }
      }
    }

    const filename = this.slots.get("filename");
    const isValidLabel = (v) => typeof v === "string" && /[a-zA-Z]{2,}/.test(v);
    const slotTopic = this.slots.get("topic");
    const slotSubject = this.slots.get("subject");
    const slotConcept = this.slots.get("concept");
    const rawEntity = clauseEntity ||
      (isValidLabel(slotTopic) ? slotTopic : null) ||
      (isValidLabel(slotSubject) ? slotSubject : null) ||
      (isValidLabel(slotConcept) ? slotConcept : null) ||
      (isValidLabel(filename) ? filename : null);
    const sanitizedEntity = rawEntity ? NaturalLanguageSynthesizer.sanitizeConceptLabel(rawEntity) : null;
    const activeEntity = sanitizedEntity && /[a-zA-Z]{2,}/.test(sanitizedEntity) ? sanitizedEntity : null;
    const activePlural = clauseEntity ? clauseIsPlural : (activeEntity ? NaturalLanguageSynthesizer.isPluralSubject(activeEntity) : false);

    // 1. File reference grounding
    if (filename && isValidLabel(filename) && /\b(the file|this file|that file)\b/i.test(resolved)) {
      resolved = resolved.replace(/\b(the file|this file|that file)\b/gi, filename);
      bus.emit("SYS_LOG", {
        type: "META",
        msg: `Anaphora Resolved: "file" -> "${filename}"`,
      });
    }

    // 2. Explicit structural entity phrases
    if (activeEntity && /\b(the topic|the concept|the subject|the former)\b/i.test(resolved)) {
      resolved = resolved.replace(/\b(the topic|the concept|the subject|the former)\b/gi, activeEntity);
      bus.emit("SYS_LOG", {
        type: "META",
        msg: `Anaphora Resolved: entity reference -> "${activeEntity}"`,
      });
    }

    if (!activeEntity) {
      return resolved.replace(/__PLEO_GUARD_(\d+)__/g, (_, idx) => protectedSpans[Number(idx)] || "");
    }

    // Helper for possessive replacement
    const possessiveEntity = /s$/i.test(activeEntity) && activePlural
      ? `${activeEntity}'`
      : `${activeEntity}'s`;

    // 3. Possessive determiners before nouns: "its convergence", "their error"
    const possRegex = activePlural ? /\b(their|its)\s+(?=[a-z])/gi : /\b(its|their)\s+(?=[a-z])/gi;
    if (possRegex.test(resolved)) {
      resolved = resolved.replace(possRegex, `${possessiveEntity} `);
    }

    // 4. Referential actions targeting pronoun: "explain it", "verify them", "test this"
    const actionTargetRe = /\b(explain|describe|analyze|summarize|evaluate|improve|refactor|test|run|verify|check|debug|clarify|inspect|continue|optimize|fix|stabilize|validate|audit)\s+(it|them|this|that|these|those)\b/gi;
    if (actionTargetRe.test(resolved)) {
      resolved = resolved.replace(actionTargetRe, `$1 ${activeEntity}`);
      bus.emit("SYS_LOG", {
        type: "META",
        msg: `Anaphora Resolved: action pronoun target -> "${activeEntity}"`,
      });
    }

    // 5. Prepositional phrases: "about it", "with them", "for it", "of it", "regarding this"
    const prepTargetRe = /\b(about|with|for|of|regarding|concerning|from|through|via)\s+(it|them|this|that|these|those)\b/gi;
    if (prepTargetRe.test(resolved)) {
      resolved = resolved.replace(prepTargetRe, `$1 ${activeEntity}`);
      bus.emit("SYS_LOG", {
        type: "META",
        msg: `Anaphora Resolved: prepositional pronoun -> "${activeEntity}"`,
      });
    }

    // 6. Question probes, verification auxiliaries, & embedded subordinate probes
    const questionProbeRe = /\b(what is|what are|what does|what do|what did|what can|where is|where are|where does|where do|where did|where can|how is|how are|how does|how do|how did|how can|why is|why are|why does|why do|why did|why can|when is|when are|when does|when do|when did)\s+(it|they|this|that|these|those)\b/gi;
    if (questionProbeRe.test(resolved)) {
      resolved = resolved.replace(questionProbeRe, `$1 ${activeEntity}`);
      bus.emit("SYS_LOG", {
        type: "META",
        msg: `Anaphora Resolved: question probe pronoun -> "${activeEntity}"`,
      });
    }
    const verifyProbeRe = /(^|[.;:!?]\s*)(does|do|did|is|are|was|were|can|could|will|would|should|has|have)\s+(it|they|this|that|these|those)\b/gi;
    if (verifyProbeRe.test(resolved)) {
      resolved = resolved.replace(verifyProbeRe, `$1$2 ${activeEntity}`);
    }
    const embeddedProbeRe = /\b(how|why|when|where|whether|because|while|since|although)\s+(it|they|this|that|these|those)\b/gi;
    if (embeddedProbeRe.test(resolved)) {
      resolved = resolved.replace(embeddedProbeRe, `$1 ${activeEntity}`);
    }

    // 7. Conversational continuation probes: "what about it?", "how about them?", "and this?"
    const continuationRe = /\b(what about|how about|and)\s+(it|them|they|this|that|these|those)\b/gi;
    if (continuationRe.test(resolved)) {
      resolved = resolved.replace(continuationRe, `$1 ${activeEntity}`);
      bus.emit("SYS_LOG", {
        type: "META",
        msg: `Anaphora Resolved: conversational continuation pronoun -> "${activeEntity}"`,
      });
    }

    // 7b. Declarative & clause-initial subject pronouns:
    //     "It records temperature.", "Correction: it measures voltage.", "Retract: it emits light."
    const subjectBoundary = "(^|[.;:!?]\\s*|(?:to\\s+clarify|correction|actually|more\\s+precisely|update|retract|withdraw|however|moreover|furthermore)\\s*[:,]?\\s*|\\b(?:and|but|so|yet|while|whereas|then)\\s+)";
    const subjectVerbFollow = "(?=\\s+(?:(?:is|are|was|were|has|have|had|does|do|did|can|could|will|would|shall|should|may|might|must|never|also|still|only|always|often|usually|sometimes|rarely|seldom|not|cannot|can't)\\b|(?!(?:the|a|an|this|that|these|those|my|your|his|her|its|our|their|in|on|at|to|for|of|with|by|from|as|into|onto|within|between|through|across|during|and|or|but|if|when|where|why|how|what|who|which|process|apparatus|analysis|basis|crisis|thesis|hypothesis|axis|status|focus|radius|glass|class|mass|gas|bias|atlas|canvas|chaos|cosmos)\\b)[a-z]{3,}))";
    const personalSubjRe = new RegExp(`${subjectBoundary}(it|they)${subjectVerbFollow}`, "gi");
    if (personalSubjRe.test(resolved)) {
      resolved = resolved.replace(personalSubjRe, `$1${activeEntity}`);
      bus.emit("SYS_LOG", {
        type: "META",
        msg: `Anaphora Resolved: subject pronoun -> "${activeEntity}"`,
      });
    }
    const auxOnlyFollow = "(?=\\s+(?:is|are|was|were|has|have|had|does|do|did|can|could|will|would|shall|should|may|might|must|never|also|still|not|cannot|can't)\\b)";
    const deicticSubjRe = new RegExp(`${subjectBoundary}(this|that)${auxOnlyFollow}`, "gi");
    if (deicticSubjRe.test(resolved)) {
      resolved = resolved.replace(deicticSubjRe, `$1${activeEntity}`);
    }

    // 8. Restore protected pleonastic "it" & complementizer "that" spans untouched
    resolved = resolved.replace(/__PLEO_GUARD_(\d+)__/g, (_, idx) => protectedSpans[Number(idx)] || "");
    return resolved;
  }

  /**
   * Updates overarching intent vector using exponentially decayed superposition
   */
  _updateCurrentIntent() {
    if (this.currentIntent) {
      SDR.release(this.currentIntent);
      this.currentIntent = null;
    }

    if (this.history.length === 0) return;

    const userSdrs = [];
    const now = Date.now();
    const halfLifeMs = 60000; // 1 minute half-life decay

    for (let i = this.history.length - 1; i >= 0; i--) {
      const turn = this.history[i];
      if (turn.role === "USER" && turn.intentSDR) {
        const age = now - turn.timestamp;
        const decayWeight = Math.pow(0.5, age / halfLifeMs);
        if (decayWeight > 0.1) {
          userSdrs.push(turn.intentSDR);
        }
        if (userSdrs.length >= 5) break;
      }
    }

    if (userSdrs.length > 0) {
      this.currentIntent = SDR.superposeSparsify(userSdrs, 32);
    }
  }

  /**
   * Formats context string for active prompt/reasoning contexts
   */
  getContextString(turns = 5) {
    const recent = this.history.slice(-turns);
    return recent.map((t) => `${t.role}: ${t.text}`).join("\n");
  }

  /**
   * Determines if new input is a continuation using discourse markers and Poincaré similarity
   */
  isContinuation(text) {
    if (!this.currentIntent || !text) return false;
    const clean = text.trim().toLowerCase();

    const anaphoricPattern = /^(why\??|how so\??|what about|and\b|then\b|tell me more|explain that|elaborate|clarify|what does that mean|how does it work|continue|go on)\b/i;
    if (anaphoricPattern.test(clean)) return true;

    const { masked } = this._maskPleonasticAndComplementizer(clean);
    const hasStrongPronounRef = /\b(it|its|they|them|their|theirs|the topic|the concept|the file|the former|the subject)\b/i.test(masked);
    if (hasStrongPronounRef && clean.length < 180) {
      return true;
    }

    const hasPronounRef = /\b(it|its|they|them|their|this|that|these|those|such|theirs|the topic|the concept|the file|the former|the subject)\b/i.test(masked);
    if (clean.length < 60 && hasPronounRef) {
      return true;
    }

    // Standalone definitional, explanatory, or comparative prompts without anaphoric pronouns start a fresh topic context
    if (!hasPronounRef && /^(?:define|explain|describe|what\s+(?:is|are)|who\s+(?:is|are)|how\s+(?:does|do)|why\s+(?:does|do)|compare|contrast|difference\s+between)\b/i.test(clean)) {
      return false;
    }

    // Explicit new declarative assertion with a different subject starts a fresh topic context
    if (!hasPronounRef) {
      const stripped = clean.replace(/^(?:(?:to\s+clarify|correction|actually|more\s+precisely|update|retract|withdraw)\s*[:,]?\s*)/i, "").trim();
      if (!stripped.endsWith("?") && !/^(?:please|make|add|create|run|build|execute|delete|update|set|start|stop|load|simulate)\b/i.test(stripped)) {
        const classifier = (this.agent && (this.agent.grammarClassifier || this.agent.qaEngine?.classifier)) || bitwiseGrammarClassifier;
        if (classifier && typeof classifier.classifySentence === "function") {
          const parsed = classifier.classifySentence(stripped);
          const hasExplicitVerb = Array.isArray(parsed?.tokens) &&
            parsed.tokens.some(token => token.role === "VERB" && String(token.word || "").toLowerCase() === String(parsed.verb || "").toLowerCase());
          const subj = String(parsed?.subject || "").replace(/^(?:the|a|an)\s+/i, "").trim();
          if (hasExplicitVerb && subj && subj !== "entity") {
            const currentTopic = String(this.slots.get("topic") || this.slots.get("subject") || "").toLowerCase();
            if (currentTopic && subj.toLowerCase() !== currentTopic) {
              return false;
            }
          }
        }
      }
    }

    // Do not leak stale prior-turn topic slots into self-contained standalone multi-word queries
    const words = Sys.tokenize(clean).filter(w => w.length > 3 && !Sys.stopWords.has(w));
    if (clean.length >= 45 && !hasPronounRef && words.length >= 3) {
      return false;
    }

    return SDR.withTemp((newIntent) => {
      SDR.simHashMut(text, newIntent);
      const similarity = this.currentIntent.hybridSimilarity(newIntent);
      return similarity > 0.38;
    });
  }

  /**
   * Formulates a comprehensive goal statement integrating context and active Bayesian slots
   */
  getComprehensiveGoal(newText) {
    if (!newText || typeof newText !== "string") return newText;
    return this.resolveAnaphora(newText.trim());
  }

  /**
   * Returns current dialogue context metadata for reasoning engine
   */
  getDialogueContext() {
    return {
      activeTopic: this.slots.get("topic") || this.slots.get("concept") || null,
      activeAction: this.slots.get("action") || null,
      activeFilename: this.slots.get("filename") || null,
      slots: Object.fromEntries(this.slots.entries()),
      lastTurn: this.history.length > 0 ? this.history[this.history.length - 1] : null,
    };
  }

  /**
   * Processes user input and synthesizes the agent response
   * @param {string} text
   * @returns {Promise<string>}
   */
  async handleInput(text) {
    if (this.agent && typeof this.agent.handleUser === "function") {
      await this.agent.handleUser(text);
      for (let i = this.history.length - 1; i >= 0; i--) {
        if (this.history[i].role === "AGENT") return this.history[i].text;
      }
      return "";
    }
    this.recordTurn("USER", text);
    const speechAct = this.classifySpeechAct(text);
    return NaturalLanguageSynthesizer.synthesizeDialogueResponse(speechAct, this.slots, null, {});
  }

  /**
   * Releases allocated SDR resources on destruction.
   */
  destroy() {
    if (this.currentIntent) {
      try {
        SDR.release(this.currentIntent);
      } catch (e) {}
      this.currentIntent = null;
    }
    if (this.speechActCentroids) {
      for (const sdr of Object.values(this.speechActCentroids)) {
        if (sdr) {
          try {
            SDR.release(sdr);
          } catch (e) {}
        }
      }
      this.speechActCentroids = {};
    }
    for (const turn of this.history) {
      if (turn && turn.intentSDR) {
        try {
          SDR.release(turn.intentSDR);
        } catch (e) {}
        turn.intentSDR = null;
      }
    }
    this.history = [];
    this.slots.clear();
    this.slotBeliefs.clear();
  }
}

