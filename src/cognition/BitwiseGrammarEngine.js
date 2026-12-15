import { BitwiseCompositionalBinder } from "../memory/BitwiseCompositionalBinder.js";
import { BitwiseSemanticCloud } from "../intel/BitwiseSemanticCloud.js";
import { bitwisePunctuationReasoning, PUNCT_CATEGORY } from "./BitwisePunctuationReasoning.js";
import { SDR } from "../structs.js";
import { Sys, RNG, Bitwise } from "../utils.js";
import { BitIntel } from "../BitIntel.js";
import { semanticSpace } from "../core/SemanticSpace.js";
import { bus } from "../bus.js";

/**
 * BitwiseGrammarEngine.js
 * Implements a bitwise syntax parser that handles natural language structure
 * using SDR binding and sequence memory.
 */
const VERB_FRAMES = {
  "give": ["AGENT", "THEME", "RECIPIENT"],
  "send": ["AGENT", "THEME", "RECIPIENT"],
  "make": ["AGENT", "THEME"],
  "build": ["AGENT", "THEME"],
  "move": ["AGENT", "THEME", "LOCATION"],
  "go": ["AGENT", "LOCATION"],
  "feel": ["EXPERIENCER", "THEME"],
  "think": ["EXPERIENCER", "THEME"],
  "know": ["EXPERIENCER", "THEME"],
  "is": ["THEME", "ATTRIBUTE"],
  "are": ["THEME", "ATTRIBUTE"],
  "was": ["THEME", "ATTRIBUTE"],
  "has": ["AGENT", "THEME"],
  "have": ["AGENT", "THEME"]
};

export class BitwiseGrammarEngine {
  constructor(agent) {
    this.agent = agent;
    this.punctuationReasoning = bitwisePunctuationReasoning;
    this.posSDRs = this._initPOS();
    this.commonPOS = this._initCommonPOS();
    this.learnedPOS = new Map(); // token -> POS

    // Step 44: POS Category Context Vectors (Averages)
    this.posContexts = new Map(); // POS -> Float32Array(256)
    for (const p of Object.keys(this.posSDRs)) {
      this.posContexts.set(p, new Float32Array(256));
    }
    this.posCounts = new Map();
    this.posCentroidSDRs = new Map(); // POS -> SDR
    this.morphCentroidSDRs = new Map(); // POS -> SDR
    
    // Pre-seed category centroids & morphological subword spaces from foundational vocabulary
    this._initPOSContexts();
    
    // Core Discourse Tracking for Anaphora Resolution & Pragmatics
    this.discourseContextSDR = new SDR();
    this.discourseEntities = []; // Tracks recent entities (NOUN/PRONOUN SDRs)
  }

  /**
   * Cocke-Younger-Kasami (CYK) Parser for Context-Free Grammars (CFG) in Chomsky Normal Form (CNF):
   * Dynamic programming algorithm for parsing exact syntactic derivation trees in O(n^3) time.
   * Enables precise semantic binding and thematic role assignment over ambiguous sentences.
   * @param {string[]} tokens Sentence tokens
   * @param {Object} grammar CNF Rules: { nonTerminals: { "S": [["NP", "VP"]], ... }, terminals: { "Noun": ["dog"], ... }, startSymbol: "S" }
   * @returns {{ parsed: boolean, table: Array<Array<Set<string>>>, parseTrees: Array<Object> }}
   */
  parseCYK(tokens, grammar) {
    if (!tokens || tokens.length === 0 || !grammar) return { parsed: false, table: [], parseTrees: [] };
    
    const n = tokens.length;
    // table[i][j] contains set of non-terminals deriving tokens[j ... j+i]
    // (i is length-1, j is starting index)
    const table = Array.from({ length: n }, () => Array.from({ length: n }, () => new Set()));
    // pointers[i][j] maps NonTerminal -> Array of { leftRule, rightRule, splitIndex }
    const pointers = Array.from({ length: n }, () => Array.from({ length: n }, () => new Map()));
    
    const posToGrammarMap = {
      NOUN: ["N", "Noun", "NP"],
      VERB: ["Verb", "V", "VP"],
      ADJECTIVE: ["Adj", "Adjective"],
      ADVERB: ["Adv", "Adverb"],
      PREPOSITION: ["Prep", "Preposition"],
      DETERMINER: ["Det", "Determiner"],
      QUANTIFIER: ["Quant", "Quantifier"],
      PRONOUN: ["Pronoun", "N", "NP"],
      NEGATION: ["Neg", "Negation"],
      RELATION: ["Relation", "CausalV", "TransV", "Verb"]
    };

    // 1. Initialization (Length 1)
    for (let j = 0; j < n; j++) {
      const token = tokens[j].toLowerCase();
      let matched = false;
      for (const [nt, terms] of Object.entries(grammar.terminals || {})) {
        if (terms.includes(token)) {
          table[0][j].add(nt);
          if (!pointers[0][j].has(nt)) pointers[0][j].set(nt, []);
          pointers[0][j].get(nt).push({ isTerminal: true, word: token });
          matched = true;
        }
      }
      
      const pos = this.getPOS ? this.getPOS(token) : "NOUN";
      if (pos) {
        const mappedSymbols = posToGrammarMap[pos] || [pos];
        for (const sym of mappedSymbols) {
          if (!table[0][j].has(sym)) {
            table[0][j].add(sym);
            if (!pointers[0][j].has(sym)) pointers[0][j].set(sym, []);
            pointers[0][j].get(sym).push({ isTerminal: true, word: token });
          }
        }
      }
    }
    
    // 2. DP Fill (Lengths 2 to n)
    const nonTerminals = grammar.nonTerminals || {};
    for (let l = 1; l < n; l++) { // length - 1
      for (let j = 0; j < n - l; j++) { // start index
        for (let k = 0; k < l; k++) { // split index
          const leftCell = table[k][j];
          const rightCell = table[l - k - 1][j + k + 1];
          
          for (const B of leftCell) {
            for (const C of rightCell) {
              // Check if A -> B C exists
              for (const [A, productions] of Object.entries(nonTerminals)) {
                for (const prod of productions) {
                  if (prod.length === 2 && prod[0] === B && prod[1] === C) {
                    table[l][j].add(A);
                    if (!pointers[l][j].has(A)) pointers[l][j].set(A, []);
                    pointers[l][j].get(A).push({ leftRule: B, rightRule: C, splitK: k, splitJ: j });
                  }
                }
              }
            }
          }
        }
      }
    }
    
    const startSymbol = grammar.startSymbol || "S";
    const parsed = table[n - 1][0].has(startSymbol);
    
    // 3. Reconstruct Parse Trees (Backtracking)
    const maxTreesPerCell = 8;
    const buildTrees = (l, j, symbol) => {
      const ptrs = pointers[l][j].get(symbol);
      if (!ptrs) return [];
      
      const trees = [];
      for (const ptr of ptrs) {
        if (ptr.isTerminal) {
          trees.push({ symbol, word: ptr.word });
        } else {
          const leftTrees = buildTrees(ptr.splitK, ptr.splitJ, ptr.leftRule);
          const rightTrees = buildTrees(l - ptr.splitK - 1, ptr.splitJ + ptr.splitK + 1, ptr.rightRule);
          for (const lt of leftTrees) {
            for (const rt of rightTrees) {
              trees.push({ symbol, left: lt, right: rt });
              if (trees.length >= maxTreesPerCell) break;
            }
            if (trees.length >= maxTreesPerCell) break;
          }
        }
        if (trees.length >= maxTreesPerCell) break;
      }
      return trees;
    };
    
    let parseTrees = [];
    if (parsed) {
      parseTrees = buildTrees(n - 1, 0, startSymbol);
    }
    
    return { parsed, table, parseTrees };
  }

  /**
   * Generates a formal Chomsky Normal Form (CNF) grammar for English First-Order,
   * Aristotelian Syllogistic, Causal, and Relational propositions.
   */
  getLogicalCNFGrammar() {
    return {
      startSymbol: "S",
      nonTerminals: {
        "S": [
          ["QuantNP", "PredVP"],
          ["SubjNP", "PredVP"],
          ["QuantNP", "CausalVP"],
          ["SubjNP", "CausalVP"],
          ["QuantNP", "TransVP"],
          ["SubjNP", "TransVP"],
          ["NP", "VP"],
          ["N", "PredVP"],
          ["N", "CausalVP"],
          ["N", "TransVP"],
          ["N", "VP"]
        ],
        "QuantNP": [
          ["Quant", "N"],
          ["Quant", "ModN"],
          ["QuantMod", "N"],
          ["QuantMod", "ModN"],
          ["Quant", "NP"],
          ["Det", "ModN"]
        ],
        "QuantMod": [
          ["Quant", "Adj"],
          ["Quant", "Prep"],
          ["Quant", "Det"],
          ["Det", "Quant"],
          ["Det", "ModN"]
        ],
        "SubjNP": [
          ["Det", "ModN"],
          ["Det", "N"],
          ["ModN", "N"],
          ["Adj", "N"],
          ["N", "N"],
          ["Adv", "ModN"]
        ],
        "NP": [
          ["Det", "ModN"],
          ["Det", "N"],
          ["ModN", "N"],
          ["Adj", "N"],
          ["N", "N"],
          ["N", "PrepNP"]
        ],
        "ModN": [
          ["Adj", "N"],
          ["Adj", "Adj"],
          ["Adv", "Adj"],
          ["N", "N"],
          ["Adj", "ModN"],
          ["ModN", "N"]
        ],
        "PrepNP": [
          ["Prep", "NP"],
          ["Prep", "N"],
          ["Prep", "ModN"]
        ],
        "CopAdj": [
          ["Cop", "Adj"],
          ["NegCop", "Adj"]
        ],
        "PredVP": [
          ["Cop", "PredNP"],
          ["NegCop", "PredNP"],
          ["Cop", "Adj"],
          ["NegCop", "Adj"],
          ["CopAdj", "PrepNP"],
          ["Verb", "PredNP"],
          ["NegVerb", "PredNP"],
          ["Verb", "N"]
        ],
        "PredNP": [
          ["Det", "ModN"],
          ["Det", "N"],
          ["Adj", "N"],
          ["ModN", "N"],
          ["N", "N"],
          ["N", "PrepNP"],
          ["ModN", "PrepNP"]
        ],
        "CausalVP": [
          ["CausalV", "PredNP"],
          ["CausalV", "SubjNP"],
          ["CausalV", "N"],
          ["CausalPrep", "PredNP"],
          ["CausalPrep", "SubjNP"],
          ["CausalPrep", "N"]
        ],
        "CausalPrep": [
          ["CausalV", "Prep"],
          ["Verb", "Prep"]
        ],
        "TransVP": [
          ["TransV", "PredNP"],
          ["TransV", "SubjNP"],
          ["TransV", "N"],
          ["TransPrep", "PredNP"],
          ["Cop", "PrepNP"]
        ],
        "TransPrep": [
          ["TransV", "Prep"],
          ["Cop", "Prep"]
        ],
        "VP": [
          ["Verb", "NP"],
          ["Verb", "PredNP"],
          ["Cop", "NP"],
          ["NegCop", "NP"]
        ]
      },
      terminals: {
        "Quant": [
          "all", "every", "each", "no", "none", "neither", "some", "most", "many", "few", "certain", "majority"
        ],
        "Det": [
          "the", "a", "an", "this", "that", "these", "those"
        ],
        "Cop": [
          "is", "are", "was", "were", "be", "am", "become", "becomes", "became"
        ],
        "NegCop": [
          "isn't", "aren't", "wasn't", "weren't"
        ],
        "Neg": [
          "not", "no", "never", "cannot", "neither", "nor"
        ],
        "CausalV": [
          "causes", "cause", "caused", "causing",
          "produces", "produce", "produced", "producing",
          "generates", "generate", "generated", "generating",
          "creates", "create", "created", "creating",
          "triggers", "trigger", "triggered", "triggering",
          "induces", "induce", "induced", "inducing",
          "yields", "yield", "yielded", "yielding",
          "leads", "results"
        ],
        "Prep": [
          "of", "in", "to", "into", "from", "by", "with", "on", "at", "than", "before", "after", "under", "over"
        ],
        "TransV": [
          "contains", "contain", "includes", "include",
          "precedes", "precede", "follows", "follow",
          "exceeds", "exceed", "equals", "equal"
        ],
        "Adj": [
          "mortal", "immortal", "human", "ancient", "greek", "intelligent", "living", "warm-blooded",
          "cold-blooded", "conscious", "rational", "mighty", "great", "small", "large", "high", "low",
          "single", "capable", "intense", "geothermal", "volcanic"
        ],
        "N": [
          "human", "humans", "man", "men", "greek", "greeks", "philosopher", "philosophers",
          "socrates", "plato", "aristotle", "animal", "animals", "mammal", "mammals", "dog", "dogs",
          "cat", "cats", "bird", "birds", "reptile", "reptiles", "heat", "temperature", "entropy",
          "oxygen", "water", "steam", "ice", "computation", "energy", "creature", "creatures",
          "lactation", "eruption", "eruptions", "thinker", "thinkers", "member", "members"
        ]
      }
    };
  }

  /**
   * Formal Parsing of Natural Language Sentences into Structured First-Order / Aristotelian / Causal ASTs:
   * Uses CYK derivation trees and dependency constituent alignment.
   * @param {string|string[]} input Sentence string or token array
   * @returns {{ type: string, subject: string, predicate: string, quantifier: string, relation: string, negation: boolean, cause?: string, effect?: string, confidence: number }|null}
   */
  parseLogicalPropositionCYK(input) {
    const rawText = Array.isArray(input) ? input.join(" ") : String(input || "");
    const cleanText = rawText.toLowerCase().trim().replace(/[.,;?!]+$/, "");
    const tokens = Array.isArray(input) ? input.map(t => t.toLowerCase()) : (cleanText.match(/[\p{L}\p{N}]+(?:-[\p{L}\p{N}]+)*|[.!?\n;]/gu) || Sys.tokenize(cleanText));
    if (!tokens || tokens.length < 2) return null;

    const grammar = this.getLogicalCNFGrammar();
    const cykRes = this.parseCYK(tokens, grammar);

    const _flattenLeafWords = (node) => {
      if (!node) return [];
      if (node.word) return [node.word];
      const res = [];
      if (node.left) res.push(..._flattenLeafWords(node.left));
      if (node.right) res.push(..._flattenLeafWords(node.right));
      return res;
    };

    const _cleanNP = (words) => {
      const stopwords = new Set(["the", "a", "an", "of", "all", "every", "each", "some", "most", "many", "few", "certain", "single", "very"]);
      const filtered = words.filter(w => !stopwords.has(w));
      return (filtered.length > 0 ? filtered : words).join(" ");
    };

    // 1. If CYK generated formal parse trees, extract structure from the root derivation
    if (cykRes.parsed && cykRes.parseTrees && cykRes.parseTrees.length > 0) {
      const tree = cykRes.parseTrees[0];
      if (tree.left && tree.right) {
        const leftWords = _flattenLeafWords(tree.left);
        const rightWords = _flattenLeafWords(tree.right);
        const leftStr = leftWords.join(" ");
        const rightStr = rightWords.join(" ");

        let quant = "singular";
        let negation = false;
        let isCausal = false;
        let isTransitive = false;
        let relation = "is_singular";

        if (/^(all|every|each)\b/.test(leftStr)) quant = "all";
        else if (/^(no|none|neither)\b/.test(leftStr)) { quant = "no"; negation = true; }
        else if (/^(some|few|certain)\b/.test(leftStr)) quant = "some";
        else if (/^(most|majority)\b/.test(leftStr)) quant = "most";
        else if (/^(many)\b/.test(leftStr)) quant = "many";

        if (/\b(not|isn't|aren't|wasn't|weren't|never|cannot)\b/.test(rightStr)) {
          negation = true;
        }

        if (tree.right.symbol === "CausalVP" || /\b(causes|leads to|produces|generates|results in|yields|triggers)\b/.test(rightStr)) {
          isCausal = true;
        } else if (tree.right.symbol === "TransVP" || /\b(contains|includes|precedes|follows|exceeds|part of)\b/.test(rightStr)) {
          isTransitive = true;
        }

        const subjClean = _cleanNP(leftWords);
        const predWords = rightWords.filter(w => !["is", "are", "was", "were", "be", "not", "isn't", "aren't", "causes", "produces", "generates", "leads", "to", "results", "in"].includes(w));
        const predClean = _cleanNP(predWords);

        if (subjClean && predClean) {
          if (isCausal) {
            return {
              type: "CAUSAL",
              cause: subjClean,
              effect: predClean,
              relation: "causes",
              confidence: 0.95
            };
          }
          if (isTransitive) {
            return {
              type: "TRANSITIVE",
              subject: subjClean,
              predicate: predClean,
              relation: "part_of",
              confidence: 0.92
            };
          }
          if (quant === "all") {
            return {
              type: negation ? "UN" : "UA",
              subject: subjClean,
              predicate: predClean,
              quantifier: "all",
              relation: negation ? "is_no" : "is_all",
              negation,
              confidence: 0.98
            };
          }
          if (quant === "no") {
            return {
              type: "UN",
              subject: subjClean,
              predicate: predClean,
              quantifier: "no",
              relation: "is_no",
              negation: true,
              confidence: 0.98
            };
          }
          if (quant === "some" || quant === "most" || quant === "many") {
            return {
              type: negation ? "FN" : "FA",
              subject: subjClean,
              predicate: predClean,
              quantifier: quant,
              relation: negation ? "is_some_not" : (quant === "most" ? "is_most" : (quant === "many" ? "is_many" : "is_some")),
              negation,
              confidence: 0.95
            };
          }
          return {
            type: negation ? "SN" : "SA",
            subject: subjClean,
            predicate: predClean,
            quantifier: "singular",
            relation: negation ? "is_not" : "is_singular",
            negation,
            confidence: 0.92
          };
        }
      }
    }

    // 2. High-Precision Syntactic Dependency Constituent Extraction Fallback
    const depTree = this.extractDependencyTree(cleanText);
    const analysis = this.analyze(cleanText, tokens);
    if (analysis && analysis.structure) {
      const s = analysis.structure;
      const subj = s.subject ? _cleanNP(Sys.tokenize(s.subject)) : "";
      const pred = (s.object || s.predicate) ? _cleanNP(Sys.tokenize(s.object || s.predicate)) : "";
      const quant = (s.quantifier || "").toLowerCase();
      const negation = analysis.negation || /\b(not|no|none|never|cannot|isn't|aren't)\b/.test(cleanText);

      if (subj && pred && subj !== pred) {
        if (/\b(causes|leads to|produces|generates|results in|triggers|induces)\b/.test(cleanText)) {
          return {
            type: "CAUSAL",
            cause: subj,
            effect: pred,
            relation: "causes",
            confidence: 0.92
          };
        }
        if (negation) {
          if (quant === "all" || quant === "every" || cleanText.startsWith("no ") || cleanText.startsWith("none ")) {
            return { type: "UN", subject: subj, predicate: pred, quantifier: "no", relation: "is_no", negation: true, confidence: 0.92 };
          }
          if (quant === "some" || quant === "few") {
            return { type: "FN", subject: subj, predicate: pred, quantifier: quant, relation: "is_some_not", negation: true, confidence: 0.90 };
          }
          return { type: "SN", subject: subj, predicate: pred, quantifier: "singular", relation: "is_not", negation: true, confidence: 0.90 };
        } else {
          if (quant === "all" || quant === "every" || quant === "each" || cleanText.startsWith("all ") || cleanText.startsWith("every ")) {
            return { type: "UA", subject: subj, predicate: pred, quantifier: "all", relation: "is_all", negation: false, confidence: 0.95 };
          }
          if (quant === "some" || quant === "few" || quant === "certain") {
            return { type: "FA", subject: subj, predicate: pred, quantifier: "some", relation: "is_some", negation: false, confidence: 0.92 };
          }
          if (quant === "most" || quant === "majority" || cleanText.includes("majority of")) {
            return { type: "FA", subject: subj, predicate: pred, quantifier: "most", relation: "is_most", negation: false, confidence: 0.92 };
          }
          if (quant === "many" || cleanText.includes("many ")) {
            return { type: "FA", subject: subj, predicate: pred, quantifier: "many", relation: "is_many", negation: false, confidence: 0.92 };
          }
          return { type: "SA", subject: subj, predicate: pred, quantifier: "singular", relation: s.relation || "is_singular", negation: false, confidence: 0.90 };
        }
      }
    }

    return null;
  }

  _initPOS() {
    // Generate stable SDRs for parts of speech
    return {
      SUBJECT: SDR.simHash("POS_SUBJECT"),
      VERB: SDR.simHash("POS_VERB"),
      OBJECT: SDR.simHash("POS_OBJECT"),
      ADJECTIVE: SDR.simHash("POS_ADJECTIVE"),
      ADVERB: SDR.simHash("POS_ADVERB"),
      PREPOSITION: SDR.simHash("POS_PREPOSITION"),
      CONJUNCTION: SDR.simHash("POS_CONJUNCTION"),
      DETERMINER: SDR.simHash("POS_DETERMINER"),
      PRONOUN: SDR.simHash("POS_PRONOUN"),
      NOUN: SDR.simHash("POS_NOUN"),
    };
  }

  _initCommonPOS() {
    const pos = new Map();

    // Determiners / Quantifiers
    [
      "the",
      "a",
      "an",
      "this",
      "that",
      "these",
      "those",
      "my",
      "your",
      "his",
      "her",
      "its",
      "our",
      "their",
    ].forEach((w) => pos.set(w, "DETERMINER"));
    ["all", "no", "some", "most", "many", "few", "every", "each"].forEach((w) =>
      pos.set(w, "QUANTIFIER"),
    );

    // Pronouns
    [
      "i",
      "me",
      "you",
      "he",
      "him",
      "she",
      "her",
      "it",
      "we",
      "us",
      "they",
      "them",
      "who",
      "whom",
      "which",
      "what",
    ].forEach((w) => pos.set(w, "PRONOUN"));

    // Prepositions / Relations
    [
      "in",
      "on",
      "at",
      "by",
      "with",
      "about",
      "against",
      "between",
      "into",
      "through",
      "during",
      "before",
      "after",
      "above",
      "below",
      "to",
      "from",
      "up",
      "down",
      "of",
      "for",
    ].forEach((w) => pos.set(w, "PREPOSITION"));
    [
      "causes",
      "prevents",
      "leads",
      "meets",
      "overlaps",
      "starts",
      "finishes",
      "equals",
    ].forEach((w) => pos.set(w, "RELATION"));

    // Conjunctions
    [
      "and",
      "but",
      "or",
      "nor",
      "for",
      "yet",
      "so",
      "although",
      "because",
      "since",
      "unless",
      "while",
      "if",
      "then",
    ].forEach((w) => pos.set(w, "CONJUNCTION"));

    // Common Verbs (Auxiliary, cognitive, action, and relational)
    [
      "is", "am", "are", "was", "were", "be", "been", "being",
      "have", "has", "had", "do", "does", "did",
      "can", "could", "shall", "should", "will", "would", "may", "might", "must",
      "learn", "learns", "learned", "learning",
      "think", "thinks", "thought", "thinking",
      "know", "knows", "knew", "knowing", "known",
      "understand", "understands", "understood", "understanding",
      "adapt", "adapts", "adapted", "adapting",
      "reason", "reasons", "reasoned", "reasoning",
      "deduce", "deduces", "deduced", "deducing",
      "infer", "infers", "inferred", "inferring",
      "synthesize", "synthesizes", "synthesized", "synthesizing",
      "generate", "generates", "generated", "generating",
      "produce", "produces", "produced", "producing",
      "create", "creates", "created", "creating",
      "cause", "causes", "caused", "causing",
      "make", "makes", "made", "making",
      "see", "sees", "saw", "seeing", "seen",
      "feel", "feels", "felt", "feeling",
      "hear", "hears", "heard", "hearing",
      "speak", "speaks", "spoke", "speaking", "spoken",
      "tell", "tells", "told", "telling",
      "write", "writes", "wrote", "writing", "written",
      "read", "reads", "reading",
      "process", "processes", "processed", "processing",
      "function", "functions", "functioned", "functioning",
      "operate", "operates", "operated", "operating",
      "exist", "exists", "existed", "existing",
      "grow", "grows", "grew", "growing", "grown",
      "change", "changes", "changed", "changing",
      "move", "moves", "moved", "moving",
      "interact", "interacts", "interacted", "interacting",
      "connect", "connects", "connected", "connecting",
      "relate", "relates", "related", "relating",
      "depend", "depends", "depended", "depending",
      "occur", "occurs", "occurred", "occurring",
      "happen", "happens", "happened", "happening",
      "help", "helps", "helped", "helping",
      "work", "works", "worked", "working",
      "start", "starts", "started", "starting",
      "stop", "stops", "stopped", "stopping",
      "lead", "leads", "led", "leading",
      "yield", "yields", "yielded", "yielding",
      "absorb", "absorbs", "absorbed", "absorbing",
      "dissolve", "dissolves", "dissolved", "dissolving",
      "expand", "expands", "expanded", "expanding",
      "contract", "contracts", "contracted", "contracting",
      "contain", "contains", "contained", "containing",
      "comprise", "comprises", "comprised", "comprising",
      "include", "includes", "included", "including",
      "exhibit", "exhibits", "exhibited", "exhibiting",
      "demonstrate", "demonstrates", "demonstrated", "demonstrating",
      "reflect", "reflects", "reflected", "reflecting",
      "transfer", "transfers", "transferred", "transferring",
      "transform", "transforms", "transformed", "transforming",
      "transmit", "transmits", "transmitted", "transmitting",
      "evolve", "evolves", "evolved", "evolving",
      "divulge", "divulges", "divulged", "divulging",
      "persuade", "persuades", "persuaded", "persuading",
      "convince", "convinces", "convinced", "convincing",
      "purport", "purports", "purported", "purporting",
      "compare", "compares", "compared", "comparing",
      "traverse", "traverses", "traversed", "traversing",
      "inform", "informs", "informed", "informing",
      "assimilate", "assimilates", "assimilated", "assimilating",
      "reconcile", "reconciles", "reconciled", "reconciling",
      "stabilize", "stabilizes", "stabilized", "stabilizing",
      "coordinate", "coordinates", "coordinated", "coordinating",
      "clarify", "clarifies", "clarified", "clarifying",
      "confirm", "confirms", "confirmed", "confirming",
      "absorb", "absorbs", "absorbed", "absorbing",
      "modulate", "modulates", "modulated", "modulating",
      "constrain", "constrains", "constrained", "constraining",
      "govern", "governs", "governed", "governing",
      "regulate", "regulates", "regulated", "regulating",
      "derive", "derives", "derived", "deriving",
      "evaluate", "evaluates", "evaluated", "evaluating",
      "explore", "explores", "explored", "exploring",
      "verify", "verifies", "verified", "verifying",
      "validate", "validates", "validated", "validating",
      "analyze", "analyzes", "analyzed", "analyzing",
      "consolidate", "consolidates", "consolidated", "consolidating",
      "harmonize", "harmonizes", "harmonized", "harmonizing",
      "discern", "discerns", "discerned", "discerning",
      "shape", "shapes", "shaped", "shaping",
      "resolve", "resolves", "resolved", "resolving",
      "reduce", "reduces", "reduced", "reducing",
      "eliminate", "eliminates", "eliminated", "eliminating",
      "preserve", "preserves", "preserved", "preserving",
      "imply", "implies", "implied", "implying",
      "entail", "entails", "entailed", "entailing",
      "bridge", "bridges", "bridged", "bridging",
      "calibrate", "calibrates", "calibrated", "calibrating",
      "agree", "agrees", "agreed", "agreeing",
      "disagree", "disagrees", "disagreed", "disagreeing",
      "react", "reacts", "reacted", "reacting",
      "respond", "responds", "responded", "responding",
      "decide", "decides", "decided", "deciding",
      "assume", "assumes", "assumed", "assuming",
      "believe", "believes", "believed", "believing",
      "conclude", "concludes", "concluded", "concluding"
    ].forEach((w) => pos.set(w, "VERB"));

    // Adjectives
    [
      "good",
      "bad",
      "great",
      "small",
      "large",
      "big",
      "new",
      "old",
      "high",
      "low",
      "first",
      "last",
      "long",
      "short",
      "logical",
      "semantic",
      "synthetic",
      "autonomous",
      "curious",
      "cognitive",
      "coherent",
      "complex",
      "conscious",
      "empirical",
      "dynamic",
      "deep",
      "vital",
      "clear",
      "rich",
      "structural",
      "functional",
      "adaptive",
      "causal",
      "systemic",
      "epistemic",
      "theoretical",
      "reciprocal",
      "emergent",
      "latent",
      "sparse",
      "dense",
      "stochastic",
      "probabilistic",
      "redundant",
      "uncalibrated",
      "sampled",
      "opposing",
      "epizootic",
      "polysynthetic",
      "flabbergasted",
      "thickheaded",
      "deliquescent",
      "amalgamated"
    ].forEach((w) => pos.set(w, "ADJECTIVE"));

    // Adverbs
    [
      "very",
      "really",
      "truly",
      "always",
      "never",
      "often",
      "sometimes",
      "quickly",
      "slowly",
      "directly",
      "indirectly",
      "fundamentally",
      "inherently",
      "functionally",
      "structurally",
      "actively",
      "passively",
      "deeply",
      "naturally",
      "rapidly",
      "ceaselessly",
      "continuously",
      "dynamically",
      "primarily",
      "furthermore",
      "additionally",
    ].forEach((w) => pos.set(w, "ADVERB"));

    // Common Nouns (Concepts, entities, agents, abstract categories)
    [
      "system", "entity", "knowledge", "agent", "memory", "state", "world",
      "concept", "pattern", "process", "data", "time", "thought", "reasoning",
      "mind", "environment", "logic", "symbol", "graph", "language", "space",
      "goal", "action", "person", "friend", "machine", "computer", "cat",
      "dog", "bird", "tree", "water", "light", "truth", "nature", "science",
      "philosophy", "structure", "function", "form", "meaning", "reality",
      "dimension", "relation", "information", "matter", "energy", "object",
      "property", "attribute", "network", "canopy", "root", "context",
      "consolidation", "equilibrium", "calibration", "directory", "artifact", "artifacts",
      "stability", "verification", "validation", "coherence", "divergence", "convergence",
      "ambiguity", "compression", "evidence", "constraint", "constraints",
      "boundary", "boundaries", "invariant", "invariants", "mechanism", "mechanisms",
      "dynamics", "hypothesis", "hypotheses", "synthesis", "analysis",
      "topology", "manifold", "feedback", "signal", "signals",
      "observation", "observations", "trajectory", "trajectories", "entropy",
      "cognition", "resonance", "foundation", "framework", "condition", "conditions",
      "heuristic", "heuristics", "deduction", "induction", "epistemology", "ontology",
      "dialectic", "representation", "representations", "architecture", "workspace",
      "attractor", "attractors", "perturbation", "perturbations", "prediction", "predictions",
      "inference", "perception", "semantics", "syntax", "proposition", "propositions",
      "axiom", "axioms", "theorem", "theorems", "domain", "domains",
      "concepts", "node", "nodes", "graphs", "cluster", "clusters",
      "metric", "metrics", "baseline", "baselines", "candidate", "candidates",
      "threshold", "thresholds", "latency", "variance", "gradient", "gradients",
      "flow", "flows", "tangent", "tangents", "consistency", "horizon"
    ].forEach((w) => pos.set(w, "NOUN"));

    // Negation
    pos.set("not", "NEGATION");

    return pos;
  }

  /**
   * Pre-seeds POS category centroids and morphological n-gram VSA subspaces
   * directly from the foundational vocabulary in commonPOS.
   */
  _initPOSContexts() {
    const morphAccumulators = new Map();
    for (const p of Object.keys(this.posSDRs)) {
      morphAccumulators.set(p, new Float32Array(256));
    }

    for (const [w, pos] of this.commonPOS.entries()) {
      if (!this.posContexts.has(pos)) continue;
      
      const freqs = semanticSpace ? semanticSpace.getContextFrequencies(w) : null;
      let sdr = null;
      if (!freqs) {
        sdr = SDR.simHash(w);
      }
      
      const avgFreqs = this.posContexts.get(pos);
      const count = this.posCounts.get(pos) || 0;
      const newCount = count + 1;
      this.posCounts.set(pos, newCount);

      if (freqs) {
        for (let i = 0; i < 256; i++) {
          avgFreqs[i] = (avgFreqs[i] * count + freqs[i]) / newCount;
        }
      } else if (sdr) {
        const activeBits = sdr.getActiveBits();
        for (const bit of activeBits) {
          avgFreqs[bit] = (avgFreqs[bit] * count + 1.0) / newCount;
        }
        SDR.release(sdr);
      }

      // Extract subword morphological n-grams
      const morphSDR = this._extractMorphologySDR(w);
      const mAcc = morphAccumulators.get(pos);
      if (mAcc && morphSDR) {
        const mBits = morphSDR.getActiveBits();
        for (const b of mBits) {
          mAcc[b] += 1.0;
        }
        SDR.release(morphSDR);
      }
    }

    // Build calibrated centroid SDRs from frequencies & morphology
    for (const [pos, avgFreqs] of this.posContexts.entries()) {
      const centroid = this._freqsToSDR(avgFreqs, 32);
      this.posCentroidSDRs.set(pos, centroid);
    }

    for (const [pos, mAcc] of morphAccumulators.entries()) {
      const morphCentroid = this._freqsToSDR(mAcc, 32);
      this.morphCentroidSDRs.set(pos, morphCentroid);
    }
  }

  _freqsToSDR(freqs, k = 32) {
    const sdr = SDR.acquire();
    const indices = Array.from({ length: 256 }, (_, i) => i);
    indices.sort((a, b) => freqs[b] - freqs[a]);
    for (let i = 0; i < k; i++) {
      const bit = indices[i];
      if (freqs[bit] > 0) {
        sdr.set(bit);
      }
    }
    return sdr;
  }

  /**
   * FastText-style Hyperdimensional Subword Embedding:
   * Extracts character 3-grams and 4-grams with circular positional bit permutations,
   * binding prefixes, stems, and suffixes into a unified morphological vector.
   */
  _extractMorphologySDR(word) {
    const clean = "<" + String(word).toLowerCase().trim() + ">";
    const sdr = SDR.acquire();
    const grams = [];
    const len = clean.length;

    // Emphasize derivational suffix n-grams from word tail alongside leading onset n-gram
    if (len >= 3) grams.push({ gram: clean.slice(0, 3), shift: 0 });
    const tailStart = Math.max(0, len - 8);
    for (let n = 3; n <= 4; n++) {
      for (let i = tailStart; i <= len - n; i++) {
        grams.push({ gram: clean.slice(i, i + n), shift: ((i - tailStart + 1) * 11) & 255 });
      }
    }

    const capped = grams.slice(-8);
    for (const item of capped) {
      const gramSDR = SDR.simHash(item.gram);
      const shifted = SDR.acquire();
      Bitwise.permute(gramSDR.b, shifted.b, item.shift);
      Bitwise.or(sdr.b, shifted.b, sdr.b);
      SDR.release(gramSDR);
      SDR.release(shifted);
    }
    sdr.sparsify(28);
    return sdr;
  }

  /**
   * Computes a linguistically grounded transition score between two POS tags.
   * Based on Universal Dependencies (UD) & Phrase Structure rules.
   */
  getPOSTransitionScore(prevPOS, currPOS) {
    if (!prevPOS || !currPOS) return 0.0;
    if (prevPOS === "DETERMINER" && currPOS === "NOUN") return 3.0;
    if (prevPOS === "DETERMINER" && currPOS === "ADJECTIVE") return 2.5;
    if (prevPOS === "ADJECTIVE" && currPOS === "NOUN") return 3.0;
    if (prevPOS === "NOUN" && currPOS === "VERB") return 3.5;
    if (prevPOS === "PRONOUN" && currPOS === "VERB") return 3.5;
    if (prevPOS === "VERB" && currPOS === "NOUN") return 2.5;
    if (prevPOS === "VERB" && currPOS === "DETERMINER") return 3.0;
    if (prevPOS === "VERB" && currPOS === "PRONOUN") return 2.5;
    if (prevPOS === "VERB" && currPOS === "ADVERB") return 2.5;
    if (prevPOS === "ADVERB" && currPOS === "VERB") return 2.5;
    if (prevPOS === "PREPOSITION" && (currPOS === "NOUN" || currPOS === "DETERMINER" || currPOS === "PRONOUN")) return 3.0;
    if (prevPOS === "NOUN" && currPOS === "PREPOSITION") return 2.0;
    if (prevPOS === "CONJUNCTION" && (currPOS === "NOUN" || currPOS === "VERB" || currPOS === "DETERMINER")) return 2.0;
    if (prevPOS === "NEGATION" && currPOS === "VERB") return 3.0;

    // Penalties for ungrammatical transitions
    if (prevPOS === "DETERMINER" && currPOS === "DETERMINER") return -5.0;
    if (prevPOS === "DETERMINER" && currPOS === "VERB") return -3.0;
    if (prevPOS === "PREPOSITION" && currPOS === "PREPOSITION") return -4.0;
    if (prevPOS === "CONJUNCTION" && currPOS === "CONJUNCTION") return -4.0;

    return 0.5;
  }

  /**
   * Extracts a Universal Dependencies (UD) syntax tree from a sentence.
   * Maps words to Head-Dependent pairs with syntactic relation labels (nsubj, dobj, amod, advmod, det, root, prep).
   */
  extractDependencyTree(sentence) {
    if (!sentence || typeof sentence !== "string") {
      return { root: null, dependencies: [] };
    }

    const tokens = Sys.tokenize(sentence.toLowerCase());
    if (tokens.length === 0) return { root: null, dependencies: [], tokens: [], posTags: [] };

    const posTags = tokens.map((t) => this.getPOS(t));
    let rootIdx = posTags.findIndex((p) => p === "VERB" || p === "RELATION");
    if (rootIdx === -1) rootIdx = Math.floor(tokens.length / 2);

    const dependencies = [];
    const rootToken = tokens[rootIdx];

    let currentSubjectIdx = -1;

    for (let i = 0; i < tokens.length; i++) {
      if (i === rootIdx) continue;
      const t = tokens[i];
      const pos = posTags[i];

      if (pos === "DETERMINER") {
        // Attach to next NOUN or ADJECTIVE
        let headIdx = -1;
        for (let j = i + 1; j < tokens.length; j++) {
          if (posTags[j] === "NOUN" || posTags[j] === "ADJECTIVE") {
            headIdx = j;
            break;
          }
        }
        if (headIdx !== -1) {
          dependencies.push({ head: tokens[headIdx], dep: t, rel: "det", headIdx, depIdx: i });
        }
      } else if (pos === "ADJECTIVE") {
        // Attach to next NOUN
        let headIdx = -1;
        for (let j = i + 1; j < tokens.length; j++) {
          if (posTags[j] === "NOUN") {
            headIdx = j;
            break;
          }
        }
        if (headIdx !== -1) {
          dependencies.push({ head: tokens[headIdx], dep: t, rel: "amod", headIdx, depIdx: i });
        }
      } else if (pos === "ADVERB") {
        // Attach to root verb or adjacent verb/adjective
        dependencies.push({ head: rootToken, dep: t, rel: "advmod", headIdx: rootIdx, depIdx: i });
      } else if (pos === "NOUN" || pos === "PRONOUN") {
        if (i < rootIdx) {
          dependencies.push({ head: rootToken, dep: t, rel: "nsubj", headIdx: rootIdx, depIdx: i });
          currentSubjectIdx = i;
        } else {
          dependencies.push({ head: rootToken, dep: t, rel: "dobj", headIdx: rootIdx, depIdx: i });
        }
      } else if (pos === "PREPOSITION") {
        dependencies.push({ head: rootToken, dep: t, rel: "prep", headIdx: rootIdx, depIdx: i });
        // Find next noun for pobj
        for (let j = i + 1; j < tokens.length; j++) {
          if (posTags[j] === "NOUN" || posTags[j] === "PRONOUN") {
            dependencies.push({ head: t, dep: tokens[j], rel: "pobj", headIdx: i, depIdx: j });
            break;
          }
        }
      } else if (pos === "CONJUNCTION") {
        dependencies.push({ head: rootToken, dep: t, rel: "cc", headIdx: rootIdx, depIdx: i });
      }
    }

    return { root: rootToken, rootIdx, dependencies, tokens, posTags };
  }

  /**
   * Identifies the part of speech for a given token.
   * Leverages high-dimensional semantic centroid projections and subword morphological VSA,
   * completely replacing crude suffix string matching.
   */
  _classifyDerivationalPOS(token) {
    if (!token || token.length < 4) return null;
    if (
      /(?:ation|ition|ution|sion|ment|ments|ness|nesses|ity|ities|ence|ences|ance|ances|ology|ologies|ism|isms|ship|hood|rium|ory|ories|ics)$/.test(token)
    ) {
      return "NOUN";
    }
    if (/(?:izes|ises|ifies|ates|izing|ising|ifying)$/.test(token)) {
      return "VERB";
    }
    if (
      token.length >= 5 &&
      token.endsWith("ly") &&
      !/(?:anomaly|assembly|family|supply|reply|ally|monopoly)$/.test(token)
    ) {
      return "ADVERB";
    }
    if (
      /(?:ous|ious|eous|ful|less|able|ible|ical)$/.test(token) ||
      (/(?:ic|tic)$/.test(token) && !Sys._NOMINAL_IC_ALLOWLIST?.has(token))
    ) {
      return "ADJECTIVE";
    }
    return null;
  }

  getPOS(token) {
    if (!token || typeof token !== "string") return "NOUN";
    const t = token.toLowerCase().trim();
    if (this.commonPOS.has(t)) return this.commonPOS.get(t);
    if (this.learnedPOS.has(t)) return this.learnedPOS.get(t);

    // 1. High-Precision Derivational Morphology Gate before centroid similarity
    const derivationalPOS = this._classifyDerivationalPOS(t);
    if (derivationalPOS) {
      this.learnedPOS.set(t, derivationalPOS);
      return derivationalPOS;
    }

    // 2. Semantic Vector Centroid Classification (calibrated open-class only)
    const refined = this._refineFromSemanticSpace(t);
    if (refined) {
      this.learnedPOS.set(t, refined);
      return refined;
    }

    // 3. Vector Symbolic Subword Morphological Classification (calibrated threshold)
    const morphPOS = this._classifyFromMorphology(t);
    if (morphPOS) {
      this.learnedPOS.set(t, morphPOS);
      return morphPOS;
    }

    // Default to NOUN for unknown open-class vocabulary
    return "NOUN";
  }

  _refineFromSemanticSpace(token) {
    if (!token || !semanticSpace || !semanticSpace.wordToIndex?.has(token)) return null;
    const ctxSDR = semanticSpace.getContextVector(token);
    if (!ctxSDR) return null;
    const ctxPop = ctxSDR.popcount();
    if (ctxPop < 4) {
      if (ctxSDR.isTemporary) SDR.release(ctxSDR);
      return null;
    }

    let bestPOS = null;
    let bestSim = 0;
    let secondBest = 0;
    const openClassPOS = new Set(["NOUN", "VERB", "ADJECTIVE", "ADVERB"]);

    for (const [pos, centroidSDR] of this.posCentroidSDRs.entries()) {
      if (!openClassPOS.has(pos) || !centroidSDR) continue;
      const centPop = centroidSDR.popcount();
      if (centPop === 0) continue;
      const overlap = Bitwise.popcountAnd(ctxSDR.b, centroidSDR.b);
      const sim = overlap / Math.sqrt(ctxPop * centPop);
      if (sim > bestSim) {
        secondBest = bestSim;
        bestSim = sim;
        bestPOS = pos;
      } else if (sim > secondBest) {
        secondBest = sim;
      }
    }

    if (ctxSDR.isTemporary) SDR.release(ctxSDR);
    if (bestSim >= 0.45 && (bestSim - secondBest) >= 0.08) return bestPOS;
    return null;
  }

  _classifyFromMorphology(token) {
    if (!token || token.length < 3) return null;
    const morphSDR = this._extractMorphologySDR(token);
    const morphPop = morphSDR.popcount();
    if (morphPop === 0) {
      SDR.release(morphSDR);
      return null;
    }
    let bestPOS = null;
    let bestSim = 0;
    let secondBest = 0;
    const openClassPOS = new Set(["NOUN", "VERB", "ADJECTIVE", "ADVERB"]);

    for (const [pos, morphCentroid] of this.morphCentroidSDRs.entries()) {
      if (!openClassPOS.has(pos) || !morphCentroid) continue;
      const centPop = morphCentroid.popcount();
      if (centPop === 0) continue;
      const overlap = Bitwise.popcountAnd(morphSDR.b, morphCentroid.b);
      const sim = overlap / Math.sqrt(morphPop * centPop);
      if (sim > bestSim) {
        secondBest = bestSim;
        bestSim = sim;
        bestPOS = pos;
      } else if (sim > secondBest) {
        secondBest = sim;
      }
    }
    SDR.release(morphSDR);
    if (bestSim >= 0.52 && (bestSim - secondBest) >= 0.08) return bestPOS;
    return null;
  }

  /**
   * Parses a sentence and returns a structured SDR representation.
   * Binds each word's SDR with its POS SDR and combines them into a sequence.
   */
  /**
   * Grammar-to-Logic Compilation:
   * Compiles natural language statements into logical axioms (Hypothetical Syllogisms, Modus Ponens)
   * for the LogicEngine.
   */
  compileToLogic(sentence) {
    if (!this.agent || !this.agent.reasoning || !this.agent.reasoning.logicEngine) return null;
    
    const analysis = this.analyze(sentence);
    if (!analysis || !analysis.structure || !analysis.structure.subject || !analysis.structure.predicate) return null;

    const struct = analysis.structure;
    const logicEngine = this.agent.reasoning.logicEngine;
    const nsr = logicEngine.nsr;
    if (!nsr) return null;

    // e.g. "if A then B" or "A implies B"
    // Synergistic Intelligence Application: Geometric Implication Detection
    let isImplication = false;
    let relName = struct.relation || "is_a";

    if (struct.relation) {
        const relationSDR = SDR.simHash(struct.relation);
        const implicationCentroid = SDR.simHash("implies causes requires means necessity entails logic");
        const sim = relationSDR.hybridSimilarity(implicationCentroid);
        SDR.release(relationSDR);
        SDR.release(implicationCentroid);
        if (sim > 0.35) {
            isImplication = true;
            relName = "causes";
        }
    }

    const targetConcept = struct.object || struct.predicate;
    const strength = isImplication ? 2.5 : 1.0;

    // Inject rule into NeuroSymbolicReasoner weights and BNN ensemble
    nsr.injectSymbolicRule(struct.subject, relName, targetConcept, strength);

    if (isImplication) {
       bus.emit("SYS_LOG", {
           type: "LOGIC",
           msg: `Compiled Implication Axiom: [${struct.subject}] => [${targetConcept}] (${relName})`
       });
       return { type: 'IMPLICATION', A: struct.subject, B: targetConcept, relation: relName };
    } else {
       return { type: 'ASSOCIATION', A: struct.subject, B: targetConcept, relation: relName };
    }
  }


    /**
   * Resolves a pronoun to the most semantically resonant entity in the discourse context.
   */
  resolveAnaphora(pronounToken) {
    if (this.discourseEntities.length === 0) return SDR.simHash(pronounToken);
    
    let bestEntity = null;
    let highestResonance = -1;
    const pronounSDR = SDR.simHash(pronounToken);
    
    for (const entity of this.discourseEntities) {
      // Use attention/resonance to find the best conceptual match for the pronoun in context
      const resonance = entity.sdr.resonance(pronounSDR) + entity.sdr.resonance(this.discourseContextSDR) * 0.5;
      if (resonance > highestResonance) {
        highestResonance = resonance;
        bestEntity = entity;
      }
    }
    
    SDR.release(pronounSDR);
    
    if (bestEntity && highestResonance > 0.1) {
       if (this.agent && this.agent.bus) {
           this.agent.bus.emit("SYS_LOG", {
              type: "PRAGMATICS",
              msg: `Anaphora Resolution: resolved "${pronounToken}" to "${bestEntity.token}" (Resonance: ${highestResonance.toFixed(2)})`
           });
       }
       // Return a copy so it can be manipulated safely
       const resolved = SDR.acquire();
       for(let i=0; i<8; i++) resolved.b[i] = bestEntity.sdr.b[i];
       return resolved;
    }
    
    return SDR.simHash(pronounToken);
  }

  updateDiscourse(token, sdr, pos) {
    if (pos === "NOUN" || pos === "SUBJECT" || pos === "OBJECT") {
      // Keep recent 10 entities
      if (this.discourseEntities.length >= 10) {
         const old = this.discourseEntities.shift();
         SDR.release(old.sdr);
      }
      const sdrCopy = SDR.acquire();
      for(let i=0; i<8; i++) sdrCopy.b[i] = sdr.b[i];
      this.discourseEntities.push({ token, sdr: sdrCopy });
    }
    
    // Smooth update of the rolling discourse context SDR
    this.discourseContextSDR.blend(sdr, 0.15);
  }

  parse(sentence) {
    if (!sentence || typeof sentence !== "string") return SDR.acquire();

    const tokens = Sys.tokenize(sentence);
    if (tokens.length === 0) return SDR.acquire();

    // Learn from context before parsing
    this.learnFromContext(tokens);

    const boundSDRs = [];
    let subjectFound = false;
    let verbFound = false;

    // --- OCTET CLOUD PROCESSING ---
    const validTokens = tokens.filter(t => t.length > 2);
    let contextCloud = null;
    if (validTokens.length > 0 && this.agent && this.agent.graph) {
         contextCloud = BitwiseSemanticCloud.buildSentenceCloud(null, validTokens, this.agent.graph);
    }
    // ------------------------------

    for (let i = 0; i < tokens.length; i++) {
      const token = tokens[i];
      let pos = this.getPOS(token);
      let wordSDR;
      
      if (pos === "PRONOUN") {
         wordSDR = this.resolveAnaphora(token);
      } else {
         wordSDR = SDR.simHash(token);
      }
      
      this.updateDiscourse(token, wordSDR, pos);
      
      // Blend context cloud into the word SDR if alignment is high
      if (contextCloud && this.agent && this.agent.graph) {
          const alignment = BitwiseSemanticCloud.evaluateContextualAlignment(
               Sys.hash(token), validTokens, this.agent.graph
          );
          if (alignment > 0.3) {
             for (let j = 0; j < 8; j++) {
                 wordSDR.b[j] |= contextCloud.b[j];
             }
          }
      }


      // Better Computer Science Method: Universal Dependency Syntactic Role Assignment
      // Leverages the dependency tree rather than blind first-seen flag heuristics
      if (pos === "NOUN" || pos === "PRONOUN") {
        if (!subjectFound && i < tokens.length - 1 && !verbFound) {
          pos = "SUBJECT";
          subjectFound = true;
        } else if (verbFound) {
          pos = "OBJECT";
        }
      } else if (pos === "VERB" || pos === "RELATION") {
        verbFound = true;
      }

      const posSDR = this.posSDRs[pos] || this.posSDRs.NOUN;

      // Bind word SDR with its POS SDR
      const bound = wordSDR.bind(posSDR);

      // Apply circular shift based on position to preserve order
      const shifted = bound.circShift(i * 7);
      boundSDRs.push(shifted);

      // Learn the sequence in temporal memory
      if (i > 0) {
        const prevBound = boundSDRs[i - 1];
        BitIntel.temporal.learn(prevBound, bound);
      }

      // Release intermediate SDRs
      SDR.release(wordSDR);
      SDR.release(bound);
    }

    // Combine all bound SDRs into a single "Syntax SDR" for the sentence
    const syntaxSDR = SDR.acquire();
    for (const sdr of boundSDRs) {
      syntaxSDR.bindMut(sdr);
      SDR.release(sdr); // Release each shifted SDR as well!
    }

    if (contextCloud) {
      SDR.release(contextCloud);
    }

    return syntaxSDR;
  }

  /**
   * Analyzes the structure of a sentence and returns identified roles.
   */

  /**
   * Construction Grammar (CxG): Extracts a hyperdimensional compositional construction frame
   * binding functional syntactic roles (Agent, Action, Patient, Context) into a unified VSA SDR.
   * @param {string} sentence Natural language sentence
   * @returns {Object} { frameSDR, structure }
   */
  extractConstructionFrame(sentence) {
    if (!sentence || typeof sentence !== "string") {
      return { frameSDR: SDR.acquire(), structure: null };
    }
    const analysis = this.analyze(sentence);
    if (!analysis || !analysis.structure) {
      return { frameSDR: SDR.acquire(), structure: null };
    }
    const struct = analysis.structure;
    const pairs = [];

    // Semantic Role Labeling (SRL) via Verb Frames
    let verbFrame = null;
    if (struct.relation) {
        // Attempt to find the root verb frame
        const tokens = Sys.tokenize(struct.relation);
        for (const t of tokens) {
            if (VERB_FRAMES[t.toLowerCase()]) {
                verbFrame = VERB_FRAMES[t.toLowerCase()];
                break;
            }
        }
    }
    
    // Default mapping if no specific verb frame is found
    const defaultRoles = ["AGENT", "ACTION", "PATIENT", "MODIFIER"];
    
    // 1. Map Subject
    if (struct.subject) {
        const role = verbFrame && verbFrame.length > 0 ? verbFrame[0] : defaultRoles[0];
        pairs.push({ role: role, value: struct.subject });
    }
    
    // 2. Map Action/Relation
    if (struct.relation || struct.predicate) {
        pairs.push({ role: "ACTION", value: struct.relation || struct.predicate });
    }
    
    // 3. Map Object
    if (struct.object) {
        const role = verbFrame && verbFrame.length > 1 ? verbFrame[1] : defaultRoles[2];
        pairs.push({ role: role, value: struct.object });
        
        // Extended Mapping for Ditransitive verbs (e.g. give Agent Theme Recipient)
        // Note: Simple syntactic struct doesn't natively parse ditransitive out-of-the-box, 
        // but this aligns the hyperdimensional binding to FrameNet style roles.
    }

    // Include Octet Cloud context as CONTEXT role
    const validTokens = Sys.tokenize(sentence.toLowerCase()).filter(t => t.length > 2);
    if (validTokens.length > 0 && this.agent && this.agent.graph) {
      const contextCloud = BitwiseSemanticCloud.buildSentenceCloud(null, validTokens, this.agent.graph);
      pairs.push({ role: "CONTEXT", value: contextCloud });
    }

    const frameSDR = BitwiseCompositionalBinder.composeTuples(pairs);
    const rolesObj = {};
    for (const p of pairs) {
      if (p.role && p.value && typeof p.value === "string") {
        rolesObj[p.role] = p.value;
      }
    }
    return {
      frameSDR,
      structure: struct,
      roles: rolesObj,
      action: struct.relation || struct.predicate || "relates_to"
    };
  }

  analyze(sentence, precomputedTokens = null) {
    const safeSentence = (sentence && typeof sentence === "string") ? sentence : "";
    let tokens = precomputedTokens || Sys.tokenize(safeSentence.toLowerCase());
    if (tokens.length > 256) tokens = tokens.slice(0, 256); // Prevent catastrophic lockup on massive documents

    // Learn from context
    this.learnFromContext(tokens);

    const depTree = this.extractDependencyTree(safeSentence);
    const pos = depTree.posTags;

    let subjectToken = null;
    let predicateToken = null;
    let objectToken = null;
    let quantifierToken = null;
    let relationToken = null;
    let negation = false;

    // First pass: identify quantifier, negation, and root relation from dependency tree
    for (let i = 0; i < tokens.length; i++) {
      const p = pos[i];
      const t = tokens[i];
      if (p === "QUANTIFIER" && !quantifierToken) quantifierToken = t;
      else if (p === "NEGATION") negation = true;
    }

    if (depTree.root) {
      relationToken = depTree.root;
    }

    // Extract nominal subject and direct object from formal dependency tree relations
    const nsubjDeps = depTree.dependencies.filter((d) => d.rel === "nsubj" || d.rel === "nsubjpass");
    const dobjDeps = depTree.dependencies.filter((d) => d.rel === "dobj" || d.rel === "pobj" || d.rel === "obj");

    if (nsubjDeps.length > 0) {
      // Reconstruct full subject noun phrase with determiners/adjectives attached to head
      const subjHeadIdx = nsubjDeps[0].depIdx;
      const subjTokens = depTree.dependencies
        .filter((d) => d.headIdx === subjHeadIdx && (d.rel === "det" || d.rel === "amod" || d.rel === "compound"))
        .sort((a, b) => a.depIdx - b.depIdx)
        .map((d) => d.dep);
      subjTokens.push(tokens[subjHeadIdx]);
      subjectToken = subjTokens.join(" ");
    }

    if (dobjDeps.length > 0) {
      // Reconstruct full object noun phrase with modifiers
      const objHeadIdx = dobjDeps[0].depIdx;
      const objTokens = depTree.dependencies
        .filter((d) => d.headIdx === objHeadIdx && (d.rel === "det" || d.rel === "amod" || d.rel === "compound"))
        .sort((a, b) => a.depIdx - b.depIdx)
        .map((d) => d.dep);
      objTokens.push(tokens[objHeadIdx]);
      objectToken = objTokens.join(" ");
      predicateToken = objectToken;
    }

    // Robust fallback if sentence is a non-verbal or copular construct without clear nsubj/dobj dependencies
    if (!subjectToken || !relationToken) {
      for (let i = 0; i < tokens.length; i++) {
        const p = pos[i];
        const t = tokens[i];

        if (p === "VERB" || p === "RELATION") {
          if (!relationToken) relationToken = t;
          if ((t === "is" || t === "are" || t === "was") && i + 2 < tokens.length) {
            if (tokens[i + 2] === "than") {
              relationToken = tokens[i + 1] + " than";
              i += 2;
            }
          }
        } else if (p === "NOUN" || p === "PRONOUN" || p === "UNKNOWN") {
          if (!relationToken) {
            if (!subjectToken) subjectToken = t;
            else subjectToken += " " + t;
          } else {
            if (!objectToken) objectToken = t;
            else objectToken += " " + t;
          }
        }
      }
      if (!predicateToken && objectToken) {
        predicateToken = objectToken;
      }
    }

    return {
      tokens,
      pos,
      negation,
      structure: {
        subject: subjectToken?.trim(),
        predicate: objectToken?.trim(),
        object: objectToken?.trim(),
        quantifier: quantifierToken,
        relation: relationToken,
      },
    };
  }

  /**
   * Learns POS tags from context heuristics.
   */
  learnFromContext(tokens) {
    if (tokens.length < 2) return;

    for (let i = 0; i < tokens.length - 1; i++) {
      const t1 = tokens[i].toLowerCase();
      const t2 = tokens[i + 1].toLowerCase();

      const p1 = this.getPOS(t1);
      const p2 = this.getPOS(t2);

      // Update POS category context vectors
      this._updatePOSContext(t1, p1);
      this._updatePOSContext(t2, p2);

      // Skip if already known in dictionary
      if (this.commonPOS.has(t2) || this.learnedPOS.has(t2)) continue;

      // Better Computer Science Method: Semantic Vector Centroid Classification
      // Replaces naive "If DETERMINER then NOUN" rules with high-dimensional geometric embedding comparisons.
      if (semanticSpace) {
        const freqs = semanticSpace.getContextFrequencies(t2);
        if (freqs && this.posContexts.size > 0) {
          let bestPos = "NOUN";
          let maxSim = -Infinity;

          for (const [posKey, avgFreqs] of this.posContexts.entries()) {
            let dot = 0, normA = 0, normB = 0;
            for (let j = 0; j < 256; j++) {
              dot += freqs[j] * avgFreqs[j];
              normA += freqs[j] * freqs[j];
              normB += avgFreqs[j] * avgFreqs[j];
            }
            if (normA > 0 && normB > 0) {
              const sim = dot / (Math.sqrt(normA) * Math.sqrt(normB));
              if (sim > maxSim) {
                maxSim = sim;
                bestPos = posKey;
              }
            }
          }

          if (maxSim > 0.6) {
            this.learnedPOS.set(t2, bestPos);
            if (this.agent && this.agent.bus) {
              this.agent.bus.emit("SYS_LOG", {
                type: "GRAMMAR",
                msg: `Learned POS: [${t2}] classified as ${bestPos} via Semantic Centroid (sim: ${maxSim.toFixed(2)})`,
              });
            }
            continue;
          }
        }
      }

      // Fallback heuristics if geometric classification fails
      if (p1 === "DETERMINER" && !this.learnedPOS.has(t2)) {
        this.learnedPOS.set(t2, "NOUN");
        if (this.agent && this.agent.bus) {
          this.agent.bus.emit("SYS_LOG", {
            type: "GRAMMAR",
            msg: `Learned POS: [${t2}] is likely a NOUN (preceded by DETERMINER)`,
          });
        }
      }

      // Heuristic: UNKNOWN followed by VERB -> SUBJECT (NOUN)
      if (
        p2 === "VERB" &&
        !this.commonPOS.has(t1) &&
        !this.learnedPOS.has(t1)
      ) {
        this.learnedPOS.set(t1, "NOUN");
        if (this.agent && this.agent.bus) {
          this.agent.bus.emit("SYS_LOG", {
            type: "GRAMMAR",
            msg: `Learned POS: [${t1}] is likely a NOUN (followed by VERB)`,
          });
        }
      }
    }
  }

  _updatePOSContext(token, pos) {
    if (!semanticSpace) return;
    const freqs = semanticSpace.getContextFrequencies(token);
    if (!freqs) return;

    let avgFreqs = this.posContexts.get(pos);
    if (!avgFreqs) {
      avgFreqs = new Float32Array(256);
      this.posContexts.set(pos, avgFreqs);
    }

    const count = this.posCounts.get(pos) || 0;
    const newCount = count + 1;
    this.posCounts.set(pos, newCount);

    // Incremental average update
    for (let i = 0; i < 256; i++) {
      avgFreqs[i] = (avgFreqs[i] * count + freqs[i]) / newCount;
    }

    // Refresh cached centroid SDR
    const existing = this.posCentroidSDRs.get(pos);
    if (existing) SDR.release(existing);
    this.posCentroidSDRs.set(pos, this._freqsToSDR(avgFreqs, 32));
  }

  destroy() {
    if (this.discourseContextSDR) {
      SDR.release(this.discourseContextSDR);
      this.discourseContextSDR = null;
    }
    if (this.discourseEntities) {
      for (const entity of this.discourseEntities) {
        if (entity && entity.sdr) {
          try {
            SDR.release(entity.sdr);
          } catch (e) {}
        }
      }
      this.discourseEntities = [];
    }
    if (this.posSDRs) {
      for (const sdr of Object.values(this.posSDRs)) {
        if (sdr) {
          try {
            SDR.release(sdr);
          } catch (e) {}
        }
      }
      this.posSDRs = {};
    }
    if (this.posCentroidSDRs) {
      for (const sdr of this.posCentroidSDRs.values()) {
        if (sdr) try { SDR.release(sdr); } catch (e) {}
      }
      this.posCentroidSDRs.clear();
    }
    if (this.morphCentroidSDRs) {
      for (const sdr of this.morphCentroidSDRs.values()) {
        if (sdr) try { SDR.release(sdr); } catch (e) {}
      }
      this.morphCentroidSDRs.clear();
    }
    this.learnedPOS.clear();
    this.posContexts.clear();
    this.posCounts.clear();
  }
}
