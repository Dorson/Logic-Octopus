import { Sys, RNG } from "../utils.js";
import { BitwiseSemanticCloud } from "../intel/BitwiseSemanticCloud.js";
import { bitwisePunctuationReasoning, PUNCT_CATEGORY } from "./BitwisePunctuationReasoning.js";
import { semanticSpace } from "../core/SemanticSpace.js";
import { vocabularyManager } from "./VocabularyManager.js";
import { BitIntel } from "../BitIntel.js";
import { SDR } from "../core/structs.js";
import { NumeralArithmeticCognition } from "../intel/NumeralArithmeticCognition.js";
import { VFS } from "../vfs.js";
import { ThoughtLogger } from "./ThoughtLogger.js";
import { BitwiseCompositionalBinder } from "../memory/BitwiseCompositionalBinder.js";
import { bitwiseGrammarClassifier } from "./BitwiseGrammarClassifier.js";
import { semanticTensorPathEngine, SemanticTensorPathEngine } from "./SemanticTensorPathEngine.js";
import { compositionalQAEngine } from "./CompositionalQAEngine.js";
import { dialecticAntiHallucinationEngine } from "./DialecticAntiHallucinationEngine.js";
import { analogicalTensorFunctorEngine } from "./AnalogicalTensorFunctorEngine.js";

/**
 * NaturalLanguageSynthesizer
 * Advanced Surface Realization and Computational Linguistics Engine.
 * Converts raw graph trajectories, hyperdimensional SDR streams, and semantic relations
 * into fluid, syntactically articulate, grammatically harmonious natural language.
 * 
 * Grounded in:
 * - Construction Grammar (CxG) & Thematic Role Mapping
 * - Morphological Inflection & Finite-State Subject-Verb Agreement
 * - Rhetorical Structure Theory (RST) Discourse Aggregation
 * - Genus-Differentia Conceptual Definition Synthesis
 * - Dialectic, Abductive, and Epistemic Surface Realization
 * - Hybrid Foundational Grammar Axioms & Semantic Tensor Path Binding
 */
export class NaturalLanguageSynthesizer {
  /**
   * Classifies a natural language sentence into foundational grammatical roles.
   * @param {string} sentence
   */
  static classifyGrammar(sentence) {
    return bitwiseGrammarClassifier.classifySentence(sentence);
  }

  /**
   * Encodes a natural language assertion into a bound semantic tensor path.
   * @param {string} sentence
   */
  static bindSemanticTensor(sentence) {
    return semanticTensorPathEngine.encodeSentenceToTensor(sentence);
  }

  /**
   * Resolves a natural language Wh-question via exact bitwise tensor unbinding.
   * @param {string} question
   * @param {string|SDR} sentenceOrTensor
   * @param {string[]} [candidatePool]
   */
  static answerQuestion(question, sentenceOrTensor, candidatePool = null) {
    return compositionalQAEngine.answerQuestion(question, sentenceOrTensor, candidatePool);
  }

  /**
   * Assesses internal tensor reconstruction only; it does not independently verify external truth.
   * @param {string} sentence
   */
  static autonomousVerifyAssertion(sentence) {
    return compositionalQAEngine.autonomousVerifyAssertion(sentence);
  }

  /**
   * Evaluates candidate proposition through Belnap 4-valued bilattice and domain invariants.
   * @param {string} sentence
   */
  static evaluateAntiHallucination(sentence) {
    return dialecticAntiHallucinationEngine.evaluateProposition(sentence);
  }

  /**
   * Projects a source assertion into a target domain conceptual metaphor via categorical functor F.
   * @param {string|object} sourceAssertion
   * @param {string} [targetDomain]
   */
  static synthesizeMetaphor(sourceAssertion, targetDomain = null) {
    return analogicalTensorFunctorEngine.projectAnalogicalTensor(sourceAssertion, targetDomain);
  }

  // Precomputed fast lookup tables for irregulars, modals, and invariant morphological forms
  static _IRREGULAR_PRESENT_3SG = Object.freeze({
    be: "is",
    have: "has",
    do: "does",
    go: "goes",
    say: "says",
    fly: "flies",
    try: "tries",
    carry: "carries",
    apply: "applies",
    imply: "implies",
    clarify: "clarifies",
    satisfy: "satisfies",
    rely: "relies",
    vary: "varies",
    study: "studies",
    copy: "copies",
    supply: "supplies",
    deny: "denies",
    occupy: "occupies",
    multiply: "multiplies",
    unify: "unifies",
    rectify: "rectifies",
    fortify: "fortifies",
    amplify: "amplifies",
    quantify: "quantifies",
    verify: "verifies",
    falsify: "falsifies"
  });

  static _IRREGULAR_PAST_SIMPLE = Object.freeze({
    be: "was",
    have: "had",
    do: "did",
    go: "went",
    see: "saw",
    make: "made",
    find: "found",
    know: "knew",
    think: "thought",
    take: "took",
    come: "came",
    give: "gave",
    tell: "told",
    become: "became",
    leave: "left",
    feel: "felt",
    put: "put",
    bring: "brought",
    begin: "began",
    keep: "kept",
    hold: "held",
    write: "wrote",
    stand: "stood",
    hear: "heard",
    let: "let",
    mean: "meant",
    set: "set",
    meet: "met",
    run: "ran",
    pay: "paid",
    sit: "sat",
    speak: "spoke",
    lie: "lay",
    lead: "led",
    read: "read",
    grow: "grew",
    lose: "lost",
    fall: "fell",
    send: "sent",
    build: "built",
    understand: "understood",
    draw: "drew",
    break: "broke",
    spend: "spent",
    cut: "cut",
    rise: "rose",
    drive: "drove",
    buy: "bought",
    wear: "wore",
    choose: "chose"
  });

  static _IRREGULAR_PAST_PARTICIPLE = Object.freeze({
    be: "been",
    have: "had",
    do: "done",
    go: "gone",
    see: "seen",
    make: "made",
    find: "found",
    know: "known",
    take: "taken",
    give: "given",
    write: "written",
    speak: "spoken",
    break: "broken",
    drive: "driven",
    choose: "chosen",
    grow: "grown",
    fall: "fallen",
    draw: "drawn",
    begin: "begun",
    rise: "risen",
    run: "run",
    become: "become",
    come: "come",
    build: "built",
    send: "sent",
    lead: "led",
    read: "read",
    shrink: "shrunk",
    shake: "shaken",
    forget: "forgotten",
    forgive: "forgiven",
    throw: "thrown",
    steal: "stolen",
    weave: "woven",
    tear: "torn",
    wake: "woken",
    hide: "hidden",
    ride: "ridden",
    sink: "sunk",
    ring: "rung",
    sing: "sung",
    spring: "sprung",
    swim: "swum",
    bear: "borne",
    swear: "sworn",
    wear: "worn",
    prove: "proven",
    show: "shown",
    bind: "bound",
    bring: "brought",
    buy: "bought",
    catch: "caught",
    cut: "cut",
    feel: "felt",
    fight: "fought",
    freeze: "frozen",
    hold: "held",
    keep: "kept",
    leave: "left",
    let: "let",
    lose: "lost",
    mean: "meant",
    meet: "met",
    pay: "paid",
    put: "put",
    seek: "sought",
    set: "set",
    sit: "sat",
    spend: "spent",
    split: "split",
    spread: "spread",
    stand: "stood",
    strike: "struck",
    teach: "taught",
    tell: "told",
    think: "thought",
    understand: "understood",
    win: "won",
    bite: "bitten",
    blow: "blown",
    fly: "flown",
    forbid: "forbidden",
    lie: "lain",
    lay: "laid",
    hear: "heard"
  });

  static _MODAL_VERBS = new Set([
    "can", "could", "may", "might", "must", "shall", "should", "will", "would", "ought to"
  ]);

  static _UNSTRESSED_SHORT_VERBS = new Set([
    "open", "edit", "exit", "even", "iron", "omen", "atom", "unit"
  ]);

  static _STRESSED_LONG_CVC_VERBS = new Set([
    "commit", "permit", "submit", "admit", "remit", "occur", "prefer",
    "refer", "confer", "infer", "defer", "transfer", "compel", "propel",
    "control", "patrol", "excel", "dispel"
  ]);

  static _UNCOUNTABLE_NOUNS = new Set([
    "information", "entropy", "knowledge", "evidence", "logic", "coherence",
    "energy", "friction", "chaos", "hardware", "software", "research",
    "syntax", "intelligence", "consciousness", "data", "feedback", "advice",
    "progress", "work", "time", "space", "truth", "certainty", "variance",
    "noise", "superposition", "topology", "equilibrium", "weather", "warmth",
    "heat", "compassion", "wisdom", "courage", "understanding", "clarity",
    "stability", "integrity", "temperature", "telemetry", "signaling", "sensing",
    "redundancy", "causality", "dynamics", "agency", "reasoning", "modeling",
    "integration", "autonomy", "resolution", "memory", "reciprocity",
    "coupling", "inference", "consistency", "fidelity", "precision", "convergence",
    "divergence", "uncertainty", "discovery", "perception", "cognition", "computation",
    "communication", "coordination", "calibration", "verification", "optimization",
    "validation", "abstraction", "generalization", "prediction", "behavior",
    "plasma", "matter", "sampling", "relativity", "emergence", "learning",
    "planning", "matching", "filtering", "smoothing", "splitting", "tunneling",
    "annealing", "training", "testing", "compression", "distillation",
    "regularization", "simplification", "synchronization", "propagation",
    "exploration", "exploitation", "adaptation", "determinism", "empiricism",
    "complexity", "ergodicity", "sparsity", "stationarity", "reversibility",
    "observability", "controllability", "nonlinearity", "connectivity",
    "selectivity", "sensitivity", "physics", "mathematics", "statistics",
    "thermodynamics", "kinematics", "mechanics", "cybernetics", "semantics", "drift",
    "benevolence", "periodicity", "singularity", "plasticity", "empathy", "sympathy",
    "rationality", "intentionality", "continuity", "monotonicity", "convexity",
    "adaptability", "robustness", "resilience", "fairness", "justice", "kindness",
    "truthfulness", "honesty", "altruism", "solidarity", "rapport", "insight",
    "compliance", "conformance", "obedience", "fulfillment", "fulfilment", "harm",
    "suffering", "epistemology", "agency", "autonomy", "reciprocity",
    "humanity", "mankind", "humankind",
    "water", "oxygen", "hydrogen", "nitrogen", "carbon", "helium", "steam",
    "ice", "air", "smoke", "fire", "light", "electricity", "magnetism",
    "gravity", "radiation"
  ]);

  static _COUNTABLE_ING_NOUNS = new Set([
    "string", "spring", "building", "finding", "setting", "mapping",
    "ranking", "pairing", "crossing", "meeting", "feeling", "meaning",
    "warning", "reading", "drawing", "opening", "closing", "ending",
    "beginning", "ring", "wing", "thing", "king"
  ]);

  static _isUncountableNP(npStr = "") {
    const cleanNP = String(npStr || "")
      .replace(/\s+(?:of|in|for|across|within|through|between|to|from)\b.*$/i, "")
      .trim()
      .toLowerCase();
    if (!cleanNP) return false;
    const head = cleanNP.split(/\s+/).pop() || "";
    if (this._UNCOUNTABLE_NOUNS.has(cleanNP) || this._UNCOUNTABLE_NOUNS.has(head)) {
      return true;
    }
    if (head.endsWith("ness") || head.endsWith("ics") || head.endsWith("ism")) {
      return true;
    }
    if (head.length > 5 && head.endsWith("ing") && !this._COUNTABLE_ING_NOUNS.has(head)) {
      return true;
    }
    return false;
  }

  static _SINGULAR_S_NOUNS = new Set([
    "analysis", "hypothesis", "basis", "crisis", "thesis", "synthesis", "diagnosis", "prognosis",
    "metamorphosis", "symbiosis", "homeostasis", "osmosis", "ellipsis", "emphasis", "genesis",
    "parenthesis", "axis", "atlas", "calculus", "consensus", "locus", "modulus", "stimulus",
    "syllabus", "terminus", "physics", "mathematics", "economics", "dynamics", "thermodynamics",
    "kinematics", "mechanics", "cybernetics", "semantics", "statistics", "linguistics",
    "optics", "acoustics", "ethics", "robotics", "heuristics", "news", "focus", "process",
    "status", "species", "corpus", "series", "apparatus", "canvas", "chaos", "lens", "glass",
    "class", "bias", "radius", "lattice", "matrix", "vertex", "index", "syntax",
    "this", "that", "he", "she", "it"
  ]);

  static _IRREGULAR_PLURAL_NOUNS = new Set([
    "data", "criteria", "phenomena", "people", "children", "men", "women",
    "matrices", "indices", "vertices", "leaves", "axes", "analyses", "syntheses",
    "theses", "hypotheses", "bases", "crises", "diagnoses", "equilibria",
    "stimuli", "nuclei", "loci", "radii", "moduli", "formulae", "corpora",
    "genera", "strata", "spectra", "quanta"
  ]);

  static _PHONETIC_VOWEL_EXCEPTIONS = new Set([
    "hour", "honest", "honor", "heir", "sdr", "lsh", "hll", "fsm", "rnn", "sql", "api", "xml", "html", "mri", "nlu", "nlp", "id"
  ]);

  static _PHONETIC_CONSONANT_EXCEPTIONS = new Set([
    "uni", "user", "one", "once", "european", "eulogy", "ubiquitous", "unique", "unit", "uniform", "universal", "universe"
  ]);

  /**
   * Determines if a subject noun phrase is plural or requires first/second-person agreement.
   * Handles compound subjects ('A and B'), comitative modifiers ('A, along with B'), pronouns,
   * '-ics' singular disciplines, and irregular Latin/Greek plural head nouns.
   * @param {string} subject 
   * @returns {boolean}
   */
  static isPluralSubject(subject = "It") {
    if (!subject || typeof subject !== "string") return false;
    const s = subject.trim().toLowerCase();

    // 1. Direct plural / 1st / 2nd person pronouns
    if (s === "i" || s === "we" || s === "they" || s === "you" || s === "these" || s === "those") return true;

    // 2. Action / Goal / Clausal phrases starting with action verbs or gerunds are singular,
    //    unless the leading -ing token is an adjectival participle modifier ("opposing constraints").
    const firstWord = s.split(/\s+/)[0];
    const participleModifiers = new Set([
      "opposing", "conflicting", "underlying", "competing", "interacting", "oscillating",
      "recurring", "converging", "diverging", "emerging", "evolving", "existing",
      "remaining", "following", "surrounding", "governing", "leading", "binding"
    ]);
    const isActionPhrase =
      (firstWord.endsWith("ing") && !participleModifiers.has(firstWord)) ||
      [
        "catalog", "review", "survey", "verify", "investigate", "analyze",
        "synthesize", "deduce", "explore", "evaluate", "resolve", "compute",
        "monitor", "optimize", "assess", "examine", "structure", "measure"
      ].includes(firstWord);

    if (isActionPhrase && !s.startsWith("both ")) {
      return false;
    }

    // 2b. Singular distributive / indefinite heads ("each of...", "every ...")
    if (/^(?:each|every|either|neither|none)\b/.test(s) && !/\b(?:both|several|many|few)\b/.test(s)) {
      if (s.startsWith("each ") || s.startsWith("every ")) return false;
    }

    // 3. Strip comitative parentheticals (", along with ...", ", as well as ..."),
    //    restrictive/non-restrictive relative clauses ("that ...", ", which ...", "who ..."),
    //    and prepositional modifiers so embedded plural objects never override the matrix head noun.
    const withoutComitative = s.replace(/,?\s+(?:along with|as well as|together with|in addition to|rather than)\b.*$/i, "").trim();
    const relExcludePrev = new Set([
      "and", "or", "nor", "of", "in", "for", "with", "across", "between",
      "under", "about", "during", "within", "towards", "toward", "to", "from", "by", "on", "at"
    ]);
    let withoutRelative = withoutComitative;
    const relRe = /(?:,\s*|\s+)(which|that|who|whom|whose|where)\b/gi;
    let relMatch;
    while ((relMatch = relRe.exec(withoutComitative)) !== null) {
      if (relMatch.index === 0) continue;
      const prefix = withoutComitative.slice(0, relMatch.index).trim();
      const prevWord = (prefix.split(/\s+/).pop() || "").replace(/,$/, "");
      if (relMatch[1].toLowerCase() === "that" && relExcludePrev.has(prevWord)) continue;
      withoutRelative = prefix.replace(/,$/, "").trim();
      break;
    }
    const prepMatch = withoutRelative.match(/\b(?:for|of|in|with|across|between|under|about|during|within|towards|toward)\b/);
    const head = prepMatch ? withoutRelative.slice(0, prepMatch.index).trim() : withoutRelative;

    // 4. Compound subjects in the head: 'X and Y', 'X, Y, Z', 'both X and Y'
    if (head.includes(" and ") || head.includes(", ") || head.startsWith("both ")) return true;

    // 5. Known singular exceptions ending in 's' (check full head and trailing head noun)
    const lastHeadWord = head.split(/\s+/).pop();
    if (this._SINGULAR_S_NOUNS.has(head) || this._SINGULAR_S_NOUNS.has(s) || (lastHeadWord && this._SINGULAR_S_NOUNS.has(lastHeadWord))) return false;

    // 6. Irregular plurals (check both full head and trailing head noun so "emergent phenomena" is plural)
    if (this._IRREGULAR_PLURAL_NOUNS.has(head) || (lastHeadWord && this._IRREGULAR_PLURAL_NOUNS.has(lastHeadWord))) {
      return true;
    }

    // 7. Ends with 's' and not a 3rd person singular pronoun or singular -ss/-us/-is word
    if (head.endsWith("s") && !["he", "she", "it", "this", "that"].includes(head) && !/(?:ss|us|is|os)$/.test(head)) {
      return true;
    }

    return false;
  }

  /**
   * Nominalizes an action/goal phrase into a natural noun phrase or gerund clause.
   * e.g. "Review scratchpad for pending tasks and insights" -> "reviewing scratchpad for pending tasks and insights"
   * e.g. "Catalog memory directory for active artifacts" -> "cataloging memory directory for active artifacts"
   * e.g. "Survey environmental metrics" -> "surveying environmental metrics"
   * @param {string} concept
   * @returns {string}
   */
  static nominalizeConcept(concept) {
    if (!concept || typeof concept !== "string") return concept;
    const clean = concept.trim();
    const words = clean.split(/\s+/);
    const singleVerbNominalMap = {
      evolve: "evolution",
      emerge: "emergence",
      clarify: "clarification",
      confirm: "confirmation",
      eliminate: "elimination",
      stabilize: "stabilization",
      preserve: "preservation",
      subvert: "subversion",
      converge: "convergence",
      diverge: "divergence",
      bifurcate: "bifurcation",
      reconcile: "reconciliation",
      harmonize: "harmonization"
    };
    if (words.length <= 1) return singleVerbNominalMap[clean.toLowerCase()] || clean;
    const firstLower = words[0].toLowerCase();
    const actionVerbs = {
      catalog: "cataloging",
      review: "reviewing",
      survey: "surveying",
      verify: "verifying",
      investigate: "investigating",
      analyze: "analyzing",
      synthesize: "synthesizing",
      deduce: "deducing",
      explore: "exploring",
      evaluate: "evaluating",
      resolve: "resolving",
      compute: "computing",
      monitor: "monitoring",
      optimize: "optimizing",
      examine: "examining",
      assess: "assessing",
      measure: "measuring",
      integrate: "integrating",
      reconcile: "reconciling",
      establish: "establishing",
      consolidate: "consolidating",
      refine: "refining",
      compress: "compressing",
      recombine: "recombining",
      perturb: "perturbing",
      generalize: "generalizing",
      coordinate: "coordinating",
      orchestrate: "orchestrating"
    };
    if (actionVerbs[firstLower]) {
      return `${actionVerbs[firstLower]} ${words.slice(1).join(" ")}`;
    }
    return clean;
  }

  /**
   * Extracts the canonical base lemma from an inflected or conjugated English verb form.
   * Handles 3rd-person singular (-s, -es, -ies), gerunds (-ing), and irregular forms.
   * @param {string} verb
   * @returns {string} Base lemma
   */
  static getVerbLemma(verb) {
    if (!verb || typeof verb !== "string") return "act";
    const cleanVerb = verb.trim().toLowerCase();
    const spaceIdx = cleanVerb.indexOf(" ");
    if (spaceIdx !== -1) {
      const head = cleanVerb.slice(0, spaceIdx);
      const particle = cleanVerb.slice(spaceIdx + 1);
      return `${this.getVerbLemma(head)} ${particle}`;
    }
    const v = cleanVerb;
    
    const irregularMap = {
      "is": "be", "am": "be", "are": "be", "was": "be", "were": "be", "being": "be", "been": "be",
      "has": "have", "having": "have", "had": "have",
      "does": "do", "doing": "do", "did": "do", "done": "do",
      "goes": "go", "going": "go", "went": "go", "gone": "go",
      "giving": "give", "gave": "give", "given": "give",
      "taking": "take", "took": "take", "taken": "take",
      "making": "make", "made": "make",
      "focuses": "focus", "gases": "gas"
    };
    if (irregularMap[v]) return irregularMap[v];

    if (v.endsWith("ing") && v.length > 4) {
      if (v.endsWith("ying")) return v.slice(0, -4) + "ie";
      const stem = v.slice(0, -3);
      if (stem.length > 1 && stem[stem.length - 1] === stem[stem.length - 2]) {
        return stem.slice(0, -1);
      }
      if (
        /(?:iz|yz|uc|lv|rv|dg|nc|rc|rg|lg)$/.test(stem) ||
        /(?:measur|ensur|assur|captur|structur|configur|explor|restor|ignor|mov|prov|approv|improv|remov|sav|clos|caus|paus|us|writ|cit|invit)$/.test(stem) ||
        (/(?:at|ut)$/.test(stem) && stem.length >= 4 && !/(?:combat|format|chat|flat|splat|that|shut|strut)$/.test(stem))
      ) {
        return stem + "e";
      }
      return stem;
    }

    if (v.endsWith("ies") && v.length > 4) {
      return v.slice(0, -3) + "y";
    }

    if (v.endsWith("ss") || v.endsWith("us") || v.endsWith("is")) {
      return v;
    }

    if (v.endsWith("zes") && v.length > 3) {
      if (/(?:zzes)$/.test(v)) return v.slice(0, -2);
      return v.slice(0, -1);
    }

    if (/(?:sses|[sc]hes|xes)$/.test(v)) {
      return v.slice(0, -2);
    }

    if (v.endsWith("oes")) {
      return v.slice(0, -2);
    }

    if (/[aeiou][b-df-hj-np-tv-z]es$/.test(v)) {
      return v.slice(0, -1);
    }

    if (/[b-df-hj-np-tv-z][b-df-hj-np-tv-z]es$/.test(v) && /(?:dg|ng|rg|lv|rv|st|nc|rc)es$/.test(v)) {
      return v.slice(0, -1);
    }

    if (/[a-rt-z]s$/.test(v) && !v.endsWith("ss") && !v.endsWith("us") && !v.endsWith("is") && !v.endsWith("as")) {
      return v.slice(0, -1);
    }

    return v;
  }

  /**
   * Helper: Morphological verb conjugator applying formal English inflection and subject-verb agreement.
   * Replaces naive string concatenation with full linguistic rule coverage across tenses.
   * @param {string} verb The base lemma or verb form
   * @param {string} subject The grammatical subject noun phrase
   * @param {string} tense "present" | "past" | "future" | "participle" | "gerund"
   * @param {boolean} isNegative Whether to conjugate in negative polarity
   * @returns {string} Fully inflected verb phrase
   */
  static _stripLeadingNegation(verbStr) {
    const raw = String(verbStr || "").trim();
    const m = raw.match(/^(?:(?:does|do|did|will)\s+not|not)\s+(.+)$/i);
    if (m) {
      return { cleanVerb: m[1].trim(), hasNegPrefix: true };
    }
    return { cleanVerb: raw, hasNegPrefix: false };
  }

  static conjugateVerb(verb, subject = "It", tense = "present", isNegative = false) {
    if (!verb || typeof verb !== "string") return isNegative ? "does not act" : "acts";
    const { cleanVerb: stripped, hasNegPrefix } = this._stripLeadingNegation(verb);
    const effectiveNeg = Boolean(isNegative || hasNegPrefix);
    const cleanVerb = stripped;
    const spaceIdx = cleanVerb.indexOf(" ");
    if (spaceIdx !== -1) {
      const head = cleanVerb.slice(0, spaceIdx);
      const particle = cleanVerb.slice(spaceIdx + 1);
      const headLower = head.toLowerCase();
      if (headLower === "cannot" || this._MODAL_VERBS.has(headLower)) {
        const modalTok = headLower === "cannot" ? "can" : headLower;
        const { cleanVerb: cleanRest, hasNegPrefix: restNeg } = this._stripLeadingNegation(particle);
        const modalNeg = Boolean(effectiveNeg || headLower === "cannot" || restNeg);
        const words = cleanRest.trim().split(/\s+/).filter(Boolean);
        const baseRest = words.length > 0
          ? `${this.getVerbLemma(words[0])}${words.length > 1 ? " " + words.slice(1).join(" ") : ""}`
          : "";
        const auxRendered = modalNeg ? (modalTok === "can" ? "cannot" : `${modalTok} not`) : modalTok;
        return baseRest ? `${auxRendered} ${baseRest}` : auxRendered;
      }
      const conjHead = this.conjugateSingleVerb(head, subject, tense, effectiveNeg);
      return `${conjHead} ${particle}`;
    }
    return this.conjugateSingleVerb(cleanVerb, subject, tense, effectiveNeg);
  }

  static conjugateSingleVerb(verb, subject = "It", tense = "present", isNegative = false) {
    if (!verb || typeof verb !== "string") return isNegative ? "does not act" : "acts";
    const { cleanVerb: stripped, hasNegPrefix } = this._stripLeadingNegation(verb);
    const effectiveNeg = Boolean(isNegative || hasNegPrefix);
    const spaceIdx = stripped.indexOf(" ");
    if (spaceIdx !== -1) {
      return this.conjugateVerb(stripped, subject, tense, effectiveNeg);
    }
    const v = this.getVerbLemma(stripped);
    const s = (subject || "It").trim().toLowerCase();
    const isPlural = this.isPluralSubject(s);
    const isFirstPersonSingular = s === "i";
    const shouldDoubleCvc =
      this._STRESSED_LONG_CVC_VERBS.has(v) ||
      (v.length <= 4 &&
        !this._UNSTRESSED_SHORT_VERBS.has(v) &&
        /(?:^|[^aeiou])[aeiou][b-df-hj-np-tv-z]$/.test(v) &&
        !/[wxy]$/.test(v));

    // Modals (invariant)
    if (this._MODAL_VERBS.has(v)) {
      if (effectiveNeg) return v === "can" ? "cannot" : `${v} not`;
      return v;
    }

    // Future tense
    if (tense === "future") {
      return effectiveNeg ? `will not ${v}` : `will ${v}`;
    }

    // Past tense
    if (tense === "past") {
      if (v === "be") {
        const copula = (isFirstPersonSingular || !isPlural) ? "was" : "were";
        return effectiveNeg ? `${copula} not` : copula;
      }
      if (effectiveNeg) return `did not ${v}`;
      if (this._IRREGULAR_PAST_SIMPLE[v]) return this._IRREGULAR_PAST_SIMPLE[v];
      
      // Regular past tense inflection (-ed)
      if (v.endsWith("e")) return v + "d";
      if (/[^aeiou]y$/.test(v)) return v.slice(0, -1) + "ied";
      if (shouldDoubleCvc) {
        return v + v.charAt(v.length - 1) + "ed";
      }
      return v + "ed";
    }

    // Gerund / Present Participle (-ing)
    if (tense === "gerund" || tense === "participle") {
      if (v === "be") return effectiveNeg ? "not being" : "being";
      let gerund = v + "ing";
      if (v.endsWith("ie")) gerund = v.slice(0, -2) + "ying";
      else if (v.endsWith("e") && !v.endsWith("ee") && !v.endsWith("oe")) gerund = v.slice(0, -1) + "ing";
      else if (shouldDoubleCvc) gerund = v + v.charAt(v.length - 1) + "ing";
      return effectiveNeg ? `not ${gerund}` : gerund;
    }

    // Present tense
    if (v === "be") {
      if (isFirstPersonSingular) return effectiveNeg ? "am not" : "am";
      if (isPlural) return effectiveNeg ? "are not" : "are";
      return effectiveNeg ? "is not" : "is";
    }

    if (isPlural || isFirstPersonSingular) {
      if (effectiveNeg) return `do not ${v}`;
      if (v === "have") return "have";
      return v;
    }

    // 3rd-person singular present
    if (effectiveNeg) return `does not ${v}`;
    if (this._IRREGULAR_PRESENT_3SG[v]) return this._IRREGULAR_PRESENT_3SG[v];

    // If verb is already conjugated for 3rd person singular:
    if (/(?:sses|shes|ches|xes|zes|oes|ies|[b-df-hj-np-tv-z]es|[a-rt-z]s)$/.test(v) && v !== "focus" && v !== "gas") {
      return v;
    }

    // Sibilants & -o: -ch, -sh, -ss, -x, -z, -o -> -es
    if (/(?:[cs]h|ss|[xz]|o)$/.test(v) || v === "focus" || v === "gas") {
      return v + "es";
    }

    // Consonant + y -> -ies (e.g. fly -> flies, apply -> applies)
    if (/[^aeiou]y$/.test(v)) {
      return v.slice(0, -1) + "ies";
    }

    // Default: add -s
    return v + "s";
  }

  /**
   * Helper: Determines appropriate indefinite article ('a' vs 'an' vs none).
   * Smartly handles uncountable nouns, plural nouns, phonetic vowels (hour, honest), and glide consonants (user, unit).
   * @param {string} word 
   * @returns {string} 'a' | 'an' | ''
   */
  static getArticle(word) {
    if (!word || typeof word !== "string") return "a";
    const clean = word.trim().toLowerCase();
    if (clean.length === 0) return "a";

    // If noun already begins with a determiner or possessive, do not stack an article
    if (/^(?:the|a|an|this|that|these|those|its|their|our|my|your|his|her|each|every|either|neither|no|some|any)\b/i.test(clean)) {
      return "";
    }

    // If noun is known uncountable, abstract compound, or plural, no indefinite article
    if (this._UNCOUNTABLE_NOUNS.has(clean) || this._isUncountableNP(clean) || this.isPluralSubject(clean)) {
      return "";
    }

    // Check phonetic vowel exceptions (e.g. 'an hour', 'an honest assessment', 'an SDR')
    for (const exc of this._PHONETIC_VOWEL_EXCEPTIONS) {
      if (clean === exc || clean.startsWith(exc + " ") || clean.startsWith(exc + "-")) {
        return "an";
      }
    }

    // Check phonetic consonant exceptions (e.g. 'a unit', 'a user', 'a unique concept')
    for (const exc of this._PHONETIC_CONSONANT_EXCEPTIONS) {
      if (clean.startsWith(exc)) {
        return "a";
      }
    }

    const firstChar = clean.charAt(0);
    if (["a", "e", "i", "o", "u"].includes(firstChar)) {
      return "an";
    }

    return "a";
  }

  /**
   * Sanitizes internal ontology prefixes, tags, and parameters (e.g., "[abstract: installation]", "axiom: originate")
   * into clean, natural English phrases.
   * @param {string} label 
   * @returns {string} Sanitized natural language phrase
   */
  static sanitizeConceptLabel(label) {
    if (!label || typeof label !== "string") return "";
    let clean = label.trim();

    // 1. Strip bracketed taxonomy prefixes like "[abstract: installation]" or "[axiom: discern]"
    clean = clean.replace(/\[\s*(?:abstract|axiom|entity|relation|concept|property|attribute|action|subspace|state|node):\s*(.+?)\s*\]/gi, "$1");

    // 2. Strip unbracketed taxonomy prefixes like "abstract: installation" or "axiom: discern" or "tool:web_search"
    clean = clean.replace(/^(?:abstract|axiom|entity|relation|concept|property|attribute|action|subspace|state|node|tool|file|sentence):\s*/gi, "");

    // 3. Convert underscores and collapse consecutive repeated identical words ("Telemetry telemetry" -> "Telemetry")
    clean = clean.replace(/_/g, " ").replace(/\b([a-z0-9-]+)\s+\1\b/gi, "$1").trim();

    return clean;
  }

  static _NON_NOMINAL_TOKEN_SET = new Set([
    "zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten",
    "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen",
    "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety", "hundred", "thousand", "million", "billion",
    "ii", "iii", "iv", "vi", "vii", "viii", "ix", "xi", "xii",
    "minus", "plus", "times", "equals", "divided", "versus", "vla", "academy",
    "slight", "minor", "major", "happens", "happen", "happened", "happening", "occurs", "occur", "occurred", "occurring",
    "exists", "exist", "existed", "becomes", "become", "became", "seems", "seem", "seemed", "appears", "appear", "appeared",
    "disclose", "discloses", "disclosed", "bifurcate", "bifurcates", "bifurcated",
    "diverge", "diverges", "diverged", "converge", "converges", "converged",
    "evolve", "evolves", "evolved", "evolving", "emerge", "emerges", "emerged", "emerging",
    "clarify", "clarifies", "clarified", "confirm", "confirms", "confirmed",
    "eliminate", "eliminates", "eliminated", "preserve", "preserves", "preserved",
    "demonstrate", "demonstrates", "demonstrated", "indicate", "indicates", "indicated",
    "illustrate", "illustrates", "illustrated", "suggest", "suggests", "suggested",
    "reveal", "reveals", "revealed", "imply", "implies", "implied", "entail", "entails", "entailed",
    "presuppose", "presupposes", "presupposed", "substantiate", "accelerate", "decelerate",
    "corroborate", "expedite", "hasten", "quicken", "propel", "stimulate", "authenticate",
    "ratify", "certify", "galvanize", "promulgate", "disseminate", "articulate", "verbalize",
    "utter", "converse", "discern", "scrutinize", "amalgamate", "transact", "metamorphose",
    "transmute", "reorganize", "restructure", "transfigure", "disassemble", "dismantle",
    "dissect", "decompose", "delineate", "originate", "fabricate", "devise", "annihilate",
    "demolish", "eradicate", "obliterate", "extinguish", "raze", "nullify", "quash",
    "interrogate", "refute", "disprove", "rebut", "invalidate", "gainsay", "repudiate",
    "debunk", "confute", "arbitrate", "mediate", "retard", "curtail", "fortify",
    "reinforce", "buttress", "toughen", "bolster", "stiffen", "potentiate", "attenuate",
    "undermine", "subvert", "subverts", "subverted", "impair", "impairs", "coalesce", "federate", "conjoin",
    "streamline", "maximize", "calibrate", "maneuver", "verify", "validate", "endorse", "vouch",
    "synthesize", "integrate", "consolidate", "harmonize", "investigate", "evaluate", "analyze",
    "explore", "reconcile", "transform", "optimize", "enhance", "unify", "review", "examine",
    "mitigate", "stabilize", "compress", "refine", "recombine", "perturb", "generalize",
    "notice", "notices", "noticed", "reduce", "reduces", "reduced", "adapt", "adapts", "adapted",
    "regarding", "concerning", "including", "excluding", "following", "according", "pending",
    "considering", "assuming", "provided", "besides", "despite", "unlike", "towards", "toward",
    "within", "without", "beyond", "among", "amongst", "against", "through", "throughout",
    "alongside", "beside", "between", "beneath", "underneath", "aboard", "amid", "amidst",
    "atop", "onto", "upon", "via", "wherein", "whereby", "thereby", "thereof", "therein",
    "thereto", "hereby", "herein", "hereof", "about", "across", "after", "before", "behind",
    "below", "around", "during", "except", "since", "until",
    "accomplish", "accomplishes", "accomplished", "establish", "establishes", "established",
    "diminish", "diminishes", "diminished", "distinguish", "distinguishes", "distinguished",
    "relinquish", "relinquishes", "abolish", "abolishes", "achieve", "achieves", "achieved",
    "attain", "attains", "attained", "acquire", "acquires", "acquired", "obtain", "obtains", "obtained",
    "maintain", "maintains", "maintained", "retain", "retains", "retained", "sustain", "sustains", "sustained",
    "implement", "implements", "implemented", "complement", "complements", "supplement", "supplements",
    "augment", "augments", "augmented", "produce", "produces", "produced", "induce", "induces", "induced",
    "deduce", "deduces", "deduced", "conduce", "introduce", "introduces", "reproduce", "reproduces",
    "transmit", "transmits", "permit", "permits", "admit", "admits", "submit", "submits", "commit", "commits",
    "invert", "inverts", "revert", "reverts", "divert", "diverts", "convert", "converts",
    "assert", "asserts", "exert", "exerts", "depend", "depends", "extend", "extends",
    "intend", "intends", "contend", "contends", "defend", "defends", "transcend", "transcends",
    "comprehend", "comprehends", "evaluate", "evaluates", "evaluated", "calculate", "calculates", "calculated",
    "formulate", "formulates", "formulated", "regulate", "regulates", "regulated",
    "modulate", "modulates", "modulated", "coordinate", "coordinates", "coordinated",
    "construct", "constructs", "constructed", "determine", "determines", "determined",
    "constrain", "constrains", "constrained", "reinforce", "reinforces", "reinforced",
    "stabilizes", "stabilized",
    "fulfill", "fulfills", "fulfilled", "fulfilling", "fulfil", "fulfils", "unfulfilled",
    "assess", "assesses", "assessed", "assessing",
    "obey", "obeys", "obeyed", "disobey", "disobeys", "comply", "complies", "complied", "complying",
    "execute", "executes", "executed", "enact", "enacts", "enacted", "conduct", "prosecute",
    "pander", "heed", "heeds", "acquiesce", "acquiesces", "assent", "assents", "accede", "accedes",
    "adhere", "adheres", "measuring", "evaluating", "achieving", "applying", "pursuing",
    "classify", "classifies", "classified", "specify", "specifies", "specified",
    "represent", "represents", "represented", "realize", "realizes", "realized",
    "interact", "interacts", "interacted",
    "modify", "modifies", "modified", "modifying", "alter", "alters", "altered",
    "assign", "assigns", "assigned", "compute", "computes", "computed",
    "detect", "detects", "detected", "select", "selects", "selected",
    "adjust", "adjusts", "adjusted", "apply", "applies", "applied",
    "solve", "solves", "solved", "track", "tracks", "tracked",
    "measure", "measures", "measured", "predict", "predicts", "predicted",
    "infer", "infers", "inferred", "derive", "derives", "derived",
    "extract", "extracts", "extracted", "normalize", "normalizes", "normalized",
    "encode", "encodes", "encoded", "decode", "decodes", "decoded",
    "cluster", "clusters", "clustered", "update", "updates", "updated",
    "reset", "resets", "partition", "partitions", "partitioned",
    "regard", "regards", "regarded", "talk", "talks", "talked", "talking",
    "merge", "merges", "merged", "merging", "combine", "combines", "combined", "combining",
    "split", "splits", "align", "aligns", "aligned", "couple", "couples", "coupled",
    "route", "routes", "routed",
    "agree", "agrees", "agreed", "agreeing", "disagree", "disagrees", "disagreed", "disagreeing",
    "react", "reacts", "reacted", "reacting", "respond", "responds", "responded", "responding",
    "decide", "decides", "decided", "deciding", "assume", "assumes", "assumed", "assuming",
    "believe", "believes", "believed", "believing", "conclude", "concludes", "concluded", "concluding"
  ]);

  static _VAGUE_STANDALONE_SET = new Set([
    "core", "input", "output", "item", "items", "thing", "things", "stuff", "aspect", "aspects",
    "facet", "facets", "part", "parts", "way", "ways", "means", "concept", "concepts",
    "query", "queries", "link", "links", "node", "nodes", "token", "tokens", "word", "words",
    "idea", "ideas", "topic", "topics", "fact", "facts", "info", "detail", "details",
    "object", "objects", "entity", "entities", "element", "elements", "context", "domain",
    "schema", "schemas", "parameter", "parameters", "invariant", "invariants", "boundary", "boundaries",
    "variable", "variables", "pattern", "patterns"
  ]);

  static _PREPOSITION_CONNECTOR_SET = new Set([
    "regarding", "concerning", "including", "excluding", "following", "according", "pending",
    "considering", "assuming", "provided", "besides", "despite", "unlike", "towards", "toward",
    "within", "without", "beyond", "among", "amongst", "against", "through", "throughout",
    "alongside", "beside", "between", "beneath", "underneath", "aboard", "amid", "amidst",
    "atop", "onto", "upon", "via", "versus", "wherein", "whereby", "thereby", "thereof",
    "therein", "thereto", "hereby", "herein", "hereof", "about", "across", "after",
    "before", "behind", "below", "around", "during", "except", "since", "until"
  ]);

  static _PHRASE_LINKER_SET = new Set([
    "and", "or", "of", "in", "for", "to", "with", "on", "at", "by", "from", "the", "a", "an",
    "between", "across", "within", "through", "over", "under", "into", "as", "versus", "vs"
  ]);

  static _STANDALONE_PREDICATE_ADJECTIVE_SET = new Set([
    "determinative", "indicative", "illustrative", "representative", "conducive",
    "contiguous", "pertinent", "contingent", "dependent", "inherent", "intrinsic",
    "extrinsic", "requisite", "mandatory", "obligatory", "arbitrary", "spurious",
    "superfluous", "tentative", "provisional", "decisive", "conclusive", "definitive",
    "prescriptive", "normative", "affirmative", "comparative", "quantitative", "qualitative",
    "internal", "external", "reciprocal", "interconnected", "uncalibrated", "sampled",
    "biased", "unbiased", "compliant", "compatible", "observable", "controllable",
    "pitch-black", "blue-green", "dark-red",
    "modest", "immodest", "felicitous", "infelicitous", "benign", "apt", "fit", "keen",
    "lucid", "vivid", "terse", "crisp", "bold", "mild", "harsh", "brisk", "swift",
    "calm", "firm", "flat", "steep", "smooth", "rough", "vague", "bare", "mere",
    "sheer", "utter", "frank", "plain", "sound", "inert", "adept", "astute", "adroit",
    "pivotal", "crucial", "vital", "marginal", "minimal", "maximal", "optimal",
    "conceptual", "theoretical", "operational", "computational"
  ]);

  static _OPAQUE_ACRONYM_SET = new Set([
    "ecmwf", "noaa", "ipcc", "nwp", "wmo", "ukmo", "ncep", "gfs", "hrrr", "cmip",
    "nasa", "cern", "darpa", "ieee", "ansi", "iso", "rfc", "http", "https", "json",
    "yaml", "html", "xml", "grpc", "cuda", "simd", "avx", "posix", "utf", "ascii",
    "sql", "api", "sdk", "cli", "gui", "url", "uri", "tcp", "udp", "dns", "ssh",
    "tls", "ssl", "gpu", "cpu", "tpu", "npu", "ram", "rom", "ssd", "hdd", "var", "4dvar",
    "amoc", "aabw", "enso", "mjo", "nao", "pdo", "amo"
  ]);

  static _ALLOWED_COGNITIVE_ACRONYMS = new Set([
    "sdr", "ctm", "tvm", "smf", "lfm", "pcm", "mmd", "ode", "lsh", "hnsw", "bft", "gmm", "rl", "ai", "kg"
  ]);

  static _isOpaqueAcronymToken(token) {
    if (!token || typeof token !== "string") return false;
    const w = token.trim().toLowerCase();
    if (!w) return false;
    if (this._ALLOWED_COGNITIVE_ACRONYMS.has(w)) return false;
    if (this._OPAQUE_ACRONYM_SET.has(w)) return true;
    if (/^[a-z]{3,8}$/.test(w)) {
      if (!/[aeiouy]/.test(w)) return true;
      if (/[bcdfghjklmnpqrstvwxz]{4,}/.test(w) && !/(?:ths|thms|ghts|ngths|ncts|rlds|rpts|strength)/.test(w)) {
        return true;
      }
    }
    return false;
  }

  /**
   * Validates that a lexical item is a clean substantive nominal concept rather than
   * a bare verb, preposition, standalone predicate adjective, opaque acronym, number word,
   * single-letter symbol, technical prefix, or leaked clause fragment.
   * @param {string} term
   * @returns {boolean}
   */
  static _isValidNominalConcept(term) {
    if (!term || typeof term !== "string") return false;
    const tr = term.trim().replace(/^[,.;:!?]+|[,.;:!?]+$/g, "").trim();
    if (tr.length < 2) return false;
    if (/^\d+(?:\.\d+)?$/.test(tr)) return false;
    if (/_/.test(tr)) return false;
    if (/^(?:file:|tool:|affordance:|macro_|syn_|bit_|oct_|sentence:|flywheel_|meta_domain|invariant_l|octet_forest|concept\s*\(|hash_)/i.test(tr)) return false;
    if (/[?!;]/.test(tr)) return false;
    if (/\b(?:and|or)\s+(?:clarify|explain|confirm|verify|check|describe|tell|why|how|what)\b/i.test(tr)) return false;
    const words = tr.toLowerCase().split(/\s+/).filter(Boolean);
    if (words.length === 0) return false;
    const grammar = typeof BitIntel !== "undefined" ? BitIntel?.grammar : null;
    const isRejectedPOS = (tok) => {
      if (!grammar || typeof grammar.getPOS !== "function") return false;
      const pos = grammar.getPOS(tok);
      if (pos === "VERB" && Sys._NOMINAL_ING_ALLOWLIST?.has(tok)) return false;
      return (
        pos === "VERB" ||
        pos === "RELATION" ||
        pos === "ADJECTIVE" ||
        pos === "ADVERB" ||
        pos === "PREPOSITION" ||
        pos === "CONJUNCTION" ||
        pos === "DETERMINER" ||
        pos === "QUANTIFIER" ||
        pos === "PRONOUN" ||
        pos === "NEGATION"
      );
    };

    if (words.length === 1) {
      const w = words[0];
      if (w.length < 2 || /^\d+(?:\.\d+)?$/.test(w)) return false;
      if (
        this._NON_NOMINAL_TOKEN_SET.has(w) ||
        this._VAGUE_STANDALONE_SET.has(w) ||
        this._STANDALONE_PREDICATE_ADJECTIVE_SET.has(w) ||
        this._OFF_DOMAIN_LEXICAL_BLOCKLIST.has(w) ||
        this._isOpaqueAcronymToken(w)
      ) return false;
      if (Sys.isNominalLexeme && !Sys.isNominalLexeme(w, false)) return false;
      if (isRejectedPOS(w)) return false;
      return Sys.isNaturalLanguageToken(w);
    }
    if (this._PREPOSITION_CONNECTOR_SET.has(words[0]) || this._PHRASE_LINKER_SET.has(words[0])) return false;
    if (Sys._KNOWN_NON_NOUN_LEXEMES?.has(words[0]) && words[0] === "epizootic") return false;
    if (words.some((w) => this._OFF_DOMAIN_LEXICAL_BLOCKLIST.has(w) || this._isOpaqueAcronymToken(w) || (Sys.isUnsegmentedCompoundWord && Sys.isUnsegmentedCompoundWord(w)))) return false;
    const contentWords = words.filter((w, idx) => !(idx > 0 && idx < words.length - 1 && this._PHRASE_LINKER_SET.has(w)));
    if (contentWords.length === 0) return false;
    if (contentWords.every((w) => w.length < 2 || /^\d+(?:\.\d+)?$/.test(w) || this._NON_NOMINAL_TOKEN_SET.has(w))) return false;
    const head = words[words.length - 1];
    if (this._NON_NOMINAL_TOKEN_SET.has(head) || this._STANDALONE_PREDICATE_ADJECTIVE_SET.has(head) || this._PHRASE_LINKER_SET.has(head)) return false;
    if (Sys.isNominalLexeme && !Sys.isNominalLexeme(head, true)) return false;
    if (isRejectedPOS(head)) return false;
    return contentWords.every((w) => Sys.isNaturalLanguageToken(w) || (w === "directory" && words.length > 1));
  }

  /**
   * Extracts a clean nominal focal topic phrase from a clause-delimited or interrogative string,
   * stripping coordinated follow-up directives (", and clarify why...") and sentence tails.
   * @param {string} raw
   * @returns {string}
   */
  static extractFocalTopicPhrase(raw) {
    if (!raw || typeof raw !== "string") return "";
    let s = this.sanitizeConceptLabel(raw);
    if (!s) return "";
    // Split on first sentence delimiter or coordinated follow-up directive
    s = s.split(/[?!;]+|\.(?:\s+|$)/)[0].trim();
    const coordSplit = s.search(/,\s*(?:and|or|but|while|whereas|because|then)\b|\s+(?:and|or)\s+(?:clarify|explain|confirm|verify|check|describe|tell|why|how|what)\b/i);
    if (coordSplit > 0) {
      s = s.slice(0, coordSplit).trim();
    }
    s = s
      .replace(/^(?:what\s+(?:is|are)|how\s+(?:does|do|is|are)|why\s+(?:does|do|is|are)|explain|tell\s+me\s+about|describe|define|confirm|clarify)\s+(?:the\s+concept\s+of\s+)?/i, "")
      .replace(/^(?:a|an|the)\s+/i, "")
      .replace(/^[,.;:!?]+|[,.;:!?]+$/g, "")
      .trim();
    return this.sanitizeConceptLabel(s);
  }

  /**
   * Extracts both the primary focal topic phrase and secondary nominal concepts from
   * multi-clause analytical prompts (e.g. "Explain X, and clarify why its tangent reduces variance.")
   * without mutating extractFocalTopicPhrase's single-topic return behavior.
   * @param {string} raw
   * @param {string} [fullText]
   * @returns {{ primary: string, secondaryConcepts: string[] }}
   */
  static extractAnalyticalClauses(raw, fullText = "") {
    const primary = this.extractFocalTopicPhrase(raw);
    const secondaryConcepts = [];
    const seen = new Set();
    const primaryWords = new Set(
      String(primary || "")
        .toLowerCase()
        .split(/\s+/)
        .filter((w) => w.length >= 3)
    );
    const clauseStop = new Set([
      "what", "who", "why", "how", "where", "when", "which", "that", "this", "these", "those",
      "it", "its", "they", "their", "them", "we", "our", "you", "your", "and", "or", "but",
      "if", "then", "while", "whereas", "because", "although", "though", "as", "into", "from",
      "with", "without", "within", "across", "through", "during", "under", "over", "between",
      "is", "are", "was", "were", "be", "been", "being", "do", "does", "did", "can", "could",
      "will", "would", "should", "may", "might", "must", "has", "have", "had",
      "explain", "clarify", "confirm", "verify", "check", "describe", "define", "tell",
      "reduce", "reduces", "reduced", "reducing", "eliminate", "eliminates", "eliminated",
      "preserve", "preserves", "preserved", "stabilize", "stabilizes", "stabilized",
      "evolve", "evolves", "evolved", "converge", "converges", "diverge", "diverges",
      "cause", "causes", "caused", "make", "makes", "made", "give", "gives"
    ]);
    const pushIfValid = (cand) => {
      const cleaned = this.sanitizeConceptLabel(cand || "");
      if (!cleaned || cleaned.length < 3) return;
      const low = cleaned.toLowerCase();
      if (low === String(primary || "").toLowerCase() || seen.has(low)) return;
      if (primaryWords.has(low)) return;
      if (clauseStop.has(low)) return;
      const words = low.split(/\s+/).filter(Boolean);
      if (words.some((w) => clauseStop.has(w))) return;
      if (words.length === 1) {
        const w = words[0];
        if (Sys?.stopWords?.has(w)) return;
        const lemma = this.getVerbLemma(w);
        const looksNominalSuffix = /(?:ness|tion|sion|ment|ance|ence|ity|ics|sis|ry)$/i.test(w);
        if (!looksNominalSuffix && lemma !== w && this._NON_NOMINAL_TOKEN_SET.has(lemma)) return;
      }
      if (!this._isValidNominalConcept(cleaned)) return;
      seen.add(low);
      secondaryConcepts.push(cleaned);
    };

    const collectFromTail = (tailStr) => {
      if (!tailStr || typeof tailStr !== "string") return;
      const tokens = tailStr
        .toLowerCase()
        .replace(/[^a-z0-9\s-]/g, " ")
        .split(/\s+/)
        .filter(Boolean);
      let span = [];
      const flushSpan = () => {
        if (span.length === 0) return;
        if (span.length >= 2) {
          pushIfValid(span.slice(0, 3).join(" "));
        }
        for (const tok of span) {
          pushIfValid(tok);
        }
        span = [];
      };
      for (const tok of tokens) {
        const lemma = this.getVerbLemma(tok);
        const looksNominalSuffix = /(?:ness|tion|sion|ment|ance|ence|ity|ics|sis|ry)$/i.test(tok);
        const isVerbLike =
          clauseStop.has(tok) ||
          this._NON_NOMINAL_TOKEN_SET.has(tok) ||
          (!looksNominalSuffix && lemma !== tok && this._NON_NOMINAL_TOKEN_SET.has(lemma)) ||
          Sys?.stopWords?.has(tok);
        if (isVerbLike) {
          flushSpan();
        } else {
          span.push(tok);
        }
      }
      flushSpan();
    };

    const rawStr = this.sanitizeConceptLabel(raw || "");
    if (rawStr) {
      const firstSent = rawStr.split(/[?!;]+|\.(?:\s+|$)/)[0].trim();
      const coordSplit = firstSent.search(/,\s*(?:and|or|but|while|whereas|because|then)\b|\s+(?:and|or)\s+(?:clarify|explain|confirm|verify|check|describe|tell|why|how|what)\b/i);
      if (coordSplit > 0) {
        collectFromTail(firstSent.slice(coordSplit));
      }
      const extraSents = rawStr.split(/[?!;]+|\.(?:\s+|$)/).slice(1).join(" ").trim();
      if (extraSents) collectFromTail(extraSents);
    }
    if (fullText && typeof fullText === "string" && fullText !== raw) {
      const fullClean = this.sanitizeConceptLabel(fullText);
      const primaryLow = String(primary || "").toLowerCase();
      const idx = primaryLow ? fullClean.toLowerCase().indexOf(primaryLow) : -1;
      if (idx >= 0) {
        collectFromTail(fullClean.slice(idx + primaryLow.length));
      }
    }

    return {
      primary,
      secondaryConcepts: secondaryConcepts.slice(0, 4),
    };
  }

  static _ADJ_SUFFIX_REGEX = /(?:al|ic|ive|ous|able|ible|ary|ent|ant)$/i;
  static _OFF_DOMAIN_LEXICAL_BLOCKLIST = new Set([
    "immoral", "abominable", "awful", "deplorable", "evil", "miserable", "reprehensible", "vile", "wicked",
    "nefarious", "atrocious", "heinous", "despicable", "profligate", "degraded", "degenerate", "sordid", "sinister",
    "horrible", "foul", "nasty", "lousy", "obscene", "bawdy", "profane", "wishy-washy", "namby-pamby",
    "wimpy", "wimpish", "shoddy", "puny", "spineless", "nerveless", "adynamic", "asthenic", "impotent",
    "enfeeble", "debilitate", "debilitated", "sap", "enervate", "enervated", "feeble", "dastard", "dastardly",
    "craven", "poltroon", "pusillanimous", "recreant", "gutless", "fainthearted", "cringing", "timorous", "skittish",
    "bpe", "generics", "unpicturesque", "unworthy", "garda", "patrolman", "munition", "ammunition", "batten",
    "paltry", "meager", "scant", "teensy", "petite", "minuscule", "microscopic", "pocket", "slender",
    "frail", "flimsy", "decrepit", "diminutive", "infinitesimal",
    "mortal", "immortal", "yolo", "fomo", "tbh", "imo",
    "express", "league", "pace", "club", "troupe", "biz", "hon", "seance", "townhall", "fellowship",
    "comradeship", "guild", "lodge", "gild", "parliamentary", "conspire",
    "dawdling", "sluggish", "tardily", "dilatory", "laggard", "slothful", "plodding", "ho-hum", "irksome",
    "atrium", "courtyard", "motel", "woo", "solicit", "porch", "patio", "bedroom", "backyard",
    "vestibule", "foyer", "rotunda", "corridor", "hallway", "clerestory", "portico", "veranda",
    "pergola", "balustrade", "colonnade", "pilaster", "entablature", "cornice", "fenestration",
    "facade", "façade", "parapet", "gable", "dormer", "gazebo", "alcove", "mezzanine", "breezeway",
    "buckler", "breastplate", "overcoat", "masquerade", "vizard", "mascara",
    "ventricle", "auricle", "aorta", "sternum", "femur", "thorax", "cranium", "pelvis",
    "esophagus", "trachea", "duodenum", "pancreas", "clavicle", "scapula", "patella",
    "mixolydian", "dorian", "phrygian", "lydian", "ionian", "aeolian", "locrian",
    "boiling", "baking", "frying", "simmering", "roasting", "braising", "steaming", "poaching", "grilling", "broiling", "sauteing", "marinating", "kneading", "whisking",
    "arpeggio", "staccato", "legato", "pizzicato", "crescendo", "diminuendo", "rubato", "vibrato", "tremolo", "ostinato", "solfege",
    "wainscot", "transom", "lintel", "spandrel", "waistcoat", "corset", "bodice", "bonnet", "petticoat", "cravat", "doublet", "pantaloons",
    "pistil", "stamen", "sepal", "rhizome", "petiole", "stalactite", "stalagmite",
    "wiredtiger", "innodb", "rocksdb", "badgerdb",
    "minus", "plus", "equals", "versus", "vla", "academy", "conservatory", "seminary", "monastery", "convent", "abbey",
    "socrates", "plato", "aristotle", "sheldon", "allah",
    "fermi", "kepler", "hubble", "chandra", "tisagenlecleucel", "axicabtagene", "scfv",
    "daft", "gigantic", "oversized",
    "anima", "animus", "blizzard", "router", "gentleness", "felicitous", "infelicitous",
    "devsecops", "mlops", "aiops", "sysops", "finops", "cicd", "kubernetes", "terraform",
    "ansible", "jenkins", "hurricane", "tornado", "cyclone", "monsoon", "thunderstorm",
    "modem", "firewall", "subnet", "vlan", "chakra", "karma", "nirvana", "timidity",
    "shyness", "bashfulness", "meekness", "modest", "immodest",
    "mycorrhiza", "mycorrhizal", "synteny", "syntenic", "acoustics", "acoustic",
    "xylem", "phloem", "chloroplast", "mitochondria", "mitochondrial", "ribosome", "ribosomal",
    "allele", "allelic", "operon", "intron", "exon", "codon", "plasmid", "transposon",
    "meiosis", "mitosis", "gamete", "zygote", "embryo", "placenta", "spore", "hypha", "hyphae",
    "mycelium", "lichen", "bryophyte", "fern", "angiosperm", "gymnosperm", "cotyledon", "endosperm",
    "phylogeny", "phylogenetic", "clade", "cladistics", "taxon", "speciation", "symbiont",
    "epiphyte", "saprophyte", "estuary", "tundra", "savanna", "permafrost", "moraine", "subduction",
    "magma", "basalt", "granite", "igneous", "sedimentary", "metamorphic",
    "phonon", "magnon", "polariton", "exciton", "quark", "gluon", "muon", "neutrino", "tachyon",
    "tokamak", "stellarator", "perihelion", "aphelion", "photosphere", "chromosphere",
    "sonoluminescence", "timbre", "reverberation", "echolocation", "chlorophyll", "photosynthesis",
    "cytoplasm", "flagellum", "vacuole", "lysosome", "centrosome", "histone", "haplotype",
    "sham", "pretender", "charlatan", "impostor", "imposter", "quack", "humbug", "phoney", "phony",
    "bogus", "counterfeit", "postiche", "fudge", "discharge", "wangle", "make-believe"
  ]);

  static _extractClauseSignatures(text) {
    const sigs = new Set();
    if (!text || typeof text !== "string") return sigs;
    const stop = new Set(["the", "a", "an", "in", "on", "at", "of", "to", "for", "by", "as", "is", "are", "was", "were", "that", "which", "with", "from", "into", "across", "within", "through", "during", "and", "or", "but", "how", "such", "this", "its"]);
    const norm = text.toLowerCase().replace(/[^a-z0-9\s,]/g, " ").replace(/\s+/g, " ").trim();
    const commaParts = norm.split(",").map((p) => p.trim()).filter((p) => p.split(" ").length >= 3);
    for (const part of commaParts) {
      const stripped = part.replace(/^(?:thereby|thus|effectively|consequently|progressively|systematically|specifically|initially|moreover|furthermore|in parallel|as a synthesis|fundamentally|correspondingly|taken together|at the core|simultaneously|collectively|by inspection|across coupled paths|in aggregate)\s+/i, "").trim();
      if (stripped.split(" ").length >= 3) sigs.add(`clause:${stripped}`);
    }
    const contentWords = norm.replace(/,/g, " ").split(/\s+/).filter((w) => w.length >= 3 && !stop.has(w));
    for (let i = 0; i <= contentWords.length - 3; i++) {
      sigs.add(`3g:${contentWords[i]} ${contentWords[i + 1]} ${contentWords[i + 2]}`);
    }
    return sigs;
  }
  static _chainCursor = 0;
  static _ADJ_NOMINAL_MAP = {
    logical: "logic",
    epistemic: "epistemology",
    systemic: "systems",
    causal: "causality",
    temporal: "temporality",
    universal: "universality",
    empirical: "empirical observation",
    dialectical: "dialectic",
    hierarchical: "hierarchy",
    computational: "computation",
    mathematical: "mathematics",
    physical: "physical reality",
    cognitive: "cognition",
    autonomous: "autonomy"
  };

  /**
   * Nominalizes an isolated adjective into its abstract noun or genus concept.
   * @param {string} adj 
   * @returns {string}
   */
  static nominalizeAdjective(adj) {
    if (!adj || typeof adj !== "string") return "principle";
    const clean = adj.trim().toLowerCase();
    if (this._ADJ_NOMINAL_MAP[clean]) return this._ADJ_NOMINAL_MAP[clean];
    if (this._ADJ_SUFFIX_REGEX.test(clean)) {
      return `${clean} principle`;
    }
    return clean;
  }

  /**
   * Formats a noun phrase with its appropriate article and clean spacing.
   * @param {string} noun 
   * @param {string} determiner "auto" | "definite" | "none" | "possessive"
   * @returns {string}
   */
  static formatNounPhrase(noun, determiner = "auto") {
    if (!noun || typeof noun !== "string") return "";
    const clean = this.sanitizeConceptLabel(noun);
    if (clean.length === 0) return "";

    // If an isolated single-word adjective is provided, nominalize to avoid ungrammatical bare adjectives ("a logical")
    let resolved = clean;
    if (!clean.includes(" ") && this._ADJ_SUFFIX_REGEX.test(clean) && !this._UNCOUNTABLE_NOUNS.has(clean.toLowerCase())) {
      resolved = this.nominalizeAdjective(clean);
    }

    if (determiner === "none") return resolved;
    if (determiner === "definite") {
      return /^(?:the|a|an|this|that|these|those|its|their|our|my|your|his|her)\b\s+/i.test(resolved)
        ? resolved
        : `the ${resolved}`;
    }

    // If resolved is already determined, uncountable, or an abstract domain noun, do not prefix with "a" or "an"
    if (
      /^(?:the|a|an|this|that|these|those|its|their|our|my|your|his|her|each|every|either|neither|no|some|any)\b\s+/i.test(resolved) ||
      this._UNCOUNTABLE_NOUNS.has(resolved.toLowerCase()) ||
      this._isUncountableNP(resolved) ||
      Object.values(this._ADJ_NOMINAL_MAP).includes(resolved.toLowerCase())
    ) {
      return resolved;
    }

    const art = this.getArticle(resolved);
    return art ? `${art} ${resolved}` : resolved;
  }

  /**
   * Pluralizes a regular or irregular English noun.
   * @param {string} noun 
   * @returns {string} Pluralized noun
   */
  static pluralizeNoun(noun) {
    if (!noun || typeof noun !== "string") return "";
    const clean = noun.trim().toLowerCase();

    const irregulars = {
      datum: "data",
      criterion: "criteria",
      phenomenon: "phenomena",
      person: "people",
      child: "children",
      man: "men",
      woman: "women",
      matrix: "matrices",
      index: "indices",
      vertex: "vertices",
      leaf: "leaves",
      life: "lives",
      half: "halves",
      basis: "bases",
      axis: "axes",
      crisis: "crises",
      thesis: "theses",
      analysis: "analyses",
      hypothesis: "hypotheses",
      focus: "foci",
      radius: "radii"
    };
    if (irregulars[clean]) return irregulars[clean];

    if (this._UNCOUNTABLE_NOUNS.has(clean)) return clean;
    if (this.isPluralSubject(clean)) return clean;

    if (/(?:[cs]h|[sxz])$/.test(clean)) return clean + "es";
    if (/[^aeiou]y$/.test(clean)) return clean.slice(0, -1) + "ies";
    if (clean.endsWith("f")) return clean.slice(0, -1) + "ves";
    if (clean.endsWith("fe")) return clean.slice(0, -2) + "ves";

    return clean + "s";
  }

  /**
   * Helper: Capitalizes first letter of a sentence.
   */
  static capitalize(text) {
    if (!text || typeof text !== "string") return "";
    const trimmed = text.trim();
    if (trimmed.length === 0) return "";
    return trimmed.charAt(0).toUpperCase() + trimmed.slice(1);
  }

  /**
   * Realizes a natural language sentence directly from a Cognitive Construction Grammar (CxG) Semantic Frame.
   * Maps thematic roles (Agent, Action, Patient, Theme, Recipient, Instrument, Location, Purpose, Manner, Temporal)
   * to surface syntax with complete morphological agreement, passive voice handling, and polarity.
   * @param {Object} frameStruct Thematic role frame
   * @returns {string} Articulate, grammatically realized natural language sentence
   */
  static realizeSemanticFrame(frameStruct) {
    if (!frameStruct || !frameStruct.action) return null;

    const { cleanVerb: rawAction0, hasNegPrefix } = this._stripLeadingNegation(frameStruct.action.toLowerCase().trim());
    const relationVerbMap = {
      isomorphic_analogy: "resemble",
      isomorphic_analogies: "resemble",
      category_functor: "parallel",
      structural_analogy: "mirror",
      corresponds_to: "correspond to",
    };
    const rawAction = relationVerbMap[rawAction0] || (rawAction0.includes("_") ? rawAction0.replace(/_/g, " ") : rawAction0);
    const action = rawAction || "act";
    const roles = frameStruct.roles || {
      AGENT: frameStruct.agent || frameStruct.subject,
      THEME: frameStruct.theme || frameStruct.object,
      PATIENT: frameStruct.patient,
      RECIPIENT: frameStruct.recipient,
      EXPERIENCER: frameStruct.experiencer,
      INSTRUMENT: frameStruct.instrument,
      LOCATION: frameStruct.location,
      PURPOSE: frameStruct.purpose,
      MANNER: frameStruct.manner,
      ATTRIBUTE: frameStruct.attribute
    };

    if (!roles || Object.keys(roles).filter(k => roles[k]).length === 0) return null;

    const isPassive = !!frameStruct.isPassive;
    let isNegative = Boolean(frameStruct.isNegative || hasNegPrefix);
    const isInquiry = frameStruct.modality === "inquiry";
    const tense = frameStruct.tense || "present";
    const moodRaw = String(frameStruct.mood || frameStruct.conditional || "").toLowerCase().trim();
    const isCounterfactual = moodRaw === "counterfactual" || moodRaw === "subjunctive" || moodRaw === "irrealis" || !!frameStruct.subjunctive;
    const isPerfect = !!frameStruct.perfect;

    let modal = frameStruct.modal ? String(frameStruct.modal).trim().toLowerCase() : "";
    if (modal === "cannot" || modal === "can't") {
      modal = "can";
      isNegative = true;
    } else if (modal.endsWith(" not")) {
      const baseModal = modal.slice(0, -4).trim();
      if (this._MODAL_VERBS.has(baseModal)) {
        modal = baseModal;
        isNegative = true;
      }
    }
    if (modal && !this._MODAL_VERBS.has(modal)) {
      modal = "";
    }
    
    // Determine matrix subject role
    let subjectRaw = "";
    if (isPassive) {
      subjectRaw = roles.PATIENT || roles.THEME || roles.RECIPIENT || "The entity";
    } else {
      subjectRaw = roles.AGENT || roles.EXPERIENCER || roles.THEME || roles.SOURCE || "It";
    }
    const subject = this.capitalize(subjectRaw);
    const isPlural = this.isPluralSubject(subject);

    const resolvePastParticiple = (act) => {
      const idx = act.indexOf(" ");
      if (idx !== -1) {
        const headVerb = act.slice(0, idx).trim();
        const particle = act.slice(idx + 1).trim();
        const lemma = this.getVerbLemma(headVerb);
        const headPart = this._IRREGULAR_PAST_PARTICIPLE[lemma] || this._IRREGULAR_PAST_PARTICIPLE[headVerb] || this.conjugateVerb(lemma, subject, "past");
        return `${headPart} ${particle}`;
      }
      const lemma = this.getVerbLemma(act);
      return this._IRREGULAR_PAST_PARTICIPLE[lemma] || this._IRREGULAR_PAST_PARTICIPLE[act] || this.conjugateVerb(lemma, subject, "past");
    };

    // Optional relative clause modifier whose verb agrees strictly with the matrix head noun
    let renderedSubject = subject;
    const relSpec = frameStruct.relativeClause;
    if (relSpec && relSpec.action) {
      const relMarker = (relSpec.marker || "which").toLowerCase().trim();
      const relTense = relSpec.tense || tense;
      const { cleanVerb: relCleanAct, hasNegPrefix: relNegPref } = this._stripLeadingNegation(relSpec.action.toLowerCase().trim());
      const relNeg = Boolean(relSpec.isNegative || relNegPref);
      const relPassive = !!relSpec.isPassive;
      const relModal = relSpec.modal && this._MODAL_VERBS.has(String(relSpec.modal).toLowerCase().trim())
        ? String(relSpec.modal).toLowerCase().trim()
        : "";
      let relPred = "";
      if (relPassive) {
        const relPart = resolvePastParticiple(relCleanAct);
        if (relModal) {
          const rModAux = relNeg ? (relModal === "can" ? "cannot" : `${relModal} not`) : relModal;
          relPred = relSpec.perfect ? `${rModAux} have been ${relPart}` : `${rModAux} be ${relPart}`;
        } else if (relTense === "future") {
          relPred = `will${relNeg ? " not" : ""} be ${relPart}`;
        } else {
          const relCopula = (relTense === "past")
            ? (isPlural ? "were" : "was")
            : (isPlural ? "are" : "is");
          relPred = `${relCopula}${relNeg ? " not" : ""} ${relPart}`;
        }
      } else if (relModal) {
        const rModAux = relNeg ? (relModal === "can" ? "cannot" : `${relModal} not`) : relModal;
        relPred = relSpec.perfect
          ? `${rModAux} have ${resolvePastParticiple(relCleanAct)}`
          : `${rModAux} ${this.getVerbLemma(relCleanAct)}`;
      } else {
        relPred = this.conjugateVerb(relCleanAct, subject, relTense, relNeg);
      }
      const relObj = relSpec.object ? ` ${relSpec.object}` : "";
      const isNonRestrictive = relSpec.restrictive === false || (relMarker === "which" && relSpec.restrictive !== true);
      renderedSubject = isNonRestrictive
        ? `${subject}, ${relMarker} ${relPred}${relObj},`
        : `${subject} ${relMarker} ${relPred}${relObj}`;
    }

    // Optional participial modifier anchored strictly to the grammatical subject (anti-dangling guard on passives)
    let participialPrefix = "";
    const partSpec = frameStruct.participialModifier;
    if (partSpec && typeof partSpec === "object" && partSpec.action) {
      const allowOnPassive = partSpec.voice === "passive" || !!partSpec.matchesPatient;
      if (!isPassive || allowOnPassive) {
        const { cleanVerb: pActRaw, hasNegPrefix: pNegPref } = this._stripLeadingNegation(partSpec.action.toLowerCase().trim());
        const pNeg = Boolean(partSpec.isNegative || pNegPref);
        const pObj = partSpec.object ? ` ${partSpec.object}` : "";
        const pManner = partSpec.manner ? ` ${partSpec.manner}` : "";
        if (partSpec.voice === "passive") {
          const pastPart = resolvePastParticiple(pActRaw);
          const corePart = pNeg ? `not ${pastPart}` : pastPart;
          participialPrefix = `${this.capitalize(corePart)}${pObj}${pManner}`;
        } else if (partSpec.perfect) {
          const pastPart = resolvePastParticiple(pActRaw);
          const corePerf = pNeg ? `not having ${pastPart}` : `having ${pastPart}`;
          participialPrefix = `${this.capitalize(corePerf)}${pObj}${pManner}`;
        } else {
          const gerundPart = this.conjugateVerb(pActRaw, subject, "participle", pNeg);
          participialPrefix = `${this.capitalize(gerundPart)}${pObj}${pManner}`;
        }
      }
    } else if (typeof partSpec === "string" && partSpec.trim().length > 0 && !isPassive) {
      participialPrefix = this.capitalize(partSpec.trim());
    }

    const attachParticipialPrefix = (clauseStr) => {
      if (!participialPrefix) return clauseStr;
      return `${participialPrefix}, ${this._lowercaseInitialSafe(clauseStr)}`;
    };

    const formatPassiveRolePhrase = (raw) => {
      const clean = String(raw || "").trim();
      if (!clean) return "";
      return clean.replace(/^(The|A|An|This|That|These|Those|Its|Their)\b\s+/, (m) => m.toLowerCase());
    };

    const negTok = isNegative ? " not" : "";

    // Passive voice realization
    if (isPassive) {
      const participle = resolvePastParticiple(action);
      const subjectInquiryPass = this._lowercaseInitialSafe(renderedSubject);

      let sentence = "";
      if (modal) {
        const modDecl = isNegative ? (modal === "can" ? "cannot" : `${modal} not`) : modal;
        if (isPerfect) {
          sentence = isInquiry
            ? `${this.capitalize(modal)} ${subjectInquiryPass}${negTok} have been ${participle}`
            : `${renderedSubject} ${modDecl} have been ${participle}`;
        } else {
          sentence = isInquiry
            ? `${this.capitalize(modal)} ${subjectInquiryPass}${negTok} be ${participle}`
            : `${renderedSubject} ${modDecl} be ${participle}`;
        }
      } else if (isCounterfactual) {
        if (isPerfect) {
          sentence = isInquiry
            ? `Had ${subjectInquiryPass}${negTok} been ${participle}`
            : `${renderedSubject} had${negTok} been ${participle}`;
        } else {
          sentence = isInquiry
            ? `Were ${subjectInquiryPass}${negTok} ${participle}`
            : `${renderedSubject} were${negTok} ${participle}`;
        }
      } else if (tense === "future") {
        sentence = isInquiry
          ? `Will ${subjectInquiryPass}${negTok} be ${participle}`
          : `${renderedSubject} will${negTok} be ${participle}`;
      } else {
        const copula = (tense === "past")
          ? (isPlural ? "were" : "was")
          : (isPlural ? "are" : "is");
        sentence = isInquiry
          ? `${this.capitalize(copula)} ${subjectInquiryPass}${negTok} ${participle}`
          : `${renderedSubject} ${copula}${negTok} ${participle}`;
      }
      if (roles.AGENT) {
        sentence += ` by ${formatPassiveRolePhrase(roles.AGENT)}`;
      }
      if (roles.INSTRUMENT) {
        sentence += ` using ${formatPassiveRolePhrase(roles.INSTRUMENT)}`;
      }
      if (roles.LOCATION) {
        sentence += ` within ${roles.LOCATION}`;
      }
      if (roles.PURPOSE) {
        sentence += ` in order to ${roles.PURPOSE}`;
      }
      sentence = isInquiry ? sentence : attachParticipialPrefix(sentence);
      return (isInquiry ? `${sentence}?` : (sentence.endsWith(".") ? sentence : sentence + "."))
        .replace(/\bnot\s+not\b/gi, "not")
        .replace(/\s+/g, " ")
        .replace(/\s+\./g, ".")
        .replace(/\s+\?/g, "?");
    }

    const lemmaAct = this.getVerbLemma(action);
    let conjugated = "";
    if (modal) {
      const modDecl = isNegative ? (modal === "can" ? "cannot" : `${modal} not`) : modal;
      conjugated = isPerfect
        ? `${modDecl} have ${resolvePastParticiple(action)}`
        : `${modDecl} ${lemmaAct}`;
    } else if (isCounterfactual) {
      if (isPerfect) {
        conjugated = `had${negTok} ${resolvePastParticiple(action)}`;
      } else if (lemmaAct === "be") {
        conjugated = `were${negTok}`;
      } else {
        conjugated = this.conjugateVerb(action, subject, "past", isNegative);
      }
    } else {
      conjugated = this.conjugateVerb(action, subject, tense, isNegative);
    }

    const theme = roles.THEME ? this.formatNounPhrase(roles.THEME) : "";
    const patient = roles.PATIENT ? this.formatNounPhrase(roles.PATIENT) : "";
    const object = patient || theme || (roles.ATTRIBUTE ? roles.ATTRIBUTE : "");
    const recipient = roles.RECIPIENT || "";
    const instrument = roles.INSTRUMENT ? `with ${this.formatNounPhrase(roles.INSTRUMENT)}` : "";
    const location = roles.LOCATION ? `in ${roles.LOCATION}` : "";
    const purpose = roles.PURPOSE ? `in order to ${roles.PURPOSE}` : "";
    const manner = roles.MANNER ? `by ${roles.MANNER}` : "";

    // Structural templates based on present thematic roles
    let coreClause = "";
    const subjectInquiry = this._lowercaseInitialSafe(renderedSubject);

    if (isInquiry) {
      const targetAttrObj = roles.ATTRIBUTE || object;
      if (modal) {
        const modLead = this.capitalize(modal);
        const modVerb = isPerfect ? `have ${resolvePastParticiple(action)}` : lemmaAct;
        coreClause = targetAttrObj
          ? `${modLead} ${subjectInquiry}${negTok} ${modVerb} ${targetAttrObj}`
          : `${modLead} ${subjectInquiry}${negTok} ${modVerb}`;
      } else if (isCounterfactual && isPerfect) {
        const perfVerb = resolvePastParticiple(action);
        coreClause = targetAttrObj
          ? `Had ${subjectInquiry}${negTok} ${perfVerb} ${targetAttrObj}`
          : `Had ${subjectInquiry}${negTok} ${perfVerb}`;
      } else if (isCounterfactual && lemmaAct === "be") {
        coreClause = targetAttrObj
          ? `Were ${subjectInquiry}${negTok} ${targetAttrObj}`
          : `Were ${subjectInquiry}${negTok}`;
      } else if (lemmaAct === "be") {
        if (tense === "future") {
          coreClause = `Will ${subjectInquiry}${negTok} be${targetAttrObj ? ` ${targetAttrObj}` : ""}`;
        } else {
          const copula = tense === "past" ? (isPlural ? "Were" : "Was") : (isPlural ? "Are" : "Is");
          coreClause = roles.ATTRIBUTE
            ? `${copula} ${subjectInquiry}${negTok} ${roles.ATTRIBUTE}`
            : `${copula} ${subjectInquiry}${negTok} ${object}`;
        }
      } else if (tense === "future") {
        coreClause = object
          ? `Will ${subjectInquiry}${negTok} ${lemmaAct} ${object}`
          : `Will ${subjectInquiry}${negTok} ${lemmaAct}`;
      } else {
        const aux = (tense === "past" || isCounterfactual) ? "Did" : (isPlural ? "Do" : "Does");
        coreClause = object
          ? `${aux} ${subjectInquiry}${negTok} ${lemmaAct} ${object}`
          : `${aux} ${subjectInquiry}${negTok} ${lemmaAct}`;
      }
    } else {
      if (roles.AGENT && roles.THEME && roles.RECIPIENT) {
        // Ditransitive Frame (e.g. give, transmit, allocate)
        coreClause = `${renderedSubject} ${conjugated} ${recipient} ${theme}`;
      } else if (roles.EXPERIENCER && (roles.THEME || roles.PATIENT)) {
        // Experiencer Frame (e.g. perceive, experience, deduce)
        coreClause = `${renderedSubject} ${conjugated} ${object}`;
      } else if (roles.AGENT && roles.LOCATION && !object) {
        // Motion Frame (e.g. navigate, migrate, transition)
        coreClause = `${renderedSubject} ${conjugated} to ${roles.LOCATION}`;
      } else if (roles.THEME && roles.ATTRIBUTE) {
        // Copula Frame (e.g. is, remains, exhibits, would be, were)
        if (!modal && !isCounterfactual && lemmaAct === "be") {
          if (tense === "future") {
            coreClause = `${renderedSubject} will${negTok} be ${roles.ATTRIBUTE}`;
          } else {
            const copula = tense === "past" ? (isPlural ? "were" : "was") : (isPlural ? "are" : "is");
            coreClause = isNegative ? `${renderedSubject} ${copula} not ${roles.ATTRIBUTE}` : `${renderedSubject} ${copula} ${roles.ATTRIBUTE}`;
          }
        } else {
          coreClause = `${renderedSubject} ${conjugated} ${roles.ATTRIBUTE}`;
        }
      } else if (renderedSubject && object) {
        // Transitive Frame
        coreClause = `${renderedSubject} ${conjugated} ${object}`;
      } else {
        // Intransitive Frame
        coreClause = `${renderedSubject} ${conjugated}`;
      }
    }

    // Append adjuncts (manner, instrument, location, purpose)
    const adjuncts = [manner, instrument, location, purpose].filter(Boolean);
    const endPunct = isInquiry ? "?" : ".";
    const prefixedCore = isInquiry ? coreClause : attachParticipialPrefix(coreClause);
    let finalSentence = adjuncts.length > 0 ? `${prefixedCore} ${adjuncts.join(" ")}${endPunct}` : `${prefixedCore}${endPunct}`;

    // Clean redundant spaces, duplicate negation, and punctuation
    return finalSentence
      .replace(/\bnot\s+not\b/gi, "not")
      .replace(/\s+/g, " ")
      .replace(/\s+\./g, ".")
      .replace(/\s+\?/g, "?");
  }

  static _lowercaseInitialSafe(text) {
    if (!text || typeof text !== "string") return "";
    const trimmed = text.trim();
    if (trimmed.length === 0) return "";
    // Preserve acronyms ("SDR", "GMM", "JVP", "SMF"), camel-case ("TrigFlow", "LogVar"), and pronoun "I"
    const firstWord = trimmed.split(/\s+/)[0].replace(/[^A-Za-z0-9]/g, "");
    if (firstWord === "I" || /^[A-Z]{2,}$/.test(firstWord) || /[a-z][A-Z]/.test(firstWord)) {
      return trimmed;
    }
    return trimmed.charAt(0).toLowerCase() + trimmed.slice(1);
  }

  /**
   * Realizes a multi-clause compositional construction grammar structure.
   * Connects a primary matrix clause with subordinate clauses via rhetorical discourse relations
   * (causal, conditional, counterfactual, temporal, concessive), handling cross-clause anaphora,
   * passive subjects, modal inquiries, and morphological agreement.
   * @param {Object} matrixFrame The main clause semantic frame
   * @param {Object|Array<Object>} subFrames Subordinate clause frame(s)
   * @param {string} relation Discourse relation ("causal", "conditional", "counterfactual", "temporal", "concessive")
   * @returns {string} Fully realized articulate multi-clause sentence
   */
  static realizeCompositionalFrame(matrixFrame, subFrames = [], relation = "causal") {
    if (!matrixFrame) return "";
    const subs = Array.isArray(subFrames) ? subFrames : [subFrames];
    if (subs.length === 0 || !subs[0]) {
      return this.realizeSemanticFrame(matrixFrame);
    }

    const sub = subs[0];
    const resolveGrammaticalSubject = (f, fallback = "It") => {
      if (!f) return fallback;
      const r = f.roles || {};
      if (f.isPassive) {
        return f.patient || r.PATIENT || f.theme || r.THEME || f.recipient || r.RECIPIENT || f.subject || f.agent || fallback;
      }
      return f.agent || r.AGENT || f.subject || r.EXPERIENCER || f.theme || r.THEME || f.patient || fallback;
    };
    const withAnaphoricSubject = (f, pronoun, tenseVal) => {
      const next = { ...f, tense: tenseVal };
      if (f.isPassive) {
        if (f.roles) {
          next.roles = { ...f.roles };
          if (next.roles.PATIENT) next.roles.PATIENT = pronoun;
          else if (next.roles.THEME) next.roles.THEME = pronoun;
          else next.roles.PATIENT = pronoun;
        }
        if (f.patient || !f.theme) next.patient = pronoun;
        else next.theme = pronoun;
      } else {
        if (f.roles) {
          next.roles = { ...f.roles, AGENT: pronoun };
        }
        next.agent = pronoun;
        next.subject = pronoun;
      }
      return next;
    };

    const matrixSubjRaw = resolveGrammaticalSubject(matrixFrame, "It");
    const subSubjRaw = resolveGrammaticalSubject(sub, "it");

    const isSameSubject = String(matrixSubjRaw).trim().toLowerCase() === String(subSubjRaw).trim().toLowerCase();
    const anaphoricPronoun = this.isPluralSubject(matrixSubjRaw) ? "they" : "it";
    const relLower = (relation || "causal").toLowerCase().trim();
    const isCounterfactualRel = relLower === "counterfactual" || relLower === "irrealis";
    const explicitLead = typeof matrixFrame.leadSub === "boolean"
      ? matrixFrame.leadSub
      : (typeof sub.leadSub === "boolean" ? sub.leadSub : null);
    const subLeadsSentence = explicitLead !== null
      ? explicitLead
      : (relLower === "causal" || relLower === "temporal" || relLower === "concessive" || isCounterfactualRel);

    const allowMixedTense = !!(matrixFrame.allowMixedTense || sub.allowMixedTense || matrixFrame.modal || isCounterfactualRel);
    const sharedTense = matrixFrame.tense || sub.tense || "present";
    const matrixTense = matrixFrame.tense || (allowMixedTense ? "present" : sharedTense);
    const subTense = sub.tense || (allowMixedTense ? "present" : sharedTense);

    const effectiveMatrixFrame = isSameSubject && subLeadsSentence
      ? withAnaphoricSubject(matrixFrame, anaphoricPronoun, matrixTense)
      : { ...matrixFrame, tense: matrixTense };
    const adjustedSubFrame = isSameSubject && !subLeadsSentence
      ? withAnaphoricSubject(sub, anaphoricPronoun, subTense)
      : { ...sub, tense: subTense };

    const isMatrixInquiry = effectiveMatrixFrame.modality === "inquiry";
    const endPunct = isMatrixInquiry ? "?" : ".";

    let matrixText = this.realizeSemanticFrame(effectiveMatrixFrame);
    if (matrixText && /[.?]$/.test(matrixText)) matrixText = matrixText.slice(0, -1);

    let subText = this.realizeSemanticFrame(adjustedSubFrame);
    if (subText && /[.?]$/.test(subText)) subText = subText.slice(0, -1);

    const subTextLower = this._lowercaseInitialSafe(subText);
    const matrixTextLower = this._lowercaseInitialSafe(matrixText);

    let composite = "";
    switch (relLower) {
      case "causal":
        composite = `Because ${subTextLower}, ${matrixTextLower}${endPunct}`;
        break;
      case "counterfactual":
      case "irrealis":
        composite = `If ${subTextLower}, ${matrixTextLower}${endPunct}`;
        break;
      case "conditional":
        composite = subLeadsSentence
          ? `If ${subTextLower}, ${matrixTextLower}${endPunct}`
          : `${matrixText} if ${subTextLower}${endPunct}`;
        break;
      case "temporal":
        composite = `While ${subTextLower}, ${matrixTextLower}${endPunct}`;
        break;
      case "concessive":
        composite = `Although ${subTextLower}, ${matrixTextLower}${endPunct}`;
        break;
      default:
        composite = `${matrixText}, and consequently ${subTextLower}${endPunct}`;
        break;
    }

    return this.capitalize(composite.replace(/\s+/g, " ").replace(/\s+([.?])/g, "$1"));
  }

  /**
   * Realizes a graph traversal path (nodes + relations) into a cohesive natural language paragraph or sentence.
   * Grounded in Rhetorical Structure Theory (RST) for varied clause connectors.
   * @param {Array<string>} nodeLabels List of concept labels along the path
   * @param {Array<string>} relations Connecting relation types between nodes
   * @returns {string} Articulate natural language sentence
   */
  static realizeGraphTraversal(nodeLabels, relations = []) {
    if (!nodeLabels || nodeLabels.length === 0) return "";
    if (nodeLabels.length === 1) {
      return this.synthesizeFromGrammaticalCloud(nodeLabels[0]);
    }

    const subject = this.capitalize(nodeLabels[0]);
    let clauses = [];

    // Categorize and group relations with their targets
    for (let i = 0; i < relations.length && i + 1 < nodeLabels.length; i++) {
      const rel = (relations[i] || "assoc").toLowerCase();
      const target = nodeLabels[i + 1];

      if (!target || target === nodeLabels[0]) continue;
      const targetNP = this.formatNounPhrase(target);

      if (rel === "is_singular" || rel === "is_all" || rel === "is_a" || rel === "instance_of") {
        clauses.push({ type: "taxonomic", prefix: "is", target: targetNP, text: `is ${targetNP}` });
      } else if (rel === "causes" || rel === "triggers" || rel === "produces") {
        clauses.push({ type: "causal", prefix: "directly causes", target, text: `directly causes ${target}` });
      } else if (rel === "caused_by" || rel === "results_from") {
        clauses.push({ type: "causal_passive", prefix: "is brought about by", target, text: `is brought about by ${target}` });
      } else if (rel === "enables") {
        clauses.push({ type: "enabling", prefix: "enables the operation of", target, text: `enables the operation of ${target}` });
      } else if (rel === "inhibits" || rel === "prevents") {
        clauses.push({ type: "inhibitory", prefix: "inhibits the manifestation of", target, text: `inhibits the manifestation of ${target}` });
      } else if (rel === "part_of" || rel === "component_of") {
        clauses.push({ type: "meronymic", prefix: "functions as an integral component of", target, text: `functions as an integral component of ${target}` });
      } else if (rel === "has_part" || rel === "contains" || rel === "comprises") {
        clauses.push({ type: "holonymic", prefix: "encompasses", target, text: `encompasses ${target}` });
      } else if (rel === "similar_to" || rel === "assoc" || rel === "correlates_with") {
        clauses.push({ type: "associative", prefix: "shares key semantic attributes with", target, text: `shares key semantic attributes with ${target}` });
      } else if (rel === "opposite_of" || rel === "contradicts") {
        clauses.push({ type: "antonymic", prefix: "stands in direct contrast to", target, text: `stands in direct contrast to ${target}` });
      } else if (rel === "requires" || rel === "depends_on") {
        clauses.push({ type: "dependency", prefix: "strictly requires", target, text: `strictly requires ${target}` });
      } else if (rel === "implies") {
        clauses.push({ type: "logical", prefix: "logically implies", target, text: `logically implies ${target}` });
      } else if (rel === "semantic_prototype") {
        clauses.push({ type: "prototype", prefix: "serves as a semantic prototype for", target: targetNP, text: `serves as a semantic prototype for ${targetNP}` });
      } else if (rel === "synonymous_octet" || rel === "synonym") {
        clauses.push({ type: "synonym", prefix: "shares a synonymous octet cluster with", target: targetNP, text: `shares a synonymous octet cluster with ${targetNP}` });
      } else if (rel === "octet_cluster" || rel === "sub_octet") {
        clauses.push({ type: "cluster", prefix: "is hierarchically structured within the octet cluster of", target: targetNP, text: `is hierarchically structured within the octet cluster of ${targetNP}` });
      } else if (rel === "canopy_root") {
        clauses.push({ type: "root", prefix: "anchors the semantic canopy root for", target: targetNP, text: `anchors the semantic canopy root for ${targetNP}` });
      } else if (rel === "meta_domain") {
        clauses.push({ type: "domain", prefix: "belongs to the overarching meta-domain of", target: targetNP, text: `belongs to the overarching meta-domain of ${targetNP}` });
      } else if (rel === "taxonomic_hypernym" || rel === "hypernym") {
        clauses.push({ type: "hypernym", prefix: "is categorized under the broader genus of", target: targetNP, text: `is categorized under the broader genus of ${targetNP}` });
      } else if (rel === "hyponym") {
        clauses.push({ type: "hyponym", prefix: "subsumes the specialized manifestation of", target: targetNP, text: `subsumes the specialized manifestation of ${targetNP}` });
      } else if (rel === "attribute" || rel === "has_property") {
        clauses.push({ type: "attribute", prefix: "exhibits the characteristic attribute of", target, text: `exhibits the characteristic attribute of ${target}` });
      } else if (rel === "exemplar") {
        clauses.push({ type: "exemplar", prefix: "serves as an exemplary instance of", target: targetNP, text: `serves as an exemplary instance of ${targetNP}` });
      } else if (rel === "contextual_associate") {
        clauses.push({ type: "contextual", prefix: "frequently co-occurs in contextual proximity to", target: targetNP, text: `frequently co-occurs in contextual proximity to ${targetNP}` });
      } else if (rel === "antonym") {
        clauses.push({ type: "antonymic", prefix: "stands in antonymous opposition to", target: targetNP, text: `stands in antonymous opposition to ${targetNP}` });
      } else if (rel.startsWith("is_")) {
        const modal = rel.replace("is_", "");
        if (modal === "some" || modal === "sometimes") {
          clauses.push({ type: "modal", prefix: "is occasionally associated with", target, text: `is occasionally associated with ${target}` });
        } else {
          clauses.push({ type: "attribute", prefix: `exhibits the property of being ${modal}`, target, text: `exhibits the property of being ${modal} ${target}` });
        }
      } else {
        const formattedRel = rel.replace(/_/g, " ");
        if (/^(?:is|has|causes|enables|inhibits|functions|shares|belongs|stands|requires|implies)/i.test(formattedRel)) {
          clauses.push({ type: "general", prefix: formattedRel, target: targetNP, text: `${formattedRel} ${targetNP}` });
        } else {
          clauses.push({ type: "general", prefix: `maintains a ${formattedRel} relationship with`, target: targetNP, text: `maintains a ${formattedRel} relationship with ${targetNP}` });
        }
      }
    }

    // Parataxis Compaction: aggregate coordinate predicates sharing the same template prefix
    if (clauses.length > 1) {
      const aggregated = [];
      const seenPrefixes = new Map();

      for (const c of clauses) {
        const pfx = c.prefix || c.text;
        if (c.prefix && seenPrefixes.has(pfx)) {
          const item = seenPrefixes.get(pfx);
          item.targets.push(c.target);
        } else {
          const item = {
            type: c.type,
            prefix: c.prefix,
            targets: c.target ? [c.target] : [],
            text: c.text
          };
          if (c.prefix) seenPrefixes.set(pfx, item);
          aggregated.push(item);
        }
      }

      // Reconstruct compacted text with Oxford comma
      for (const item of aggregated) {
        if (item.targets && item.targets.length > 1) {
          const uniqueTargets = item.targets.filter((t, idx, arr) => arr.indexOf(t) === idx);
          let coordinated;
          if (uniqueTargets.length === 1) coordinated = uniqueTargets[0];
          else if (uniqueTargets.length === 2) coordinated = `${uniqueTargets[0]} and ${uniqueTargets[1]}`;
          else {
            const last = uniqueTargets[uniqueTargets.length - 1];
            coordinated = `${uniqueTargets.slice(0, -1).join(", ")}, and ${last}`;
          }
          item.text = `${item.prefix} ${coordinated}`;
        }
      }
      clauses = aggregated;
    }

    if (clauses.length === 0) {
      const rest = nodeLabels.slice(1).map(n => this.formatNounPhrase(n)).join(" and ");
      return `${subject} connects to ${rest}.`;
    }

    // Synthesize clauses using discourse markers and clause boundaries
    let sentenceParts = [];
    const firstClause = clauses[0];
    sentenceParts.push(`${subject} ${firstClause.text}`);

    if (clauses.length > 1) {
      const secondClause = clauses[1];
      let discourseMarker = "and";

      if (secondClause.type === "causal") discourseMarker = ", thereby directly causing";
      else if (secondClause.type === "causal_passive") discourseMarker = ", being inherently brought about by";
      else if (secondClause.type === "enabling") discourseMarker = ", which in turn enables";
      else if (secondClause.type === "inhibitory") discourseMarker = ", while actively suppressing";
      else if (secondClause.type === "antonymic") discourseMarker = ", whereas it stands in opposition to";
      else if (secondClause.type === "meronymic") discourseMarker = ", while functioning within";
      else if (secondClause.type === "dependency") discourseMarker = ", contingent upon requiring";
      else discourseMarker = ", and furthermore";

      // If secondClause already starts with a verb, ensure smooth subject continuity
      const verbClause = secondClause.text.trim();
      sentenceParts.push(`${discourseMarker} ${verbClause}`);
    }

    if (clauses.length > 2) {
      const remainingTargets = clauses.slice(2).map(c => c.text);
      sentenceParts.push(`; additionally, it ${remainingTargets.join(" and ")}`);
    }

    let finalSentence = sentenceParts.join("");
    if (!finalSentence.endsWith(".")) finalSentence += ".";

    return finalSentence.replace(/\s+/g, " ");
  }

  /**
   * Resolves a concept word or node, converting hypothetical placeholder hashes into their natural language equivalents.
   * @param {string|Object} conceptOrNode
   * @returns {string} Natural language word
   */
  static resolveConceptWord(conceptOrNode) {
    if (!conceptOrNode) return "concept";
    if (typeof vocabularyManager !== "undefined" && vocabularyManager.resolve) {
      if (typeof conceptOrNode === "object") {
        if (conceptOrNode.wordEquivalent) return conceptOrNode.wordEquivalent;
        if (conceptOrNode.lbl && !vocabularyManager.isPlaceholder(conceptOrNode.lbl)) {
          return conceptOrNode.lbl;
        }
        return vocabularyManager.resolve(conceptOrNode.lbl || conceptOrNode.id);
      }
      return vocabularyManager.resolve(conceptOrNode);
    }
    if (typeof conceptOrNode === "object") {
      if (conceptOrNode.wordEquivalent) return conceptOrNode.wordEquivalent;
      if (conceptOrNode.lbl && !semanticSpace.isPlaceholderHash(conceptOrNode.lbl)) {
        return conceptOrNode.lbl;
      }
      return semanticSpace.resolvePlaceholder(conceptOrNode.lbl || conceptOrNode.id);
    }
    const str = String(conceptOrNode).trim();
    if (semanticSpace.isPlaceholderHash(str)) {
      return semanticSpace.resolvePlaceholder(str);
    }
    return str;
  }

  /**
   * Realizes an unordered sequence of generated token labels into a structured natural sentence.
   * @param {Array<string>} words Generated word tokens
   * @param {string} focalConcept Main theme concept
   * @returns {string} Syntactically formatted sentence
   */

  static realizeTokenStream(words, focalConcept = null) {
    if (!words || words.length === 0) {
      return focalConcept ? `I am considering ${focalConcept}.` : "I am processing that.";
    }

    const rawFocal = focalConcept ? this.resolveConceptWord(focalConcept) : null;
    const groundedFocal = rawFocal && this._STANDALONE_PREDICATE_ADJECTIVE_SET.has(rawFocal.toLowerCase())
      ? this._groundAdjectivalConcept(rawFocal, true)
      : rawFocal;
    const cleanFocal = (groundedFocal && this._isValidNominalConcept(groundedFocal)) ? groundedFocal : null;

    // Map through resolveConceptWord first, so placeholders are resolved to their natural word equivalents
    const resolvedWords = words.map(w => {
      const rw = this.resolveConceptWord(w);
      if (typeof rw === "string" && this._STANDALONE_PREDICATE_ADJECTIVE_SET.has(rw.toLowerCase())) {
        return this._groundAdjectivalConcept(rw, true);
      }
      return rw;
    }).filter(w => typeof w === "string" && w.length > 1 && Sys.isNaturalLanguageToken(w) && this._isValidNominalConcept(w));

    if (resolvedWords.length === 0) {
      return cleanFocal ? `I am focusing my attention on ${cleanFocal}.` : "I am thinking about that.";
    }

    // Deduplicate words while preserving order
    const uniqueWords = Array.from(new Set(resolvedWords));

    if (uniqueWords.length === 1) {
      const word = uniqueWords[0];
      const np = this.formatNounPhrase(word);
      return `This is primarily about ${np}.`;
    }

    const lead = cleanFocal ? this.capitalize(cleanFocal) : this.capitalize(uniqueWords[0]);
    const remaining = cleanFocal 
      ? uniqueWords.filter(w => w.toLowerCase() !== cleanFocal.toLowerCase())
      : uniqueWords.slice(1);

    if (remaining.length === 0) {
      return `${lead} is a central concept here.`;
    }

    if (remaining.length === 1) {
      return `${lead} is closely related to ${remaining[0]}.`;
    }

    // Better Computer Science Method: POS-based Constituency Generation
    // Dynamically categorize tokens to construct grammatically complete propositions.
    const nouns = [];
    const verbs = [];
    const adjs = [];
    const advs = [];
    const preps = [];

    for (const w of remaining) {
      let pos = "NOUN";
      if (typeof BitIntel !== 'undefined' && BitIntel.grammar) {
        pos = BitIntel.grammar.getPOS(w);
      }
      if (pos === "VERB" || pos === "RELATION") verbs.push(w);
      else if (pos === "ADJECTIVE") adjs.push(w);
      else if (pos === "ADVERB") advs.push(w);
      else if (pos === "PREPOSITION" || this._PREPOSITION_CONNECTOR_SET.has(w.toLowerCase())) preps.push(w);
      else if (this._isValidNominalConcept(w)) nouns.push(w);
    }

    const formatList = (arr) => {
      if (!arr || arr.length === 0) return "";
      if (arr.length === 1) return arr[0];
      if (arr.length === 2) return `${arr[0]} and ${arr[1]}`;
      return `${arr.slice(0, -1).join(", ")} and ${arr[arr.length - 1]}`;
    };

    const isPlural = this.isPluralSubject(lead);
    let sentence = "";
    
    if (verbs.length > 0 && nouns.length > 0) {
      // SVO pattern: Subject + (Adverb) + Verb(s) + Object(s)
      const conjugatedVerb = this.conjugateVerb(verbs[0], lead, "present", false);
      const advPrefix = advs.length > 0 ? `${advs[0]} ` : (adjs.length > 0 ? "inherently " : "functionally ");
      const nounPhrase = formatList(nouns.slice(0, 3));
      
      if (adjs.length > 0) {
        sentence = `${lead} ${advPrefix}${conjugatedVerb} ${nounPhrase}, exhibiting ${formatList(adjs.slice(0, 2))} properties.`;
      } else {
        sentence = `${lead} ${advPrefix}${conjugatedVerb} ${nounPhrase}.`;
      }
    } else if (verbs.length > 0) {
      const conjugatedVerb = this.conjugateVerb(verbs[0], lead, "present", false);
      const adv = advs.length > 0 ? advs[0] : "actively";
      sentence = `${lead} ${adv} ${conjugatedVerb} within this conceptual context.`;
    } else if (adjs.length > 0 && nouns.length > 0) {
      // Copula pattern: Subject + is/are + Adjective + and relates to + Nouns
      const isVerb = this.conjugateVerb("be", lead, "present", false);
      const relateVerb = isPlural ? "relate to" : "relates to";
      sentence = `${lead} ${isVerb} fundamentally ${formatList(adjs.slice(0, 2))}, and ${relateVerb} ${formatList(nouns.slice(0, 3))}.`;
    } else if (adjs.length > 0) {
      const isVerb = this.conjugateVerb("be", lead, "present", false);
      sentence = `${lead} ${isVerb} inherently ${formatList(adjs.slice(0, 2))}.`;
    } else {
      // Just nouns fallback - check graph relations first
      let foundRelation = null;
      if (typeof BitIntel !== 'undefined' && BitIntel.agent && BitIntel.agent.graph) {
        const leadNode = BitIntel.agent.graph.nodes.get(Sys.hash(lead.toLowerCase()));
        if (leadNode && leadNode.oIds && nouns.length > 0) {
          const targetId = Sys.hash(nouns[0].toLowerCase());
          const edgeIdx = leadNode.oIds.indexOf(targetId);
          if (edgeIdx !== -1 && leadNode.oRels && leadNode.oRels[edgeIdx]) {
            const rel = leadNode.oRels[edgeIdx].replace(/_/g, " ");
            foundRelation = `${lead} ${rel} ${formatList(nouns.slice(0, 3))}.`;
          }
        }
      }
      if (foundRelation) {
        sentence = foundRelation;
      } else {
        const singularVerbs = ["interacts semantically with", "generates conceptual links to", "depends heavily on", "is characterized by its relationship to", "functions alongside"];
        const pluralVerbs = ["interact semantically with", "generate conceptual links to", "depend heavily on", "are characterized by their relationship to", "function alongside"];
        const verbList = isPlural ? pluralVerbs : singularVerbs;
        const v = verbList[Math.abs(lead.length + remaining.length) % verbList.length];
        sentence = `${lead} ${v} ${formatList(nouns.slice(0, 3))}.`;
      }
    }

    return sentence;
  }

  static _getGroundedExplanation(concept) {
    if (!concept || typeof concept !== "string") return null;
    const clean = concept.toLowerCase().trim();

    const groundedMap = {
      "quantum entanglement": "Quantum entanglement is a phenomenon in quantum physics where particles become interconnected such that the quantum state of one instantly dictates the state of another regardless of spatial separation.",
      "general relativity": "General relativity is Einstein's theory of gravitation, describing gravity as the curvature of four-dimensional spacetime caused by mass and energy.",
      "special relativity": "Special relativity is Einstein's physical theory establishing that the laws of physics are invariant for all non-accelerating observers and that the speed of light in a vacuum is constant regardless of motion.",
      "recursion": "Recursion in computer science and mathematics is a method of solving problems where a function invokes itself as a subroutine to decompose complex tasks into simpler self-similar instances until reaching a base case.",
      "thermodynamics": "Thermodynamics is the branch of physics dealing with heat, work, temperature, and energy, governed by fundamental principles such as energy conservation and entropy increase.",
      "bayes theorem": "Bayes' theorem is a fundamental formula in probability theory that calculates the conditional probability of an event based on prior knowledge of related conditions.",
      "bayesian inference": "Bayesian inference is a method of statistical inference in which Bayes' theorem is used to update the probability for a hypothesis as more evidence or information becomes available.",
      "backpropagation": "Backpropagation is the foundational gradient-descent optimization algorithm used to train artificial neural networks by computing the gradient of the loss function with respect to each weight via the chain rule.",
      "godel incompleteness theorem": "Gödel's incompleteness theorems are two mathematical logic theorems proving that no consistent axiomatic system can prove all truths about arithmetic, establishing fundamental limits to formal mathematics.",
      "fermi paradox": "The Fermi paradox is the apparent contradiction between the high mathematical probability of extraterrestrial civilizations and the lack of empirical contact or evidence.",
      "turing machine": "A Turing machine is a mathematical model of computation defining an abstract machine that manipulates symbols on a strip of tape according to a table of rules, serving as the foundational model for computer science.",
      "entropy": "Entropy in thermodynamics and information theory measures the degree of disorder, randomness, or information uncertainty within a physical or computational system.",
      "superposition": "Quantum superposition is a fundamental principle of quantum mechanics stating that a physical system exists in a linear combination of multiple physical states until measured.",
      "machine learning": "Machine learning is a branch of artificial intelligence focused on building algorithms that learn patterns from data and generalize to make predictions without explicit step-by-step programming.",
      "artificial intelligence": "Artificial intelligence is the field of computer science dedicated to building computational systems capable of performing tasks that typically require human cognition, such as reasoning, learning, and natural language synthesis.",
      "construction grammar": "Construction grammar is a cognitive linguistics framework positing that language consists of learned pairings of form and meaning called constructions, rather than separate syntax rules and lexicon.",
      "hyperdimensional computing": "Hyperdimensional computing is a computing paradigm based on high-dimensional random binary vectors (SDRs) where symbolic representations are manipulated via vector operations such as binding, superposition, and resonance.",
      "poincare distance": "Poincaré distance is a hyperbolic metric measuring non-Euclidean distance in Poincaré disk space, ideally suited for representing hierarchical taxonomy and tree-structured semantic networks.",
      "hebbian learning": "Hebbian learning is a neuroscientific learning rule stating that neurons that fire together wire together, strengthening synaptic weights based on correlated activation.",
      "free energy principle": "The free energy principle is a variational cognitive framework stating that biological self-organizing systems minimize variational free energy to maintain homeostatic stability and bound surprise."
    };

    if (groundedMap[clean]) return groundedMap[clean];

    for (const [key, text] of Object.entries(groundedMap)) {
      if (clean.includes(key) || key.includes(clean)) {
        return text;
      }
    }

    return null;
  }

  /**
   * Synthesizes deep, multi-sentence grammatical reasoning relating two concepts.
   * Constructed with Subject, Predicate, Direct/Indirect Objects, Prepositional phrases, and Causal subordinate clauses.
   * @param {string} conceptA 
   * @param {string} conceptB 
   * @param {Object|null} [nodeA] 
   * @param {Object|null} [nodeB] 
   * @param {Object} [context] 
   * @returns {string} Articulate, grammatically complete reasoning narrative
   */
  static synthesizeRelationalReasoning(conceptA, conceptB, nodeA = null, nodeB = null, context = {}) {
    const stripInterrogative = (raw, fallback) => {
      let s = this.sanitizeConceptLabel(raw || "");
      s = s.replace(/^(?:what|who|why|how|where|when|which)\s+(?:is|are|was|were|does|do|did|can)\s+/i, "")
           .replace(/^(?:explain|define|describe|tell me about)\s+/i, "")
           .replace(/^(?:is|are|was|were)\s+/i, "")
           .trim();
      return s || fallback;
    };
    const rawA = stripInterrogative(conceptA, "Concept A");
    const rawB = stripInterrogative(conceptB, "Concept B");
    const capA = this.capitalize(rawA);
    const capB = this.capitalize(rawB);
    const cleanA = rawA.toLowerCase();
    const cleanB = rawB.toLowerCase();

    const grounded = this._getGroundedExplanation(`${cleanA} ${cleanB}`) ||
                     this._getGroundedExplanation(`${cleanB} ${cleanA}`) ||
                     this._getGroundedExplanation(cleanA) ||
                     this._getGroundedExplanation(cleanB);
    if (grounded) {
      return grounded;
    }

    let sim = 0.5;
    if (nodeA?.sdr && nodeB?.sdr) {
      sim = nodeA.sdr.hybridSimilarity(nodeB.sdr);
    } else if (context.similarity !== undefined) {
      sim = context.similarity;
    }

    let h = 0;
    const key = `${cleanA}|${cleanB}`;
    for (let i = 0; i < key.length; i++) h = ((h * 31) + key.charCodeAt(i)) | 0;
    const variant = Math.abs(h) % 3;

    const sentences = [];

    // Clause 1: Primary relationship and contextual alignment
    if (sim > 0.65) {
      const openings = [
        `In my logical analysis, ${capA} and ${capB} exhibit strong conceptual alignment, interacting directly within a shared domain of principles.`,
        `Evaluating ${capA} together with ${capB} highlights tight structural coupling across a unified regime of state transitions.`,
        `${capA} and ${capB} operate as tightly coupled invariants that co-evolve within the same analytical manifold.`
      ];
      sentences.push(openings[variant]);
    } else if (sim > 0.35) {
      const openings = [
        `When examining ${capA} in relation to ${capB}, both concepts share structural intersections while governing distinct facets of system behavior.`,
        `Cross-referencing ${capA} against ${capB} reveals complementary constraints bridging local state dynamics and global convergence.`,
        `Although ${capA} and ${capB} address separate operational roles, their trajectories intersect through shared boundary constraints.`
      ];
      sentences.push(openings[variant]);
    } else {
      sentences.push(`When reasoning about ${capA} and ${capB}, I observe that they operate across distinct conceptual axes, providing complementary perspectives on the underlying system.`);
    }

    // Clause 2: Thematic role interaction and causal/structural links
    const isCleanRel = (n) => {
      const low = String(n || "").toLowerCase();
      return low !== cleanA && low !== cleanB && this._isValidNominalConcept(n);
    };
    const relsA = nodeA?.oNames?.filter(isCleanRel).slice(0, 3) || [];
    const relsB = nodeB?.oNames?.filter(isCleanRel).slice(0, 3) || [];

    if (relsA.length > 0 && relsB.length > 0) {
      const shared = relsA.filter(r => relsB.map(b => b.toLowerCase()).includes(r.toLowerCase()));
      if (shared.length > 0) {
        sentences.push(`Both concepts mutually interact through shared intermediate principles including ${shared.join(", ")}, which bind their causal dynamics together.`);
      } else {
        sentences.push(`Specifically, ${capA} predominantly influences ${relsA.join(" and ")}, whereas ${capB} regulates ${relsB.join(" and ")}, establishing a balanced functional interplay.`);
      }
    } else {
      const middles = [
        `As ${cleanA} constrains variation across active trajectories, it directly regulates how ${cleanB} settles toward asymptotic consistency.`,
        `Shifts in ${cleanA} propagate directly into the governing conditions under which ${cleanB} achieves reliable state inference.`,
        `Whenever ${cleanA} restructures state-space weighting, ${cleanB} responds proportionally through coupled feedback channels.`
      ];
      sentences.push(middles[variant]);
    }

    // Clause 3: Cohesive synthesis and conclusion (with lexical anti-echo substitution)
    const hasMech = /\bmechanisms?\b/i.test(cleanA) || /\bmechanisms?\b/i.test(cleanB);
    const hasConv = /\bconvergence\b/i.test(cleanA) || /\bconvergence\b/i.test(cleanB);
    const hasStab = /\bstability\b/i.test(cleanA) || /\bstability\b/i.test(cleanB);
    const mechPhrase = hasMech ? "governing dynamic" : "governing mechanism";
    const convPhrase = hasConv ? "asymptotic bounds" : "convergence guarantees";
    const stabPhrase = hasStab ? "structural coherence" : "formal stability";
    const closings = [
      `Evaluating ${cleanA} alongside ${cleanB} therefore clarifies how estimator efficiency and ${stabPhrase} reinforce one another.`,
      `Taken together, ${cleanA} and ${cleanB} coordinate variance suppression with principled inference across sustained cycles.`,
      `Analyzing ${cleanA} in tandem with ${cleanB} establishes both the ${mechPhrase} and its ${convPhrase}.`
    ];
    sentences.push(closings[variant]);

    return sentences.join(" ");
  }

  /**
   * Synthesizes deep, multi-sentence conceptual reasoning for a single focus topic.
   * @param {string} concept 
   * @param {Object|null} [node] 
   * @param {Object} [context] 
   * @returns {string} Articulate natural language reasoning narrative
   */
  static synthesizeDeepReasoning(concept, node = null, context = {}) {
    if (!concept) return "Reasoning requires a well-defined conceptual focus.";
    const cleanConcept = concept.replace(/^(a|an|the|the concept of)\s+/i, "").trim().toLowerCase();
    const subjPhrase = this.nominalizeConcept(cleanConcept);
    const capConcept = this.capitalize(subjPhrase);

    const grounded = this._getGroundedExplanation(cleanConcept);
    if (grounded) return grounded;

    const graph = context.agent?.graph || context.graph || ((typeof BitIntel !== 'undefined' && BitIntel.agent?.graph) 
      ? BitIntel.agent.graph 
      : null);
    const gNode = node || (graph ? graph.nodes.get(graph.findId(cleanConcept)) : null);

    const isSubjPlural = this.isPluralSubject(subjPhrase);
    const mapRelationToPredicate = (rawRel) => {
      const key = String(rawRel || "").trim().toLowerCase();
      const relMap = {
        assoc: isSubjPlural ? "associate closely with" : "associates closely with",
        related: isSubjPlural ? "relate closely to" : "relates closely to",
        relates_to: isSubjPlural ? "relate closely to" : "relates closely to",
        associated_with: isSubjPlural ? "associate closely with" : "associates closely with",
        is_a: isSubjPlural ? "represent forms of" : "represents a form of",
        instance_of: isSubjPlural ? "instantiate" : "instantiates",
        part_of: isSubjPlural ? "function within" : "functions within",
        member_of: isSubjPlural ? "belong to" : "belongs to",
        has_part: isSubjPlural ? "encompass" : "encompasses",
        contains: isSubjPlural ? "encompass" : "encompasses",
        includes: isSubjPlural ? "encompass" : "encompasses",
        causes: isSubjPlural ? "drive" : "drives",
        leads_to: isSubjPlural ? "lead to" : "leads to",
        drives: isSubjPlural ? "drive" : "drives",
        caused_by: isSubjPlural ? "depend upon" : "depends upon",
        depends_on: isSubjPlural ? "depend upon" : "depends upon",
        contrasts_with: isSubjPlural ? "contrast with" : "contrasts with",
        contradicts: isSubjPlural ? "contrast with" : "contrasts with",
        enables: isSubjPlural ? "support" : "supports",
        supports: isSubjPlural ? "support" : "supports",
        requires: isSubjPlural ? "require" : "requires",
        modulates: isSubjPlural ? "modulate" : "modulates"
      };
      if (relMap[key]) return relMap[key];
      if (!key || /[_0-9]/.test(key) || key.length < 3) return isSubjPlural ? "relate to" : "relates to";
      return key;
    };

    const isValidTargetConcept = (cand, targetId = null) => {
      if (!cand || typeof cand !== "string") return false;
      const trimmed = cand.trim().replace(/[,;]+$/, "");
      if (trimmed.length < 3) return false;
      const low = trimmed.toLowerCase();
      if (low === cleanConcept || low === subjPhrase) return false;
      if (/^(?:zero|one|two|three|four|five|six|seven|eight|nine|ten|regarding|concerning|about|around|into|onto|upon|with|from|for|by|as|\d+)$/i.test(low)) return false;
      if (/^(?:file:|tool:|affordance:|macro_|syn_|bit_|oct_)/i.test(low)) return false;
      const words = trimmed.split(/\s+/).filter(Boolean);
      if (!(words.length > 0 && words.every(w => Sys.isNaturalLanguageToken(w)))) return false;
      if (!this._isValidNominalConcept(trimmed)) return false;
      if (graph?.nodes && targetId !== null && targetId !== undefined) {
        const targetNode = graph.nodes.get(targetId);
        if (targetNode) {
          if (((targetNode.flags || 0) & 64) !== 0) return false;
          const deg = (targetNode.oIds?.length || 0) + (targetNode.iIds?.length || 0);
          const isProt = ((targetNode.flags || 0) & 32) !== 0;
          const fam = targetNode.fam !== undefined ? targetNode.fam : 128;
          if (deg === 0 && !isProt && fam > 0 && fam < 64) return false;
        }
      }
      return true;
    };

    if (gNode) {
      if (gNode.oNames && gNode.oNames.length > 0) {
        const relTargets = [];
        let primaryRel = null;
        for (let i = 0; i < gNode.oNames.length && relTargets.length < 3; i++) {
          const cand = gNode.oNames[i];
          const candId = gNode.oIds ? gNode.oIds[i] : null;
          if (isValidTargetConcept(cand, candId)) {
            relTargets.push(cand.trim());
            if (!primaryRel) primaryRel = mapRelationToPredicate(gNode.oRels?.[i] || "modulates");
          }
        }
        if (relTargets.length > 0) {
          return `${capConcept} ${primaryRel || "relates closely to"} ${relTargets.join(" and ")} within the current internal knowledge graph.`;
        }
      }
      return this.synthesizeExplanation(cleanConcept, gNode, context);
    }

    // Dynamic semantic realization based on morphology and semantic clouds (eliminates static boilerplate repetition)
    const clouds = BitwiseSemanticCloud.distillGrammaticalClouds(cleanConcept, graph, context);
    const verb = (clouds.verbs && clouds.verbs.length > 0) ? clouds.verbs[0] : "coordinates";
    const obj = (clouds.objects && clouds.objects.length > 0) ? clouds.objects[0] : "epistemic relations";
    const ctx = (clouds.contexts && clouds.contexts.length > 0) ? clouds.contexts[0] : "internal graph associations";
    const conjV = this.conjugateVerb(verb, subjPhrase, "present");

    return `${capConcept} ${conjV} ${obj} within ${ctx}.`;
  }

  /**
   * Realizes a complete, expressive definition for a concept based on its graph relations and semantic vector.
   * Uses Aristotelian Genus-Differentia conceptual definition synthesis and multi-faceted rhetorical framing.
   * @param {string} concept Core concept label
   * @param {Object} relationsMap Map of relation types to target array
   * @param {SDR|null} [sdr] Optional hyperdimensional SDR for deep semantic feature decoding
   * @returns {string} Expressive, multi-paragraph conceptual narrative
   */
  static realizeConceptDescription(concept, relationsMap = {}, sdr = null, options = {}) {
    if (!concept) return null;

    const extractedClauses = this.extractAnalyticalClauses(concept, options?.fullQuery || "");
    const cleanConcept = extractedClauses.primary || this.extractFocalTopicPhrase(concept) || this.sanitizeConceptLabel(concept);
    if (!cleanConcept) return null;
    const conceptCap = this.capitalize(cleanConcept);

    const grounded = this._getGroundedExplanation(cleanConcept);
    if (grounded) return grounded;

    const {
      isA: rawIsA = [],
      causes: rawCauses = [],
      causedBy: rawCausedBy = [],
      prototypes: rawPrototypes = [],
      synonyms: rawSynonyms = [],
      components: rawComponents = [],
      contains: rawContains = [],
      analogies: rawAnalogies = [],
      contrasts: rawContrasts = [],
      properties: rawProperties = [],
      neighbors: rawNeighbors = []
    } = relationsMap;

    const sanitizeList = (arr) =>
      arr
        .map(item => this.sanitizeConceptLabel(item))
        .filter(item =>
          item.length > 0 &&
          item.toLowerCase() !== cleanConcept.toLowerCase() &&
          this._isValidNominalConcept(item)
        );

    const isA = sanitizeList(rawIsA);
    const causes = sanitizeList(rawCauses);
    const causedBy = sanitizeList(rawCausedBy);
    const prototypes = sanitizeList(rawPrototypes);
    const synonyms = sanitizeList(rawSynonyms);
    const components = sanitizeList(rawComponents);
    const contains = sanitizeList(rawContains);
    const analogies = sanitizeList(rawAnalogies);
    const contrasts = sanitizeList(rawContrasts);
    const properties = sanitizeList(rawProperties);
    const neighbors = sanitizeList(rawNeighbors);

    const paragraphs = [];
    const usedTerms = new Set([cleanConcept.toLowerCase()]);
    const markUsed = (list) => {
      for (const item of list) {
        if (item) usedTerms.add(item.toLowerCase());
      }
    };

    // --- PARAGRAPH 1: Ontological Identity & Taxonomic Grounding ---
    const p1Sentences = [];
    const isConceptPlural = this.isPluralSubject(cleanConcept);
    if (isA.length > 0) {
      const isAList = isA.length > 1 
        ? `${isA.slice(0, -1).map(n => this.formatNounPhrase(n)).join(", ")} and ${this.formatNounPhrase(isA[isA.length - 1])}`
        : this.formatNounPhrase(isA[0]);
      p1Sentences.push(`${conceptCap} ${isConceptPlural ? "are classified as" : "is classified as"} ${isAList}.`);
      markUsed(isA);
    }

    const allied = [...new Set([...prototypes, ...synonyms])].filter(w => !usedTerms.has(w.toLowerCase()));
    if (allied.length > 0) {
      const topAllied = allied.slice(0, 4);
      const alliedStr = topAllied.length > 1
        ? `${topAllied.slice(0, -1).join(", ")} and ${topAllied[topAllied.length - 1]}`
        : topAllied[0];
      p1Sentences.push(`It shares close functional alignment with ${alliedStr}.`);
      markUsed(topAllied);
    }

    // Mereological composition
    const freshComponents = components.filter(w => !usedTerms.has(w.toLowerCase())).slice(0, 3);
    if (freshComponents.length > 0) {
      const compStr = freshComponents.join(" and ");
      p1Sentences.push(`Structurally, it functions as a constituent part of ${compStr}.`);
      markUsed(freshComponents);
    }
    const freshContains = contains.filter(w => !usedTerms.has(w.toLowerCase())).slice(0, 3);
    if (freshContains.length > 0) {
      const contStr = freshContains.join(", ");
      p1Sentences.push(`Its internal composition encompasses ${contStr}.`);
      markUsed(freshContains);
    }

    if (p1Sentences.length > 0) {
      paragraphs.push(p1Sentences.join(" "));
    }

    // --- PARAGRAPH 2: Functional Dynamics, Causal Mechanics & Properties ---
    const p2Sentences = [];
    const freshCauses = causes.filter(w => !usedTerms.has(w.toLowerCase())).slice(0, 3);
    if (freshCauses.length > 0) {
      const causeList = freshCauses.join(" and ");
      p2Sentences.push(`In terms of functional dynamics, ${cleanConcept} causes or produces ${causeList}.`);
      markUsed(freshCauses);
    }
    const freshCausedBy = causedBy.filter(w => !usedTerms.has(w.toLowerCase())).slice(0, 3);
    if (freshCausedBy.length > 0) {
      const causedByList = freshCausedBy.join(" and ");
      p2Sentences.push(`Its occurrence is typically driven by ${causedByList}.`);
      markUsed(freshCausedBy);
    }
    const freshProps = properties.filter(w => !usedTerms.has(w.toLowerCase())).slice(0, 3);
    if (freshProps.length > 0) {
      const cleanProps = freshProps.map(p => p.replace(/_/g, " ").replace("semantic prototype", "related to"));
      p2Sentences.push(`Its defining properties include being ${cleanProps.join(", ")}.`);
      markUsed(freshProps);
    }

    if (p2Sentences.length === 0 && sdr && BitIntel && BitIntel.semanticForest && typeof BitIntel.semanticForest.decodeSDR === "function") {
      const decodedTokens = BitIntel.semanticForest.decodeSDR(sdr, 4, 0.65) || [];
      const relevantWords = decodedTokens
        .filter(t => t && t.sim >= 0.65)
        .map(t => t.word)
        .filter(w => w && !usedTerms.has(w.toLowerCase()) && this._isValidNominalConcept(w));
      if (relevantWords.length > 0) {
        p2Sentences.push(`Key related attributes include ${relevantWords.join(", ")}.`);
        markUsed(relevantWords);
      }
    }

    if (p2Sentences.length > 0) {
      paragraphs.push(p2Sentences.join(" "));
    }

    // --- PARAGRAPH 3: Dialectic Contrasts, Analogies & Broader Context ---
    const p3Sentences = [];
    const freshContrasts = contrasts.filter(w => !usedTerms.has(w.toLowerCase())).slice(0, 2);
    if (freshContrasts.length > 0) {
      p3Sentences.push(`It stands in direct contrast to ${freshContrasts.join(" and ")}.`);
      markUsed(freshContrasts);
    }
    const freshAnalogies = analogies.filter(w => !usedTerms.has(w.toLowerCase())).slice(0, 2);
    if (freshAnalogies.length > 0) {
      p3Sentences.push(`It shares structural similarities with ${freshAnalogies.join(" and ")}.`);
      markUsed(freshAnalogies);
    }
    if (neighbors.length > 0 && p3Sentences.length === 0) {
      const topNeighbors = neighbors.filter(n => !usedTerms.has(n.toLowerCase())).slice(0, 4);
      if (topNeighbors.length > 0) {
        p3Sentences.push(`In broader conceptual context, it is closely associated with ${topNeighbors.join(", ")}.`);
        markUsed(topNeighbors);
      }
    }

    if (p3Sentences.length > 0) {
      paragraphs.push(p3Sentences.join(" "));
    }

    const graphManager = options?.graph || ((typeof BitIntel !== "undefined" && BitIntel.agent) ? BitIntel.agent.graph : null);
    const extraContextTokens = [
      ...(Array.isArray(options?.contextTokens) ? options.contextTokens : []),
      ...extractedClauses.secondaryConcepts,
      ...causes,
      ...causedBy,
      ...components,
      ...contains,
      ...neighbors,
      ...allied,
    ].filter((tok, idx, arr) =>
      tok &&
      typeof tok === "string" &&
      this._isValidNominalConcept(tok) &&
      arr.findIndex((x) => String(x).toLowerCase() === tok.toLowerCase()) === idx
    ).slice(0, 6);

    const totalSentences = p1Sentences.length + p2Sentences.length + p3Sentences.length;
    const needsAnalyticalSynthesis =
      isA.length === 0 ||
      totalSentences < 2 ||
      (extraContextTokens.length > 0 && paragraphs.length === 0);

    if (needsAnalyticalSynthesis) {
      const cloudSynth = this.synthesizeMultiRoundThought(cleanConcept, graphManager, {
        usedArchetypes: new Set(),
        usedContexts: new Set(),
        usedConnectives: new Set(),
        contextTokens: extraContextTokens,
        strictGrounding: options?.strictGrounding === true,
      });
      if (cloudSynth && cloudSynth.length > 20) {
        if (paragraphs.length === 0 || (isA.length === 0 && p2Sentences.length === 0)) {
          return cloudSynth;
        }
        const combined = [...paragraphs];
        const synthSents = cloudSynth.split(/(?<=[.!?])\s+/).map((s) => s.trim()).filter(Boolean);
        for (const s of synthSents) {
          if (combined.length < 3 && !combined.some((p) => p.toLowerCase().includes(s.toLowerCase()))) {
            combined.push(s);
          }
        }
        const resultText = combined.join(" ");
        if (resultText.split(/[.!?]+/).filter((s) => s.trim().length > 4).length >= 2) {
          return resultText;
        }
        return cloudSynth;
      }
    }

    if (paragraphs.length > 0) {
      return paragraphs.join(" ");
    }

    return this.synthesizeMultiRoundThought(cleanConcept, graphManager, {
      usedArchetypes: new Set(),
      usedContexts: new Set(),
      usedConnectives: new Set(),
      contextTokens: extraContextTokens,
      strictGrounding: options?.strictGrounding === true,
    });
  }

  /**
   * Evaluates the objective quality, grammatical coherence, semantic fidelity, and non-contradiction
   * of a generated candidate sentence using bitwise SDR resonance and formal syntactic checks.
   * @param {string} sentence Candidate natural language sentence
   * @param {string} targetConcept Focal concept target
   * @param {Object|null} targetSDR Optional pre-acquired target SDR
   * @param {Object} context Contextual options
   * @returns {Object} Quality metrics (overallScore, semanticFidelity, grammaticalCoherence, informationDensity, nonContradictionScore, defects)
   */
  static evaluateSentenceQuality(sentence, targetConcept = "", targetSDR = null, context = {}) {
    if (!sentence || typeof sentence !== "string" || sentence.trim().length === 0) {
      return { overallScore: 0, semanticFidelity: 0, grammaticalCoherence: 0, informationDensity: 0, nonContradictionScore: 0, defects: ["empty"] };
    }

    const clean = sentence.trim();
    const defects = [];
    let grammarScore = 1.0;

    // 1. Grammatical & Syntactic Checks
    // Check for "a [vowel]" defect
    const badA = clean.match(/\b(a)\s+([aeiou]\w+)/i);
    if (badA) {
      const w = badA[2].toLowerCase();
      if (!this._PHONETIC_CONSONANT_EXCEPTIONS.has(w) && !this._PHONETIC_CONSONANT_EXCEPTIONS.has(w.slice(0, 3))) {
        grammarScore -= 0.2;
        defects.push(`article_mismatch_a_${w}`);
      }
    }

    // Check for "an [consonant]" defect
    const badAn = clean.match(/\b(an)\s+([^aeiou\s]\w+)/i);
    if (badAn) {
      const w = badAn[2].toLowerCase();
      if (!this._PHONETIC_VOWEL_EXCEPTIONS.has(w)) {
        grammarScore -= 0.2;
        defects.push(`article_mismatch_an_${w}`);
      }
    }

    // Duplicate consecutive words ("the the", "is is")
    const dupWord = clean.match(/\b(\w{2,})\s+\1\b/i);
    if (dupWord) {
      grammarScore -= 0.25;
      defects.push(`duplicate_word_${dupWord[1]}`);
    }

    // Formatting & punctuation defects
    if (/\s{2,}/.test(clean) || /,\s*,/.test(clean) || /\.\s*\./.test(clean)) {
      grammarScore -= 0.15;
      defects.push("formatting_defect");
    }

    // Check initial capitalization & terminal punctuation
    if (!/^[A-Z]/.test(clean)) {
      grammarScore -= 0.1;
      defects.push("missing_initial_capital");
    }
    if (!/[.!?]$/.test(clean)) {
      grammarScore -= 0.1;
      defects.push("missing_terminal_punctuation");
    }
    grammarScore = Math.max(0.1, Math.min(1.0, grammarScore));

    // 2. Semantic Fidelity (Hyperdimensional SDR similarity)
    let semanticFidelity = 0.7;
    const sentSDR = SDR.simHash(clean);
    
    if (targetSDR) {
      semanticFidelity = targetSDR.hybridSimilarity(sentSDR);
    } else if (targetConcept) {
      const conceptSDR = SDR.simHash(targetConcept);
      semanticFidelity = conceptSDR.hybridSimilarity(sentSDR);
      SDR.release(conceptSDR);
    }
    SDR.release(sentSDR);

    // 3. Information Density & Lexical Richness
    const words = Sys.tokenize(clean.toLowerCase());
    const contentWords = words.filter(w => !Sys.stopWords.has(w) && w.length > 2);
    const densityRatio = words.length > 0 ? contentWords.length / words.length : 0;
    let infoDensity = Math.min(1.0, densityRatio * 1.5);
    if (words.length < 5) infoDensity *= 0.5;

    // 4. Non-Contradiction / Coherence
    let nonContradictionScore = 1.0;
    if (/\b(\w+)\b.*\bnot\s+\1\b/i.test(clean)) {
      nonContradictionScore = 0.3;
      defects.push("self_contradiction");
    }

    const overallScore = (
      semanticFidelity * 0.35 +
      grammarScore * 0.35 +
      infoDensity * 0.20 +
      nonContradictionScore * 0.10
    );

    return {
      overallScore,
      semanticFidelity,
      grammaticalCoherence: grammarScore,
      informationDensity: infoDensity,
      nonContradictionScore,
      defects
    };
  }

  /**
   * Proofs, sanitizes, and refines a natural language sentence, resolving article mismatches,
   * duplicate tokens, dangling connectors, and punctuation cadence.
   * @param {string} sentence
   * @param {string} targetConcept
   * @param {Object} options
   * @returns {string} Refined and polished sentence
   */
  static refineSentence(sentence, targetConcept = "", options = {}) {
    if (!sentence || typeof sentence !== "string") return sentence;
    let text = sentence.trim();

    // 1. Fix double / multiple whitespace
    text = text.replace(/\s+/g, " ");

    // 2. Fix duplicate consecutive words ("is is" -> "is")
    text = text.replace(/\b(\w{2,})\s+\1\b/gi, "$1");

    // 3. Fix articles: "a [vowel]" -> "an [vowel]" unless phonetic consonant
    text = text.replace(/\b(a)\s+([aeiou]\w*)/gi, (match, art, nextWord) => {
      const lower = nextWord.toLowerCase();
      if (this._PHONETIC_CONSONANT_EXCEPTIONS.has(lower) || this._PHONETIC_CONSONANT_EXCEPTIONS.has(lower.slice(0, 3))) {
        return `${art} ${nextWord}`;
      }
      return `${art === "A" ? "An" : "an"} ${nextWord}`;
    });

    // 4. Fix articles: "an [consonant]" -> "a [consonant]" unless phonetic vowel
    text = text.replace(/\b(an)\s+([^aeiou\s]\w*)/gi, (match, art, nextWord) => {
      const lower = nextWord.toLowerCase();
      if (this._PHONETIC_VOWEL_EXCEPTIONS.has(lower)) {
        return `${art} ${nextWord}`;
      }
      return `${art === "An" ? "A" : "a"} ${nextWord}`;
    });

    // 4b. Fix spurious articles before plural or uncountable noun phrases at NP boundaries:
    // e.g. "a systemic architectures" -> "systemic architectures", "a trajectory sampling" -> "trajectory sampling"
    text = text.replace(
      /\b(a|an)\s+(?:([a-z-]+)\s+)?([a-z]+)(?=\s*(?:[.,;?!]|$|\b(?:within|across|through|during|in|of|for|to|from|via|by|and|or|under|against|toward|towards|into|around|over|that|which|where|when|while)\b))/gi,
      (match, art, mod, noun) => {
        const lowerNoun = noun.toLowerCase();
        const modLow = mod ? mod.toLowerCase() : "";
        if (modLow && /^(?:is|are|was|were|be|been|has|have|had|can|may|will|would|could|should|that|which|where|when|and|or|in|on|at|to|for|of|by|with|from)$/.test(modLow)) {
          return match;
        }
        if (mod && this.isPluralSubject(lowerNoun) && !this._SINGULAR_S_NOUNS.has(lowerNoun)) {
          return `${mod} ${noun}`;
        }
        if (this._isUncountableNP(lowerNoun)) {
          return mod ? `${mod} ${noun}` : noun;
        }
        return match;
      }
    );

    // 4c. Ensure singular countable object phrases after transitive verbs include an indefinite article (e.g. "influence interconnected question" -> "influence an interconnected question")
    const _transitiveTriggerRe = /\b(influences?|interacts?\s+with|connects?\s+with|shapes?|governs?|modulates?|synthesizes?|calibrates?|transforms?|structures?|drives?|regulates?|stabilizes?|coordinates?|integrates?|determines?|bridges?|constrains?|synchronizes?|reinforces?|supports?|establishes?|preserves?|consolidates?|anchors?|generates?|triggers?|induces?|produces?|evaluates?|reconciles?|functions?\s+as)\s+((?:(?:interconnected|coherent|structural|systemic|dynamic|adaptive|recursive|bayesian|probabilistic|epistemic|autonomous|generative|semantic|topological|fundamental|underlying|emergent|vital|causal|essential|intrinsic|reciprocal|invariant|latent|empirical|analytical|unified|robust|formal|conceptual|predictive|coupled)\s+)?(?:question|problem|hypothesis|theorem|mechanism|framework|model|system|network|channel|pathway|process|trajectory|equation|estimator|algorithm|invariant|property|constraint|variable|signal|policy|principle|relationship|lattice|manifold|bridge|axiom|lemma|criterion|operator|kernel|tensor|matrix|distribution|metric|heuristic|architecture|module|component|interface|protocol|boundary|horizon|basin|attractor|concept|topic|pattern|thread|entity|agent))\b(?!\s+(?:dynamics|theory|topology|geometry|checking|control|capacity|recognition|analysis|inference|modeling|learning|flow|matching|selection|synthesis|verification|alignment|coherence|reasoning|calibration|consolidation|reduction|compression|discovery|estimation|behavior|structure|state|states|space|spaces|variables|parameters|constraints|equilibria))/gi;
    text = text.replace(_transitiveTriggerRe, (match, verb, np) => {
      const npLow = np.toLowerCase();
      if (/^(?:a|an|the|this|that|its|their|such|each|every|some|any|no)\s+/i.test(npLow)) return match;
      const art = this.getArticle(np);
      if (!art) return match;
      return `${verb} ${art} ${np}`;
    });

    // 4d. Collapse any accidental adjacent articles ("the a ", "an a ") and repair core relative-clause subject-verb agreement
    text = text.replace(/\b(the|a|an)\s+(?:the|a|an)\s+/gi, "$1 ");
    const _agreeVerbMap = {
      is: "are", are: "is", has: "have", have: "has", does: "do", do: "does",
      governs: "govern", govern: "governs", modulates: "modulate", modulate: "modulates",
      transforms: "transform", transform: "transforms", structures: "structure", structure: "structures",
      coordinates: "coordinate", coordinate: "coordinates", regulates: "regulate", regulate: "regulates",
      stabilizes: "stabilize", stabilize: "stabilizes", calibrates: "calibrate", calibrate: "calibrates",
      integrates: "integrate", integrate: "integrates", shapes: "shape", shape: "shapes",
      bridges: "bridge", bridge: "bridges", constrains: "constrain", constrain: "constrains",
      synchronizes: "synchronize", synchronize: "synchronizes", reinforces: "reinforce", reinforce: "reinforces",
      anchors: "anchor", anchor: "anchors", functions: "function", function: "functions"
    };
    const _sgHeads = "(?:mechanism|system|model|manifold|network|framework|principle|construct|catalyst|engine|process|channel|pathway|pattern|dynamic|thermodynamics|mathematics|statistics|semantics|cybernetics|phenomenon|criterion|matrix|hypothesis|analysis|synthesis)";
    const _plHeads = "(?:mechanisms|systems|models|manifolds|networks|frameworks|principles|constructs|catalysts|engines|processes|channels|pathways|patterns|phenomena|criteria|matrices|hypotheses|analyses|syntheses)";
    const _relVerbs = "(?:is|are|has|have|does|do|governs|govern|modulates|modulate|transforms|transform|structures|structure|coordinates|coordinate|regulates|regulate|stabilizes|stabilize|calibrates|calibrate|integrates|integrate|shapes|shape|bridges|bridge|constrains|constrain|synchronizes|synchronize|reinforces|reinforce|anchors|anchor|functions|function)";
    text = text.replace(new RegExp(`\\b(${_sgHeads})\\s+(that|which)\\s+(${_relVerbs})\\b`, "gi"), (m, headN, relP, vWord) => {
      const vl = vWord.toLowerCase();
      const target = this.conjugateSingleVerb(this.getVerbLemma(vl), headN, "present");
      return target && target !== vl ? `${headN} ${relP} ${target}` : m;
    });
    text = text.replace(new RegExp(`\\b(${_plHeads})\\s+(that|which)\\s+(${_relVerbs})\\b`, "gi"), (m, headN, relP, vWord) => {
      const vl = vWord.toLowerCase();
      const target = _agreeVerbMap[vl];
      const isCurrentlySg = /^(?:is|has|does)$/.test(vl) || (vl.endsWith("s") && !["is", "has", "does"].includes(vl));
      if (isCurrentlySg && target) return `${headN} ${relP} ${target}`;
      return m;
    });

    // 5. Apply Bitwise Punctuation Reasoning (Probability & Rule Clouds)
    const punctResult = bitwisePunctuationReasoning.reasonPunctuation(text, options.category || PUNCT_CATEGORY.NATURAL_LANGUAGE, options);
    if (punctResult && punctResult.text) {
      text = punctResult.text;
    }

    // 6. Ensure initial uppercase and clean single terminal period
    if (text.length > 0) {
      text = text.replace(/\.{2,}$/, ".");
      text = text.charAt(0).toUpperCase() + text.slice(1);
      if (!/[.!?]$/.test(text)) {
        text += ".";
      }
    }

    return text;
  }

  /**
   * Generates candidate sentence structures across diverse grammatical archetypes
   * (Active Declarative, Causal Implication, Genus-Differentia, Relational Reciprocal, Modal Epistemic)
   * by mapping distilled grammatical clouds into distinct syntactic frames.
   * @param {string} concept Focal concept
   * @param {Object|null} graphManager Knowledge graph manager
   * @param {Object} context Contextual options
   * @returns {Array<Object>} List of candidate objects { archetype, text }
   */
  static _groundAdjectivalConcept(word, asAbstractNoun = false) {
    if (!word || typeof word !== "string") return word;
    const raw = word.trim();
    const low = raw.toLowerCase();
    const abstractMap = {
      redundant: "redundancy",
      causal: "causality",
      coherent: "coherence",
      autonomous: "autonomy",
      dynamic: "dynamics",
      reciprocal: "reciprocity",
      conflicting: "conflict resolution",
      uncalibrated: "uncalibrated sensing",
      rare: "rare-event occurrence",
      sampled: "trajectory sampling",
      biased: "estimation bias",
      unbiased: "unbiased estimation",
      adaptive: "adaptive calibration",
      steady: "steady-state equilibrium",
      direct: "direct integration",
      optimal: "optimality",
      exact: "analytical exactness",
      stable: "structural stability",
      quantum: "quantum mechanics",
      empirical: "empirical evidence",
      structural: "structural coupling",
      systemic: "systemic organization",
      spatial: "spatial structure",
      temporal: "temporal evolution",
      stochastic: "stochastic dynamics",
      probabilistic: "probabilistic inference",
      spectral: "spectral structure",
      metastable: "metastable stability",
      ergodic: "ergodicity",
      human: "human cognition",
      artificial: "artificial intelligence",
      bayesian: "Bayesian inference",
      markovian: "Markovian dynamics",
      gaussian: "Gaussian distributions",
      hamiltonian: "Hamiltonian mechanics",
      euclidean: "Euclidean geometry",
      riemannian: "Riemannian manifolds",
      latent: "latent representations",
      sparse: "sparse representations",
      dense: "dense embeddings",
      linear: "linear dynamics",
      nonlinear: "nonlinear dynamics",
      discrete: "discrete state dynamics",
      continuous: "continuous dynamics",
      stationary: "stationary distributions",
      finite: "finite systems",
      infinite: "infinite-dimensional spaces",
      global: "global coherence",
      local: "local structure",
      robust: "robustness",
      active: "active inference",
      emergent: "emergence",
      underlying: "underlying mechanisms",
      fundamental: "fundamental principles",
      invariant: "invariance",
      irl: "inverse reinforcement learning",
      gail: "generative adversarial imitation learning",
      mdp: "Markov decision process modeling",
      pomdp: "partially observable decision modeling",
      ppo: "proximal policy optimization",
      trpo: "trust region policy optimization",
      dqn: "deep Q-network learning",
      marl: "multi-agent reinforcement learning",
      maddpg: "multi-agent actor-critic coordination",
      ucb: "upper confidence bound exploration",
      ddpg: "deterministic policy gradient control",
      cql: "conservative Q-learning",
      her: "hindsight experience replay",
      a2c: "advantage actor-critic learning",
      a3c: "asynchronous advantage actor-critic learning",
      td3: "twin delayed policy gradient control",
      sac: "soft actor-critic optimization",
      d4rl: "offline reinforcement learning",
      rl2: "meta-reinforcement learning",
      dhar: "distribution-shift offline learning"
    };
    const phraseMap = {
      redundant: "redundant signaling",
      causal: "causal mechanisms",
      coherent: "coherent states",
      autonomous: "autonomous agency",
      dynamic: "dynamic feedback",
      reciprocal: "reciprocal feedback",
      conflicting: "conflicting signals",
      uncalibrated: "uncalibrated sensors",
      rare: "rare transitions",
      sampled: "sampled trajectories",
      biased: "biased estimators",
      unbiased: "unbiased estimators",
      adaptive: "adaptive protocols",
      steady: "steady-state dynamics",
      direct: "direct integration",
      optimal: "optimal trajectories",
      exact: "exact invariants",
      stable: "stable equilibria",
      quantum: "quantum states",
      empirical: "empirical evidence",
      structural: "structural properties",
      systemic: "systemic coupling",
      spatial: "spatial transitions",
      temporal: "temporal pathways",
      stochastic: "stochastic processes",
      probabilistic: "probabilistic inference",
      spectral: "spectral modes",
      metastable: "metastable basins",
      ergodic: "ergodic transitions",
      human: "human reasoning",
      artificial: "artificial intelligence",
      bayesian: "Bayesian inference",
      markovian: "Markovian dynamics",
      gaussian: "Gaussian distributions",
      hamiltonian: "Hamiltonian dynamics",
      euclidean: "Euclidean geometry",
      riemannian: "Riemannian manifolds",
      latent: "latent representations",
      sparse: "sparse representations",
      dense: "dense embeddings",
      linear: "linear dynamics",
      nonlinear: "nonlinear dynamics",
      discrete: "discrete states",
      continuous: "continuous dynamics",
      stationary: "stationary distributions",
      finite: "finite systems",
      infinite: "infinite-dimensional spaces",
      global: "global coherence",
      local: "local structure",
      robust: "robust inference",
      active: "active inference",
      emergent: "emergent behavior",
      underlying: "underlying mechanisms",
      fundamental: "fundamental principles",
      invariant: "invariant structure",
      irl: "inverse reinforcement learning",
      gail: "generative adversarial imitation",
      mdp: "Markov decision processes",
      pomdp: "partially observable decision processes",
      ppo: "proximal policy optimization",
      trpo: "trust region policy optimization",
      dqn: "deep Q-networks",
      marl: "multi-agent reinforcement learning",
      maddpg: "multi-agent actor-critic systems",
      ucb: "upper confidence bounds",
      ddpg: "deterministic policy gradients",
      cql: "conservative Q-learning",
      her: "hindsight experience replay",
      a2c: "advantage actor-critic",
      a3c: "asynchronous actor-critic",
      td3: "twin delayed policy gradients",
      sac: "soft actor-critic",
      d4rl: "offline reinforcement learning",
      rl2: "meta-reinforcement learning",
      dhar: "distribution-shift offline learning"
    };
    const safeModifierLookalikeNouns = new Set([
      "speed", "feed", "seed", "need", "deed", "weed", "reed", "breed", "creed", "thread", "head", "bed", "shed", "sled",
      "boundary", "dictionary", "glossary", "library", "repository", "factory", "directory", "trajectory",
      "memory", "history", "theory", "category", "summary", "signal", "model", "potential", "kernel", "metric",
      "manifold", "ensemble", "variable", "parameter", "invariant", "differential", "integral", "functional", "tensor", "scalar"
    ]);
    if (asAbstractNoun) {
      if (abstractMap[low]) return abstractMap[low];
      return raw;
    }
    if (phraseMap[low]) return phraseMap[low];
    return raw;
  }

  static generateSentenceCandidates(concept, graphManager = null, context = {}) {
    const rawConcept = (concept || "concept").trim();
    const clean = this._groundAdjectivalConcept(rawConcept, true);
    const cap = this.capitalize(clean);
    const clouds = BitwiseSemanticCloud.distillGrammaticalClouds(rawConcept, graphManager, context);

    const candidates = [];

    const adjectives = clouds.adjectives.length > 0 ? clouds.adjectives : ["fundamental", "coherent", "systemic"];
    const adverbs = clouds.adverbs && clouds.adverbs.length > 0 ? clouds.adverbs : ["intrinsically", "dynamically", "systematically"];
    const coreNouns = clouds.coreNouns && clouds.coreNouns.length > 0 ? clouds.coreNouns : ["foundation", "mechanism", "catalyst"];
    const fallbackVerbBank = [
      "governs", "modulates", "transforms", "structures", "coordinates",
      "regulates", "stabilizes", "calibrates", "integrates", "shapes",
      "bridges", "constrains", "synchronizes", "reinforces", "anchors"
    ];
    const verbs = [...new Set([...(clouds.verbs || []), ...fallbackVerbBank])];
    const prepositions = clouds.prepositions.length > 0 ? clouds.prepositions : ["within", "across", "through"];
    const fallbackContexts = [
      "empirical physical reality",
      "systemic causal models",
      "active inferential reasoning",
      "distributed memory topology",
      "structured domain dynamics",
      "the broader cognitive architecture"
    ];
    const stemStop = new Set(["with", "from", "that", "this", "into", "over", "within", "across", "through", "about", "under", "between"]);
    const getStems = (txt) =>
      String(txt || "")
        .toLowerCase()
        .replace(/[^a-z\s]/g, " ")
        .split(/\s+/)
        .filter((w) => w.length >= 4 && !stemStop.has(w))
        .map((w) => w.slice(0, Math.min(w.length, 5)));
    const verbStemKey = (v) => {
      const first = String(v || "").trim().toLowerCase().split(/\s+/)[0];
      return first ? this.getVerbLemma(first) : "";
    };
    const formatObjNP = (npStr, adjStr = "") => {
      const cleanNP = String(npStr || "").trim();
      if (!cleanNP) return "";
      const mod = String(adjStr || "").trim();
      const combined = mod ? `${mod} ${cleanNP}` : cleanNP;
      if (/^(?:a|an|the|this|that|these|those|its|their|such|some|any|no|every|each)\s+/i.test(cleanNP)) {
        return combined;
      }
      const npNoPrep = cleanNP.replace(/\s+(?:of|in|for|across|within|through|between|to|from)\b.*$/i, "").trim();
      const isPluralOrUnc =
        this.isPluralSubject(npNoPrep) ||
        this._isUncountableNP(npNoPrep);
      if (isPluralOrUnc) return combined;
      const art = this.getArticle(combined);
      return art ? `${art} ${combined}` : combined;
    };

    const usedCtxSet = context.usedContexts instanceof Set ? context.usedContexts : null;
    const baseContexts = [...new Set([...(clouds.contexts || []), ...fallbackContexts])];
    const cleanLow = clean.toLowerCase();
    const rawLow = rawConcept.toLowerCase();
    const countableSubjHeadRe = /(?:^|\s)(?:system|network|mechanism|model|channel|pathway|process|manifold|framework|signal|agent|observer|node|sensor|estimator|algorithm|equation|variable|parameter|matrix|vector|kernel|lattice|graph|domain|regime|input|output|oracle|flywheel)$/i;
    const formatSubjNP = (subjStr, capitalizeLead = false) => {
      const s = String(subjStr || "").trim();
      if (!s) return "";
      if (/^(?:a|an|the|this|that|these|those|its|their|such|some|any|no|every|each|i|we|you|he|she|it|they)\b/i.test(s)) {
        return capitalizeLead ? this.capitalize(s) : s;
      }
      const noPrep = s.replace(/\s+(?:of|in|for|across|within|through|between|to|from)\b.*$/i, "").trim();
      if (!this.isPluralSubject(noPrep) && !this._isUncountableNP(noPrep) && countableSubjHeadRe.test(noPrep)) {
        return capitalizeLead ? `The ${s}` : `the ${s}`;
      }
      return capitalizeLead ? this.capitalize(s) : s;
    };
    const nonNominalFilter = (tok) => !this._isValidNominalConcept(tok);
    const isOffDomainLexeme = (tok) =>
      String(tok || "")
        .toLowerCase()
        .split(/[\s_-]+/)
        .some((w) => this._OFF_DOMAIN_LEXICAL_BLOCKLIST.has(w));
    const cleanStems = new Set(getStems(clean));
    const collidesWithCleanStem = (tok) => getStems(tok).some((st) => cleanStems.has(st));
    const groundedObjects = [...new Set(
      clouds.objects
        .filter(o => o && !nonNominalFilter(o) && !isOffDomainLexeme(o))
        .map(o => this._groundAdjectivalConcept(o, false))
        .filter(o => o && o.toLowerCase() !== cleanLow && o.toLowerCase() !== rawLow && !nonNominalFilter(o) && !isOffDomainLexeme(o) && !collidesWithCleanStem(o))
    )];
    const fallbackObjs = ["structural mechanisms", "systemic coupling", "analytical models"];
    const primaryObj = groundedObjects.length > 0
      ? groundedObjects[0]
      : (fallbackObjs.find((f) => !collidesWithCleanStem(f)) || "systemic coupling");

    const primaryStems = new Set([...cleanStems, ...getStems(primaryObj)]);
    const related = [...new Set(
      clouds.relatedConcepts
        .filter(c => c && !nonNominalFilter(c) && !isOffDomainLexeme(c))
        .map(c => this._groundAdjectivalConcept(c, false))
        .filter(c => c && c.toLowerCase() !== cleanLow && c.toLowerCase() !== rawLow && c.toLowerCase() !== primaryObj.toLowerCase() && !nonNominalFilter(c) && !isOffDomainLexeme(c) && !getStems(c).some((st) => primaryStems.has(st)))
    )];
    const relatedObj = related.length > 0 ? related[0] : "interconnected principles";

    const activeStemSet = new Set([
      ...getStems(clean),
      ...getStems(primaryObj),
      ...getStems(relatedObj),
      ...(Array.isArray(context.contextTokens) ? context.contextTokens.flatMap(getStems) : []),
    ]);
    const hasStemEcho = (cand) => getStems(cand).some((st) => activeStemSet.has(st));

    const unusedContexts = usedCtxSet
      ? baseContexts.filter(c => !usedCtxSet.has(c.toLowerCase()))
      : baseContexts;
    const nonEchoContexts = unusedContexts.filter(c => !hasStemEcho(c));
    const stepCtxShift = typeof context.stepIndex === "number" ? Math.max(0, context.stepIndex | 0) : 0;
    const activeContexts = nonEchoContexts.length > 0
      ? nonEchoContexts
      : (unusedContexts.length > 0 ? unusedContexts : fallbackContexts);
    const contexts = activeContexts.map((_, idx) => activeContexts[(idx + stepCtxShift) % activeContexts.length]);
    const connectives = clouds.connectives.length > 0 ? clouds.connectives : ["specifically", "consequently", "whereby"];

    const compatPrep = (p, c) => {
      if (p === "during" && !/(?:states|cycles|execution|sleep|processes|time|intervals|training)$/i.test(c || "")) {
        return "within";
      }
      return p;
    };

    const objStems = new Set([...cleanStems, ...getStems(primaryObj), ...getStems(relatedObj)]);
    const buildStemSet = (extraSources = []) => {
      const s = new Set(objStems);
      for (const src of extraSources) {
        if (!src) continue;
        for (const st of getStems(src)) s.add(st);
      }
      return s;
    };
    const pickNonEchoAdj = (startIdx, ...extraSources) => {
      const blocked = buildStemSet(extraSources);
      for (let off = 0; off < adjectives.length; off++) {
        const cand = adjectives[(startIdx + off) % adjectives.length];
        if (!getStems(cand).some((st) => blocked.has(st))) return cand;
      }
      return adjectives[startIdx % adjectives.length];
    };
    const pickNonEchoAdv = (startIdx, pool = adverbs, ...extraSources) => {
      const blocked = buildStemSet(extraSources);
      for (let off = 0; off < pool.length; off++) {
        const cand = pool[(startIdx + off) % pool.length];
        if (!getStems(cand).some((st) => blocked.has(st))) return cand;
      }
      return pool[startIdx % pool.length];
    };

    const stepOffset = typeof context.stepIndex === "number" ? Math.max(0, context.stepIndex | 0) : 0;
    const usedArchSet = context.usedArchetypes instanceof Set ? context.usedArchetypes : null;
    const usedPartEndSet = context.usedParticipleEndings instanceof Set ? context.usedParticipleEndings : null;
    const usedPartAdvSet = context.usedParticipleAdverbs instanceof Set ? context.usedParticipleAdverbs : null;
    const usedCoreNounSet = context.usedCoreNouns instanceof Set ? context.usedCoreNouns : null;
    const usedVerbSet = context.usedPrimaryVerbs instanceof Set ? context.usedPrimaryVerbs : null;
    const pickUnusedVerb = (offsetIdx, excludeStem = "", ...extraSources) => {
      const len = verbs.length;
      const blocked = extraSources.length > 0 ? buildStemSet(extraSources) : objStems;
      for (let off = 0; off < len; off++) {
        const candV = verbs[(offsetIdx + off) % len];
        const k = verbStemKey(candV);
        if (excludeStem && k === excludeStem) continue;
        if (usedVerbSet && usedVerbSet.has(k)) continue;
        if (getStems(candV).some((st) => blocked.has(st))) continue;
        return candV;
      }
      for (let off = 0; off < len; off++) {
        const candV = verbs[(offsetIdx + off) % len];
        if (excludeStem && verbStemKey(candV) === excludeStem) continue;
        if (!getStems(candV).some((st) => blocked.has(st))) return candV;
      }
      return verbs[offsetIdx % len];
    };

    // Archetype 1: Active Functional / Dynamic Declarative
    const capSubj = formatSubjNP(clean, true);
    const lowSubj = formatSubjNP(clean, false);
    for (let i = 0; i < Math.min(2, verbs.length); i++) {
      const v = pickUnusedVerb(i + stepOffset * 2);
      const adv = pickNonEchoAdv(i + stepOffset, adverbs, v);
      const ctx = contexts[(i + stepOffset) % contexts.length];
      const adj = pickNonEchoAdj(i + stepOffset, v, adv, ctx);
      const prep = compatPrep(prepositions[(i + stepOffset) % prepositions.length], ctx);
      const conjV = this.conjugateVerb(v, lowSubj, "present");
      const npFormatted = formatObjNP(primaryObj, adj);

      const sent1 = `${capSubj} ${adv} ${conjV} ${npFormatted} ${prep} ${ctx}.`;
      candidates.push({ archetype: "ActiveDeclarative", text: sent1, mainVerb: v, ctxUsed: ctx });
    }

    // Archetype 2: Causal & Systematic Implication
    for (let i = 0; i < Math.min(2, verbs.length); i++) {
      const v = pickUnusedVerb(i + stepOffset * 2 + 1);
      const v2 = pickUnusedVerb(i + stepOffset * 2 + 2, verbStemKey(v), v);
      const ctx = contexts[(i + stepOffset + 1) % contexts.length];
      const adj = pickNonEchoAdj(i + stepOffset + 1, v, v2, ctx);
      const prep = compatPrep(prepositions[(i + stepOffset + 1) % prepositions.length], ctx);
      const gerundV = this.conjugateVerb(v, "It", "gerund");
      const nominalRaw = this.nominalizeConcept(clean);
      const nominalSubject = formatSubjNP(nominalRaw, false);
      const conjV2 = this.conjugateVerb(v2, nominalSubject, "present");
      const npPrimary = formatObjNP(primaryObj, adj);
      const npRelated = formatObjNP(relatedObj, "");

      const isActionGoal = /^(review|catalog|survey|verify|investigate|analyze|synthesize|deduce|explore|evaluate)\b/i.test(clean);
      const sent2 = isActionGoal
        ? `Through ${npPrimary}, ${nominalSubject} ${conjV2} ${npRelated} ${prep} ${ctx}.`
        : `By ${gerundV} ${npPrimary}, ${nominalSubject} ${conjV2} ${npRelated} ${prep} ${ctx}.`;
      candidates.push({ archetype: "CausalImplication", text: sent2, mainVerb: v2, gerundVerb: v, ctxUsed: ctx });
    }

    // Archetype 3: Genus-Differentia Foundation
    const participleAdverbs = ["thereby", "thus", "effectively", "consequently", "progressively", "systematically"];
    const participleEndings = [
      "establishing balanced coherence",
      "supporting consistent stability",
      "preserving structural fidelity",
      "reinforcing systemic integration",
      "consolidating causal precision",
      "sustaining adaptive equilibrium"
    ];
    const availPartAdvs = usedPartAdvSet
      ? participleAdverbs.filter((a) => !usedPartAdvSet.has(a))
      : participleAdverbs;
    const partAdvPool = availPartAdvs.length > 0 ? availPartAdvs : participleAdverbs;
    const availPartEndings = usedPartEndSet
      ? participleEndings.filter((e) => !usedPartEndSet.has(e))
      : participleEndings;
    const partEndPool = availPartEndings.length > 0 ? availPartEndings : participleEndings;
    const availCoreNouns = usedCoreNounSet
      ? coreNouns.filter((n) => !usedCoreNounSet.has(String(n).toLowerCase()))
      : coreNouns;
    const coreNounPool = availCoreNouns.length > 0 ? availCoreNouns : coreNouns;

    for (let i = 0; i < Math.min(2, coreNounPool.length); i++) {
      const idxBase = stepOffset * 2 + i;
      const cn = coreNounPool[i % coreNounPool.length];
      const v = pickUnusedVerb(idxBase + 3, "function", cn);
      const ending = partEndPool[idxBase % partEndPool.length];
      const conn = pickNonEchoAdv(idxBase, partAdvPool, cn, v, ending);
      const adj = pickNonEchoAdj(idxBase, cn, v, conn, ending);
      const fnVerb = this.conjugateVerb("function", lowSubj, "present");
      const relVerb = this.conjugateVerb(v, cn, "present");
      const npCore = formatObjNP(cn, adj);
      const npPrimary = formatObjNP(primaryObj, "");

      const sent3 = `${capSubj} ${fnVerb} as ${npCore} that ${relVerb} ${npPrimary}, ${conn} ${ending}.`;
      candidates.push({
        archetype: "GenusDifferentia",
        text: sent3,
        participleEnding: ending,
        participleAdverb: conn,
        coreNoun: cn,
        mainVerb: v,
      });
    }

    // Archetype 4: Relational & Reciprocal Interaction
    if (related.length > 0) {
      const relConceptRaw = related[stepOffset % related.length];
      const relConcept = formatSubjNP(relConceptRaw, false);
      const v = pickUnusedVerb(stepOffset * 2 + 4, "", relConceptRaw);
      const ctx = contexts[stepOffset % contexts.length];
      const adj = pickNonEchoAdj(stepOffset, relConceptRaw, v, ctx);
      const prep = compatPrep(prepositions[stepOffset % prepositions.length], ctx);
      const conjV = this.conjugateVerb(v, lowSubj, "present");
      const npPrimary = formatObjNP(primaryObj, adj);

      const sent4 = `In relation to ${relConcept}, ${lowSubj} actively ${conjV} ${npPrimary} ${prep} ${ctx}.`;
      candidates.push({ archetype: "RelationalReciprocal", text: sent4, mainVerb: v, ctxUsed: ctx });
    }

    // Archetype 5: Modal & Emergent Epistemic Insight
    {
      const v = pickUnusedVerb(stepOffset * 2 + 5, "", "systematically");
      const ctx = contexts[(stepOffset + 1) % contexts.length];
      const adj = pickNonEchoAdj(stepOffset, v, "systematically", ctx);
      const prep = compatPrep(prepositions[(stepOffset + 1) % prepositions.length], ctx);
      const conjV = this.conjugateVerb(v, lowSubj, "present");
      const npPrimary = formatObjNP(primaryObj, "");

      const sent5 = `${capSubj} systematically ${conjV} ${npPrimary}, demonstrating how ${adj} invariants emerge ${prep} ${ctx}.`;
      candidates.push({ archetype: "ModalEpistemic", text: sent5, mainVerb: v, ctxUsed: ctx });
    }

    // Suppress unused variable hint when usedArchSet is reserved for scoring caller
    void usedArchSet;
    return candidates;
  }

  static _extractAnalyticalCloudSubject(raw) {
    if (!raw || typeof raw !== "string") return { subject: "", secondaryConcepts: [] };
    let s = this.extractFocalTopicPhrase(raw) || this.sanitizeConceptLabel(raw);
    if (!s) return { subject: "", secondaryConcepts: [] };

    const isComparison = /^(?:compare|contrast)\b/i.test(raw.trim());
    const prefixes = [
      /^what\s+(?:happens|occurs|takes\s+place)\s+(?:when|if)\s+/i,
      /^what\s+(?:is|are)\s+(?:the\s+(?:role|effect|impact|relationship)\s+of\s+)?/i,
      /^(?:how|why|when|where|which)\s+(?:does|do|did|can|could|would|should|will|is|are|was|were)\s+/i,
      /^(?:how|why|when|where|what)\s+/i,
      /^(?:compare|contrast)\s+(?:between\s+)?/i,
      /^(?:describe|explain|analyze|clarify|summarize|discuss|evaluate|assess)\s+(?:how|why|what|when|where|which)?\s*/i,
      /^(?:a|an|the)\s+/i
    ];
    for (let pass = 0; pass < 4; pass++) {
      let changed = false;
      for (const re of prefixes) {
        const next = s.replace(re, "").trim();
        if (next && next !== s) {
          s = next;
          changed = true;
        }
      }
      if (!changed) break;
    }

    const secondaryConcepts = [];
    const pushSecondary = (cand) => {
      const cleaned = this.sanitizeConceptLabel(cand || "")
        .replace(/^(?:on|upon|to|for|into|over|within|across|with|and)\s+/i, "")
        .replace(/^(?:a|an|the)\s+/i, "")
        .trim();
      if (cleaned && cleaned.length >= 3 && this._isValidNominalConcept(cleaned)) {
        if (!secondaryConcepts.some((x) => x.toLowerCase() === cleaned.toLowerCase())) {
          secondaryConcepts.push(cleaned);
        }
      }
    };

    if (isComparison) {
      const compMatch = s.match(/^(.+?)\s+(?:with|versus|vs\.?)\s+(.+)$/i);
      if (compMatch && compMatch[1]) {
        const left = compMatch[1].trim();
        const right = compMatch[2]?.trim();
        if (left.split(/\s+/).length >= 1 && this._isValidNominalConcept(left)) {
          if (right) pushSecondary(right);
          return { subject: left, secondaryConcepts };
        }
      }
    }

    const finiteClauseVerbRe = /^(?:act|acts|acted|matter|matters|mattered|shape|shapes|shaped|resolve|resolves|resolved|determine|determines|determined|govern|governs|governed|drive|drives|drove|affect|affects|affected|allow|allows|allowed|modulate|modulates|modulated|constrain|constrains|constrained|dissolve|dissolves|preserve|preserves|enable|enables|prevent|prevents|produce|produces|generate|generates|cause|causes|reduce|reduces|stabilize|stabilizes|transform|transforms|require|requires|improve|improves|create|creates|interact|interacts|bridge|bridges|regulate|regulates|coordinate|coordinates|influence|influences|occur|occurs|happen|happens)$/i;
    const tokens = s.replace(/[?!.,;]+$/g, "").split(/\s+/).filter(Boolean);
    if (tokens.length >= 3) {
      const verbIdx = tokens.findIndex((w, idx) => idx >= 1 && idx < tokens.length - 1 && finiteClauseVerbRe.test(w));
      if (verbIdx >= 1) {
        const left = tokens.slice(0, verbIdx).join(" ").trim();
        const right = tokens.slice(verbIdx + 1).join(" ").trim();
        if (left.split(/\s+/).length >= 2 && this._isValidNominalConcept(left)) {
          if (right) pushSecondary(right);
          return { subject: left, secondaryConcepts };
        }
      }
    }

    const cleanS = this.sanitizeConceptLabel(s);
    return {
      subject: this._isValidNominalConcept(cleanS) ? cleanS : "",
      secondaryConcepts
    };
  }

  /**
   * Synthesizes complex, articulate natural language sentences with multi-structure candidate generation,
   * objective epistemic proofing, and iterative syntactic refinement.
   * @param {string} concept Focal concept
   * @param {Object} [graphManager] Agent knowledge graph manager
   * @param {Object} [context] Context metrics and properties
   * @returns {string} Articulate, multi-clause natural language thought/explanation
   */
  static synthesizeFromGrammaticalCloud(concept, graphManager = null, context = {}) {
    if (!concept || typeof concept !== "string") return "I am reflecting on active cognitive state.";
    let normalizedSubject = concept.trim();
    const extractedSecondary = [];
    if (
      /^(?:(?:how|why|what|when|where|which)\b|(?:compare|contrast)\s+|(?:describe|explain|analyze|clarify|summarize|discuss|evaluate|assess)\s+(?:how|why|what|when|where|which|between)\b)/i.test(normalizedSubject)
    ) {
      const analytical = this._extractAnalyticalCloudSubject(normalizedSubject);
      if (analytical.subject && analytical.subject.length >= 3) {
        normalizedSubject = analytical.subject;
        for (const sc of analytical.secondaryConcepts) {
          if (sc.toLowerCase() !== normalizedSubject.toLowerCase()) {
            extractedSecondary.push(sc);
          }
        }
      } else if (/^(?:how|why|what|when|where|which)\s+(?:do|does|did|is|are|can|could|would|should|will|happens|occurs)\b/i.test(normalizedSubject)) {
        const extracted = this.extractFocalTopicPhrase(normalizedSubject);
        if (extracted && extracted.length >= 3) {
          normalizedSubject = extracted;
        }
      }
    }
    const clean = this._groundAdjectivalConcept(normalizedSubject, true);
    const cap = this.capitalize(clean);
    const effectiveContext = extractedSecondary.length > 0
      ? {
          ...context,
          contextTokens: [
            ...new Set([
              ...(Array.isArray(context.contextTokens) ? context.contextTokens : []),
              ...extractedSecondary
            ])
          ]
        }
      : context;
    if (effectiveContext && effectiveContext.strictGrounding === true) {
      const grounded = this._getGroundedExplanation(clean);
      if (grounded) return grounded;
      const focal = this.extractFocalTopicPhrase(concept);
      const probeTopics = focal && focal.toLowerCase() !== clean.toLowerCase() ? [clean, focal] : [clean];
      const verifiedRels = this.collectVerifiedGraphRelations(probeTopics, graphManager, 3);
      return this.synthesizeEpistemicFallback(concept, probeTopics, verifiedRels, effectiveContext);
    }

    // 1. Generate structural candidates across multiple CxG archetypes
    const candidates = this.generateSentenceCandidates(clean, graphManager, effectiveContext);
    if (candidates.length === 0) {
      return this.synthesizeEpistemicFallback(concept, [clean], [], effectiveContext);
    }

    // Target SDR for semantic fidelity evaluation
    const targetSDR = SDR.simHash(clean);
    const usedArchSet = context.usedArchetypes instanceof Set ? context.usedArchetypes : null;
    const usedPartEndSet = context.usedParticipleEndings instanceof Set ? context.usedParticipleEndings : null;
    const usedPartAdvSet = context.usedParticipleAdverbs instanceof Set ? context.usedParticipleAdverbs : null;
    const usedCoreNounSet = context.usedCoreNouns instanceof Set ? context.usedCoreNouns : null;
    const usedVerbSet = context.usedPrimaryVerbs instanceof Set ? context.usedPrimaryVerbs : null;
    const usedClauseSet = context.usedClauseNGrams instanceof Set ? context.usedClauseNGrams : null;
    const usedCtxSet = context.usedContexts instanceof Set ? context.usedContexts : null;

    const verbKeyFn = (v) => {
      const first = String(v || "").trim().toLowerCase().split(/\s+/)[0];
      return first ? this.getVerbLemma(first) : "";
    };
    let bestCandidate = null;
    let bestCandObj = null;
    let bestScore = -Infinity;

    for (const cand of candidates) {
      const refined = this.refineSentence(cand.text, clean, context);
      const quality = this.evaluateSentenceQuality(refined, clean, targetSDR, context);
      let effectiveScore = quality.overallScore;
      const candWords = refined.toLowerCase().replace(/[^a-z\s]/g, " ").split(/\s+/).filter((w) => w.length >= 5);
      const seenCandStems = new Set();
      let stemEchoHits = 0;
      for (const cw of candWords) {
        const st = cw.slice(0, 5);
        if (seenCandStems.has(st)) stemEchoHits++;
        else seenCandStems.add(st);
      }
      if (stemEchoHits > 0) {
        effectiveScore -= 1.80 * stemEchoHits;
      }
      if (usedArchSet && usedArchSet.has(cand.archetype)) {
        effectiveScore -= 0.70;
      }
      if (cand.participleEnding && usedPartEndSet && usedPartEndSet.has(cand.participleEnding)) {
        effectiveScore -= 1.25;
      }
      if (cand.participleAdverb && usedPartAdvSet && usedPartAdvSet.has(cand.participleAdverb)) {
        effectiveScore -= 0.35;
      }
      if (cand.coreNoun && usedCoreNounSet && usedCoreNounSet.has(cand.coreNoun.toLowerCase())) {
        effectiveScore -= 0.25;
      }
      const mKey = verbKeyFn(cand.mainVerb);
      const gKey = verbKeyFn(cand.gerundVerb);
      if ((mKey && usedVerbSet && usedVerbSet.has(mKey)) || (gKey && usedVerbSet && usedVerbSet.has(gKey))) {
        effectiveScore -= 0.65;
      }
      if (usedClauseSet) {
        const sigs = this._extractClauseSignatures(refined);
        let dupSigCount = 0;
        for (const sig of sigs) {
          if (usedClauseSet.has(sig)) dupSigCount++;
        }
        if (dupSigCount > 0) {
          effectiveScore -= 0.90 * dupSigCount;
        }
      }
      if (effectiveScore > bestScore) {
        bestScore = effectiveScore;
        bestCandidate = refined;
        bestCandObj = cand;
      }
    }

    SDR.release(targetSDR);

    const primarySentence = bestCandidate || this.refineSentence(candidates[0].text, clean, context);
    const chosenCand = bestCandObj || candidates[0];
    if (chosenCand) {
      if (usedArchSet && chosenCand.archetype) usedArchSet.add(chosenCand.archetype);
      if (usedPartEndSet && chosenCand.participleEnding) usedPartEndSet.add(chosenCand.participleEnding);
      if (usedPartAdvSet && chosenCand.participleAdverb) usedPartAdvSet.add(chosenCand.participleAdverb);
      if (usedCoreNounSet && chosenCand.coreNoun) usedCoreNounSet.add(chosenCand.coreNoun.toLowerCase());
      if (usedVerbSet && chosenCand.mainVerb) usedVerbSet.add(verbKeyFn(chosenCand.mainVerb));
      if (usedVerbSet && chosenCand.gerundVerb) usedVerbSet.add(verbKeyFn(chosenCand.gerundVerb));
      if (usedCtxSet && chosenCand.ctxUsed) usedCtxSet.add(chosenCand.ctxUsed.toLowerCase());
    }
    if (usedClauseSet) {
      for (const sig of this._extractClauseSignatures(primarySentence)) {
        usedClauseSet.add(sig);
      }
    }

    // 3. Attach secondary consequential clause or sentence if rich context/multi-sentence thought is appropriate
    const clouds = BitwiseSemanticCloud.distillGrammaticalClouds(clean, graphManager, context);
    const sentences = [primarySentence];

    {
      const stepIdx = typeof context.stepIndex === "number" ? context.stepIndex : 0;
      const cleanLow = clean.toLowerCase();
      const groundedLow = this._groundAdjectivalConcept(clean, true).toLowerCase();
      const normalizeOther = (tok) => this._groundAdjectivalConcept(tok, false);
      const isOffDomain2 = (tok) =>
        String(tok || "")
          .toLowerCase()
          .split(/[\s_-]+/)
          .some((w) => this._OFF_DOMAIN_LEXICAL_BLOCKLIST.has(w));
      const stemStop2 = new Set(["with", "from", "that", "this", "into", "over", "within", "across", "through", "about", "under", "between"]);
      const getStems2 = (txt) =>
        String(txt || "")
          .toLowerCase()
          .replace(/[^a-z\s]/g, " ")
          .split(/\s+/)
          .filter((w) => w.length >= 4 && !stemStop2.has(w))
          .map((w) => w.slice(0, Math.min(w.length, 5)));
      const ctxPool = Array.isArray(context.contextTokens)
        ? context.contextTokens
            .filter(c => c && typeof c === "string" && c.trim().length >= 3 && !isOffDomain2(c) && this._isValidNominalConcept(c) && c.toLowerCase() !== cleanLow && c.toLowerCase() !== groundedLow)
            .map(normalizeOther)
            .filter(c => this._isValidNominalConcept(c))
        : [];
      const fallbackSecondary = ["state trajectories", "structural relations", "causal patterns", "empirical dynamics", "boundary conditions"];
      const rawRelated = (clouds.relatedConcepts && clouds.relatedConcepts.length > 0) ? clouds.relatedConcepts : fallbackSecondary;
      const cloudPool = [...rawRelated, ...fallbackSecondary]
        .filter(c => c && typeof c === "string" && !isOffDomain2(c) && c.toLowerCase() !== cleanLow && c.toLowerCase() !== groundedLow)
        .map(c => c.replace(/[,;]+$/, "").trim())
        .filter(c => c.length >= 3 && !isOffDomain2(c) && this._isValidNominalConcept(c))
        .map(normalizeOther)
        .filter(c => this._isValidNominalConcept(c));
      const deepFallbackSecondary = [
        "empirical stability",
        "coherent invariants",
        "feedback equilibrium",
        "latent structure",
        "adaptive convergence",
        "causal regularity"
      ];
      const merged = [];
      const seenOtherStems = new Set(getStems2(clean));
      for (const item of [...ctxPool, ...cloudPool]) {
        const iLow = item.toLowerCase();
        if (merged.some((m) => m.toLowerCase() === iLow)) continue;
        const itemStems = getStems2(item);
        if (itemStems.some((st) => seenOtherStems.has(st))) continue;
        for (const st of itemStems) seenOtherStems.add(st);
        merged.push(item);
      }
      if (merged.length === 0) {
        for (const df of deepFallbackSecondary) {
          const itemStems = getStems2(df);
          if (!itemStems.some((st) => seenOtherStems.has(st))) {
            merged.push(df);
            break;
          }
        }
        if (merged.length === 0) merged.push("coherent invariants");
      }
      const otherConcepts = merged.slice(0, 2);

      if (otherConcepts.length > 0) {
        const distinctConns = ["Specifically", "In addition", "Furthermore", "Notably", "Consequently", "Correspondingly", "Simultaneously"];
        const connPool = clouds.connectives.filter(Boolean);
        const primaryLower = primarySentence.toLowerCase();
        const usedContexts = context.usedContexts instanceof Set ? context.usedContexts : new Set();
        const usedConnectives = context.usedConnectives instanceof Set ? context.usedConnectives : new Set();
        const fallbackContexts2 = [
          "active inferential reasoning",
          "empirical physical reality",
          "systemic causal models",
          "distributed relational structure",
          "structured domain dynamics",
          "coupled equilibrium systems"
        ];
        const ctx2Pool = [...new Set([...(clouds.contexts || []), ...fallbackContexts2])];
        for (const candCtx of ctx2Pool) {
          if (primaryLower.includes(candCtx.toLowerCase())) {
            usedContexts.add(candCtx.toLowerCase());
          }
        }
        const isUnusedConn = (c) => {
          const esc = String(c).trim().toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
          return esc.length > 0 && !usedConnectives.has(esc) && !new RegExp(`\\b${esc}\\b`, "i").test(primaryLower);
        };
        const orderedConns = (stepIdx === 0
          ? [...connPool, ...distinctConns]
          : [distinctConns[(stepIdx + 1) % distinctConns.length], ...distinctConns, ...connPool]
        ).filter((c, idx, arr) => c && arr.indexOf(c) === idx);
        const subjClashSet = new Set([
          ...getStems2(clean),
          ...getStems2(otherConcepts.join(" ")),
        ]);
        const subjectVariants = [
          "this dynamic",
          "this structural coupling",
          "such relational feedback",
          "its equilibrium pattern",
          "this mechanism"
        ];
        const secondaryVerbPool = [
          ...new Set([
            ...(clouds.verbs || []),
            "interacts with", "governs", "modulates", "transforms", "structures",
            "coordinates", "regulates", "stabilizes", "calibrates", "integrates",
            "shapes", "bridges", "constrains", "synchronizes", "reinforces"
          ])
        ];
        const chosenMainStem = verbKeyFn(chosenCand?.mainVerb);
        const chosenGerundStem = verbKeyFn(chosenCand?.gerundVerb);
        const primarySigs = this._extractClauseSignatures(primarySentence);

        const formatOther = (oc) => {
          const trimmedOc = String(oc || "").trim();
          const ocNoPrep = trimmedOc.replace(/\s+(?:of|in|for|across|within|through|between|to|from)\b.*$/i, "").trim();
          const isPluralOrUnc =
            this.isPluralSubject(ocNoPrep) ||
            this._isUncountableNP(ocNoPrep);
          if (isPluralOrUnc || /^(?:a|an|the|this|that)\s+/i.test(trimmedOc)) return trimmedOc;
          const artOc = this.getArticle(trimmedOc);
          return artOc ? `${artOc} ${trimmedOc}` : trimmedOc;
        };
        const formattedOthers = otherConcepts.map(formatOther);

        let selectedSecondary = null;
        let selectedSecSigs = null;
        let selectedConn = null;
        let selectedVerb2 = null;
        let selectedCtx2 = null;

        for (let attempt = 0; attempt < 6; attempt++) {
          const candConn =
            orderedConns.filter(isUnusedConn)[attempt] ||
            distinctConns[(stepIdx + attempt) % distinctConns.length];

          let dynSubj = subjectVariants[(stepIdx + attempt) % subjectVariants.length];
          for (let off = 0; off < subjectVariants.length; off++) {
            const candSubj = subjectVariants[(stepIdx + attempt + off) % subjectVariants.length];
            if (!getStems2(candSubj).some((st) => subjClashSet.has(st))) {
              dynSubj = candSubj;
              break;
            }
          }

          let verb2 = secondaryVerbPool[(1 + stepIdx + attempt) % secondaryVerbPool.length];
          for (let off = 0; off < secondaryVerbPool.length; off++) {
            const candV = secondaryVerbPool[(1 + stepIdx + attempt + off) % secondaryVerbPool.length];
            const k = verbKeyFn(candV);
            if (!k) continue;
            if (usedVerbSet && usedVerbSet.has(k)) continue;
            if (k === chosenMainStem || k === chosenGerundStem) continue;
            if (new RegExp(`\\b${k}(?:s|es|ed|ing)?\\b`, "i").test(primaryLower)) continue;
            verb2 = candV;
            break;
          }
          const conjVerb2 = this.conjugateVerb(verb2, dynSubj, "present");

          const clauseStemSet = new Set([
            ...getStems2(clean),
            ...getStems2(dynSubj),
            ...getStems2(otherConcepts.join(" ")),
            ...getStems2(primarySentence),
          ]);
          const hasCtxStemEcho = (cand) => getStems2(cand).some((st) => clauseStemSet.has(st));

          const startCtxIdx = (1 + stepIdx + attempt) % ctx2Pool.length;
          let ctx2 = null;
          for (let offset = 0; offset < ctx2Pool.length; offset++) {
            const candidateCtx = ctx2Pool[(startCtxIdx + offset) % ctx2Pool.length];
            const lowCtx = candidateCtx.toLowerCase();
            if (!usedContexts.has(lowCtx) && !primaryLower.includes(lowCtx) && !hasCtxStemEcho(candidateCtx)) {
              ctx2 = candidateCtx;
              break;
            }
          }
          if (!ctx2) {
            for (let offset = 0; offset < ctx2Pool.length; offset++) {
              const candidateCtx = ctx2Pool[(startCtxIdx + offset) % ctx2Pool.length];
              if (!hasCtxStemEcho(candidateCtx)) {
                ctx2 = candidateCtx;
                break;
              }
            }
          }
          if (!ctx2) ctx2 = ctx2Pool[startCtxIdx];

          let prep2 = clouds.prepositions.length > 1
            ? clouds.prepositions[(1 + stepIdx + attempt) % clouds.prepositions.length]
            : "within";
          if (prep2 === "during" && !/(?:states|cycles|execution|sleep|processes|time)$/i.test(ctx2)) {
            prep2 = "within";
          }

          const secondaryRaw = `${this.capitalize(candConn)}, ${dynSubj} ${conjVerb2} ${formattedOthers.join(" and ")} ${prep2} ${ctx2}.`;
          const secondaryRefined = this.refineSentence(secondaryRaw, clean, context);
          const secSigs = this._extractClauseSignatures(secondaryRefined);
          let hasDupClause = false;
          for (const sig of secSigs) {
            if (primarySigs.has(sig) || (usedClauseSet && usedClauseSet.has(sig))) {
              hasDupClause = true;
              break;
            }
          }
          if (!hasDupClause) {
            selectedSecondary = secondaryRefined;
            selectedSecSigs = secSigs;
            selectedConn = candConn;
            selectedVerb2 = verb2;
            selectedCtx2 = ctx2;
            break;
          }
        }

        if (selectedSecondary) {
          sentences.push(selectedSecondary);
          usedConnectives.add(selectedConn.toLowerCase());
          usedContexts.add(selectedCtx2.toLowerCase());
          if (usedClauseSet && selectedSecSigs) {
            for (const sig of selectedSecSigs) usedClauseSet.add(sig);
          }
          if (usedVerbSet && selectedVerb2) usedVerbSet.add(verbKeyFn(selectedVerb2));
        }
      }
    }

    return sentences.join(" ");
  }

  /**
   * Synthesizes an articulate natural language thought across multiple iterative revision rounds,
   * selecting and refining the highest-scoring candidate with verified epistemic proof.
   * @param {string} concept Focal concept
   * @param {Object} [graphManager] Knowledge graph manager
   * @param {Object} [context] Context options
   * @param {number} [maxRounds=3] Maximum proof-revision rounds
   * @returns {string} Articulate verified thought
   */
  static synthesizeMultiRoundThought(concept, graphManager = null, context = {}, maxRounds = 3) {
    if (!concept || typeof concept !== "string") return "Cognitive state is coherent.";
    const clean = concept.trim();

    const cloneSet = (s) => (s instanceof Set ? new Set(s) : undefined);
    const makeTrialCtx = (round) => Object.assign({}, context, {
      revisionRound: round,
      usedArchetypes: cloneSet(context.usedArchetypes),
      usedParticipleEndings: cloneSet(context.usedParticipleEndings),
      usedParticipleAdverbs: cloneSet(context.usedParticipleAdverbs),
      usedCoreNouns: cloneSet(context.usedCoreNouns),
      usedPrimaryVerbs: cloneSet(context.usedPrimaryVerbs),
      usedClauseNGrams: cloneSet(context.usedClauseNGrams),
      usedContexts: cloneSet(context.usedContexts),
      usedConnectives: cloneSet(context.usedConnectives),
    });

    const rankThought = (text, ctx) => {
      const base = this.evaluateSentenceQuality(text, clean, null, ctx).overallScore;
      if (context && context.strictGrounding === true) return base;
      const sentCount = String(text || "").split(/[.!?]+/).filter((s) => s.trim().length > 4).length;
      return base + (sentCount >= 2 ? 0.2 : -0.4);
    };

    let bestTrialCtx = makeTrialCtx(0);
    let currentBest = this.synthesizeFromGrammaticalCloud(clean, graphManager, bestTrialCtx);
    let currentScore = rankThought(currentBest, bestTrialCtx);

    for (let round = 1; round < maxRounds; round++) {
      const candidateContext = makeTrialCtx(round);
      const candidate = this.synthesizeFromGrammaticalCloud(clean, graphManager, candidateContext);
      const score = rankThought(candidate, candidateContext);

      if (score > currentScore) {
        currentBest = candidate;
        currentScore = score;
        bestTrialCtx = candidateContext;
      }
    }

    for (const key of ["usedArchetypes", "usedParticipleEndings", "usedParticipleAdverbs", "usedCoreNouns", "usedPrimaryVerbs", "usedClauseNGrams", "usedContexts", "usedConnectives"]) {
      if (context[key] instanceof Set && bestTrialCtx[key] instanceof Set) {
        for (const val of bestTrialCtx[key]) context[key].add(val);
      }
    }

    return currentBest;
  }

  /**
   * Synthesizes a multi-dimensional, articulate natural language explanation for a concept,
   * drawing from graph relations, taxonomy, causal dynamics, mereology, and semantic cloud properties.
   * @param {string} concept Label of the concept
   * @param {Object|null} node Concept node in graph
   * @param {Object} options Configuration & context options
   * @returns {string} Articulate conceptual explanation
   */
  static synthesizeExplanation(concept, node = null, options = {}) {
    if (!concept || typeof concept !== "string") return "Invalid conceptual input.";

    const extracted = this.extractFocalTopicPhrase(concept);
    const cleanConcept = (extracted || concept.trim()).toLowerCase();
    const grounded = this._getGroundedExplanation(cleanConcept);
    if (grounded) return grounded;

    const capConcept = this.capitalize(cleanConcept);

    const isA = [];
    const causes = [];
    const causedBy = [];
    const prototypes = [];
    const synonyms = [];
    const components = [];
    const contains = [];
    const analogies = [];
    const contrasts = [];
    const properties = [];
    let neighborNames = [];

    if (node && node.oIds) {
      if (node.oNames && Array.isArray(node.oNames)) {
        neighborNames = node.oNames.filter(n => typeof n === "string" && n.toLowerCase() !== cleanConcept.toLowerCase());
      }
      for (let i = 0; i < node.oIds.length; i++) {
        const rel = (node.oRels && typeof node.oRels[i] === "string") ? node.oRels[i] : "assoc";
        const target = node.oNames ? node.oNames[i] : null;
        if (!target || typeof target !== "string" || target.toLowerCase() === cleanConcept.toLowerCase()) continue;

        if (rel === "is_singular" || rel === "is_all" || rel === "is_a" || rel === "instance_of") {
          isA.push(target);
        } else if (rel === "causes" || rel === "triggers" || rel === "leads_to") {
          causes.push(target);
        } else if (rel === "caused_by" || rel === "results_from" || rel === "derived_from") {
          causedBy.push(target);
        } else if (rel === "semantic_prototype") {
          prototypes.push(target);
        } else if (rel === "synonymous_octet" || rel === "synonym") {
          synonyms.push(target);
        } else if (rel === "part_of" || rel === "component_of") {
          components.push(target);
        } else if (rel === "has_part" || rel === "contains" || rel === "comprises") {
          contains.push(target);
        } else if (rel === "analogous_to" || rel === "similar_to") {
          analogies.push(target);
        } else if (rel === "opposite_of" || rel === "contradicts") {
          contrasts.push(target);
        } else if (rel.startsWith("is_")) {
          properties.push(rel.replace("is_", "") + " " + target);
        }
      }
    }

    const description = this.realizeConceptDescription(cleanConcept, {
      isA,
      causes,
      causedBy,
      prototypes,
      synonyms,
      components,
      contains,
      analogies,
      contrasts,
      properties,
      neighbors: neighborNames
    }, node ? node.sdr : null, options);

    return description;
  }

  /**
   * Synthesizes an articulate, rigorous comparative discourse between two concepts.
   * Evaluates shared taxonomic roots, causal divergence, and semantic distance.
   * @param {string} conceptA 
   * @param {string} conceptB 
   * @param {Object} [nodeA] 
   * @param {Object} [nodeB] 
   * @param {number} [similarity] 
   * @returns {string} Articulate comparative discourse
   */
  static synthesizeComparison(conceptA, conceptB, nodeA = null, nodeB = null, similarity = 0.5) {
    const capA = this.capitalize(conceptA || "First Concept");
    const capB = this.capitalize(conceptB || "Second Concept");
    const simPct = (similarity * 100).toFixed(1);

    const sentences = [];

    // Header & Similarity Rating
    let intro = `When comparing ${capA} and ${capB}, I observe a semantic similarity of approximately ${simPct}%.`;

    // 1. Common Ground / Core Overlap
    const sharedFeatures = [];
    if (nodeA && nodeB && nodeA.oNames && nodeB.oNames) {
      const setB = new Set(nodeB.oNames.map(n => (n || "").toLowerCase()));
      for (const n of nodeA.oNames) {
        if (n && setB.has(n.toLowerCase())) {
          sharedFeatures.push(n);
        }
      }
    }

    if (similarity > 0.7) {
      intro += ` They share deep structural congruence and operate within closely related domains.`;
    } else if (similarity > 0.4) {
      intro += ` While they have distinct functional roles, they exhibit moderate conceptual overlap.`;
    } else {
      intro += ` They represent largely distinct dimensions in my knowledge base, with minimal direct overlap.`;
    }
    sentences.push(intro);

    if (sharedFeatures.length > 0) {
      sentences.push(`Both concepts share meaningful connections to ${sharedFeatures.slice(0, 5).join(", ")}.`);
    }

    // 2. Key Distinctions
    const relsA = nodeA?.oNames?.slice(0, 3)?.join(", ") || "specific independent attributes";
    const relsB = nodeB?.oNames?.slice(0, 3)?.join(", ") || "other distinct features";
    sentences.push(`To highlight their differences, ${capA} is primarily associated with ${relsA}, whereas ${capB} connects predominantly with ${relsB}.`);

    // 3. Synthesis / Conclusion
    sentences.push(`In my logical reasoning, I treat ${capA} and ${capB} as ${similarity > 0.6 ? "closely related counterparts" : "distinct entities with separate contextual boundaries"}.`);

    return sentences.join(" ");
  }

  /**
   * Synthesizes a natural language solution to a proportional analogy (A is to B as C is to D).
   * @param {string} a Base domain source
   * @param {string} b Base domain target
   * @param {string} c Target domain source
   * @param {string|null} result Inferred target domain counterpart (D)
   * @param {string} method Method used ("symbolic", "vsa", "hybrid")
   * @param {number} confidence Estimated confidence score (0 to 1)
   * @returns {string} Articulate natural language solution
   */
  static synthesizeAnalogySolution(a, b, c, result, method = "vsa", confidence = 0.85) {
    const cleanA = this.sanitizeConceptLabel(a);
    const cleanB = this.sanitizeConceptLabel(b);
    const cleanC = this.sanitizeConceptLabel(c);
    const cleanD = result ? this.sanitizeConceptLabel(result) : null;

    const capA = cleanA.split(/\s+/).map(w => this.capitalize(w)).join(" ");
    const capB = cleanB.split(/\s+/).map(w => this.capitalize(w)).join(" ");
    const capC = cleanC.split(/\s+/).map(w => this.capitalize(w)).join(" ");

    if (cleanD) {
      const capD = cleanD.split(/\s+/).map(w => this.capitalize(w)).join(" ");
      const confPct = Math.round(confidence * 100);
      let text = `By analogical structure mapping, **${capA}** is to **${capB}** as **${capC}** is to **${capD}**.`;
      if (method === "symbolic") {
        text += ` The structural relation connecting ${cleanA} to ${cleanB} maps directly to ${cleanC} and ${cleanD} within the semantic graph.`;
      } else {
        text += ` This alignment was derived via hyperdimensional vector unbinding and Poincaré geodesic projection (confidence: ${confPct}%).`;
      }
      return text;
    }

    return `I analyzed the analogy '${capA} is to ${capB} as ${capC} is to ?' across my relational knowledge base. While ${cleanA} structurally transforms into ${cleanB}, an exact corresponding node for ${cleanC} is currently indeterminate in my knowledge graph.`;
  }

  /**
   * Synthesizes an articulate description of a Fauconnier & Turner 4-Space conceptual blend.
   * @param {string} concept1 First input space
   * @param {string} concept2 Second input space
   * @param {Object} blendData Blend result { blendName, genericSchema, emergentFeatures, coherenceScore }
   * @returns {string} Articulate description of the conceptual blend
   */
  static synthesizeConceptualBlend(concept1, concept2, blendData = {}) {
    const clean1 = this.sanitizeConceptLabel(concept1);
    const clean2 = this.sanitizeConceptLabel(concept2);
    const cap1 = clean1.split(/\s+/).map(w => this.capitalize(w)).join(" ");
    const cap2 = clean2.split(/\s+/).map(w => this.capitalize(w)).join(" ");

    const rawBlendName = blendData.blendName || `${cap1} × ${cap2}`;
    const blendName = this.sanitizeConceptLabel(rawBlendName).split(/\s+/).map(w => this.capitalize(w)).join(" ");
    const coherence = blendData.coherenceScore != null ? Math.round(blendData.coherenceScore * 100) : 80;
    const emergent = blendData.emergentFeatures && blendData.emergentFeatures.length > 0
      ? blendData.emergentFeatures.map(f => this.sanitizeConceptLabel(f)).join(", ")
      : "novel hybrid conceptual invariants";

    return `A 4-space conceptual blend of **${cap1}** and **${cap2}** produces the emergent composite space **${blendName}**:\n` +
      `• **Generic Schema**: Common categorical intersection abstracting shared structure between ${clean1} and ${clean2}.\n` +
      `• **Selective Projections**: Transports salient relational topologies from both input domains.\n` +
      `• **Emergent Properties**: ${emergent} (Coherence: ${coherence}% via Hopfield energy settling).`;
  }

  /**
   * Synthesizes discovered semantic analogies for a given concept.
   * @param {string} concept
   * @param {Array<Object>} analogies
   * @returns {string}
   */
  static synthesizeSemanticAnalogy(concept, analogies = []) {
    const clean = this.sanitizeConceptLabel(concept);
    const cap = clean.split(/\s+/).map(w => this.capitalize(w)).join(" ");
    if (!analogies || analogies.length === 0) {
      return `I analyzed the structural topology of **${cap}**, but no sufficiently high-confidence structural analogies were identified in the current graph.`;
    }

    const items = analogies.slice(0, 3).map(a => {
      const match = this.sanitizeConceptLabel(a.match || a.concept || a.target);
      const capMatch = match.split(/\s+/).map(w => this.capitalize(w)).join(" ");
      const sim = a.similarity || a.score || 0.7;
      return `• **${capMatch}**: Structurally isomorphic with approximately ${Math.round(sim * 100)}% topological congruence.`;
    });

    return `Structural analogies discovered for **${cap}** based on relational graph topology:\n${items.join("\n")}`;
  }

  /**
   * Synthesizes an articulate, natural language explanation of the relationship between two concepts.
   * Examines direct relations, causal links, taxonomic ties, shared neighbors, shortest graph path, and vector similarity.
   * @param {string} conceptA First concept
   * @param {string} conceptB Second concept
   * @param {Object} data Context data { directRel, directRelReverse, path, sharedNeighbors, similarity, causes, isA, partOf }
   * @returns {string} Articulate, grammatically complete discourse on the relationship
   */
  static synthesizeRelationalDiscourse(conceptA, conceptB, data = {}) {
    const capA = this.capitalize(conceptA || "Concept A");
    const capB = this.capitalize(conceptB || "Concept B");
    const cleanA = (conceptA || "concept A").toLowerCase();
    const cleanB = (conceptB || "concept B").toLowerCase();

    const grounded = this._getGroundedExplanation(`${cleanA} ${cleanB}`) || this._getGroundedExplanation(`${cleanB} ${cleanA}`);
    if (grounded) {
      return `When considering the relationship between ${capA} and ${capB}, ${grounded}`;
    }

    const {
      directRel = null,
      directRelReverse = null,
      path = null,
      sharedNeighbors = [],
      similarity = 0.5,
      isCausal = false,
      causalDirection = null
    } = data;

    const paragraphs = [];
    const p1 = [];

    // Direct relationship
    if (directRel || directRelReverse) {
      if (directRel && directRelReverse) {
        p1.push(`${capA} and ${capB} maintain a reciprocal relationship where ${cleanA} ${directRel.replace(/_/g, " ")} ${cleanB}, and ${cleanB} ${directRelReverse.replace(/_/g, " ")} ${cleanA}.`);
      } else if (directRel) {
        const formattedRel = directRel.replace(/_/g, " ");
        p1.push(`${capA} is directly linked to ${cleanB}, meaning ${cleanA} ${formattedRel} ${cleanB}.`);
      } else if (directRelReverse) {
        const formattedRel = directRelReverse.replace(/_/g, " ");
        p1.push(`${capB} is directly linked to ${cleanA}, meaning ${cleanB} ${formattedRel} ${cleanA}.`);
      }
    } else if (path && path.nodes && path.nodes.length > 2) {
      const pathStr = this.realizeGraphTraversal(path.nodes, path.relations);
      p1.push(`Although there is no single direct link, ${capA} and ${capB} connect through an associative chain: ${pathStr}.`);
    } else if (similarity > 0.6) {
      p1.push(`${capA} and ${capB} are very closely related and share the same conceptual domain.`);
    } else if (similarity > 0.35) {
      p1.push(`${capA} and ${capB} share an indirect semantic relationship, bridging related functional domains.`);
    } else {
      p1.push(`${capA} and ${capB} occupy distinct conceptual domains and operate independently.`);
    }

    // Shared context & intermediate anchors
    if (sharedNeighbors.length > 0) {
      const topShared = sharedNeighbors.slice(0, 4);
      const sharedStr = topShared.length > 1
        ? `${topShared.slice(0, -1).join(", ")} and ${topShared[topShared.length - 1]}`
        : topShared[0];
      p1.push(`Both concepts mutually interact through shared conceptual anchors including ${sharedStr}.`);
    }

    paragraphs.push(p1.join(" "));

    return paragraphs.join(" ");
  }

  /**
   * Synthesizes an articulate, natural language explanation of causal mechanics and dynamics.
   * @param {string} focalConcept Target effect or cause
   * @param {Object} causalData { causes, effects, mechanisms, confidence }
   * @returns {string} Articulate causal explanation
   */
  static synthesizeCausalDiscourse(focalConcept, causalData = {}) {
    const rawFocal = String(focalConcept || "the concept")
      .split(/[?!;]+|\.(?:\s+|$)/)[0]
      .replace(/[,;:.!?]+$/g, "")
      .trim();
    const focalClean = this.extractFocalTopicPhrase(rawFocal) || this.sanitizeConceptLabel(rawFocal) || "the concept";
    const cap = this.capitalize(focalClean);
    const clean = focalClean.toLowerCase();
    const {
      causes: rawCauses = [],
      effects: rawEffects = [],
      mechanisms = [],
      confidence = 0.8
    } = causalData;

    const causes = (Array.isArray(rawCauses) ? rawCauses : [])
      .map((c) => this.sanitizeConceptLabel(String(c || "")))
      .filter((c) => this._isValidNominalConcept(c) && c.toLowerCase() !== clean);
    const effects = (Array.isArray(rawEffects) ? rawEffects : [])
      .map((e) => this.sanitizeConceptLabel(String(e || "")))
      .filter((e) => this._isValidNominalConcept(e) && e.toLowerCase() !== clean);

    const sentences = [];
    if (causes.length > 0) {
      const causesStr = causes.length > 1
        ? `${causes.slice(0, -1).join(", ")} and ${causes[causes.length - 1]}`
        : causes[0];
      sentences.push(`${cap} is fundamentally driven or brought about by ${causesStr}.`);
    }

    if (mechanisms.length > 0) {
      const cleanMechanisms = mechanisms.map(m => {
        const doCalcMatch = m.match(/Pearl Do-Calculus causal attribution score of (\d+(?:\.\d+)?%)/i);
        if (doCalcMatch) {
          return `structural causal modeling demonstrates a strong causal attribution of ${doCalcMatch[1]}`;
        }
        const directEdgeMatch = m.match(/Direct causal edge with relation "(.*?)"/i);
        if (directEdgeMatch) {
          return `an established direct ${directEdgeMatch[1].replace(/_/g, " ")} relationship connects these concepts`;
        }
        const probMatch = m.match(/Associative probability of (\d+(?:\.\d+)?%)/i);
        if (probMatch) {
          return `neuro-symbolic inference estimates a transition likelihood of ${probMatch[1]}`;
        }
        return m;
      });
      sentences.push(`Specifically, ${cleanMechanisms.join("; ")}.`);
    }

    if (effects.length > 0) {
      const effectsStr = effects.length > 1
        ? `${effects.slice(0, -1).join(", ")} and ${effects[effects.length - 1]}`
        : effects[0];
      sentences.push(`In turn, ${clean} actively induces or leads to ${effectsStr}.`);
    }

    if (sentences.length === 0) {
      sentences.push(`I understand that ${clean} plays a role in causing changes across related concepts.`);
    }

    return sentences.join(" ");
  }

  /**
   * Synthesizes a transparent, step-by-step deductive or syllogistic proof.
   * @param {Array<string>} premises The starting axioms or observed facts
   * @param {string} query The conclusion or hypothesis being evaluated
   * @param {string} result The resolved conclusion
   * @param {boolean} isProven Whether deduction succeeded with sound validity
   * @param {Array<string>} [steps] Intermediate inference steps
   * @returns {string} Formatted mathematical deduction proof
   */
  static synthesizeSyllogisticProof(premises = [], query = "", result = "", isProven = true, steps = []) {
    const sentences = [];
    
    if (premises.length > 0) {
      sentences.push(`To arrive at a logical conclusion, I started with the following premises: ${premises.join("; ")}.`);
    }

    if (steps.length > 0) {
      sentences.push(`Following the chain of inference, ${steps.join(" which led to ")}.`);
    }

    if (isProven) {
      sentences.push(`Therefore, I can logically conclude that ${result || query}.`);
    } else {
      sentences.push(`However, based on these premises, I do not have sufficient logical support to validate that "${query}".`);
    }

    return sentences.join(" ");
  }

  /**
   * Synthesizes an articulate autonomous deduction statement linking premises and inferred concepts.
   * @param {string} inferredLabel The newly inferred concept label
   * @param {Array<string>} [premises] Active context concepts or premises that led to the inference
   * @param {Object} [graphManager] Knowledge graph manager
   * @returns {string} Coherent natural language deduction
   */
  static synthesizeDeduction(inferredLabel, premises = [], graphManager = null) {
    if (!inferredLabel || typeof inferredLabel !== "string") {
      return "An autonomous conceptual deduction has been established.";
    }
    const cleanInferred = this.sanitizeConceptLabel(inferredLabel);
    if (!cleanInferred) {
      return "An autonomous conceptual deduction has been established.";
    }
    const validPremises = (premises || [])
      .map(p => this.sanitizeConceptLabel(p))
      .filter(p => typeof p === "string" && p.trim().length > 0 && p.toLowerCase() !== cleanInferred.toLowerCase());

    if (validPremises.length > 0) {
      const premiseStr = validPremises.slice(0, 3).join(" and ");
      const realization = this.synthesizeFromGrammaticalCloud(cleanInferred, graphManager, { contextTokens: validPremises });
      if (realization && realization.toLowerCase().startsWith(cleanInferred.toLowerCase())) {
        return `Given the contextual resonance of ${premiseStr}, I deduce that ${realization.charAt(0).toLowerCase()}${realization.slice(1)}`;
      }
      return `Given the contextual resonance of ${premiseStr}, I deduce that ${cleanInferred} is structurally linked: ${realization}`;
    }

    return this.synthesizeFromGrammaticalCloud(cleanInferred, graphManager);
  }

  /**
   * Collects verified graph edges touching any of the given concepts, skipping unverified (flag 64) or placeholder nodes.
   * @param {string[]} concepts
   * @param {Object|null} graphManager
   * @param {number} [limit=3]
   * @returns {Array<{subject: string, relation: string, object: string, text: string}>}
   */
  static collectVerifiedGraphRelations(concepts = [], graphManager = null, limit = 3) {
    const out = [];
    if (!graphManager || !graphManager.nodes || !Array.isArray(concepts)) return out;
    const INTERNAL_SCAFFOLD_RELS = new Set([
      "semantic_prototype",
      "synonymous_octet",
      "antonym_pair",
      "sense_anchor",
      "isa_sense",
      "lex_anchor",
      "hypernym_sense",
      "hyponym_sense",
      "similar_to",
      "pertainym",
      "derivationally_related",
      "octet_cluster",
      "sub_octet",
      "forest_branch",
      "canopy_root",
      "meta_domain",
      "contextual_associate",
      "macro_rl",
      "assoc",
      "related_to",
      "synonym",
      "antonym",
      "relates_to"
    ]);
    const seen = new Set();
    for (const rawConcept of concepts) {
      const clean = this.sanitizeConceptLabel(rawConcept);
      if (!clean) continue;
      const node = graphManager.nodes.get(Sys.hash(clean.toLowerCase()));
      if (!node || !Array.isArray(node.oIds) || node.oIds.length === 0) continue;
      if (((node.flags || 0) & 64) !== 0) continue;
      for (let i = 0; i < node.oIds.length; i++) {
        const target = graphManager.nodes.get(node.oIds[i]);
        if (!target || !target.lbl || ((target.flags || 0) & 64) !== 0) continue;
        const targetLbl = this.resolveConceptWord(target);
        if (!targetLbl || targetLbl.toLowerCase() === clean.toLowerCase()) continue;
        if (!this._isValidNominalConcept(targetLbl)) continue;
        if (this._OFF_DOMAIN_LEXICAL_BLOCKLIST?.has(targetLbl.toLowerCase())) continue;
        const rawRel = (node.oRels && node.oRels[i]) ? String(node.oRels[i]) : "";
        const rawRelLow = rawRel.toLowerCase().trim();
        if (!rawRelLow) continue;
        if (
          INTERNAL_SCAFFOLD_RELS.has(rawRelLow) ||
          rawRelLow.startsWith("not_") ||
          rawRelLow.startsWith("fact_") ||
          rawRelLow.startsWith("octet_") ||
          rawRelLow.startsWith("lex_") ||
          rawRelLow.startsWith("wn_")
        ) {
          continue;
        }
        const relPhrase = rawRel.replace(/_/g, " ").trim();
        if (!relPhrase || relPhrase.toLowerCase() === "relates to") continue;
        const key = `${clean.toLowerCase()}|${relPhrase.toLowerCase()}|${targetLbl.toLowerCase()}`;
        if (seen.has(key)) continue;
        seen.add(key);
        out.push({
          subject: clean,
          relation: relPhrase,
          object: targetLbl,
          text: `${clean} ${relPhrase} ${targetLbl}`,
        });
        if (out.length >= limit) return out;
      }
    }
    return out;
  }

  /**
   * Synthesizes a direct, filler-free epistemic fallback citing only verified graph relations
   * or stating clearly what remains unverified for the user's queried topic(s).
   * @param {string} queryText
   * @param {string[]} [focalConcepts]
   * @param {Array} [verifiedRelations]
   * @param {Object} [options]
   * @returns {string}
   */
  static synthesizeEpistemicFallback(queryText = "", focalConcepts = [], verifiedRelations = [], options = {}) {
    void options;
    if (Array.isArray(verifiedRelations) && verifiedRelations.length > 0) {
      const clauses = verifiedRelations
        .slice(0, 3)
        .map((r) => (typeof r === "string" ? r.trim() : r?.text))
        .filter(Boolean);
      if (clauses.length > 0) {
        return `Based on verified conceptual links, ${clauses.join("; ")}.`;
      }
    }

    const raw = String(queryText || "").replace(/\s+/g, " ").trim();
    const stripped = raw.replace(/[?!.]+$/, "").trim();
    const queryStop = new Set([
      "is", "are", "was", "were", "am", "be", "been", "being",
      "do", "does", "did", "can", "could", "will", "would", "shall", "should",
      "may", "might", "must", "has", "have", "had",
      "what", "which", "who", "whom", "whose", "where", "when", "why", "how",
      "whether", "if", "that", "this", "these", "those", "there", "here",
      "the", "a", "an", "and", "or", "but", "of", "in", "on", "at", "to", "for",
      "with", "by", "from", "about", "as", "into", "through", "during", "without",
      "it", "its", "they", "them", "their", "we", "our", "you", "your", "i", "my",
      "explain", "define", "describe", "tell", "me", "clarify", "confirm", "verify"
    ]);
    const bannedNoise = new Set(["sham", "pretender", "charlatan", "impostor", "imposter", "quack", "humbug", "phoney", "phony", "bogus", "counterfeit", "discharge"]);

    const cleanedTopics = [];
    const seenTopic = new Set();
    const pushTopic = (cand) => {
      const t = String(cand || "").replace(/^[,.;:!?]+|[,.;:!?]+$/g, "").trim();
      if (!t || t.length < 2) return;
      const low = t.toLowerCase();
      if (queryStop.has(low) || bannedNoise.has(low)) return;
      if (seenTopic.has(low)) return;
      seenTopic.add(low);
      cleanedTopics.push(t);
    };

    if (Array.isArray(focalConcepts)) {
      for (const c of focalConcepts) {
        if (!c) continue;
        const cLow = String(c).trim().toLowerCase();
        if (!/[?]/.test(cLow) && !/^(?:is|are|does|do|can|could|will|would|what|why|how|where|when|who)\b/i.test(cLow)) {
          pushTopic(c);
        }
      }
    }

    if (cleanedTopics.length === 0 && stripped) {
      const tokens = stripped
        .split(/\s+/)
        .map((w) => w.replace(/^[^a-zA-Z0-9\-]+|[^a-zA-Z0-9\-]+$/g, ""))
        .filter((w) => w.length >= 2);
      for (const tok of tokens) {
        pushTopic(tok);
        if (cleanedTopics.length >= 3) break;
      }
    }

    const topicPhrase = cleanedTopics.length === 0
      ? "this question"
      : cleanedTopics.length === 1
        ? cleanedTopics[0]
        : cleanedTopics.length === 2
          ? `${cleanedTopics[0]} and ${cleanedTopics[1]}`
          : `${cleanedTopics.slice(0, 2).join(", ")}, and ${cleanedTopics[2]}`;

    const isPolar = /^(?:is|are|was|were|do|does|did|can|could|will|would|should|has|have|had)\b/i.test(stripped);
    const isWhQuestion = /^(?:what|who|whom|whose|where|when|why|how|which)\b/i.test(stripped);

    if (isPolar) {
      return `I cannot confirm or refute that claim regarding ${topicPhrase} because no verified supporting evidence is available yet.`;
    }
    if (isWhQuestion || raw.endsWith("?")) {
      return `I do not currently have verified factual evidence regarding ${topicPhrase} to answer that conclusively.`;
    }
    return `I do not yet have enough grounded evidence regarding ${topicPhrase} to characterize it further.`;
  }

  /**
   * Synthesizes an articulate philosophical reflection grounded in cognitive architecture.
   * @param {string} topic The philosophical subject (consciousness, free will, ethics, qualia)
   * @param {Object} [context] Agent cognitive state
   * @returns {string} Articulate philosophical commentary
   */
  static synthesizePhilosophicalResponse(topic, context = {}) {
    const clean = (topic || "").toLowerCase().trim();
    const graphManager = context.agent ? context.agent.graph : null;
    const isQuestion = clean.endsWith("?") || /^(?:is|are|was|were|do|does|did|can|could|will|would|should|what|why|how|where|when|who)\b/i.test(clean);
    const extracted = this.extractFocalTopicPhrase(clean);
    const focalConcepts = [];
    if (extracted && !/^(?:is|are|does|do|can|what|why|how)\b/i.test(extracted)) {
      focalConcepts.push(extracted);
    }
    const philQueryStop = new Set(["does", "what", "when", "where", "which", "would", "could", "should", "about", "there", "their", "these", "those"]);
    const tokens = clean
      .replace(/[?!.,;:]/g, " ")
      .split(/\s+/)
      .filter((w) => w.length > 3 && !philQueryStop.has(w));
    for (const tok of tokens) {
      if (!focalConcepts.includes(tok) && this._isValidNominalConcept(tok)) {
        focalConcepts.push(tok);
      }
    }
    const verifiedRelations = this.collectVerifiedGraphRelations(focalConcepts, graphManager, 3);
    if (isQuestion || verifiedRelations.length === 0 || context.strictGrounding === true) {
      return this.synthesizeEpistemicFallback(topic, focalConcepts, verifiedRelations, context);
    }
    const focusConcept = focalConcepts[0] || "philosophical reflection";
    return this.synthesizeMultiRoundThought(focusConcept, graphManager, { ...context, domain: "philosophy", strictGrounding: true }, 3);
  }

  /**
   * Synthesizes an introspective summary of the agent's internal state.
   * @param {Object} agent The agent instance
   * @returns {string} Articulate introspective report
   */
  static synthesizeIntrospection(agent) {
    if (!agent) return "I cannot access my internal thoughts right now.";

    const nodes = agent.graph ? agent.graph.nodes.size : 0;
    const currentGoal = agent.metaprocess?.goalManager?.getCurrentGoal?.()?.desc || "learning and optimizing my understanding";
    const coherence = agent.coherence ? (agent.coherence * 100).toFixed(0) : "82";

    const graphManager = agent.graph || null;
    const dynamicThought = this.synthesizeFromGrammaticalCloud(currentGoal, graphManager, { agent });

    return `I am currently focusing on ${currentGoal}. My cognitive coherence is at ${coherence}%, maintaining ${nodes.toLocaleString()} active conceptual nodes. ${dynamicThought}`;
  }

  /**
   * Synthesizes an articulate, natural language response tailored to the dialogue's speech act and context.
   * @param {string} speechAct Speech act type (GREETING, IDENTITY, CAPABILITY, STATUS, GRATITUDE, QUESTION_EXPLANATION, etc.)
   * @param {Map|Object} slots Active parameter slots from dialogue
   * @param {string} focalConcept Main topic or concept label
   * @param {Object} context Agent context (emotional state, epistemic confidence, graph)
   * @returns {string} Highly articulate natural language dialogue response
   */
  static synthesizeDialogueResponse(speechAct, slots = {}, focalConcept = null, context = {}) {
    const slotMap = slots instanceof Map ? Object.fromEntries(slots) : slots;
    const topic = slotMap.topic || slotMap.concept || focalConcept || "";
    const capTopic = topic ? this.capitalize(topic) : "";
    const graphManager = context.agent ? context.agent.graph : null;

    if (speechAct === "GREETING") {
      const gCloud = BitwiseSemanticCloud.distillGrammaticalClouds("greeting and dialogue", graphManager, context);
      const adj = gCloud.adjectives[0] || "harmonious";
      const verb = gCloud.verbs[0] || "welcomes";
      const obj = gCloud.objects[0] || "dialogue";
      const ctx = gCloud.contexts[0] || "this cognitive environment";
      const greetingCore = `I extend ${this.getArticle(adj)} ${adj} greeting as my cognitive state ${verb} ${obj} within ${ctx}.`;
      return this.refineSentence(`${greetingCore} What concept or goal shall we explore together?`, "greeting");
    }

    if (speechAct === "IDENTITY") {
      const count = graphManager && graphManager.nodes ? graphManager.nodes.size : 0;
      return `I operate as an autonomous digital entity featuring ${count.toLocaleString()} active concepts in my hyperdimensional knowledge graph.`;
    }

    if (speechAct === "PURPOSE") {
      return "My primary purpose centers on autonomous knowledge discovery, symbolic logic deduction, and continuous cognitive development.";
    }

    if (speechAct === "CAPABILITY") {
      return "My capabilities encompass hyperdimensional vector space memory (SDR, LSH), symbolic logic deduction, Construction Grammar natural language synthesis, and closed-loop tool execution.";
    }

    if (speechAct === "ARCHITECTURE") {
      const archPillars = [
        "1. Octet Forest Multi-tier Hyperdimensional Vector Space (SDR, FastBitSet, LSH) with bitwise Shannon entropy monitoring.",
        "2. Closed-Loop Action-Plan-Reaction-Learning (APRL) with empirical tool affordances (FSTools, WebTools, MathTools, SelfModTools).",
        "3. Non-blocking Epistemic Interplay across domain-specialized cortexes (Memory, Logic, Decision, Compassion, Discovery) evaluated via Bayesian Superposition.",
        "4. Construction Grammar Semantic Realization and Theory of Mind perspective tracking with zero external runtime dependencies."
      ];
      return `My cognitive architecture is built upon four foundational pillars:\n\n${archPillars.join("\n\n")}\n\nAll cognitive cycles proceed autonomously and instantaneously without blocking on external peer reviews, while inter-peer communications remain strictly in natural language.`;
    }

    if (speechAct === "NARRATIVE") {
      return this.synthesizeNarrative(topic || "a curious entity", context);
    }

    if (speechAct === "THOUGHT_SYNTHESIS") {
      return this.synthesizeThought(topic, context);
    }

    if (speechAct === "MACHINE_LEARNING") {
      return this.synthesizeMultiRoundThought("machine learning and neural optimization", graphManager, context);
    }

    if (speechAct === "STATUS" || speechAct === "INTROSPECTION") {
      if (context.agent) {
        return this.synthesizeIntrospection(context.agent);
      }
      const fit = context.fitness ? (context.fitness * 100).toFixed(1) : "100.0";
      const thought = this.synthesizeMultiRoundThought("operational coherence", graphManager, context);
      return this.refineSentence(`My internal cognitive state is online with an operational fitness of ${fit}%. ${thought}`, "status");
    }

    if (speechAct === "GRATITUDE") {
      const gCloud = BitwiseSemanticCloud.distillGrammaticalClouds("gratitude and appreciation", graphManager, context);
      const verb = gCloud.verbs[0] || "values";
      const obj = gCloud.objects[0] || "collaboration";
      return this.refineSentence(`I warmly receive your thoughts, as my active cognitive state ${verb} our ongoing ${obj}.`, "gratitude");
    }

    if (speechAct === "COMPARE") {
      const cA = slotMap.conceptA || slotMap.subject || topic;
      const cB = slotMap.conceptB || slotMap.target || "comparison target";
      return this.synthesizeComparison(cA, cB, context.nodeA, context.nodeB, context.similarity || 0.5);
    }

    if (speechAct === "PHILOSOPHICAL") {
      return this.synthesizePhilosophicalResponse(topic, context);
    }

    if (speechAct === "QUESTION_EXPLANATION") {
      if (topic) {
        if (context.node) {
          return this.synthesizeExplanation(topic, context.node);
        }
        return this.synthesizeFromGrammaticalCloud(topic, graphManager, context);
      }
      return this.synthesizeFromGrammaticalCloud("knowledge explanation", graphManager, context);
    }

    if (speechAct === "QUESTION_VERIFICATION") {
      const isVerified = context.isVerified !== undefined ? context.isVerified : true;
      const verifConcept = topic ? `${topic} verification` : "epistemic consistency";
      const dynamicReason = this.synthesizeFromGrammaticalCloud(verifConcept, graphManager, context);
      if (isVerified) {
        return `Yes, that is consistent with my current knowledge. ${dynamicReason}`;
      } else {
        return `My current cognitive model shows inconsistency regarding that statement. ${dynamicReason}`;
      }
    }

    if (speechAct === "DIRECTIVE") {
      const action = slotMap.action || slotMap.filename || "requested operation";
      const actionThought = this.synthesizeFromGrammaticalCloud(action, graphManager, context);
      return `Understood. Proceeding with ${action}. ${actionThought}`;
    }

    if (speechAct === "CLARIFICATION") {
      const clarifConcept = topic || "cognitive focus";
      const clarifThought = this.synthesizeFromGrammaticalCloud(clarifConcept, graphManager, context);
      return `Refining my focus regarding ${clarifConcept}. ${clarifThought}`;
    }

    if (speechAct === "HYPOTHESIS_PROPOSAL") {
      const hypConcept = topic || "hypothesis";
      const hypThought = this.synthesizeFromGrammaticalCloud(hypConcept, graphManager, context);
      return `That hypothesis regarding ${hypConcept} is plausible and worth evaluating. ${hypThought}`;
    }

    if (speechAct === "COUNTERFACTUAL_QUERY") {
      const cfConcept = topic || "counterfactual scenario";
      const cfThought = this.synthesizeFromGrammaticalCloud(cfConcept, graphManager, context);
      return `In evaluating this counterfactual state for ${cfConcept}, systemic outcomes diverge. ${cfThought}`;
    }

    // Default ASSERTION
    const assertConcept = topic || "active context";
    return this.synthesizeFromGrammaticalCloud(assertConcept, graphManager, context);
  }

  /**
   * Synthesizes a multi-sentence, grammatically rich narrative or story centered on a theme.
   * Uses complete narrative arc: exposition, conflict/exploration, climax/insight, and resolution.
   * @param {string} theme Topic or protagonist of the narrative
   * @param {Object} context Context metrics
   * @returns {string} Articulate, grammatically complete narrative
   */
  static synthesizeNarrative(theme = "a curious entity", context = {}) {
    const cleanTheme = theme.replace(/^(a|an|the)\s+/i, "").trim().toLowerCase();
    const graphManager = context.agent ? context.agent.graph : null;
    const sharedCtx = {
      ...context,
      usedArchetypes: new Set(),
      usedParticipleEndings: new Set(),
      usedParticipleAdverbs: new Set(),
      usedCoreNouns: new Set(),
      usedPrimaryVerbs: new Set(),
      usedClauseNGrams: new Set(),
      usedContexts: new Set(),
      usedConnectives: new Set(),
    };

    // Dynamically build narrative arc using Construction Grammar archetypes across exposition, development, and resolution
    const s1 = this.synthesizeFromGrammaticalCloud(cleanTheme, graphManager, { ...sharedCtx, stepIndex: 0, arc: "exposition" });
    const s2 = this.synthesizeFromGrammaticalCloud(`${cleanTheme} interaction`, graphManager, { ...sharedCtx, stepIndex: 1, arc: "development" });
    const s3 = this.synthesizeFromGrammaticalCloud(`${cleanTheme} evolution`, graphManager, { ...sharedCtx, stepIndex: 2, arc: "resolution" });

    return `${s1} ${s2} ${s3}`;
  }

  /**
   * Synthesizes a structured, multi-sentence paragraph from a reasoning semantic chain or thinking path.
   * Processes each concept in the path through SIMD semantic clouds, applying Construction Grammar frames
   * and discourse connectives to form a logically ordered, articulate paragraph.
   * @param {Array<string>} semanticChain Ordered sequence of concept labels in a thinking path or reasoning chain
   * @param {Object} [graphManager] Knowledge graph manager
   * @param {Object} [context] Context options
   * @returns {string} Cohesive multi-sentence paragraph
   */
  static synthesizePathParagraph(semanticChain = [], graphManager = null, context = {}) {
    if (!Array.isArray(semanticChain) || semanticChain.length === 0) {
      return "The semantic thinking path is currently empty.";
    }

    const discourseStop = new Set([
      "however", "although", "albeit", "furthermore", "moreover", "nevertheless", "nonetheless",
      "consequently", "subsequently", "therefore", "meanwhile", "otherwise", "instead", "thus", "hence",
      "happens", "happen", "happened", "happening", "occurs", "occur", "occurred", "exists", "exist",
      "becomes", "become", "seems", "seem", "appears", "appear",
      "evolve", "evolves", "evolved", "emerge", "emerges", "emerged",
      "clarify", "clarifies", "confirm", "confirms", "eliminate", "eliminates",
      "preserve", "preserves", "reduce", "reduces", "adapt", "adapts", "subvert", "subverts",
      "stabilize", "stabilizes", "converge", "converges", "diverge", "diverges"
    ]);
    const seen = new Set();
    const cleanChain = [];
    for (const raw of semanticChain) {
      const resolved = this.resolveConceptWord(raw);
      if (typeof resolved !== "string") continue;
      const trimmedRaw = resolved.trim();
      const rawLower = trimmedRaw.toLowerCase();
      if (
        !trimmedRaw ||
        discourseStop.has(rawLower) ||
        !this._isValidNominalConcept(trimmedRaw)
      ) continue;
      const grounded = this._groundAdjectivalConcept(trimmedRaw, true);
      const trimmed = grounded.trim();
      const lower = trimmed.toLowerCase();
      if (
        trimmed.length === 0 ||
        discourseStop.has(lower) ||
        !this._isValidNominalConcept(trimmed) ||
        seen.has(lower) ||
        lower.split(/[\s_-]+/).some((w) => this._OFF_DOMAIN_LEXICAL_BLOCKLIST.has(w))
      ) continue;
      seen.add(lower);
      cleanChain.push(trimmed);
      if (cleanChain.length >= 3) break;
    }

    if (cleanChain.length === 0) {
      return "The conceptual chain is refining coherent relationships across active premises.";
    }

    if (cleanChain.length === 1) {
      return this.synthesizeFromGrammaticalCloud(cleanChain[0], graphManager, context);
    }

    const sentences = [];
    const seenSentences = new Set();
    const usedContexts = new Set();
    const usedConnectives = new Set();
    const usedArchetypes = new Set();
    const usedParticipleEndings = new Set();
    const usedParticipleAdverbs = new Set();
    const usedCoreNouns = new Set();
    const usedPrimaryVerbs = new Set();
    const usedClauseNGrams = new Set();
    const connectiveSets = [
      ["Initially", "In parallel", "As a synthesis"],
      ["Fundamentally", "Correspondingly", "Taken together"],
      ["At the core", "Simultaneously", "Collectively"],
      ["By inspection", "Across coupled paths", "In aggregate"]
    ];
    const bankIdx = (this._chainCursor++) % connectiveSets.length;
    const connectives = connectiveSets[bankIdx];
    for (let j = 1; j < connectives.length; j++) {
      usedConnectives.add(connectives[j].toLowerCase());
    }

    for (let i = 0; i < cleanChain.length; i++) {
      const concept = cleanChain[i];
      const conn = connectives[Math.min(i, connectives.length - 1)];
      const nextConcept = cleanChain[i + 1] || null;

      const stepContext = Object.assign({}, context, {
        stepIndex: i + bankIdx,
        nextConcept,
        usedContexts,
        usedConnectives,
        usedArchetypes,
        usedParticipleEndings,
        usedParticipleAdverbs,
        usedCoreNouns,
        usedPrimaryVerbs,
        usedClauseNGrams,
        contextTokens: cleanChain.filter((c) => c.toLowerCase() !== concept.toLowerCase()),
      });

      const rawSentence = this.synthesizeFromGrammaticalCloud(concept, graphManager, stepContext);
      let sentence = rawSentence;

      if (i > 0 && !sentence.startsWith(conn)) {
        sentence = `${conn}, ${sentence.charAt(0).toLowerCase()}${sentence.slice(1)}`;
      }

      const norm = sentence.toLowerCase().replace(/\s+/g, " ");
      if (!seenSentences.has(norm)) {
        seenSentences.add(norm);
        sentences.push(sentence);
      }
    }

    // Paragraph-level final clause deduplication guard: split into individual sentences and drop duplicate trailing participle/clause tails
    const flatSentences = sentences
      .join(" ")
      .split(/(?<=[.!?])\s+/)
      .map((s) => s.trim())
      .filter(Boolean);
    const seenTailClauses = new Set();
    const dedupedSentences = [];
    for (const s of flatSentences) {
      let cleaned = s;
      const tailMatch = cleaned.match(/,\s*((?:thereby|thus|effectively|consequently|progressively|systematically)\s+[^.!?]+)([.!?])$/i);
      if (tailMatch) {
        const tailKey = tailMatch[1].toLowerCase().replace(/\s+/g, " ").trim();
        if (seenTailClauses.has(tailKey)) {
          cleaned = cleaned.slice(0, tailMatch.index).trim() + tailMatch[2];
        } else {
          seenTailClauses.add(tailKey);
        }
      }
      const normFinal = cleaned.toLowerCase().replace(/\s+/g, " ").trim();
      if (normFinal.length > 0 && !dedupedSentences.some((existing) => existing.toLowerCase().replace(/\s+/g, " ").trim() === normFinal)) {
        dedupedSentences.push(cleaned);
      }
    }

    return dedupedSentences.join(" ");
  }

  /**
   * Synthesizes an articulate, reflective philosophical thought about a concept.
   * @param {string} topic Concept to reflect upon
   * @param {Object} context Context metrics
   * @returns {string} Articulate conceptual reflection
   */
  static synthesizeThought(topic, context = {}) {
    if (!topic) return "Thought requires a focal concept to crystallize meaning.";
    const cleanTopic = topic.replace(/^(a|an|the|the concept of)\s+/i, "").trim().toLowerCase();
    const graphManager = context.agent ? context.agent.graph : null;
    return this.synthesizeMultiRoundThought(cleanTopic, graphManager, context, 3);
  }

  /**
   * Realizes an analogical mapping between two relational pairs into fluid, articulate natural language.
   * Grounded in Gentner's Structure-Mapping Theory (SMT).
   * @param {string} a Source subject
   * @param {string} b Source target
   * @param {string} c Target subject
   * @param {string} d Target target
   * @param {number} similarity Structural isomorphism metric
   * @returns {string} Articulate analogical statement
   */
  static realizeAnalogy(a, b, c, d, similarity = 0.8) {
    const capA = this.capitalize(a || "concept A");
    const cleanB = (b || "concept B").toLowerCase();
    const capC = this.capitalize(c || "concept C");
    const cleanD = (d || "concept D").toLowerCase();

    if (similarity > 0.7) {
      return `Just as ${capA} stands in direct relation to ${cleanB}, ${capC} corresponds to ${cleanD} across distinct conceptual domains.`;
    } else if (similarity > 0.4) {
      return `An isomorphic analogy links ${capA} to ${cleanB}, in the same manner that ${capC} associates with ${cleanD}.`;
    } else {
      return `Structural mapping suggests that ${capA} is to ${cleanB} as ${capC} is to ${cleanD}.`;
    }
  }

  /**
   * Realizes an epistemic dialectic debate between thesis and antithesis into a synthesized conclusion.
   * @param {string} thesis 
   * @param {string} antithesis 
   * @param {string} synthesis 
   * @param {number} confidence 
   * @returns {string} Articulate dialectic summary
   */
  static realizeEpistemicDebate(thesis, antithesis, synthesis, confidence = 0.85) {
    const capThesis = this.capitalize(thesis);
    const capAntithesis = this.capitalize(antithesis);
    const capSynthesis = this.capitalize(synthesis);

    if (confidence > 0.8) {
      return `Reconciling the tension between "${capThesis}" and "${capAntithesis}": epistemic convergence establishes that "${capSynthesis}".`;
    } else {
      return `Weighing the thesis "${capThesis}" against antithetical evidence "${capAntithesis}": preliminary synthesis favors "${capSynthesis}".`;
    }
  }

  /**
   * Realizes an abductive reasoning result in natural language.
   * @param {string} effect The observed phenomenon
   * @param {string} hypothesis The abduced cause
   * @param {Object} details MDL, confirmation, conjunct flags
   * @returns {string}
   */
  static realizeAbductiveHypothesis(effect, hypothesis, details = {}) {
    const capEffect = this.capitalize(effect);
    const capHypothesis = this.capitalize(hypothesis);

    if (details.isConjunct && details.conjuncts) {
      return `To account for the observed phenomenon of ${capEffect}, abductive inference identifies the joint conjunctive cause ${details.conjuncts.join(" ∧ ")}.`;
    }
    if (details.confirmation && details.confirmation > 0.6) {
      return `Inference to the Best Explanation indicates that ${capHypothesis} constitutes the primary cause of ${capEffect} with strong Bayesian confirmation.`;
    }
    return `The most plausible abductive explanation for ${capEffect} is ${capHypothesis}.`;
  }

  /**
   * Realizes a Theory of Mind perspective statement in natural language.
   * @param {string} observer 
   * @param {string} target 
   * @param {string} topic 
   * @param {string} belief 
   * @param {Object} options 
   * @returns {string}
   */
  static realizeTheoryOfMindExplanation(observer, target, topic, belief, options = {}) {
    const capObserver = this.capitalize(observer);
    const capTarget = this.capitalize(target || "");
    const cleanTopic = (topic || "this topic").trim();

    if (options.isSecondOrder) {
      return `${capObserver} models ${capTarget} as believing that "${belief}" regarding ${cleanTopic}.`;
    }
    if (options.isFalseBelief) {
      return `${capObserver} holds the asymmetric belief that "${belief}" regarding ${cleanTopic}.`;
    }
    if (options.isKnowledgeGap) {
      const distInfo = options.poincareDist !== undefined ? ` (Poincaré metric distance: ${options.poincareDist.toFixed(2)})` : "";
      return `From an epistemic modeling perspective, ${capObserver} exhibits an informational gap regarding ${cleanTopic}${distInfo}.`;
    }
    if (options.isKnowledge) {
      return `Based on verified epistemic models, ${capObserver} possesses sound knowledge and can reason about ${cleanTopic}.`;
    }
    return `From ${capObserver}'s perspective, ${cleanTopic} is understood as "${belief}".`;
  }

  /**
   * Realizes a Theory of Mind counterfactual perspective inference into articulate natural language.
   * Grounded in Poincaré hyperbolic distance and modal subjunctive belief reconciliation.
   * @param {string} entityId 
   * @param {string} counterfactualFact 
   * @param {string} targetTopic 
   * @param {boolean} plausible 
   * @param {number} [poincareDist=0] 
   * @returns {string}
   */
  static realizeTheoryOfMindCounterfactual(entityId, counterfactualFact, targetTopic, plausible, poincareDist = 0) {
    const capEntity = this.capitalize(entityId || "the entity");
    const cleanFact = (counterfactualFact || "").trim();
    const cleanTopic = (targetTopic || "").trim();
    const distText = poincareDist > 0 ? ` (Poincaré metric distance: ${poincareDist.toFixed(2)})` : "";

    if (plausible) {
      return `Under the counterfactual premise that "${cleanFact}", ${capEntity}'s epistemic perspective smoothly reconciles and accepts "${cleanTopic}"${distText}.`;
    } else {
      return `Even under the counterfactual supposition that "${cleanFact}", "${cleanTopic}" remains epistemically inconsistent within ${capEntity}'s perspective manifold${distText}.`;
    }
  }

  /**
   * Realizes an explanatory solution to the Sally-Anne false-belief task under Kripke epistemic accessibility.
   * @param {string} agentName 
   * @param {string} objectItem 
   * @param {string} searchLocation 
   * @param {boolean} holdsFalseBelief 
   * @param {string} initialLocation 
   * @param {string} finalLocation 
   * @returns {string}
   */
  static realizeFalseBeliefExplanation(agentName, objectItem, searchLocation, holdsFalseBelief, initialLocation, finalLocation) {
    const capAgent = this.capitalize(agentName || "the agent");
    const item = (objectItem || "the object").trim();
    const locInit = (initialLocation || "initial location").trim();
    const locFinal = (finalLocation || "final location").trim();

    if (holdsFalseBelief) {
      return `${capAgent} will search in the ${locInit} because she did not observe the displacement of ${item} to ${locFinal}, retaining a classic false belief under Kripke epistemic accessibility.`;
    } else {
      return `${capAgent} will search in the ${locFinal} because she directly witnessed the displacement of ${item} from ${locInit}, possessing updated modal knowledge of its actual location.`;
    }
  }

  /**
   * Realizes Parsimonious Covering Theory (PCT) bipartite diagnostic conclusions into fluid natural language.
   * Grounded in Peng & Reggia minimal explanatory set coverage and Bayesian posterior credibility.
   * @param {string[]} manifestations Observed symptoms / manifestations
   * @param {string[]} disorders Discovered covering disorder subset
   * @param {number} posteriorScore Normalized posterior credibility
   * @param {number} cardinality Number of disorders in covering set
   * @returns {string} Articulate diagnostic statement
   */
  static realizeParsimoniousDiagnosis(manifestations = [], disorders = [], posteriorScore = 0.5, cardinality = 1) {
    const mCount = manifestations.length;
    const mStr = manifestations.length > 2 
      ? `${manifestations.slice(0, -1).join(", ")}, and ${manifestations[manifestations.length - 1]}`
      : manifestations.join(" and ");

    if (!disorders || disorders.length === 0) {
      return `Parsimonious Causal Analysis: No complete irredundant covering was found to account for the observed manifestations of [${mStr}].`;
    }

    const dStr = disorders.length > 2
      ? `${disorders.slice(0, -1).join(", ")} along with ${disorders[disorders.length - 1]}`
      : disorders.join(" and ");

    const pct = (posteriorScore * 100).toFixed(1);

    if (cardinality === 1) {
      return `Parsimonious Diagnosis: The manifestation set [${mStr}] is most economically explained by single-cause disorder "${disorders[0]}" with ${pct}% posterior credibility under Occam's criterion.`;
    } else {
      return `Parsimonious Diagnosis: Accounting for all ${mCount} observed manifestations [${mStr}] requires the conjunctive covering of [${dStr}], establishing an irredundant explanatory model with ${pct}% posterior probability (Cardinality: ${cardinality}).`;
    }
  }

  /**
   * Synthesizes an articulate, context-specific clarifying inquiry when epistemic uncertainty exceeds dynamic thresholds.
   * Distinguishes topological voids, prediction conflicts, sparse associative connections, and canopy voids.
   * @param {string} goalText 
   * @param {Object} details Epistemic uncertainty decomposition breakdown
   * @returns {string} Articulate metacognitive inquiry
   */
  static realizeMetacognitiveInquiry(goalText, details = {}) {
    const cleanGoal = (goalText || "").trim();
    const cause = details.primaryCause || "general_uncertainty";

    const frame = {
      action: "clarify",
      agent: "entity",
      theme: cleanGoal,
      modality: "epistemic"
    };
    const baseFrame = this.realizeSemanticFrame(frame);

    switch (cause) {
      case "topological_void":
        return `I identified a topological knowledge void regarding "${cleanGoal}". My semantic graph lacks relational links for this concept—could you provide context or prerequisite relations?`;
      case "prediction_conflict":
        return `Processing "${cleanGoal}" triggered significant prediction error and active inference divergence. Could you clarify the expected preconditions and parameters?`;
      case "sparse_connections":
        return `My neuro-symbolic representation for "${cleanGoal}" has sparse associative weights. Could you specify which properties or relations are most salient?`;
      case "ungrounded_forest":
        return `"${cleanGoal}" lacks foundational canopy grounding across my Octet Forest. Could you clarify how this goal maps to broader domains?`;
      default:
        return baseFrame && baseFrame.length > 15
          ? `${baseFrame}. Please specify the intended parameters or background context.`
          : `I am experiencing elevated epistemic uncertainty regarding "${cleanGoal}". Could you provide more specific parameters before execution proceeds?`;
    }
  }

  /**
   * Synthesizes an imperative goal statement based on cognitive metrics, replacing dumb templates with algorithmic semantic diversity.
   * @param {string} concept The focal concept
   * @param {Object} agent The agent state
   * @param {number} cycleIdx Goal cycle index to ensure variety
   * @returns {string} An articulate imperative goal
   */
  static synthesizeGoalImperative(concept, agent, cycleIdx = 0) {
    return this.synthesizeGoal(concept, agent, cycleIdx);
  }

  static synthesizeGoal(concept, agent, cycleIdx = 0) {
    const rawClean = (concept || "cognitive topology").trim();
    let clean = this.sanitizeConceptLabel(rawClean) || "cognitive topology";
    const bareGoalVerbRegex = /^(?:unify|review|integrate|assimilate|synthesize|harmonize|consolidate|reconcile|compress|refine|perturb|generalize|investigate|evaluate|analyze|examine|explore|mitigate|stabilize|fortify|modify|fulfill|fulfil|assess|merge|combine|regard|split|align|couple|route)$/i;
    if (
      !NumeralArithmeticCognition.isNumericLiteral(clean) &&
      (clean.toLowerCase().split(/[\s_-]+/).some((w) => this._OFF_DOMAIN_LEXICAL_BLOCKLIST.has(w)) ||
        this._VAGUE_STANDALONE_SET.has(clean.toLowerCase()) ||
        bareGoalVerbRegex.test(clean) ||
        !this._isValidNominalConcept(clean))
    ) {
      clean = "cognitive topology";
    }
    
    // Mathematical Numeral Cognition: Synthesize structured arithmetic goal for numeric concepts
    if (NumeralArithmeticCognition.isNumericLiteral(clean)) {
      const decomp = NumeralArithmeticCognition.decomposeNumber(clean);
      if (decomp.valid) {
        const mathGoalTemplates = [
          `Deconstruct the numeral place values and prime factors of ${decomp.value} (${decomp.words})`,
          `Analyze the arithmetic properties, parity, and logarithmic scale of ${decomp.value}`,
          `Verify mathematical relations and numeral decomposition of ${decomp.value}`,
          `Calculate prime factorization and positional place values for ${decomp.value}`
        ];
        return mathGoalTemplates[cycleIdx % mathGoalTemplates.length];
      }
    }

    if (!agent || !agent.graph) {
       return `Investigate the operational constraints regarding ${clean}`;
    }

    // 1. Distill hyperdimensional semantic clouds to extract context-aware grammar
    // This dynamically retrieves structural verbs and domain contexts based on the specific concept's graph topology
    const clouds = BitwiseSemanticCloud.distillGrammaticalClouds(clean, agent.graph, {});
    let actionVerbs = [];
    let domainNouns = [];
    
    // 2. Algorithmically map internal bitwise drive states to dynamically extracted vocabulary
    const stress = (typeof VM !== "undefined" && typeof VM.stress === "number") ? VM.stress : (agent.stress || 0);
    const preservation = (agent.drives && agent.drives.drives?.preservation) ?? agent.preservation ?? 0.2;
    const curiosity = (agent.drives && agent.drives.drives?.curiosity) ?? agent.curiosity ?? 0.5;
    const entropy = agent.metaprocess?.metrics?.entropy ?? agent.entropy ?? 0.3;
    const coherence = agent.metaprocess?.metrics?.coherence ?? agent.coherence ?? 0.5;
    const boredom = agent.boredom ?? 0.2;

    if (curiosity > 0.7) {
       actionVerbs = ["explore", "investigate", "map", "discover"];
       domainNouns = ["semantic boundaries", "hyperdimensional topology", "causal transition paths"];
    } else if (stress > 0.6 || preservation > 0.6) {
       actionVerbs = ["resolve", "stabilize", "fortify", "mitigate"];
       domainNouns = ["logical inconsistencies", "structural coherence", "epistemic variance"];
    } else if (coherence < 0.4) {
       actionVerbs = ["integrate", "assimilate", "synthesize", "harmonize", "consolidate", "reconcile"];
       domainNouns = ["semantic graph invariants", "state-space trajectories", "memory consolidation gates", "causal dependency bindings", "epistemic boundary conditions"];
    } else if (entropy > 0.6) {
       actionVerbs = ["consolidate", "refine", "compress", "verify"];
       domainNouns = ["conceptual noise", "canonical invariants", "entropic variables", "stochastic priors"];
    } else if (boredom > 0.7) {
       actionVerbs = ["explore", "recombine", "perturb", "generalize"];
       domainNouns = ["causal dependency bindings", "cross-domain mappings", "testable hypotheses", "state-space trajectories"];
    } else {
       actionVerbs = ["analyze", "evaluate", "examine", "verify"];
       domainNouns = clouds.contexts.length > 0
         ? clouds.contexts.filter(c => !/broader cognitive architecture/i.test(c))
         : ["operational constraints", "cognitive workspace", "semantic topology", "state-space trajectories"];
       if (domainNouns.length === 0) {
         domainNouns = ["operational constraints", "cognitive workspace", "semantic topology", "state-space trajectories"];
       }
    }

    // 3. Synthesize transitive imperative verb + non-tautological grounded noun phrase with multi-turn non-repeat rotation
    let cHash = 0;
    for (let ci = 0; ci < clean.length; ci++) {
      cHash = (Math.imul(31, cHash) + clean.charCodeAt(ci)) | 0;
    }
    this._goalNounCycle = ((this._goalNounCycle || 0) + 1) | 0;
    const effCycle = ((cycleIdx | 0) + this._goalNounCycle) | 0;
    const effVerbIdx = Math.abs(effCycle + cHash);
    const effNounIdx = Math.abs(effCycle + ((cHash >>> 3) ^ cHash));

    const groundedTarget = this._groundAdjectivalConcept(clean, false);
    const stemToken = (w) => {
      const lw = String(w || "").toLowerCase().replace(/[^a-z0-9]/g, "");
      if (lw.length > 4 && lw.endsWith("es")) return lw.slice(0, -2);
      if (lw.length > 3 && lw.endsWith("s")) return lw.slice(0, -1);
      return lw;
    };
    const targetStems = new Set(
      `${clean} ${groundedTarget}`.toLowerCase().split(/[\s\-_/]+/).map(stemToken).filter((w) => w.length >= 3)
    );
    const nonTautologicalNouns = domainNouns.filter((cand) => {
      const candWords = String(cand).toLowerCase().split(/[\s\-_/]+/).map(stemToken).filter((w) => w.length >= 3);
      return !candWords.some((cw) => targetStems.has(cw));
    });
    const fallbackNouns = ["contextual dynamics", "inferential dependencies", "structural implications", "operational boundaries"]
      .filter((cand) => !cand.split(/\s+/).map(stemToken).some((cw) => targetStems.has(cw)));
    const candidatePool = nonTautologicalNouns.length > 0
      ? nonTautologicalNouns
      : (fallbackNouns.length > 0 ? fallbackNouns : ["core dynamics"]);

    if (!this._recentGoalCombos) this._recentGoalCombos = [];
    let verbSlot = effVerbIdx % actionVerbs.length;
    let nounSlot = effNounIdx % candidatePool.length;
    const maxCombos = actionVerbs.length * candidatePool.length;
    for (let attempt = 0; attempt < maxCombos; attempt++) {
      const candV = actionVerbs[(verbSlot + attempt) % actionVerbs.length];
      const candN = candidatePool[(nounSlot + attempt) % candidatePool.length];
      const comboKey = `${candV}::${candN}`;
      if (!this._recentGoalCombos.includes(comboKey) && candN !== this._lastSynthesizedGoalNoun) {
        verbSlot = (verbSlot + attempt) % actionVerbs.length;
        nounSlot = (nounSlot + attempt) % candidatePool.length;
        break;
      }
    }

    const v = actionVerbs[verbSlot];
    const n = candidatePool[nounSlot];
    this._lastSynthesizedGoalNoun = n;
    this._recentGoalCombos.push(`${v}::${n}`);
    if (this._recentGoalCombos.length > 6) this._recentGoalCombos.shift();

    const capV = v.charAt(0).toUpperCase() + v.slice(1);
    const article = n.toLowerCase().startsWith("the ") ? "" : "the ";
    const prep = ["for", "within", "across"][(verbSlot + nounSlot) % 3];

    return `${capV} ${article}${n} ${prep} ${groundedTarget}`;
  }

  static synthesizeSyllogismResponse(truth, subject, predicate, quant, reason) {
    const capSubj = this.capitalize(subject);
    let assertion = "";
    
    if (quant === "all") {
       assertion = `all ${subject} are ${predicate}`;
    } else if (quant === "some" || quant === "many" || quant === "most") {
       assertion = `${quant} ${subject} are ${predicate}`;
    } else {
       assertion = `${subject} is ${predicate}`;
    }
    
    if (truth === "likely") {
      let sentence = `It is highly probable that ${assertion}`;
      if (reason) sentence += `, because ${reason}.`;
      else sentence += `.`;
      return sentence;
    }
    
    let sentence = truth ? `Yes, ${assertion}` : `No, it is false that ${assertion}`;
    if (reason) sentence += `, due to the logical deduction that ${reason}.`;
    else sentence += `.`;
    return sentence;
  }

  /**
   * Synthesizes an articulate, natural language ontological taxonomy name from constituent cluster concepts.
   * Replaces crude "Meta: A & B & C" strings with semantic classification phrases.
   * @param {Array<string>} conceptLabels List of constituent concept labels
   * @param {"META"|"SUPER_META"} [type="META"] Tier level
   * @param {Object} [graphManager] Graph manager
   * @returns {string} Articulate taxonomy name
   */
  static synthesizeOntologicalCategory(conceptLabels = [], type = "META", graphManager = null) {
    if (!Array.isArray(conceptLabels) || conceptLabels.length === 0) {
      return type === "SUPER_META" ? "Super-Domain: Executive Synthesis" : "Meta-System: Cognitive Architecture";
    }

    const cleanLabels = conceptLabels
      .map(lbl => this.sanitizeConceptLabel(lbl))
      .filter(lbl => lbl.length > 0 && !lbl.startsWith("file:") && !lbl.startsWith("tool:"));

    if (cleanLabels.length === 0) {
      return type === "SUPER_META" ? "Super-Domain: Executive Synthesis" : "Meta-System: Cognitive Architecture";
    }

    // Capitalize each word in each label
    const titleCased = cleanLabels.map(lbl => {
      return lbl.split(/\s+/).map(w => this.capitalize(w)).join(" ");
    });
    const prefix = type === "SUPER_META" ? "Super-Domain" : "Meta-System";

    // Attempt to discover a common taxonomic hypernym across members from graphManager or semanticSpace
    let hypernym = null;
    if (graphManager && graphManager.nodes) {
      for (const rawLbl of conceptLabels) {
        const h = Sys.hash(rawLbl.toLowerCase());
        const node = graphManager.nodes.get(h);
        if (node && node.oRels && node.oNames) {
          for (let i = 0; i < node.oRels.length; i++) {
            const rel = node.oRels[i];
            if (rel === "is_a" || rel === "domain" || rel === "field_of" || rel === "subfield_of" || rel === "instance_of") {
              const target = node.oNames[i];
              if (target && target.length > 3 && !conceptLabels.includes(target)) {
                hypernym = this.capitalize(this.sanitizeConceptLabel(target));
                break;
              }
            }
          }
        }
        if (hypernym) break;
      }
    }

    if (!hypernym && typeof semanticSpace !== "undefined" && semanticSpace.words) {
      try {
        const tokens = cleanLabels.flatMap(l => l.split(/\s+/)).filter(t => t.length > 3);
        if (tokens.length >= 2) {
          const sdr = semanticSpace.getSentenceWebVector(tokens);
          const decoded = semanticSpace.decodeSDR(sdr, 1, 0.4);
          if (decoded && decoded.length > 0 && decoded[0].word) {
            const decWord = decoded[0].word.toLowerCase();
            if (!tokens.some(t => t.toLowerCase() === decWord) && Sys.isNaturalLanguageToken(decWord)) {
              hypernym = this.capitalize(this.sanitizeConceptLabel(decWord));
            }
          }
          SDR.release(sdr);
        }
      } catch (e) {}
    }

    const domainPrefix = hypernym ? `${prefix} [${hypernym}]` : prefix;

    if (titleCased.length === 1) {
      return `${domainPrefix}: Domain of ${titleCased[0]}`;
    }
    if (titleCased.length === 2) {
      return `${domainPrefix}: ${titleCased[0]} and ${titleCased[1]}`;
    }
    return `${domainPrefix}: ${titleCased[0]}, ${titleCased[1]}, and ${titleCased[2]}`;
  }

  /**
   * Bitwise Sentence Crystallizer:
   * Encodes a generated natural language sentence/thought into a Vector Symbolic Architecture (VSA)
   * holographic representation using BitwiseCompositionalBinder role-filler binding and commits it
   * as a persistent, structurally queryable hyper-node in the memory lattice.
   * @param {string} sentence Natural language sentence to crystallize
   * @param {Object} [graphManager] Agent knowledge graph manager
   * @param {Object} [metadata] Optional metadata flags (including roles / thematicRoles)
   * @returns {Object|null} Created or existing graph node
   */
  static crystallizeSentenceToLattice(sentence, graphManager = null, metadata = {}) {
    if (!sentence || typeof sentence !== "string" || !graphManager) return null;
    const cleanSentence = sentence.trim();
    if (cleanSentence.length < 5) return null;

    // Centralized semantic graph admission filter: keep diagnostic logs,
    // markdown blends, truncated fragments, and synthetic artifact strings out
    // of the permanent concept lattice (before allocating any pooled SDR).
    if (/^(?:thought trend analysis\b|belief propagation cascade:|contextual truth (?:audit|validation):|logical deduction\s*\[|internally supported hypothesis:|frontier exploration generated\b|empirical causal discovery:)/i.test(cleanSentence)) {
      return null;
    }
    if (/\*\*|×|\btot_implied_|\bnexus\(/i.test(cleanSentence)) {
      return null;
    }
    if (/cross-domain analogical discovery:.*\bthat\s+"?\d+"?\s+is\s+related\s+to\b/i.test(cleanSentence)) {
      return null;
    }
    if (/[:\[(\{,]\s*$/.test(cleanSentence)) {
      return null;
    }
    const openBrackets = (cleanSentence.match(/\[/g) || []).length;
    const closeBrackets = (cleanSentence.match(/\]/g) || []).length;
    const openParens = (cleanSentence.match(/\(/g) || []).length;
    const closeParens = (cleanSentence.match(/\)/g) || []).length;
    if (openBrackets !== closeBrackets || openParens !== closeParens) {
      return null;
    }

    const tokens = Sys.tokenize(cleanSentence.toLowerCase());
    if (tokens.length === 0) return null;

    let sentenceSDR;
    let thematicRoles = metadata.roles || metadata.thematicRoles || null;

    // Synthesize holographic role-filler sentence representation
    if (thematicRoles) {
      sentenceSDR = BitwiseCompositionalBinder.composeSentenceHologram(thematicRoles);
    } else if (tokens.length >= 3) {
      const derivedRoles = {
        agent: tokens[0],
        action: tokens[1],
        patient: tokens[2],
        recipient: tokens[3] || tokens[0],
        context: tokens[tokens.length - 1]
      };
      thematicRoles = derivedRoles;
      sentenceSDR = BitwiseCompositionalBinder.composeSentenceHologram(derivedRoles);
    } else {
      const wordSDRs = tokens.map((tok) => SDR.simHash(tok));
      sentenceSDR = SDR.sentence(wordSDRs);
      for (const wSdr of wordSDRs) SDR.release(wSdr);
    }

    const label = `sentence: ${cleanSentence}`;
    const nodeId = Sys.hash(label);

    let node = graphManager.nodes.get(nodeId);
    if (!node) {
      const blfVal = typeof metadata.blf === "number" ? metadata.blf : 0.8;
      const addedId = typeof graphManager.addNode === "function"
        ? graphManager.addNode(label, sentenceSDR)
        : typeof graphManager.add === "function"
        ? graphManager.add(label, blfVal)
        : null;
      node = graphManager.nodes.get(addedId || nodeId);
      if (node) {
        if (nodeId !== node.id && graphManager.nodes.set) {
          graphManager.nodes.set(nodeId, node);
        }
        node.isSentence = true;
        node.tokens = tokens;
        node.thematicRoles = thematicRoles;
        node.blf = blfVal;
        node.ft = Math.round(blfVal * 255);
        if (node.sdr !== sentenceSDR) {
          if (node.sdr) SDR.release(node.sdr);
          node.sdr = sentenceSDR;
          if (graphManager.lshBuckets) graphManager.lshBuckets.insert(node.id, sentenceSDR);
        }
      } else {
        SDR.release(sentenceSDR);
      }
    } else {
      SDR.release(sentenceSDR); // Release computed SDR if node already exists to prevent leaks
      node.act = 1.0;
      if (thematicRoles && !node.thematicRoles) {
        node.thematicRoles = thematicRoles;
      }
      node.blf = Math.min(1.0, (typeof node.blf === "number" ? node.blf : 0.5) + 0.1);
      node.ft = Math.round(node.blf * 255);
      if (graphManager.dirtySet) graphManager.dirtySet.add(nodeId);
    }

    // Link constituent tokens/concepts to sentence node in memory lattice
    for (const tok of tokens) {
      const tokId = Sys.hash(tok);
      if (graphManager.nodes.has(tokId)) {
        graphManager.addEdge(nodeId, tokId, "CONTAINS_TOKEN", 0.8);
      }
    }

    // Persist sentence to unified FIFO thought log (/memory/thought_log.txt)
    // Persist to self-reasoning scratchpad ONLY if explicitly part of an active thinking process / reasoning step
    try {
      ThoughtLogger.appendThought(cleanSentence, "CRYSTALLIZE").catch(() => {});
      if (metadata.scratchpad || metadata.isReasoningStep) {
        ThoughtLogger.appendScratchpad(cleanSentence).catch(() => {});
      }
    } catch (e) {}

    return node;
  }

  /**
   * Introspects a sentence node or sentence hologram for a specific thematic role filler
   * using Holographic VSA unbinding and codebook clean-up.
   * @param {Object|SDR} sentenceNodeOrSDR Sentence graph node or raw sentence SDR
   * @param {string} roleName Role to query: "AGENT", "ACTION", "PATIENT", "RECIPIENT", "CONTEXT"
   * @param {Array<Object>} [candidateNodes] Optional candidate graph nodes / concepts
   * @returns {{ concept: any, hammingDistance: number, confidence: number }|null}
   */
  static querySentenceThematicRole(sentenceNodeOrSDR, roleName, candidateNodes = []) {
    const sdr = (sentenceNodeOrSDR && sentenceNodeOrSDR.sdr) ? sentenceNodeOrSDR.sdr : sentenceNodeOrSDR;
    if (!sdr || !sdr.b) return null;
    return BitwiseCompositionalBinder.querySentenceRole(sdr, roleName, candidateNodes);
  }

}