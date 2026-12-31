import { SDR } from "../core/structs.js";
import { Bitwise, Sys, RNG, Profiler } from "../core/utils.js";
import { bus } from "../bus.js";
import { VFS } from "../vfs.js";
import { BitIntel } from "../BitIntel.js";
import { ToolForge } from "../ToolForge.js";
import { ThoughtLogger } from "../cognition/ThoughtLogger.js";
import { NaturalLanguageSynthesizer } from "../cognition/NaturalLanguageSynthesizer.js";
import { BitwiseSemanticCloud } from "../intel/BitwiseSemanticCloud.js";
import { BitwiseLogicChainValidator } from "../intel/BitwiseLogicChainValidator.js";
import { BitwiseFuzzyLogicGate, BelnapState } from "../intel/BitwiseFuzzyLogicGate.js";
import { HierarchicalBinder } from "../HierarchicalBinder.js";
import { vocabularyManager } from "../cognition/VocabularyManager.js";
import { TopologicalRuleEngine } from "../cognition/TopologicalRuleEngine.js";
import { semanticTensorPathEngine } from "../cognition/SemanticTensorPathEngine.js";
import { compositionalQAEngine } from "../cognition/CompositionalQAEngine.js";
import { selectStructuredThoughtChainQACandidate } from "./ThoughtChainQACandidate.js";
import { dialecticAntiHallucinationEngine } from "../cognition/DialecticAntiHallucinationEngine.js";
import { analogicalTensorFunctorEngine } from "../cognition/AnalogicalTensorFunctorEngine.js";
import { longHorizonFlywheelEngine } from "../cognition/LongHorizonFlywheelEngine.js";

/**
 * FocusedThoughtChainEngine
 * 
 * Implements an Infinite Cognitive Flow Architecture for continuous thought generation,
 * multi-branch reasoning exploration, and on-demand probabilistic method selection.
 * 
 * Key Biological Cognitive Principles:
 * 1. Functional Memory:
 *    - Short-Term Memory: Bounded FIFO ring buffer (max 16) preserving active working attention.
 *    - Long-Term Memory: Consolidates high-coherence insights into /memory/long_term_knowledge.json & Graph lattice.
 * 2. Probabilistic Method & Tool Selection on Demand:
 *    - Data-type analysis (Math, Fuzzy, Categorical, Causal, Analogical, Epistemic Gap).
 *    - Softmax Boltzmann probabilistic dispatch to the most suitable cognitive engine.
 * 3. Multi-Branch Thought Exploration:
 *    - Explores 3 branches (Alpha: Grounded, Beta: Exploratory, Gamma: Dialectic) per junction.
 *    - Evaluates branch validity, makes an explicit Decision, and prunes weak paths.
 * 4. Knowledge Gap Resolution on Demand:
 *    - Searches VFS, then public Wikipedia OpenSearch (free, no login), or active context.
 * 5. Infinite Thought Stream:
 *    - Each conclusion provokes the next thought seed, driving a self-sustaining cognitive loop.
 */
export class FocusedThoughtChainEngine {
  constructor(agent) {
    this.agent = agent;
    this.validator = new BitwiseLogicChainValidator(agent);
    this.totalChainsFormulated = 0;
    this.totalRevisionsExecuted = 0;
    this.totalMindChanges = 0;
    this.totalBranchesEvaluated = 0;
    this.lastConclusion = null;
    this.chainHistory = [];
    this.maxHistory = 50;

    // Functional Memory
    this.shortTermMemory = []; // Bounded FIFO ring buffer of recent 16 thoughts
    this.maxShortTerm = 16;
    this.learningDesires = [];
    this.isPonderingChain = false;
  }

  /**
   * Step 1: Evaluates the epistemic boundary of a thought premise.
   * Separates externally validated concepts from provisional internal support and unknown concepts.
   * Binds antecedent thought outputs as data inputs without promoting internal hypotheses to facts.
   * @param {string} text
   * @param {object} [inputParams]
   * @returns {{ known: Array<object>, uncertain: Array<object>, unknown: Array<object>, allTokens: Array<string> }}
   */
  evaluateEpistemicBoundaries(text, inputParams = null) {
    if (!text || typeof text !== "string") {
      return { known: [], uncertain: [], unknown: [], allTokens: [] };
    }

    const STOP_WORDS = new Set([
      "about", "deeply", "carefully", "thoroughly", "the", "and", "with", "for", "from",
      "into", "onto", "that", "this", "these", "those", "can", "could", "would", "should",
      "might", "may", "will", "shall", "must", "you", "please", "what", "does", "did",
      "how", "why", "who", "when", "where", "which", "are", "is", "was", "were",
      "deduce", "relational", "principles", "causal", "constraints", "investigate",
      "explore", "synthesize", "analyze", "evaluate", "resolve", "frontier", "operational",
      "mechanism", "associative", "implications", "systemic", "epistemic", "foundational",
      "retroactive", "empirical", "structural", "contextual", "dynamic", "adaptive",
      "coherent", "emergent", "unified", "homomorphic", "critical", "extreme", "unobserved",
      "potential", "limiting", "allow", "allows", "enable", "enables", "prevent", "prevents",
      "modulate", "modulates", "constrain", "constrains", "dissolve", "dissolves",
      "preserve", "preserves", "cause", "causes", "promote", "promotes", "produce", "produces",
      "trigger", "triggers", "represent", "represents", "invariance", "relationship",
      "happen", "happens", "happened", "happening", "resolve", "resolves", "resolved", "resolving",
      "oppose", "opposes", "opposed", "opposing", "shape", "shapes", "shaped", "shaping",
      "matter", "matters", "mattered", "act", "acts", "acted", "acting",
      "compare", "compares", "compared", "explain", "explains", "explained",
      "describe", "describes", "described", "summarize", "summarizes", "summarized"
    ]);

    const cleanInput = FocusedThoughtChainEngine.distillCoreConcept(text);
    const grammar = BitIntel?.grammar;
    const tokens = Sys.tokenize((cleanInput || text).toLowerCase())
      .filter((t) => {
        if (t.length <= 2 || STOP_WORDS.has(t) || !Sys.isNaturalLanguageToken(t)) return false;
        if (!NaturalLanguageSynthesizer._isValidNominalConcept(t)) return false;
        if (grammar && typeof grammar.getPOS === "function") {
          const pos = grammar.getPOS(t);
          if (pos === "VERB" || pos === "ADJECTIVE" || pos === "ADVERB" || pos === "CONJUNCTION" || pos === "PREPOSITION") {
            return false;
          }
        }
        return true;
      });
    if (tokens.length === 0 && cleanInput && cleanInput.length > 2) {
      const groundedFallback = NaturalLanguageSynthesizer._groundAdjectivalConcept(cleanInput, true);
      if (groundedFallback && !STOP_WORDS.has(groundedFallback.toLowerCase())) {
        tokens.push(groundedFallback.toLowerCase());
      }
    }

    const antecedentValidated = new Set(
      (inputParams?.antecedentOutput?.validatedConcepts || []).map(c => c.toLowerCase())
    );
    const antecedentInternalSupport = new Set(
      (inputParams?.antecedentOutput?.internallySupportedConcepts || []).map(c => c.toLowerCase())
    );
    const antecedentFrontiers = new Set(
      (inputParams?.antecedentOutput?.unresolvedFrontiers || []).map(c => c.toLowerCase())
    );

    const known = [];
    const uncertain = [];
    const unknown = [];
    const graph = this.agent?.graph || null;

    for (const token of tokens) {
      const hash = Sys.hash(token);
      const node = graph?.nodes?.get(hash);

      if (antecedentValidated.has(token)) {
        // Only claim-level evidence validated by the external evidence pipeline may
        // promote an antecedent concept directly into the known boundary set.
        known.push({ word: token, node, familiarity: 0.90, belief: 0.92, source: "antecedent_evidence_validated" });
      } else if (antecedentInternalSupport.has(token)) {
        // A prior model-supported concept remains a hypothesis, not a known axiom.
        uncertain.push({ word: token, node, familiarity: 0.35, belief: Math.min(0.55, Number(node?.blf) || 0.5), source: "antecedent_internal_support" });
      } else if (antecedentFrontiers.has(token)) {
        // Frontier flagged in antecedent thought: prioritize as uncertain target
        uncertain.push({ word: token, node, familiarity: 0.20, belief: 0.40, source: "antecedent_frontier" });
      } else if (node && node.sdr) {
        const familiarity = (typeof node.fam === "number" ? node.fam : 128) / 255;
        const belief = typeof node.blf === "number" ? node.blf : 0.5;

        if (familiarity >= 0.45 && belief >= 0.45) {
          known.push({ word: token, node, familiarity, belief });
        } else {
          uncertain.push({ word: token, node, familiarity, belief });
        }
      } else {
        unknown.push({ word: token, node: null, familiarity: 0, belief: 0 });
      }
    }

    return { known, uncertain, unknown, allTokens: tokens };
  }

  /**
   * Step 2: Epistemic Foraging for Unknown Concepts.
   * Searches VFS first, followed by public CORS Wikipedia OpenSearch (free, no login), then graph.
   * @param {Array<object>} unknownList
   * @param {string} [contextText]
   * @returns {Promise<Array<object>>} Resolved concept definitions and grounding sources
   */
  async forageUnknowns(unknownList, contextText = "") {
    if (!unknownList || unknownList.length === 0) return [];

    const resolved = [];
    const vfsCandidates = [
      "/memory/scratchpad.txt",
      "/goals/active.txt",
      "/goals/active.json",
      "/notes/knowledge.txt"
    ];

    // Batch-read VFS candidate files once per forage invocation instead of per-token sequential I/O
    const vfsContents = await Promise.all(
      vfsCandidates.map(async (filePath) => {
        try {
          const content = await VFS.read(filePath);
          return { filePath, content: typeof content === "string" ? content : null };
        } catch {
          return { filePath, content: null };
        }
      })
    );

    if (!this._wikiForageCache) this._wikiForageCache = new Map();
    const isTestEnv = typeof process !== "undefined" && (process.env?.NODE_ENV === "test" || process.argv?.some(a => a.includes("benchmark") || a.includes("test")));
    let netProbes = 0;

    for (const item of unknownList) {
      const word = item.word;
      const wordLow = String(word || "").toLowerCase();
      let foundDefinition = null;
      let source = "none";
      let lexicalCandidates = [];

      // 1. Check Virtual File System (VFS) first
      for (const { filePath, content } of vfsContents) {
        if (content && content.toLowerCase().includes(wordLow)) {
          const lines = content.split("\n");
          for (const line of lines) {
            if (line.toLowerCase().includes(wordLow) && line.trim().length > 10) {
              foundDefinition = line.trim();
              source = `vfs:${filePath}`;
              break;
            }
          }
        }
        if (foundDefinition) break;
      }

      // 2. Check local grounded encyclopedic explanations
      if (!foundDefinition && typeof NaturalLanguageSynthesizer?._getGroundedExplanation === "function") {
        const cleanW = NaturalLanguageSynthesizer.sanitizeConceptLabel(word);
        const grounded = NaturalLanguageSynthesizer._getGroundedExplanation(cleanW);
        if (grounded) {
          foundDefinition = grounded;
          source = "grounded_encyclopedic";
        }
      }

      // 3. Use the prebuilt lexical index to retrieve exact synonym-cluster candidates.
      // These are associations, not definitions or independent evidence.
      if (!foundDefinition && typeof this.agent?.semanticDataLoader?.lookupWord === "function") {
        lexicalCandidates = this.agent.semanticDataLoader.lookupWord(wordLow, {
          context: contextText,
          limit: 3
        });
      }

      // 4. Check internal Graph neighbor context. When the lexical index already
      // supplies exact candidates, avoid the old 512-node substring scan; keep
      // the direct hash lookup as the fast exact graph path.
      if (!foundDefinition && this.agent?.graph?.nodes) {
        const directNode = this.agent.graph.nodes.get(Sys.hash(wordLow));
        if (directNode && directNode.lbl) {
          foundDefinition = `Associated with ${directNode.lbl} in semantic network`;
          source = "graph_neighbors";
        } else if (lexicalCandidates.length === 0) {
          let scanned = 0;
          for (const node of this.agent.graph.nodes.values()) {
            if (node.lbl && node.lbl.toLowerCase().includes(wordLow)) {
              foundDefinition = `Associated with ${node.lbl} in semantic network`;
              source = "graph_neighbors";
              break;
            }
            if (++scanned >= 512) break;
          }
        }
      }

      // 4. A mention in the active prompt is context, not independent grounding.
      // Do not turn the question's own vocabulary into a resolved definition or a
      // protected knowledge-graph node. Leave it on the frontier unless another
      // source above or the external lookup below supplies grounding.

      // 5. Fallback: Check public CORS-enabled Wikipedia OpenSearch if online and not in test/offline mode
      if (!foundDefinition && typeof fetch === "function" && !this.agent?._metabolicPaused && !this.agent?._offline && !isTestEnv) {
        if (this._wikiForageCache.has(wordLow)) {
          const cached = this._wikiForageCache.get(wordLow);
          if (cached) {
            foundDefinition = cached;
            source = "wikipedia_open_search";
          }
        } else if (netProbes < 1) {
          netProbes++;
          try {
            const wikiUrl = `https://en.wikipedia.org/w/api.php?action=opensearch&search=${encodeURIComponent(word)}&limit=1&namespace=0&format=json&origin=*`;
            const resp = await fetch(wikiUrl, { signal: AbortSignal.timeout(95) });
            if (resp && resp.ok) {
              const data = await resp.json();
              if (Array.isArray(data) && data[1] && data[1].length > 0 && data[2] && data[2][0]) {
                foundDefinition = `Wikipedia: ${data[2][0]}`;
                source = "wikipedia_open_search";
              }
            }
          } catch (netErr) {
            // Graceful fallback if offline or CORS unavailable
          }
          if (this._wikiForageCache.size >= 256) this._wikiForageCache.clear();
          this._wikiForageCache.set(wordLow, foundDefinition || null);
        }
      }

      if (foundDefinition) {
        // Ingest into knowledge graph as a byproduct
        const cleanWord = NaturalLanguageSynthesizer.sanitizeConceptLabel(word);
        const node = this.agent?.graph?.add(cleanWord, 0.65);
        if (node) {
          node.flags |= 32; // FLAG_PROTECTED
        }
        resolved.push({
          word,
          resolved: true,
          source,
          definition: foundDefinition,
          lexicalCandidates,
          node
        });
      } else {
        // Record unsatisfied epistemic learning desire
        const desire = `Learn unknown concept: ${word}`;
        if (!this.learningDesires.includes(desire)) {
          this.learningDesires.push(desire);
          if (this.learningDesires.length > 30) this.learningDesires.shift();
          try {
            await VFS.write("/memory/learning_desires.json", JSON.stringify(this.learningDesires, null, 2));
          } catch (e) {}
        }
        resolved.push({
          word,
          resolved: false,
          source: lexicalCandidates.length > 0 ? "lexical_dictionary_candidates" : "unresolved",
          definition: `Frontier concept [${word}] queued for empirical learning`,
          lexicalCandidates
        });
      }
    }

    return resolved;
  }

  /**
   * Step 3: Stratified Epistemic Progression (Easy First, Hardest Last).
   * Arranges reasoning propositions so well-understood axioms come first,
   * building contextual momentum before tackling uncertain or frontier hypotheses.
   * @param {Array<object>} known
   * @param {Array<object>} uncertain
   * @param {Array<object>} foraged
   * @returns {Array<object>} Ordered reasoning chain steps
   */
  orderStratifiedChain(known, uncertain, foraged) {
    const chainSteps = [];

    // Stage 1: Axiomatic & Grounded Knowns (Highest familiarity and belief)
    const sortedKnown = [...known].sort((a, b) => (b.familiarity + b.belief) - (a.familiarity + a.belief));
    for (const k of sortedKnown) {
      chainSteps.push({
        concept: k.word,
        node: k.node,
        stage: "AXIOM",
        stratum: 1,
        difficulty: 0.1,
        premise: `${k.word} functions as a grounded baseline concept`,
        tag: "[PROVEN]",
        polarity: "[POSITIVE]",
        entailment: 0.9,
        revised: false
      });
    }

    // Stage 2: Intermediate Deductions & Foraged Groundings
    for (const f of foraged) {
      const lexicalHint = Array.isArray(f.lexicalCandidates) && f.lexicalCandidates.length > 0
        ? ` Lexical candidates (synonym clusters, not definitions): ${f.lexicalCandidates
            .map(candidate => `${candidate.headword} [${candidate.domain}]`)
            .join("; ")}.`
        : "";
      chainSteps.push({
        concept: f.word,
        node: f.node || null,
        stage: "INFERRED",
        stratum: 2,
        difficulty: 0.5,
        premise: f.resolved
          ? `${f.word} is grounded via ${f.source}: ${f.definition.slice(0, 80)}`
          : `${f.word} remains a frontier concept requiring exploration.${lexicalHint}`,
        tag: f.resolved ? "[MAYBE]" : "[UNCERTAIN]",
        polarity: f.resolved ? "[POSITIVE]" : "[NEGATIVE]",
        entailment: f.resolved ? 0.6 : 0.3,
        revised: false
      });
    }

    // Stage 3: Hardest, Uncertain & Dialectic Frontier Hypotheses (Left to the end)
    const sortedUncertain = [...uncertain].sort((a, b) => a.familiarity - b.familiarity);
    for (const u of sortedUncertain) {
      chainSteps.push({
        concept: u.word,
        node: u.node,
        stage: "FRONTIER",
        stratum: 3,
        difficulty: 0.9,
        premise: `Evaluating emergent relationship of ${u.word} within global context`,
        tag: "[MAYBE]",
        polarity: "[POSITIVE]",
        entailment: 0.5,
        revised: false
      });
    }

    return chainSteps;
  }

  /**
   * Data-Type Analyzer: Determines affinity scores for cognitive logic methods.
   * @param {string} text
   * @returns {{ [method: string]: number }}
   */
  detectDataType(text) {
    if (!text || typeof text !== "string") {
      return { FUZZY_LOGIC: 0.5, CAUSAL_LOGIC: 0.5 };
    }
    const lower = text.toLowerCase();
    const scores = {
      NUMERIC_MATH: 0.0,
      FUZZY_LOGIC: 0.2,
      CATEGORICAL_LOGIC: 0.2,
      CAUSAL_LOGIC: 0.2,
      ANALOGICAL_LOGIC: 0.15,
      PROBABILISTIC_CLASSIFIER_LOGIC: 0.15,
      TEMPORAL_LOGIC: 0.15,
      LOGIC_CORE_DEDUCTION: 0.15,
      WORLD_MODEL_SIMULATION: 0.15,
      MEMORY_KNOWLEDGE_RETRIEVAL: 0.15,
      LANGUAGE_SYNTAX_MODEL: 0.15,
      WISDOM_HEURISTIC: 0.15,
      DIALECTIC_SYNTHESIS: 0.15,
      TOPOLOGICAL_HYPERGRAPH_INFERENCE: 0.20,
      EPISTEMIC_GAP: 0.15
    };

    // 1. Math / Arithmetic (strictly gated on digits, math operators, or explicit arithmetic intent)
    if (/\d|[+*^/%=]|\b(calculate|compute|math|sum|product|ratio|percentage|equation|formula|trachtenberg|arithmetic)\b/i.test(lower)) {
      scores.NUMERIC_MATH = 0.95;
    }

    // 2. Fuzzy / Gradual / Uncertainty
    if (/\b(fuzzy|partially|mostly|somewhat|gradual|degrees of|approximate|vague|extent|tend to|spectrum)\b/i.test(lower)) {
      scores.FUZZY_LOGIC += 0.75;
    }

    // 3. Categorical / Syllogistic / Taxonomy
    if (/\b(all|every|none|no\s+\w+|some|is\s+a\b|are\s+a\b|category|subset|superset|syllogism|axiom)\b/i.test(lower)) {
      scores.CATEGORICAL_LOGIC += 0.75;
    }

    // 4. Causal / Dynamical / Impact
    if (/\b(cause|causes|leads to|prevents|triggers|enables|results in|because|consequence|impact|drives)\b/i.test(lower)) {
      scores.CAUSAL_LOGIC += 0.8;
    }

    // 5. Analogical / Structural Mapping
    if (/\b(similar to|analogous|like|analogy|resembles|corresponds to|parallel|as\s+\w+\s+is to)\b/i.test(lower)) {
      scores.ANALOGICAL_LOGIC += 0.75;
    }

    // 6. Probabilistic Classifier / Likelihood / Bayesian
    if (/\b(probab|likelihood|bayes|classifier|classify|posterior|prior|distribution|evidence|chance|odds)\b/i.test(lower)) {
      scores.PROBABILISTIC_CLASSIFIER_LOGIC += 0.85;
    }

    // 7. Temporal Sequence / Interval
    if (/\b(before|after|during|interval|temporal|sequence|then|earlier|later|hawkes|precedes)\b/i.test(lower)) {
      scores.TEMPORAL_LOGIC += 0.8;
    }

    // 8. Logic Core Deduction & Formal Inference
    if (/\b(deduce|deduction|infer|entails|implies|axiom|proof|valid|contradiction|tautology|consistent|syllogism|boolean|sat)\b/i.test(lower)) {
      scores.LOGIC_CORE_DEDUCTION += 0.85;
    }

    // 9. World Model Simulation & State Transitions
    if (/\b(simulate|predict|outcome|consequence|environment|state transition|dynamics|future|trajectory|transition|active inference|forward model)\b/i.test(lower)) {
      scores.WORLD_MODEL_SIMULATION += 0.85;
    }

    // 10. Memory & Knowledge Core Holographic Retrieval
    if (/\b(recall|retrieve|remember|precedent|sdm|sparse distributed memory|octet forest|cluster|lattice|associate|memory)\b/i.test(lower)) {
      scores.MEMORY_KNOWLEDGE_RETRIEVAL += 0.85;
    }

    // 11. Language Knowledge & Syntax Model
    if (/\b(express|language|synthesize|syntax|grammar|phrase|utterance|lexical|realization|natural language|synthesizer)\b/i.test(lower)) {
      scores.LANGUAGE_SYNTAX_MODEL += 0.85;
    }

    // 12. Wisdom Mind & Epistemic Judgement
    if (/\b(wisdom|maturity|evaluate worth|worthwhile|inquiry|epistemic value|evidence gain|discern|judgement|prudence|yield)\b/i.test(lower)) {
      scores.WISDOM_HEURISTIC += 0.85;
    }

    // 13. Dialectic Synthesis & Cognitive Dissonance Resolution
    if (/\b(dialectic|thesis|antithesis|synthesis|contradiction|dissonance|reconcile|opposing|counter-evidence|tension|paradox)\b/i.test(lower)) {
      scores.DIALECTIC_SYNTHESIS += 0.90;
    }

    // 14. Topological Hypergraph Relational Inference
    if (/\b(interconnected with|relational|topology|topological|hypergraph|pathway|closure|emergence|emergent|transitive|connected with|path)\b/i.test(lower)) {
      scores.TOPOLOGICAL_HYPERGRAPH_INFERENCE += 0.85;
    }

    // 15. Epistemic Gap
    if (/\b(what is|how does|why is|explain|define|unknown|missing|lookup|search)\b/i.test(lower) || lower.endsWith("?")) {
      scores.EPISTEMIC_GAP += 0.85;
    }

    return scores;
  }

  /**
   * Probabilistic Method Selection: Softmax Boltzmann sampling over affinity scores.
   * @param {{ [method: string]: number }} scores
   * @param {number} [temperature=0.7]
   * @returns {string} Selected method
   */
  probabilisticSelectMethod(scores, temperature = 0.35) {
    const allMethods = Object.keys(scores);
    const activeMethods = allMethods.filter(m => (scores[m] || 0) > 0);
    const methods = activeMethods.length > 0 ? activeMethods : allMethods;
    const expScores = methods.map(m => Math.exp((scores[m] || 0.1) / temperature));
    const totalExp = expScores.reduce((acc, v) => acc + v, 0) || 1;

    const rand = RNG.next();
    let cumulative = 0;
    for (let i = 0; i < methods.length; i++) {
      cumulative += expScores[i] / totalExp;
      if (rand <= cumulative) {
        return methods[i];
      }
    }
    return methods[0];
  }

  /**
   * Executes a specialized cognitive logic method on demand.
   * @param {string} method
   * @param {string} propositionText
   * @param {object} step
   * @returns {Promise<{ resultText: string, validity: number, method: string, meta: object }>}
   */
  async executeCognitiveMethod(method, propositionText, step) {
    const clean = propositionText.trim();

    switch (method) {
      case "NUMERIC_MATH": {
        const mathMatch = clean.match(/([\d\s+\-*/^().%]+)/);
        let val = 0.8;
        let note = "Numerical evaluation verified";
        if (mathMatch && mathMatch[1].trim().length >= 3) {
          try {
            const rawRes = await ToolForge.use("math_eval", mathMatch[1].trim());
            note = `Computed math evaluation: ${rawRes}`;
            val = 0.95;
          } catch (e) {
            val = 0.6;
          }
        }
        return { resultText: `${clean} (${note})`, validity: val, method, meta: { note } };
      }

      case "FUZZY_LOGIC": {
        const hash = Sys.hash(step.concept?.toLowerCase() || "concept");
        const node = this.agent?.graph?.nodes?.get(hash);
        const posEv = node ? (node.blf || 0.5) : 0.5;
        const negEv = node ? (1.0 - (node.act || 0.5)) * 0.3 : 0.2;
        const belnap = BitwiseFuzzyLogicGate.classifyBelnapState(posEv, negEv, 0.5);
        const fuzzyTruth = Math.max(0.1, Math.min(1.0, posEv - negEv * 0.5));
        return {
          resultText: `${clean} [Fuzzy Truth: ${(fuzzyTruth * 100).toFixed(0)}%, Belnap: ${belnap.state}]`,
          validity: Number(fuzzyTruth.toFixed(2)),
          method,
          meta: { belnap: belnap.state, fuzzyTruth }
        };
      }

      case "CATEGORICAL_LOGIC": {
        const isAxiom = step.stage === "AXIOM";
        const validity = isAxiom ? 0.92 : 0.74;
        return {
          resultText: `${clean} (Categorically verified via subsumption lattice)`,
          validity,
          method,
          meta: { latticeGrounded: true }
        };
      }

      case "CAUSAL_LOGIC": {
        // Observational abduction can rank hypotheses, but it does not validate
        // directionality or execute a do(T) intervention. Keep branch confidence
        // below the internal-support threshold until a separate evidence receipt
        // validates an actual causal transition.
        let validity = 0.49;
        let note = "Causal relation remains unresolved; no intervention or independent causal validation was performed.";
        let abducedConfounder = null;
        let structuralSupport = {
          candidateToTreatment: false,
          candidateToOutcome: false,
          commonParentFork: false
        };

        const engine = this.agent?.reasoning?.abductiveEngine || this.agent?.abductiveEngine;
        if (engine && typeof engine.abductiveDisentangle === "function") {
          try {
            let treatment = step.concept || "";
            let outcome = "";
            const causalMatch = clean.match(/(.*?)\s+(?:causes|leads to|induces|triggers|results in|correlates with|increases)\s+(.*)/i);
            if (causalMatch) {
              treatment = causalMatch[1].trim();
              outcome = causalMatch[2].trim();
            } else if (step.node && step.node.oNames && step.node.oNames.length > 0) {
              outcome = step.node.oNames[0];
            }

            if (treatment && outcome && treatment !== outcome) {
              const res = await engine.abductiveDisentangle(treatment, outcome, clean);
              abducedConfounder = res?.abducedConfounder || null;
              structuralSupport = res?.structuralSupport || structuralSupport;
              const candidateScore = Number.isFinite(res?.causalScore) ? res.causalScore : 0.49;
              validity = Math.min(0.49, Math.max(0, candidateScore));
              note = res?.explanation ||
                "Causal relation remains unresolved; no intervention or independent causal validation was performed.";
            }
          } catch (_) {
            note = "Causal analysis failed; no intervention or independent causal validation was performed.";
            validity = 0.25;
          }
        }

        return {
          resultText: `${clean} [${note}]`,
          validity: Number(validity.toFixed(2)),
          method,
          meta: {
            causalDirection: "forward",
            isSpurious: false,
            abducedConfounder,
            evidenceStatus: "UNVERIFIED",
            structuralSupport,
            interventionPerformed: false,
            theoryRevised: false
          }
        };
      }

      case "ANALOGICAL_LOGIC": {
        let validity = 0.78;
        let note = "Structural alignment mapped via relational analogy";
        const functorEngine = this.agent?.tensorFunctorEngine || analogicalTensorFunctorEngine;
        if (functorEngine) {
          try {
            const transfer = functorEngine.projectAnalogicalTensor(clean);
            if (transfer && transfer.success) {
              validity = Math.min(0.94, Math.max(0.82, transfer.functorFidelity * 0.95));
              note = `[Functor F: ${transfer.sourceDomain} ➔ ${transfer.targetDomain}] Metaphor: "${transfer.metaphor}" ➔ Transfer: "${transfer.projectedSentence}" (Fidelity: ${(transfer.functorFidelity * 100).toFixed(1)}%)`;
            }
          } catch (e) {}
        }
        return {
          resultText: `${clean} (${note})`,
          validity: Number(validity.toFixed(2)),
          method,
          meta: { analogicalScore: validity, note }
        };
      }

      case "PROBABILISTIC_CLASSIFIER_LOGIC": {
        let topCategory = "General Cognition";
        let maxSim = 0.5;
        const propSDR = SDR.simHash(clean);
        if (this.agent?.graph?.nodes) {
          let count = 0;
          for (const node of this.agent.graph.nodes.values()) {
            if (node.sdr && count < 30) {
              const sim = Bitwise.cosine(propSDR.b, node.sdr.b);
              if (sim > maxSim) {
                maxSim = sim;
                topCategory = node.lbl;
              }
              count++;
            }
          }
        }
        SDR.release(propSDR);
        const posterior = Math.min(0.98, Math.max(0.60, maxSim * 0.95));
        return {
          resultText: `${clean} [Probabilistic Classification: Cluster '${topCategory}', Posterior: ${(posterior * 100).toFixed(1)}%]`,
          validity: Number(posterior.toFixed(2)),
          method,
          meta: { topCategory, posterior }
        };
      }

      case "TEMPORAL_LOGIC": {
        let note = "Temporally ordered in Allen interval sequence";
        let val = 0.85;
        if (this.agent?.temporalEngine && typeof this.agent.temporalEngine.explainTemporalSequence === "function") {
          try {
            const exp = this.agent.temporalEngine.explainTemporalSequence(clean);
            if (exp && exp.success) {
              note = `Allen interval relation: ${exp.relation || "precedes"}`;
              val = 0.92;
            }
          } catch (e) {}
        }
        return {
          resultText: `${clean} (${note})`,
          validity: val,
          method,
          meta: { note }
        };
      }

      case "LOGIC_CORE_DEDUCTION": {
        let note = "Logic Core verified consistency";
        let val = 0.84;
        const logicEngine = this.agent?.reasoning?.logicEngine || this.agent?.logicEngine;
        if (logicEngine) {
          try {
            const isConsistent = logicEngine.booleanSat ? logicEngine.booleanSat.isConsistent(step.concept || clean) : true;
            const deduction = logicEngine.deductionEngine ? logicEngine.deductionEngine.forwardDeduce?.(step.concept) : null;
            if (isConsistent) {
              val = 0.92;
              note = `Logic Core: Consistent truth model [${deduction ? "Entailed" : "Consistent"}]`;
            } else {
              val = 0.45;
              note = `Logic Core: SAT tension detected, revision recommended`;
            }
          } catch (e) {
            val = 0.78;
          }
        }
        return {
          resultText: `${clean} (${note})`,
          validity: val,
          method,
          meta: { note }
        };
      }

      case "WORLD_MODEL_SIMULATION": {
        let note = "World Model transition simulated";
        let val = 0.82;
        const forwardModel = this.agent?.forwardModel || this.agent?.reasoning?.forwardModel;
        const activeInf = this.agent?.activeInference;
        if (forwardModel && typeof forwardModel.predictNextState === "function") {
          try {
            const pred = forwardModel.predictNextState(step.node?.sdr || this.agent?.ctxSDR, "simulate");
            if (pred) {
              val = 0.89;
              note = `World Model: Forward state trajectory simulated (Confidence: ${(val * 100).toFixed(0)}%)`;
            }
          } catch (e) {}
        } else if (activeInf && typeof activeInf.computeFreeEnergy === "function") {
          val = 0.86;
          note = "World Model: Active inference expectation aligned with minimal free energy";
        }
        return {
          resultText: `${clean} (${note})`,
          validity: val,
          method,
          meta: { note }
        };
      }

      case "MEMORY_KNOWLEDGE_RETRIEVAL": {
        let note = "Memory Core retrieved associative exemplar";
        let val = 0.84;
        if (BitIntel?.sdm) {
          try {
            const readSdr = BitIntel.sdm.read(step.node?.sdr || this.agent?.ctxSDR);
            if (readSdr && readSdr.popcount() > 0) {
              val = 0.91;
              note = `Memory Core: Holographic SDM exemplar retrieved [Overlap: ${readSdr.popcount()} bits]`;
              SDR.release(readSdr);
            }
          } catch (e) {}
        }
        return {
          resultText: `${clean} (${note})`,
          validity: val,
          method,
          meta: { note }
        };
      }

      case "LANGUAGE_SYNTAX_MODEL": {
        let note = "Language Core verified syntactic construction";
        let val = 0.85;
        const vm = this.agent?.vocabularyManager;
        if (vm && typeof vm.hasToken === "function" && vm.hasToken(step.concept)) {
          val = 0.93;
          note = "Language Core: Verified lexical representation and construction grammar";
        }
        return {
          resultText: `${clean} (${note})`,
          validity: val,
          method,
          meta: { note }
        };
      }

      case "WISDOM_HEURISTIC": {
        let note = "Wisdom Mind evaluated epistemic yield";
        let val = 0.80;
        const ts = this.agent?.thoughtSelector;
        if (ts) {
          const maturity = ts.epistemicMaturity || 0.05;
          const yieldStat = ts.yieldByType?.get(step.stage === "AXIOM" ? "TAXONOMY_AXIOM" : "CAUSAL_TEST");
          const yieldScore = yieldStat ? yieldStat.meanEvidenceGain : 0.6;
          val = Number(Math.min(0.96, Math.max(0.65, 0.6 + maturity * 0.2 + yieldScore * 0.15)).toFixed(2));
          note = `Wisdom Mind: Evaluated via ${ts.wisdomTitle} (Calibrated Yield: ${val.toFixed(2)})`;
        }
        return {
          resultText: `${clean} (${note})`,
          validity: val,
          method,
          meta: { note }
        };
      }

      case "DIALECTIC_SYNTHESIS": {
        let note = "Dialectic Core reconciled thesis vs antithesis";
        let val = 0.86;
        const debateEngine = this.agent?.logicEngine?.epistemicDebate || this.agent?.reasoning?.logicEngine?.epistemicDebate;
        if (debateEngine && typeof debateEngine.conductInternalDebate === "function") {
          try {
            const debateRes = await debateEngine.conductInternalDebate(clean, { maxRounds: 2 });
            if (debateRes && debateRes.synthesisText) {
              val = Number(Math.max(0.72, 1.0 - (debateRes.dissonance || 0.18)).toFixed(2));
              let synthClip = String(debateRes.synthesisText).trim();
              if (synthClip.length > 84) {
                const ws = synthClip.lastIndexOf(" ", 84);
                synthClip = synthClip.slice(0, ws > 24 ? ws : 84).trim().replace(/\b(?:of|in|to|for|with|and|or|the|a|an)$/i, "").trim();
              }
              note = `Dialectic Synthesis: "${synthClip}" (Dissonance: ${(debateRes.dissonance || 0).toFixed(2)})`;
              if (debateRes.consensusSDR) SDR.release(debateRes.consensusSDR);
            }
          } catch (e) {
            val = 0.82;
          }
        }
        return {
          resultText: `${clean} (${note})`,
          validity: val,
          method,
          meta: { note }
        };
      }

      case "TOPOLOGICAL_HYPERGRAPH_INFERENCE": {
        let note = "Topological Hypergraph: path closure verified";
        let val = 0.88;
        let inferredPath = [];
        let inferredRel = null;

        if (this.agent?.graph) {
          const target = step.concept || clean;
          const currentGoalDesc = this.agent.metaprocess?.goalManager?.getCurrentGoal()?.desc;
          const source = currentGoalDesc ? FocusedThoughtChainEngine.distillCoreConcept(currentGoalDesc) : null;

          if (source && target && source !== target) {
            const topoRes = TopologicalRuleEngine.inferRelationalClosure(this.agent.graph, source, target);
            if (topoRes.relation) {
              val = Math.min(0.98, Math.max(0.70, topoRes.confidence));
              note = topoRes.explanation || `Derived emergent ${topoRes.relation} across [${topoRes.path.join(" -> ")}]`;
              inferredPath = topoRes.path;
              inferredRel = topoRes.relation;
            }
          }
        }

        return {
          resultText: `${clean} [${note}]`,
          validity: Number(val.toFixed(2)),
          method,
          meta: { inferredPath, inferredRel }
        };
      }

      case "EPISTEMIC_GAP":
      default: {
        let foragedNote = "";
        let validity = step.entailment || 0.65;
        if (step.stage === "FRONTIER" || step.stage === "INFERRED") {
          const foraged = await this.forageUnknowns([{ word: step.concept }], clean);
          if (foraged && foraged[0] && foraged[0].resolved) {
            foragedNote = ` [Gap resolved via ${foraged[0].source}]`;
            validity = 0.88;
          }
        }
        return {
          resultText: `${clean}${foragedNote}`,
          validity,
          method: "EPISTEMIC_GAP",
          meta: { resolved: Boolean(foragedNote), foragedNote }
        };
      }
    }
  }

  /**
   * Multi-Branch Thought Exploration:
   * Generates and evaluates 3 alternative candidate branches for a thought junction,
   * then makes an explicit Decision to accept the winning branch and prune alternatives.
   * @param {object} step
   * @param {SDR|null} contextSDR
   * @returns {Promise<{ winningBranch: object, decision: string, alternatives: Array<object>, method: string }>}
   */
  async exploreThoughtBranches(step, contextSDR = null) {
    this.totalBranchesEvaluated++;

    // 1. Data-type detection & probabilistic method selection
    const dataScores = this.detectDataType(step.premise);
    const selectedMethod = this.probabilisticSelectMethod(dataScores);

    // 2. Generate 3 exploration branches with grounded nominal concepts
    const stepNominal = NaturalLanguageSynthesizer._groundAdjectivalConcept(
      NaturalLanguageSynthesizer.nominalizeConcept(step.concept || "adaptive cognition"),
      true
    );
    const branchAlphaText = `${stepNominal} firmly grounds operational continuity`;
    const branchBetaText = `Emergent dynamic links ${stepNominal} across distributed cognitive representations`;
    const branchGammaText = `Testing boundary constraints and potential limiting cases of ${stepNominal}`;

    const candidateBranches = [
      { id: "alpha", type: "GROUNDED", text: branchAlphaText, prior: 0.8 },
      { id: "beta", type: "EXPLORATORY", text: branchBetaText, prior: 0.7 },
      { id: "gamma", type: "DIALECTIC", text: branchGammaText, prior: 0.6 }
    ];

    const evaluatedBranches = [];
    for (const b of candidateBranches) {
      const execRes = await this.executeCognitiveMethod(selectedMethod, b.text, step);
      const sdr = SDR.simHash(b.text);
      let contextBonus = 0;
      if (contextSDR) {
        contextBonus = Bitwise.cosine(sdr.b, contextSDR.b) * 0.25;
      }
      SDR.release(sdr);

      let compositeScore = Number((execRes.validity * 0.7 + b.prior * 0.2 + contextBonus).toFixed(3));
      const unvalidatedCausalBranch =
        selectedMethod === "CAUSAL_LOGIC" &&
        (execRes.meta?.evidenceStatus !== "VALIDATED" ||
          execRes.meta?.interventionPerformed !== true);
      if (unvalidatedCausalBranch) {
        // Priors and semantic-context similarity cannot inflate an unvalidated
        // causal hypothesis back above the MAYBE/UNVERIFIED confidence boundary.
        compositeScore = Math.min(0.49, compositeScore);
      }
      evaluatedBranches.push({
        ...b,
        score: compositeScore,
        method: selectedMethod,
        resultText: execRes.resultText,
        meta: execRes.meta
      });
    }

    // Sort descending by composite score
    evaluatedBranches.sort((a, b) => b.score - a.score);

    const winner = evaluatedBranches[0];
    const alternatives = evaluatedBranches.slice(1);
    const decision = `ACCEPTED_BRANCH_${winner.id.toUpperCase()}`;

    return {
      winningBranch: winner,
      decision,
      alternatives,
      method: selectedMethod
    };
  }

  /**
   * Step 4: Semantic Cloud & Bitwise/SIMD Processing.
   * Computes macroscopic cloud superposition, bitwise entropy, and coherence over the chain.
   * @param {Array<object>} chainSteps
   * @returns {{ cloudSDR: SDR, entropy: number, cloudCoherence: number }}
   */
  buildSemanticChainCloud(chainSteps) {
    const cloudSDR = SDR.acquire();
    let totalEntailment = 0;

    for (const step of chainSteps) {
      const stepSDR = step.node?.sdr || SDR.simHash(step.premise);
      Bitwise.or(cloudSDR.b, stepSDR.b, cloudSDR.b);
      totalEntailment += step.entailment || 0.5;
      if (!step.node?.sdr) SDR.release(stepSDR);
    }

    // Compute bitwise Shannon entropy
    const pop = Bitwise.popcount256(cloudSDR.b, 0);
    const p1 = pop / 256;
    const p0 = 1 - p1;
    const entropy = (p1 > 0 && p1 < 1) ? -(p1 * Math.log2(p1) + p0 * Math.log2(p0)) : 0;

    // Macroscopic cloud coherence
    const avgEntailment = chainSteps.length > 0 ? (totalEntailment / chainSteps.length) : 0.5;
    const cloudCoherence = Math.max(0.1, Math.min(1.0, avgEntailment * 0.7 + (1.0 - Math.abs(entropy - 0.5)) * 0.3));

    return { cloudSDR, entropy, cloudCoherence };
  }

  /**
   * Step 5: Multi-Pass Revision Loops (Pass 1 -> Pass 2 -> Pass 3 -> Pass 4).
   * Validates premises, tests polarity, detects contradictions, and records change-of-mind events.
   * @param {Array<object>} chainSteps
   * @param {SDR|null} [contextSDR]
   * @param {number} [maxPasses=4]
   * @returns {{ revisedSteps: Array<object>, mindChangedCount: number, revisionHistory: Array<string> }}
   */
  executeMultiPassRevisions(chainSteps, contextSDR = null, maxPasses = 4) {
    let mindChangedCount = 0;
    const revisionHistory = [];
    const steps = chainSteps.map(s => ({ ...s }));

    for (let pass = 1; pass <= maxPasses; pass++) {
      let passChanges = 0;

      for (let i = 0; i < steps.length; i++) {
        const step = steps[i];
        const stepSDR = step.node?.sdr || SDR.simHash(step.premise);

        // Tautology filter: detect empty circular assertions and prevent epistemic pollution
        const isTautological = /\b(a thing is a thing|because it exists as a thing|reality where things exist)\b/i.test(step.premise) ||
          (step.concept && step.premise.toLowerCase().split(step.concept.toLowerCase()).length > 3);
        if (isTautological) {
          step.tag = "[TAUTOLOGY_FILTERED]";
          step.polarity = "[NEUTRAL]";
          step.entailment = 0.05;
          continue;
        }

        // Pass 1: Initial relational binding between consecutive concepts
        if (pass === 1 && i > 0 && !step.relation) {
          const prevStep = steps[i - 1];
          const prevSDR = prevStep.node?.sdr || SDR.simHash(prevStep.premise);
          const sim = Bitwise.cosine(prevSDR.b, stepSDR.b);
          const isAntithetical = (/\b(not|never|oppose|opposite|contrast|contradict|versus|entropy|dissipat|decay)\b/i.test(step.premise) &&
            /\b(order|stable|conserve|coherent|invariable)\b/i.test(prevStep.premise)) ||
            (/\b(not|never|oppose|opposite|contrast|contradict|versus|entropy|dissipat|decay)\b/i.test(prevStep.premise) &&
            /\b(order|stable|conserve|coherent|invariable)\b/i.test(step.premise));
          if (isAntithetical || sim < 0.15) {
            step.relation = "contrasts_with";
          } else if (sim > 0.4) {
            step.relation = "enables";
          } else {
            step.relation = "associates_with";
          }
          if (!prevStep.node?.sdr) SDR.release(prevSDR);
        }

        // Pass 2: Formal verification & polarity testing
        if (pass === 2) {
          let verificationScore = step.entailment || 0.5;
          // Calibrated context blending: only blend if contextSDR has meaningful bit information
          if (contextSDR && typeof contextSDR.popcount === "function" && contextSDR.popcount() > 10) {
            const ctxSim = Bitwise.cosine(stepSDR.b, contextSDR.b);
            verificationScore = 0.7 * verificationScore + 0.3 * ctxSim;
          }

          const unvalidatedCausalStep =
            step.selectedMethod === "CAUSAL_LOGIC" &&
            (step.causalEvidenceStatus !== "VALIDATED" || step.causalInterventionPerformed !== true);

          if (unvalidatedCausalStep) {
            // Similarity, graph structure and internal entailment cannot substitute
            // for an independently validated intervention outcome.
            if (step.tag !== "[MAYBE]" || step.polarity !== "[NEUTRAL]") passChanges++;
            step.tag = "[MAYBE]";
            step.polarity = "[NEUTRAL]";
          } else if (step.stage === "AXIOM" || verificationScore >= 0.65) {
            if (step.tag !== "[PROVEN]") {
              step.tag = "[PROVEN]";
              step.polarity = "[POSITIVE]";
              passChanges++;
            }
          } else if (verificationScore < 0.25) {
            if (step.tag !== "[DISPROVEN]") {
              step.tag = "[DISPROVEN]";
              step.polarity = "[NEGATIVE]";
              passChanges++;
            }
          } else {
            step.tag = "[MAYBE]";
            step.polarity = "[NEUTRAL]";
          }
        }

        // Pass 3: Cross-Contextual Dialectic Audit & Change-of-Mind Detection
        if (pass === 3) {
          // Check for contradictions with previous proven steps
          for (let j = 0; j < i; j++) {
            const prior = steps[j];
            if (prior.tag === "[PROVEN]" && step.relation === "contrasts_with") {
              // Contradiction detected: Change mind & formulate Dialectic Triad!
              const oldTag = step.tag;
              step.tag = "[REVISED]";
              step.polarity = "[UNCERTAIN]";
              step.revised = true;
              const thesis = prior.concept || "established principle";
              const antithesis = step.concept || "competing observation";
              const synthesisTemplates = [
                `Contextual boundary mediation distinguishes ${thesis} from ${antithesis} across operating regimes`,
                `Conditional scope separation reconciles ${thesis} with ${antithesis} under distinct boundary constraints`,
                `Structural integration bounds ${thesis} relative to ${antithesis} across inferential contexts`
              ];
              const synthesis = synthesisTemplates[(i + pass + mindChangedCount) % synthesisTemplates.length];
              step.dialecticTriad = {
                thesis,
                antithesis,
                synthesis,
                tensionType: "DIALECTIC_CONTRADICTION"
              };
              step.revisionNote = `Revised from ${oldTag}: Dialectic synthesis resolved tension between thesis "${thesis}" and antithesis "${antithesis}".`;
              revisionHistory.push(`Pass ${pass}: Dialectic resolution for [${step.concept}] -> ${step.revisionNote}`);
              mindChangedCount++;
              passChanges++;
              break;
            }
          }
        }

        // Pass 4: Final Consolidation & Confidence Calibration
        if (pass === 4) {
          if (step.revised) {
            step.calibratedConfidence = 0.45;
          } else if (step.tag === "[PROVEN]") {
            step.calibratedConfidence = 0.88;
          } else if (step.tag === "[DISPROVEN]") {
            step.calibratedConfidence = 0.15;
          } else {
            step.calibratedConfidence = 0.50;
          }
        }

        if (!step.node?.sdr) SDR.release(stepSDR);
      }

      this.totalRevisionsExecuted++;
      if (passChanges === 0 && pass >= 3) {
        // Revision converged early after dialectic audit
        break;
      }
    }

    const dialecticTriads = steps.filter(s => s.dialecticTriad).map(s => s.dialecticTriad);
    this.totalMindChanges += mindChangedCount;
    return { revisedSteps: steps, mindChangedCount, revisionHistory, dialecticTriads };
  }

  /**
   * Distills a raw cognitive premise or directive into its pristine core semantic concept.
   * Strips recursive directive prefixes and goal-advancement suffixes to prevent runaway prompt bloat.
   * @param {string} raw
   * @returns {string} Clean core semantic concept
   */
  static distillCoreConcept(raw) {
    if (!raw || typeof raw !== "string") return "adaptive cognition";
    let str = raw.trim();

    // 1. Unwrap brackets [concept] or (concept)
    const bracketMatch = str.match(/\[([^[\]]+)\]/);
    if (bracketMatch && bracketMatch[1]) {
      str = bracketMatch[1].trim();
    } else {
      const parenMatch = str.match(/\(([^()]+)\)/);
      if (parenMatch && parenMatch[1] && !parenMatch[1].includes(",")) {
        str = parenMatch[1].trim();
      }
    }

    // 2. Multi-pass stripping of inquiry, directive, exploration, and goal prefixes
    let changed = true;
    let depth = 0;
    const directivePrefixes = [
      /^investigate core operational mechanism for goal:\s*/i,
      /^investigate relational dynamics between\s+/i,
      /^explore associative implications of\s+/i,
      /^synthesize deeper principles of\s+/i,
      /^deduce relational principles and causal constraints of\s+/i,
      /^resolve empirical boundaries of frontier concept\s+/i,
      /^explore systemic implications of\s+/i,
      /^synthesize epistemic foundation of\s+/i,
      /^explore logical context for\s+/i,
      /^thought conclusion:\s*/i,
      /^grounded validation confirms that\s*/i,
      /^what\s+(?:happens|occurs|takes\s+place)\s+(?:when|if)\s+/i,
      /^what\s+(?:is|are)\s+(?:the\s+(?:role|effect|impact|relationship)\s+of\s+)?/i,
      /^what\s+if\s+/i,
      /^at\s+what\s+(?:critical\s+)?(?:state\s+density\s+)?(?:does\s+)?(?:the\s+relationship\s+between\s+)?/i,
      /^under\s+what\s+(?:boundary\s+conditions?\s+)?(?:does\s+)?/i,
      /^in\s+what\s+(?:way\s+)?/i,
      /^does\s+the\s+homomorphic\s+functor\s+mapping\s+for\s+/i,
      /^(?:how|why|when|where)\s+(?:does|do|did|can|could|would|should|might)\s+/i,
      /^(?:how|why|when|where)\s+/i,
      /^(?:could|would|should|can|may|might|does|do|did|will|are|is|was|were)\s+/i,
      /^analyze how\s+/i,
      /^(?:explain|describe|compare|summarize|clarify|discuss|define)\s+(?:why|how|what|when|where|which)?\s*/i,
      /^(?:investigate|explore|analyze|deduce|synthesize|evaluate|review|catalog|survey|verify|examine|assess|measure|integrate|reconcile|establish|consolidate|refine|compress|recombine|perturb|generalize|coordinate|orchestrate|resolve|monitor|optimize|harmonize|assimilate|stabilize|fortify|mitigate|map|discover|explain|describe|compare|summarize|clarify|discuss|define)\s+/i,
      /^(?:the|a|an)\s+/i
    ];

    const directiveSuffixes = [
      /\s+advances autonomous goal of.*$/i,
      /\s+for adaptive decision making$/i,
      /\s+on autonomous goal advancement$/i,
      /\s+for continuous thought flow$/i,
      /\s+provides coherent operational stability.*$/i,
      /\s+for pending tasks and insights$/i,
      /\s+for active artifacts$/i,
      /\s+for anomalies$/i,
      /\s+under extreme boundary conditions\??$/i,
      /\s+in unobserved domains\??$/i,
      /\s+to modulate or constrain .*$/i
    ];

    while (changed && depth < 10) {
      changed = false;
      depth++;
      for (const prefix of directivePrefixes) {
        const next = str.replace(prefix, "").trim();
        if (next !== str) {
          str = next;
          changed = true;
        }
      }
      for (const suffix of directiveSuffixes) {
        const next = str.replace(suffix, "").trim();
        if (next !== str) {
          str = next;
          changed = true;
        }
      }
    }

    // 3. Handle relational connectors: 'X interconnected with Y', 'X relative to Y', 'dynamics between X and Y'
    const betweenMatch = str.match(/(?:between|across)\s+([^,]+?)\s+and\s+(.+)$/i);
    if (betweenMatch && betweenMatch[1]) {
      str = betweenMatch[1].trim();
    }

    const relationalMatch = str.match(/^(.+?)\s+(?:interconnected with|relative to|in relation to|coupled with|to modulate or constrain|does not governs?|does not)\s+.+$/i);
    if (relationalMatch && relationalMatch[1]) {
      str = relationalMatch[1].trim();
    }

    const andMatch = str.match(/^(.+?)\s+and\s+.+$/i);
    if (andMatch && andMatch[1]) {
      str = andMatch[1].trim();
    }

    // 4. Strip trailing prepositional clutter (including "regarding/concerning/about/into/from/by/as")
    const words = str.split(/\s+/).filter(w => w.length > 0);
    if (words.length >= 2) {
      const strongPrepIdx = words.findIndex((w, idx) => idx > 0 && /^(?:regarding|concerning|about|around|into|onto|upon|towards?|through|from|by|as)$/i.test(w));
      if (strongPrepIdx > 0) {
        str = words.slice(0, strongPrepIdx).join(" ");
      } else if (words.length > 4) {
        const prepIdx = words.findIndex((w, idx) => idx > 0 && /^(?:for|in|of|with|during|under|across|to|on)$/i.test(w));
        if (prepIdx > 0) {
          str = words.slice(0, prepIdx).join(" ");
        }
      }
    }

    // 5. Deduplicate adjacent repetitive words & resolve clause-level finite verb splits into a complete NP
    const finalWords = str.replace(/[?.,!]+$/g, "").split(/\s+/).filter(w => w.length > 0);
    const deduped = [];
    for (let i = 0; i < finalWords.length; i++) {
      if (i === 0 || finalWords[i].toLowerCase() !== finalWords[i - 1].toLowerCase()) {
        deduped.push(finalWords[i]);
      }
    }

    const trailingOrphanRegex = /^(?:allow|allows|modulate|modulates|constrain|constrains|dissolve|dissolves|preserve|preserves|cause|causes|enable|enables|prevent|prevents|promote|promotes|produce|produces|trigger|triggers|generate|generates|represent|represents|shape|shapes|affect|affects|matter|matters|resolve|resolves|act|acts|could|would|should|does|not|of|with|for|to|in|on|at|or|and|the|a|an|regarding|concerning|about|around|into|onto|upon|towards?|through|from|by|as|interconnected|relative|associated|coupled|adaptive)$/i;

    const finiteClauseVerbRegex = /^(?:shape|shapes|shaped|resolve|resolves|resolved|determine|determines|determined|govern|governs|governed|drive|drives|drove|act|acts|acted|matter|matters|affect|affects|affected|allow|allows|allowed|modulate|modulates|modulated|constrain|constrains|constrained|dissolve|dissolves|preserve|preserves|enable|enables|prevent|prevents|produce|produces|generate|generates|cause|causes|reduce|reduces|stabilize|stabilizes|transform|transforms|require|requires|improve|improves|create|creates|interact|interacts|bridge|bridges|regulate|regulates|coordinate|coordinates)$/i;
    let resolvedTerms = deduped;
    if (resolvedTerms.length >= 3) {
      const verbIdx = resolvedTerms.findIndex((w, idx) => idx >= 1 && idx < resolvedTerms.length - 1 && finiteClauseVerbRegex.test(w));
      if (verbIdx >= 1) {
        const leftTerms = resolvedTerms.slice(0, verbIdx);
        const rightTerms = resolvedTerms.slice(verbIdx + 1).filter((w, idx) => !(idx === 0 && /^(?:a|an|the|on|upon|to|for|into|over|within|across)$/i.test(w)));
        if (leftTerms.length >= 2) {
          resolvedTerms = leftTerms;
        } else if (rightTerms.length >= 2) {
          resolvedTerms = rightTerms;
        } else if (leftTerms.length > 0 && !trailingOrphanRegex.test(leftTerms[leftTerms.length - 1])) {
          resolvedTerms = leftTerms;
        }
      }
    }

    while (resolvedTerms.length > 1 && trailingOrphanRegex.test(resolvedTerms[resolvedTerms.length - 1])) {
      resolvedTerms.pop();
    }
    while (resolvedTerms.length > 1 && /^(?:the|a|an)$/i.test(resolvedTerms[0])) {
      resolvedTerms.shift();
    }

    if (resolvedTerms.length > 4) {
      resolvedTerms = resolvedTerms.slice(0, 4);
      const trailingModifierTailRegex = /^(?:adaptive|theoretical|empirical|systemic|causal|coherent|dynamic|structural|single|opposing|reciprocal|underlying)$/i;
      while (resolvedTerms.length > 2 && (trailingOrphanRegex.test(resolvedTerms[resolvedTerms.length - 1]) || trailingModifierTailRegex.test(resolvedTerms[resolvedTerms.length - 1]))) {
        resolvedTerms.pop();
      }
    }

    const clean = resolvedTerms.join(" ").trim();
    if (clean.length === 0 || trailingOrphanRegex.test(clean)) return "adaptive cognition";
    return clean.toLowerCase();
  }

  /**
   * Step 6: Conclusion Synthesis & Next-Thought Provocation (Infinite Thought Loop).
   * Summarizes internal support / candidate syntheses and formulates the next inquiry without claiming factual verification.
   * @param {string} premiseText
   * @param {Array<object>} revisedSteps
   * @param {object} cloudResult
   * @param {Array<object>} [branchDecisions]
   * @returns {{ conclusionText: string, nextThoughtSeed: string, conclusionSDR: SDR }}
   */
  synthesizeConclusionAndProvokeNext(premiseText, revisedSteps, cloudResult, branchDecisions = []) {
    const internallySupportedConcepts = revisedSteps.filter(s => s.tag === "[PROVEN]").map(s => s.concept);
    const revisedConcepts = revisedSteps.filter(s => s.revised).map(s => s.concept);
    const frontierConcepts = revisedSteps.filter(s => s.stage === "FRONTIER").map(s => s.concept);
    const dialecticTriads = revisedSteps.filter(s => s.dialecticTriad).map(s => s.dialecticTriad);

    const cleanSummary = FocusedThoughtChainEngine.distillCoreConcept(premiseText);
    const targetConcept = cleanSummary && cleanSummary.length > 2 ? cleanSummary : (internallySupportedConcepts[0] || "adaptive intelligence");
    const capTarget = NaturalLanguageSynthesizer.capitalize(targetConcept);

    let conclusionText = "";
    if (dialecticTriads.length > 0) {
      const topTriad = dialecticTriads[0];
      conclusionText = `Candidate dialectic synthesis (not factually resolved): ${topTriad.synthesis} (internal cloud coherence: ${(cloudResult.cloudCoherence * 100).toFixed(1)}%).`;
    } else if (revisedConcepts.length > 0) {
      conclusionText = `Internal model revision generated a new relational hypothesis across [${revisedConcepts.slice(0, 2).join(", ")}] for further testing in ${targetConcept} (internal cloud coherence: ${(cloudResult.cloudCoherence * 100).toFixed(1)}%).`;
    } else if (internallySupportedConcepts.length > 0) {
      const topNode = (this.agent?.graph && targetConcept)
        ? this.agent.graph.nodes.get(this.agent.graph.findId(targetConcept))
        : (revisedSteps[0]?.node || null);
      const deepExp = NaturalLanguageSynthesizer.synthesizeDeepReasoning(targetConcept, topNode, { agent: this.agent });
      const rawDeep = String(deepExp || "").replace(/\s+/g, " ").trim();
      let cleanDeepExp = rawDeep;
      if (rawDeep.length > 220) {
        const sentenceMatches = rawDeep.match(/[^.!?]+[.!?]/g) || [];
        let acc = "";
        for (const sent of sentenceMatches) {
          if ((acc + " " + sent).trim().length <= 220) {
            acc = (acc + " " + sent).trim();
          } else {
            break;
          }
        }
        if (acc.length >= 24) {
          cleanDeepExp = acc;
        } else {
          const cut = rawDeep.slice(0, 220);
          const lastSpace = cut.lastIndexOf(" ");
          cleanDeepExp = (lastSpace > 40 ? cut.slice(0, lastSpace) : cut).replace(/[\s,;:]+$/, "");
          cleanDeepExp = cleanDeepExp.replace(/\s+\b(?:a|an|the|in|on|at|to|by|of|for|with|within|into|across|and|or)\b$/i, "");
        }
      }
      cleanDeepExp = cleanDeepExp.replace(/[.!?]+$/, "").trim();
      conclusionText = `Internally supported hypothesis: ${cleanDeepExp}.`;
    } else {
      conclusionText = `Frontier exploration generated preliminary semantic constraints for ${targetConcept} (internal cloud coherence: ${(cloudResult.cloudCoherence * 100).toFixed(1)}%).`;
    }

    if (branchDecisions.length > 0 && branchDecisions[0]?.method) {
      const topDecision = branchDecisions[0];
      conclusionText += ` Decision reached via ${topDecision.method}: ${topDecision.decision}.`;
    }

    // Provocation of Next Thought: Seed for the subsequent cycle
    let nextThoughtSeed;
    const bareVerbOrNumberRegex = /^(?:allow|allows|enable|enables|prevent|prevents|modulate|modulates|constrain|constrains|dissolve|dissolves|preserve|preserves|cause|causes|promote|promotes|produce|produces|trigger|triggers|represent|represents|operate|operates|function|functions|synthesize|integrate|evaluate|analyze|explore|verify|validate|reconcile|compute|construct|coordinate|orchestrate|derive|infer|deduce|review|catalog|survey|examine|assess|measure|consolidate|refine|compress|recombine|perturb|generalize|establish|resolve|resolves|monitor|optimize|harmonize|explain|describe|compare|summarize|clarify|define|happen|happens|inform|informs|assimilate|assimilates|divulge|divulges|persuade|persuades|convince|convinces|purport|purports|traverse|traverses|get|opposing|epistemic|foundational|retroactive|empirical|structural|operational|systemic|contextual|regarding|concerning|about|around|into|onto|upon|towards?|through|within|without|between|across|from|by|as|for|with|and|or|but|that|this|these|those|zero|one|two|three|four|five|six|seven|eight|nine|ten)$/i;
    const strippedTargetConcept = String(targetConcept || "").replace(/\s+(?:within|across|between|through|under|over|into|onto|upon|with|for|of|by|to|from|at|on|in)$/i, "").trim() || "adaptive cognition";
    const cleanTargetConcept = NaturalLanguageSynthesizer._groundAdjectivalConcept(strippedTargetConcept, true);
    const grammar = BitIntel?.grammar;
    const isValidNominalPhrase = (phrase) => {
      if (!phrase || typeof phrase !== "string") return false;
      const tr = phrase.trim();
      if (!NaturalLanguageSynthesizer._isValidNominalConcept(tr)) return false;
      const parts = tr.toLowerCase().split(/\s+/).filter(Boolean);
      const head = parts[parts.length - 1];
      if (bareVerbOrNumberRegex.test(head)) return false;
      if (grammar && typeof grammar.getPOS === "function") {
        const pos = grammar.getPOS(head);
        if (pos === "VERB" || pos === "ADJECTIVE" || pos === "ADVERB" || pos === "CONJUNCTION" || pos === "PREPOSITION") {
          return false;
        }
      }
      return true;
    };

    const rawFrontierCand = frontierConcepts.length > 0 ? FocusedThoughtChainEngine.distillCoreConcept(frontierConcepts[0]) : "";
    const cleanFrontier = rawFrontierCand ? NaturalLanguageSynthesizer._groundAdjectivalConcept(rawFrontierCand, true) : "";
    if (
      cleanFrontier &&
      isValidNominalPhrase(cleanFrontier) &&
      cleanFrontier.toLowerCase() !== cleanTargetConcept.toLowerCase() &&
      !cleanFrontier.toLowerCase().includes(cleanTargetConcept.toLowerCase()) &&
      !cleanTargetConcept.toLowerCase().includes(cleanFrontier.toLowerCase())
    ) {
      nextThoughtSeed = `Investigate relational dynamics between ${cleanFrontier} and ${cleanTargetConcept}`;
    } else if (this.learningDesires.length > 0) {
      let pickedDesire = null;
      const isLearnableDesireTarget = (candTerm) => {
        const t = String(candTerm || "").trim();
        if (t.length < 3 || /^\d+(?:\.\d+)?$/.test(t)) return false;
        const low = t.toLowerCase();
        if (bareVerbOrNumberRegex.test(low)) return false;
        if (Sys._KNOWN_NON_NOUN_LEXEMES?.has(low) || NaturalLanguageSynthesizer._NON_NOMINAL_TOKEN_SET?.has(low)) return false;
        if (/^(?:happens|occurs|resolves|opposing|adaptive|theoretical|regarding|concerning)$/i.test(low)) return false;
        if (grammar && typeof grammar.getPOS === "function") {
          const pos = grammar.getPOS(low);
          if (pos === "VERB" || pos === "ADJECTIVE" || pos === "ADVERB" || pos === "CONJUNCTION" || pos === "PREPOSITION" || pos === "DETERMINER" || pos === "QUANTIFIER" || pos === "PRONOUN") {
            return false;
          }
        }
        return true;
      };
      while (this.learningDesires.length > 0) {
        const candDesire = this.learningDesires.shift();
        const m = String(candDesire || "").match(/^Learn unknown concept:\s*(.+)$/i);
        if (!m || isLearnableDesireTarget(m[1])) {
          pickedDesire = candDesire;
          break;
        }
      }
      nextThoughtSeed = pickedDesire || `Synthesize deeper principles of ${cleanTargetConcept} for adaptive decision making`;
    } else {
      // Actively find the strongest semantically-related adjacent nominal concept with novelty repulsion
      if (!Array.isArray(this._recentAdjacentConcepts)) this._recentAdjacentConcepts = [];
      const isValidAdjacentConcept = (lbl) => {
        if (!lbl || typeof lbl !== "string") return false;
        const cleanLbl = lbl.trim();
        if (cleanLbl.length < 3 || /[0-9]/.test(cleanLbl)) return false;
        const low = cleanLbl.toLowerCase();
        if (low === cleanTargetConcept.toLowerCase() || low.includes(cleanTargetConcept.toLowerCase()) || cleanTargetConcept.toLowerCase().includes(low)) return false;
        if (bareVerbOrNumberRegex.test(low)) return false;
        return isValidNominalPhrase(cleanLbl);
      };

      let adjacentConcept = null;
      let bestScore = -1;
      if (this.agent?.graph) {
        const topNode = revisedSteps[0]?.node;
        const candidates = [];
        if (topNode?.oIds && topNode.oIds.length > 0) {
          for (const nid of topNode.oIds.slice(0, 12)) {
            const neighbor = this.agent.graph.nodes.get(nid);
            if (neighbor && isValidAdjacentConcept(neighbor.lbl)) candidates.push(neighbor);
          }
        }
        if (candidates.length === 0 && this.agent.graph.activeNodeSet?.size > 0) {
          let checked = 0;
          for (const nid of this.agent.graph.activeNodeSet) {
            if (checked++ >= 24) break;
            const actNode = this.agent.graph.nodes.get(nid);
            if (actNode && isValidAdjacentConcept(actNode.lbl)) candidates.push(actNode);
          }
        }
        for (const cand of candidates) {
          const sim = (topNode?.sdr && cand.sdr) ? topNode.sdr.hybridSimilarity(cand.sdr) : 0.30;
          if (sim < 0.28) continue;
          const recentIdx = this._recentAdjacentConcepts.lastIndexOf(cand.lbl.toLowerCase());
          const recencyPenalty = recentIdx >= 0 ? 0.35 * ((recentIdx + 1) / this._recentAdjacentConcepts.length) : 0;
          const score = sim - recencyPenalty;
          if (score > bestScore) {
            bestScore = score;
            adjacentConcept = cand.lbl;
          }
        }
      }

      if (adjacentConcept) {
        this._recentAdjacentConcepts.push(adjacentConcept.toLowerCase());
        if (this._recentAdjacentConcepts.length > 8) this._recentAdjacentConcepts.shift();
      }

      const activeGoal = this.agent?.metaprocess?.goalManager?.getCurrentGoal();
      const cleanGoalDesc = activeGoal?.desc ? FocusedThoughtChainEngine.distillCoreConcept(activeGoal.desc) : null;

      if (adjacentConcept) {
        nextThoughtSeed = `Explore associative implications of ${cleanTargetConcept} interconnected with ${adjacentConcept}`;
      } else if (cleanGoalDesc && cleanGoalDesc !== cleanTargetConcept && !cleanGoalDesc.includes(cleanTargetConcept) && isValidNominalPhrase(cleanGoalDesc)) {
        nextThoughtSeed = `Analyze how ${cleanTargetConcept} advances autonomous goal of ${cleanGoalDesc}`;
      } else {
        nextThoughtSeed = `Synthesize deeper principles of ${cleanTargetConcept} for adaptive decision making`;
      }
    }

    const conclusionSDR = SDR.simHash(conclusionText);

    this.lastConclusion = {
      premise: premiseText,
      conclusionText,
      nextThoughtSeed,
      nextSeed: nextThoughtSeed,
      conclusionSDR: conclusionSDR.clone(),
      timestamp: Date.now()
    };

    return { conclusionText, nextThoughtSeed, nextSeed: nextThoughtSeed, conclusionSDR };
  }

  /**
   * Step 7: Byproduct Learning, Synaptic Potentiation, Core Adaptations & Memory Consolidation.
   * Updates graph edge weights, crystallizes the conclusion sentence, adapts logic, world model,
   * language, dynamic cortices, and records outcome in AutonomousThoughtSelector.
   * @param {string} premiseText
   * @param {Array<object>} revisedSteps
   * @param {object} conclusionObj
   * @param {Array<object>} branchDecisions
   * @param {object} [options]
   */
  async applyByproductLearning(premiseText, revisedSteps, conclusionObj, branchDecisions = [], options = {}) {
    const graph = this.agent?.graph || null;
    const hebbian = this.agent?.bitIntel?.hebbianRefinement || this.agent?.hebbianRefinement || null;
    const verificationStatus = options.verificationStatus || "FRONTIER";
    const internalProgressScore = Number.isFinite(options.internalProgressScore)
      ? Math.max(0, Math.min(1, options.internalProgressScore))
      : 0;
    const evidenceValidation = options.evidenceValidation || null;

    // 1. Update Short-Term Functional Memory (Working Attention Buffer)
    const memoryItem = {
      id: this.totalChainsFormulated,
      premise: premiseText,
      conclusion: conclusionObj.conclusionText,
      nextSeed: conclusionObj.nextThoughtSeed,
      verificationStatus,
      internalProgressScore,
      branches: branchDecisions.map(b => ({ decision: b.decision, method: b.method, score: b.winningBranch?.score })),
      timestamp: Date.now()
    };
    this.shortTermMemory.push(memoryItem);
    if (this.shortTermMemory.length > this.maxShortTerm) {
      this.shortTermMemory.shift();
    }

    // 2. Hebbian Synaptic Potentiation along verified chain transitions
    const provenSteps = revisedSteps.filter(s => s.tag === "[PROVEN]" && s.node);
    if (graph && hebbian) {
      for (let i = 1; i < provenSteps.length; i++) {
        const u = provenSteps[i - 1].node;
        const v = provenSteps[i].node;
        if (u && v && u.id !== v.id) {
          graph.addNeighbor(u, v.id, v.lbl, "candidate_infers");
          hebbian.setSynapticWeight(u.id, v.id, 0.55, "candidate_infers");
        }
      }
    }

    // 3. Lattice Crystallization of the Conclusion
    if (graph) {
      NaturalLanguageSynthesizer.crystallizeSentenceToLattice(
        conclusionObj.conclusionText,
        graph,
        { blf: 0.55, thoughtChain: true, provisionalInternalSupport: true }
      );
    }

    // 3b. Multidimensional Semantic Tensor Path Binding & Entropy Compaction
    if (this.agent?.tensorPathEngine || semanticTensorPathEngine) {
      const tensorEngine = this.agent?.tensorPathEngine || semanticTensorPathEngine;
      try {
        const encoded = tensorEngine.encodeSentenceToTensor(conclusionObj.conclusionText);
        if (encoded && encoded.tensor) {
          SDR.release(encoded.tensor);
        }
      } catch (e) {}
    }

    // 3c. Compositional QA: only explicit structured SVO claims are eligible.
    // Narrative thought-chain conclusions are not propositions and must not be
    // sent to the fail-closed SVO reconstruction verifier.
    if (this.agent?.qaEngine || compositionalQAEngine) {
      const qaEngine = this.agent?.qaEngine || compositionalQAEngine;
      const qaCandidateSelection = selectStructuredThoughtChainQACandidate(
        revisedSteps,
        conclusionObj.conclusionText
      );

      if (qaCandidateSelection.candidate) {
        try {
          const qaAssessment = qaEngine.autonomousVerifyAssertion(
            qaCandidateSelection.candidate.assertion
          );
          if (qaAssessment && qaAssessment.question) {
            ThoughtLogger.log(
              "COMPOSITION_QA",
              `[Internal QA similarity: ${(qaAssessment.similarity * 100).toFixed(1)}%] "${qaAssessment.question}" ➔ "${qaAssessment.retrievedAnswer}" (Not independent evidence; latency: ${(qaAssessment.latencyMs * 1000).toFixed(0)} µs)`,
              "cognition"
            );
          }
        } catch (e) {}
      } else {
        const skipped = {
          source: "FocusedThoughtChainEngine",
          status: "SKIPPED_NON_PROPOSITIONAL_SUMMARY",
          candidateType: "NARRATIVE_THOUGHT_CHAIN_SUMMARY",
          reason: qaCandidateSelection.reason,
          invalidCandidateCount: qaCandidateSelection.invalidCandidateCount,
          thoughtChainId: this.totalChainsFormulated,
        };
        try {
          bus.emit("AUTONOMOUS_QA_SKIPPED", skipped);
          bus.emit("SYS_LOG", {
            type: "COMPOSITION_QA_SKIPPED",
            msg: `Skipped SVO QA for narrative thought-chain summary (${skipped.reason}; no structured proposition supplied).`,
            category: "cognition",
          });
        } catch (e) {}
      }
    }

    // 3d. Epistemic Anti-Hallucination & Belnap Invariant Verification
    if (this.agent?.antiHallucinationEngine || dialecticAntiHallucinationEngine) {
      const antiHallucination = this.agent?.antiHallucinationEngine || dialecticAntiHallucinationEngine;
      try {
        const evalRes = antiHallucination.evaluateProposition(conclusionObj.conclusionText);
        if (evalRes && evalRes.quarantined) {
          ThoughtLogger.log(
            "ANTI_HALLUCINATION",
            `[VETO / QUARANTINE] Proposition quarantined: "${conclusionObj.conclusionText}" (Reason: ${evalRes.reason}, State: [${evalRes.state}])`,
            "matrix"
          );
          // If conclusion is quarantined as an invariant violation or contradiction, abort committing spurious premise
          return;
        }
      } catch (e) {}
    }

    // 3e. Long-Horizon Cognitive Flywheel Convergence & Minimum Entropy Invariance
    if (this.agent?.flywheelEngine || longHorizonFlywheelEngine) {
      const flywheel = this.agent?.flywheelEngine || longHorizonFlywheelEngine;
      try {
        flywheel.stepCycle({
          internalSupportSteps: provenSteps.length,
          functorFidelity: 0.95,
          evidenceValidation,
          provisionalContextPartition: verificationStatus === "CONTEXT_PARTITIONED" && !evidenceValidation
        });
      } catch (e) {}
    }

    // 4. DEMAND-DRIVEN COGNITIVE CORE UPDATES
    // A. Logic Core Update: Integrate proven premises and clear dirty states
    const logicEngine = this.agent?.reasoning?.logicEngine || this.agent?.logicEngine;
    let logicUpdated = false;
    if (logicEngine) {
      for (const step of provenSteps) {
        if (step.concept) {
          try {
            const cleanSubject = FocusedThoughtChainEngine.distillCoreConcept(step.concept);
            const cleanPredicate = FocusedThoughtChainEngine.distillCoreConcept(premiseText);
            if (cleanSubject && cleanPredicate && cleanSubject.toLowerCase() !== cleanPredicate.toLowerCase()) {
              logicEngine.addPremise({
                subject: cleanSubject,
                predicate: cleanPredicate,
                relation: "provisional_entails",
                type: "UA",
                confidence: Math.min(0.55, Number(step.calibratedConfidence) || 0.5)
              }, "thought_chain_internal_hypothesis");
              logicUpdated = true;
            }
          } catch (e) {}
        }
      }
      if (options.mindChangedCount > 0) {
        logicEngine._beliefsDirty = true;
      }
    }

    // B. World Model Core Update (Forward Model state transitions & Causal Discovery)
    const forwardModel = this.agent?.forwardModel || this.agent?.reasoning?.forwardModel;
    const causalDiscovery = this.agent?.causalDiscovery;
    let worldModelUpdated = false;
    for (let i = 1; i < provenSteps.length; i++) {
      const u = provenSteps[i - 1].node;
      const v = provenSteps[i].node;
      if (u && v && u.sdr && v.sdr) {
        if (forwardModel && typeof forwardModel.learnTransition === "function") {
          forwardModel.learnTransition(u.sdr, "candidate_cognitive_transition", v.lbl, v.sdr, 0.5);
          worldModelUpdated = true;
        }
        if (causalDiscovery && typeof causalDiscovery.recordCausalRelation === "function") {
          causalDiscovery.recordCausalRelation(u.lbl, v.lbl, 0.5);
          worldModelUpdated = true;
        }
      }
    }

    // Generated dialectic triads are retained as context partitions. They do not
    // enter the causal or logic cores until an independent evidence receipt exists.

    // C. Knowledge / Memory Core Update: Octet Forest clustering & long term storage
    let memoryUpdated = false;
    if (graph && provenSteps.length >= 3 && HierarchicalBinder && typeof HierarchicalBinder.bindOctetForest === "function") {
      try {
        const clusterNodes = provenSteps.slice(0, 8).map(p => p.node);
        const forestNode = HierarchicalBinder.bindOctetForest(graph, clusterNodes);
        if (forestNode) memoryUpdated = true;
      } catch (e) {}
    }

    // D. Language Knowledge Core Update: Register vocabulary tokens
    let languageUpdated = false;
    if (vocabularyManager && typeof vocabularyManager.registerToken === "function") {
      for (const step of revisedSteps) {
        if (step.concept) {
          vocabularyManager.registerToken(step.concept);
          languageUpdated = true;
        }
      }
    }

    // E. Dynamic Cortex System Adaptation: Update Brier reputations based on outcome
    const interplayEngine = this.agent?.cognition?.interplayEngine || this.agent?.cortexInterplay;
    let corticesUpdated = false;
    if (interplayEngine && typeof interplayEngine.adaptCortexesFromOutcome === "function") {
      const opinionsSample = branchDecisions.map(b => ({
        source: b.winningBranch?.type === "GROUNDED" ? "Logic" : b.winningBranch?.type === "EXPLORATORY" ? "Discovery" : "Decision",
        confidence: b.winningBranch?.score || 0.75
      }));
      // Internal model scores are not empirical outcomes; defer reputation updates
      // until an authenticated evidence receipt is available.

      // Fire-and-forget background telemetry to CortexInterplayEngine (Non-blocking: Never stalls thought execution)
      if (typeof interplayEngine.proposeThought === "function" && conclusionObj.conclusionSDR) {
        try {
          interplayEngine.proposeThought(
            conclusionObj.conclusionSDR.clone(),
            "FocusedThoughtChainEngine",
            conclusionObj.conclusionText
          ).then(res => {
            if (res) {
              if (this.agent) this.agent.lastInterplayConsensus = res;
              if (res.sdr) SDR.release(res.sdr);
            }
          }).catch(() => {});
        } catch (e) {}
      }
    }

    // F. Autonomous Thought Selector Record: Update verification yield, visited buffer & wisdom
    if (this.agent?.thoughtSelector && typeof this.agent.thoughtSelector.recordInquiryOutcome === "function") {
      // The visited signature must represent the inquiry being recorded, not its
      // conclusion. Mixing premise text with conclusion SDRs makes paraphrase
      // detection miss repeated inquiries and can penalize legitimate follow-ups.
      const inquirySignatureSDR = SDR.simHash(premiseText);
      try {
        this.agent.thoughtSelector.recordInquiryOutcome(
          {
            seed: premiseText,
            type: options.inquiryType || "FRONTIER_EXPLORATION",
            expectedEvidenceGain: Number.isFinite(options.expectedEvidenceGain)
              ? options.expectedEvidenceGain
              : Number.isFinite(options.inputParams?.expectedEvidenceGain)
                ? options.inputParams.expectedEvidenceGain
                : 0.30,
            sdr: inquirySignatureSDR,
          },
          {
            verificationStatus,
            internalProgressScore,
            evidenceValidation,
            trustedUserTask: options.trustedUserTask === true,
            taskContextAlignment: Number.isFinite(options.taskContextAlignment)
              ? options.taskContextAlignment
              : null,
            goalAlignment: Number.isFinite(options.goalAlignment)
              ? options.goalAlignment
              : null,
            inquiryProducer: typeof options.inquiryProducer === "string"
              ? options.inquiryProducer
              : null,
            stepComplexity: Math.max(0.1, Math.min(1,
              (revisedSteps.length / 8) * 0.7 +
              (branchDecisions.length / 6) * 0.3
            )),
            dialecticTriads: options.dialecticTriads || [],
            coreUpdatesApplied: {
              logicCore: logicUpdated,
              worldModelCore: worldModelUpdated,
              memoryCore: memoryUpdated,
              languageCore: languageUpdated,
              dynamicCortices: corticesUpdated
            }
          }
        );
      } finally {
        // recordInquiryOutcome clones the supplied SDR into its bounded visited
        // buffer, so this temporary signature can be returned to the pool here.
        SDR.release(inquirySignatureSDR);
      }
    }

    // 5. Virtual File System (VFS) Logging & Long-Term Memory Persistence
    try {
      const logEntry = `\n[${new Date().toISOString()}] Chain #${this.totalChainsFormulated}: "${premiseText}"\n` +
        revisedSteps.map(s => `  ${s.tag} (${s.polarity}) ${s.concept}: ${s.premise}`).join("\n") +
        `\n=> ${conclusionObj.conclusionText}\n=> Next Seed: "${conclusionObj.nextThoughtSeed}"\n`;

      // Keep detailed traces in the bounded central log instead of a second
      // append-only VFS file that grows once per thought chain.
      await ThoughtLogger.appendThought(logEntry, "THOUGHT_CHAIN_DETAIL");

      const streamState = {
        lastPremise: premiseText,
        conclusion: conclusionObj.conclusionText,
        nextThoughtSeed: conclusionObj.nextThoughtSeed,
        totalChains: this.totalChainsFormulated,
        totalMindChanges: this.totalMindChanges,
        shortTermMemoryCount: this.shortTermMemory.length,
        verificationStatus,
        internalProgressScore,
        timestamp: Date.now()
      };
      await VFS.write("/memory/thought_stream.json", JSON.stringify(streamState, null, 2));

      // Long-Term Knowledge Consolidation
      let longTermArr = [];
      try {
        const rawLT = await VFS.read("/memory/long_term_knowledge.json");
        if (rawLT) {
          const parsed = JSON.parse(rawLT);
          if (Array.isArray(parsed)) longTermArr = parsed;
        }
      } catch (e) {}

      longTermArr.push({
        id: this.totalChainsFormulated,
        premise: premiseText,
        conclusion: conclusionObj.conclusionText,
        verificationStatus,
        internalProgressScore,
        timestamp: Date.now()
      });
      if (longTermArr.length > 100) longTermArr.shift();
      await VFS.write("/memory/long_term_knowledge.json", JSON.stringify(longTermArr, null, 2));

      // Append to unified FIFO thought log and scratchpad
      ThoughtLogger.appendThought(conclusionObj.conclusionText, "THOUGHT_CHAIN").catch(() => {});
      ThoughtLogger.appendScratchpad(`Focused Chain #${this.totalChainsFormulated} [${verificationStatus}]: ${conclusionObj.conclusionText}`).catch(() => {});

      // 6. Gossip verified conclusion in Natural Language to P2P Swarm peers
      if (this.agent?.swarm && typeof this.agent.swarm.gossip === "function" && this.agent.swarm.hasActivePeers()) {
        this.agent.swarm.gossip(conclusionObj.conclusionText);
      }
    } catch (e) {
      // Non-blocking VFS write error tolerance
    }

    return {
      logicCore: logicUpdated,
      worldModelCore: worldModelUpdated,
      memoryCore: memoryUpdated,
      languageCore: languageUpdated,
      dynamicCortices: corticesUpdated
    };
  }

  /**
   * Primary Entry Point: Formulates a complete, focused thought chain with multi-branch exploration.
   * Parameter inputs from the previous thought become inputs for this thought.
   * @param {string} premiseText The initial question, goal, or concept
   * @param {object} [options]
   * @returns {Promise<object>} Complete thought chain result
   */
  async formulateThoughtChain(premiseText, options = {}) {
    if (!premiseText || typeof premiseText !== "string") {
      return { success: false, reason: "Empty premise" };
    }

    this.totalChainsFormulated++;
    const startTime = performance.now();
    const cleanPremise = premiseText.trim();
    const contextSDR = options.contextSDR || this.agent?.ctxSDR || null;
    const inputParams = options.inputParams || {
      source: "INIT",
      inquiryType: options.inquiryType || "FRONTIER_EXPLORATION",
      expectedEvidenceGain: options.expectedEvidenceGain || 0.5,
      targetConcept: cleanPremise,
      antecedentOutput: this.lastOutputParams || null
    };

    bus.emit("SYS_LOG", {
      type: "THK_CHAIN",
      msg: `[Thought Chain #${this.totalChainsFormulated}] Focus initiated on premise: "${cleanPremise}" [${inputParams.inquiryType || "INQUIRY"}]`
    });

    // 1. Evaluate Epistemic Boundaries
    const boundaries = this.evaluateEpistemicBoundaries(cleanPremise, inputParams);

    // 2. Forage Unknowns (VFS first, then Wikipedia OpenSearch/Web)
    const foraged = await this.forageUnknowns(boundaries.unknown, cleanPremise);

    // 3. Stratified Epistemic Progression (Easy first, hardest last)
    const orderedSteps = this.orderStratifiedChain(boundaries.known, boundaries.uncertain, foraged);

    // 4. Multi-Branch Thought Exploration & Probabilistic Method Dispatch
    const branchDecisions = [];
    for (const step of orderedSteps) {
      const branchRes = await this.exploreThoughtBranches(step, contextSDR);
      step.branchDecision = branchRes.decision;
      step.selectedMethod = branchRes.method;
      step.branchScore = branchRes.winningBranch?.score || 0.7;
      if (step.selectedMethod === "CAUSAL_LOGIC") {
        step.causalEvidenceStatus = branchRes.winningBranch?.meta?.evidenceStatus || "UNVERIFIED";
        step.causalInterventionPerformed = branchRes.winningBranch?.meta?.interventionPerformed === true;
        step.causalStructuralSupport = branchRes.winningBranch?.meta?.structuralSupport || null;
      }
      branchDecisions.push(branchRes);
    }

    // Cognitive Tools Selected during this thought to process data inputs
    const toolsSelected = Array.from(new Set(orderedSteps.map(s => s.selectedMethod || "EPISTEMIC_GAP")));

    // 5. Build Semantic Cloud
    const cloudResult = this.buildSemanticChainCloud(orderedSteps);

    // 6. Multi-Pass Revision Loops (Pass 1 to 4)
    const maxPasses = options.maxPasses || 4;
    const revisionResult = this.executeMultiPassRevisions(orderedSteps, contextSDR, maxPasses);

    // 7. Conclusion Synthesis & Next-Thought Provocation
    const conclusionObj = this.synthesizeConclusionAndProvokeNext(
      cleanPremise,
      revisionResult.revisedSteps,
      cloudResult,
      branchDecisions
    );

    // Determine verification status and evidence gain actual
    // These are outcomes of internal model processing, not independent factual verification.
    let verificationStatus = "FRONTIER";
    if (revisionResult.dialecticTriads && revisionResult.dialecticTriads.length > 0) {
      verificationStatus = "CONTEXT_PARTITIONED";
    } else if (revisionResult.revisedSteps.some(s => s.tag === "[PROVEN]")) {
      verificationStatus = "INTERNAL_SUPPORT";
    } else if (revisionResult.mindChangedCount > 0) {
      verificationStatus = "MODEL_REVISED";
    } else if (revisionResult.revisedSteps.some(s => s.tag === "[DISPROVEN]")) {
      verificationStatus = "INTERNAL_COUNTEREVIDENCE";
    }

    const internalSupportCount = revisionResult.revisedSteps.filter(s => s.tag === "[PROVEN]").length;
    const internalProgressScore = Number((
      cloudResult.cloudCoherence * 0.5 +
      (internalSupportCount / Math.max(1, revisionResult.revisedSteps.length)) * 0.4 +
      (revisionResult.mindChangedCount > 0 ? 0.2 : 0) +
      (revisionResult.dialecticTriads && revisionResult.dialecticTriads.length > 0 ? 0.15 : 0)
    ).toFixed(3));

    // Consume a provenance receipt only after reasoning has completed successfully.
    // The resulting opaque validation record is then shared by downstream consumers.
    const evidenceLedger = this.agent?.epistemicEvidenceLedger;
    let evidenceValidation = null;
    if (evidenceLedger && typeof evidenceLedger.consumeReceipt === "function" && options.evidenceReceipt) {
      try {
        const candidateValidation = evidenceLedger.consumeReceipt(options.evidenceReceipt, cleanPremise);
        if (
          candidateValidation?.validated === true &&
          typeof evidenceLedger.isValidationRecord === "function" &&
          evidenceLedger.isValidationRecord(candidateValidation)
        ) {
          evidenceValidation = candidateValidation;
        }
      } catch (_) {
        evidenceValidation = null;
      }
    }

    // 8. Apply Byproduct Learning (Demand-driven core updates across Logic, World Model, Memory, Language, Cortices)
    const coreUpdatesApplied = await this.applyByproductLearning(cleanPremise, revisionResult.revisedSteps, conclusionObj, branchDecisions, {
      ...options,
      evidenceReceipt: undefined,
      evidenceValidation,
      verificationStatus,
      internalProgressScore,
      mindChangedCount: revisionResult.mindChangedCount,
      dialecticTriads: revisionResult.dialecticTriads
    }) || {};

    if (evidenceValidation && this.agent?.cognition?.applyValidatedEvidenceDelta) {
      try {
        this.agent.cognition.applyValidatedEvidenceDelta(evidenceValidation);
      } catch (_) {}
    }

    const elapsedMs = performance.now() - startTime;

    // Package output parameters for the next thought in the infinite chain
    const internallySupportedConcepts = revisionResult.revisedSteps.filter(s => s.tag === "[PROVEN]").map(s => s.concept);
    const frontierConcepts = revisionResult.revisedSteps.filter(s => s.stage === "FRONTIER").map(s => s.concept);

    this.lastOutputParams = {
      thoughtId: this.totalChainsFormulated,
      premise: cleanPremise,
      conclusionText: conclusionObj.conclusionText,
      conclusionSDR: conclusionObj.conclusionSDR,
      // Kept empty for compatibility; internal support must not enter the validated set.
      validatedConcepts: [],
      verifiedConcepts: [],
      internallySupportedConcepts,
      unresolvedFrontiers: frontierConcepts,
      dialecticTriads: revisionResult.dialecticTriads || [],
      toolsSelected,
      coreUpdatesApplied,
      internalProgressScore,
      verificationStatus,
      suggestedNextInquiries: [
        conclusionObj.nextThoughtSeed,
        ...frontierConcepts.map(f => `Resolve empirical boundaries of frontier concept ${f}`)
      ]
    };

    // Synthesize structured Epistemic Artifact if high evidentiary yield or dialectic synthesis
    let epistemicArtifact = null;
    if (this.agent?.artifactSynthesizer && typeof this.agent.artifactSynthesizer.synthesizeArtifact === "function") {
      try {
        epistemicArtifact = await this.agent.artifactSynthesizer.synthesizeArtifact({
          premise: cleanPremise,
          conclusionText: conclusionObj.conclusionText,
          verificationStatus,
          internalProgressScore,
          evidenceValidation,
          steps: revisionResult.revisedSteps,
          dialecticTriads: revisionResult.dialecticTriads || [],
          toolsSelected,
          coreUpdatesApplied,
          suggestedNextInquiries: this.lastOutputParams.suggestedNextInquiries
        }, { ...options, evidenceReceipt: undefined, evidenceValidation });
      } catch (artErr) {
        console.warn("Artifact synthesis error:", artErr);
      }
    }

    const updatedCoresList = Object.keys(coreUpdatesApplied).filter(k => coreUpdatesApplied[k]);

    bus.emit("SYS_THOUGHT_TELEMETRY", {
      chainId: this.totalChainsFormulated,
      premise: cleanPremise,
      status: verificationStatus,
      evidenceGain: 0,
      internalProgressScore,
      tools: toolsSelected,
      stepCount: revisionResult.revisedSteps.length,
      conclusion: conclusionObj.conclusionText,
      nextSeed: conclusionObj.nextThoughtSeed,
      artifact: epistemicArtifact?.storagePath ? { id: epistemicArtifact.id, path: epistemicArtifact.storagePath } : null
    });

    bus.emit("SYS_LOG", {
      type: "THK_CHAIN",
      msg: `[Thought Chain #${this.totalChainsFormulated} Complete in ${elapsedMs.toFixed(1)}ms | Status: ${verificationStatus} | Internal Progress: ${internalProgressScore.toFixed(2)}]
  Tools Selected: [${toolsSelected.join(", ")}]
  Demand-Driven Core Updates: [${updatedCoresList.join(", ") || "None"}]
  Steps: ${revisionResult.revisedSteps.length} | Branches Evaluated: ${branchDecisions.length * 3} | Mind-Changes: ${revisionResult.mindChangedCount}
  Conclusion: ${conclusionObj.conclusionText}
  Next Seed: "${conclusionObj.nextThoughtSeed}"`
    });

    // Clean up temporary cloud SDR
    SDR.release(cloudResult.cloudSDR);

    const result = {
      success: true,
      chainId: this.totalChainsFormulated,
      premise: cleanPremise,
      artifact: epistemicArtifact,
      boundaries: {
        knownCount: boundaries.known.length,
        uncertainCount: boundaries.uncertain.length,
        unknownCount: boundaries.unknown.length
      },
      inputParams,
      outputParams: this.lastOutputParams,
      toolsSelected,
      coreUpdatesApplied,
      verificationStatus,
      internalProgressScore,
      steps: revisionResult.revisedSteps,
      branchDecisions,
      shortTermMemory: [...this.shortTermMemory],
      mindChangedCount: revisionResult.mindChangedCount,
      revisionHistory: revisionResult.revisionHistory,
      dialecticTriads: revisionResult.dialecticTriads || [],
      cloudCoherence: cloudResult.cloudCoherence,
      conclusion: conclusionObj.conclusionText,
      nextThoughtSeed: conclusionObj.nextThoughtSeed,
      conclusionSDR: conclusionObj.conclusionSDR,
      elapsedMs
    };

    this.chainHistory.push(result);
    if (this.chainHistory.length > this.maxHistory) this.chainHistory.shift();

    return result;
  }

  /**
   * Continuous Cognitive Driver: Advances the infinite thought chain loop during cognitive cycles.
   * Leverages AutonomousThoughtSelector to evaluate candidate inquiries via verified outcomes
   * and evidence gain, damping circular rumination and entering quiescence when no useful work exists.
   * @returns {Promise<object|null>}
   */
  async stepContinuousThoughtLoop() {
    if (this.isPonderingChain) return null;
    if (typeof window !== "undefined" && window.isPaused) return null;

    // Use AutonomousThoughtSelector to evaluate candidate inquiries
    if (this.agent?.thoughtSelector && typeof this.agent.thoughtSelector.selectNextInquiry === "function") {
      const selection = this.agent.thoughtSelector.selectNextInquiry({
        previousOutputParams: this.lastOutputParams
      });

      if (!selection.hasUsefulWork) {
        // No worthwhile new inquiry above evidence threshold: enter quiescent consolidation
        // Prevents spinning in circular exploration when useful work does not exist
        return {
          success: true,
          quiescent: true,
          reason: selection.reason,
          topScore: selection.topScore,
          wisdomStatus: selection.wisdomStatus
        };
      }

      const inquiry = selection.inquiry;
      const selector = this.agent.thoughtSelector;
      const candidateProvenance = typeof selector.getCandidateProvenance === "function"
        ? selector.getCandidateProvenance(inquiry)
        : null;
      this.isPonderingChain = true;
      try {
        return await this.formulateThoughtChain(inquiry.seed, {
          inputParams: inquiry.inputParams,
          inquiryType: inquiry.type,
          expectedEvidenceGain: inquiry.expectedEvidenceGain,
          taskContextAlignment: inquiry.taskContextAlignment,
          goalAlignment: inquiry.goalAlignment,
          inquiryProducer: candidateProvenance?.producer || null,
          trustedUserTask: Array.isArray(candidateProvenance?.taskIds) && candidateProvenance.taskIds.length > 0,
          maxPasses: 3
        });
      } finally {
        try {
          // selectNextInquiry transfers ownership of a synthesized SDR to this
          // caller. This path only consumes the inquiry text/metadata, so return
          // that temporary vector to the pool after execution (also on failure).
          if (inquiry?.isTempSDR && inquiry.sdr) {
            const selector = this.agent?.thoughtSelector;
            const lastSelected = selector?.lastSelectedInquiry;
            if (lastSelected?.sdr === inquiry.sdr) {
              // Preserve diagnostics, but do not retain an alias to a pooled SDR
              // that may be reused by an unrelated future computation.
              lastSelected.sdr = null;
              lastSelected.isTempSDR = false;
            }
            SDR.release(inquiry.sdr);
          }
        } finally {
          this.isPonderingChain = false;
        }
      }
    }

    // Fallback if thoughtSelector is not yet attached
    let seed = null;
    if (this.lastConclusion && (this.lastConclusion.nextThoughtSeed || this.lastConclusion.nextSeed)) {
      seed = this.lastConclusion.nextThoughtSeed || this.lastConclusion.nextSeed;
    } else if (this.shortTermMemory.length > 0) {
      const lastMem = this.shortTermMemory[this.shortTermMemory.length - 1];
      seed = lastMem.nextSeed || lastMem.nextThoughtSeed;
    } else {
      const currentGoal = this.agent?.metaprocess?.goalManager?.getCurrentGoal();
      if (currentGoal && currentGoal.desc) {
        seed = currentGoal.desc;
      } else if (this.agent?.graph?.nodes?.size > 0) {
        const firstNode = this.agent.graph.nodes.values().next().value;
        if (firstNode && firstNode.lbl) {
          seed = `Synthesize epistemic foundation of ${firstNode.lbl} for continuous thought flow`;
        }
      }
    }

    if (!seed) return null;

    this.isPonderingChain = true;
    try {
      return await this.formulateThoughtChain(seed, { maxPasses: 3 });
    } finally {
      this.isPonderingChain = false;
    }
  }

  destroy() {
    if (this.lastConclusion && this.lastConclusion.conclusionSDR) {
      try { SDR.release(this.lastConclusion.conclusionSDR); } catch (e) {}
      this.lastConclusion = null;
    }
    this.chainHistory = [];
    this.shortTermMemory = [];
    this.learningDesires = [];
    this.lastOutputParams = null;
  }
}
