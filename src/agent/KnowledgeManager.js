import { NaturalLanguageSynthesizer } from "../cognition/NaturalLanguageSynthesizer.js";
import { SDR } from "../structs.js";
import { BitIntel } from "../BitIntel.js";
import { ToolForge } from "../ToolForge.js";
import { Sys, RNG, Bitwise, Profiler } from "../utils.js";
import { VM } from "../VM.js";
import { HierarchicalBinder } from "../HierarchicalBinder.js";
import { KnowledgeAbstraction } from "./KnowledgeAbstraction.js";
import { bus } from "../bus.js";
import { BitwiseAttention } from "../memory/BitwiseAttention.js";
import {
  buildReverseTypedRelationIndex,
  getReverseSubjectCandidateIds,
  isReverseTypedRelationIndexCurrent,
} from "../memory/ReverseTypedRelationIndex.js";
import { semanticSpace } from "../core/SemanticSpace.js";
import { NumeralArithmeticCognition } from "../intel/NumeralArithmeticCognition.js";
import {
  classifyStructuredQualifier,
  STRUCTURED_QUALIFIER_TYPE,
} from "../cognition/StructuredQualifier.js";
import {
  INGEST_PROVENANCE,
  isTelemetryPayload,
  extractWorldFactsFromToolResult,
} from "../cognition/ProvenanceGate.js";

const UI = {
  log: (type, msg) => bus.emit("SYS_LOG", { type, msg }),
};

const FLAG_PROTECTED = 32;
const FLAG_TECHNICAL_ARTIFACT = 64;

const NEGATIVE_STYLES = ["do", "never", "copula", "modal", "modal_copula"];

const STRUCTURED_CAUSAL_PREDICATES = new Set([
  "cause", "causes", "enable", "enables", "prevent", "prevents",
  "trigger", "triggers", "drive", "drives", "lead", "leads",
  "result", "results",
]);

const BASE_VERBS_ENDING_IN_ED = new Set([
  "need", "feed", "exceed", "proceed", "succeed", "bleed", "breed", "speed",
  "heed", "seed", "weed", "embed", "shed", "shred", "wed", "bed"
]);

const IRREGULAR_PAST_SIMPLE_VERBS = new Set([
  "was", "were", "had", "did", "went", "saw", "made", "found", "knew",
  "thought", "took", "came", "gave", "told", "became", "left", "felt",
  "brought", "began", "kept", "held", "wrote", "stood", "heard", "meant",
  "met", "ran", "paid", "sat", "spoke", "lay", "led", "grew", "lost", "fell",
  "sent", "built", "understood", "drew", "broke", "spent", "rose", "drove",
  "bought", "wore", "chose", "fed", "bled", "bred", "sped", "fled", "swam",
  "rang", "sang", "sank", "stole", "tore", "wove", "woke", "forgave",
  "forgot", "shook", "shrank", "froze", "bore", "swore", "threw", "flew",
  "caught", "taught", "fought", "sought"
]);

const HISTORICAL_TEMPORAL_CUE_RE =
  /\b(?:did\s+not|didn't|did|was\s+not|wasn't|were\s+not|weren't|was|were|had\s+not|hadn't|had|yesterday|previously|formerly|earlier|in\s+the\s+past|ago|last\s+(?:night|week|month|year|cycle|run|session|time))\b|(?<!\b(?:is|are|am)\s)\bused\s+to\b/i;

const NEGATIVE_CUE_RE =
  /\b(?:not|never|no|neither|without|cannot)\b|\bcan't\b|\b(?:don't|doesn't|didn't|isn't|aren't|wasn't|weren't|won't|wouldn't|couldn't|shouldn't|mustn't|hasn't|haven't|hadn't)\b/i;

export class KnowledgeManager {
  constructor(agent) {
    this.agent = agent;
    this.abstraction = new KnowledgeAbstraction(agent);
    this._recentIngestHashes = new Uint32Array(64);
    this._recentIngestHead = 0;
    this._subjectConflicts = new Map();
    this._conflictTotals = {
      totalConflicts: 0,
      polarityConflicts: 0,
      objectConflicts: 0,
      locatorConflicts: 0
    };
    this._scopedResolutions = new Map();
    this._handledConflictKeys = new Set();
    this._reverseSubjectIndexMetrics = {
      queryCount: 0,
      rebuildCount: 0,
      cacheHitCount: 0,
      fallbackCount: 0,
      lastMode: "uninitialized",
      lastBuildDurationMs: 0,
      lastQueryDurationMs: 0,
      lastSourceNodeCount: 0,
      lastScannedEdgeCount: 0,
      lastIndexedEntryCount: 0,
      lastCandidateSubjectCount: 0,
    };
  }

  _buildReverseSubjectIndex(graph) {
    return buildReverseTypedRelationIndex(graph);
  }

  _getReverseSubjectCandidateIds(candidateVerbs, objectCandidates) {
    const graph = this.agent?.graph;
    const metrics = this._reverseSubjectIndexMetrics || (this._reverseSubjectIndexMetrics = {
      queryCount: 0,
      rebuildCount: 0,
      cacheHitCount: 0,
      fallbackCount: 0,
      lastMode: "uninitialized",
      lastBuildDurationMs: 0,
      lastQueryDurationMs: 0,
      lastSourceNodeCount: 0,
      lastScannedEdgeCount: 0,
      lastIndexedEntryCount: 0,
      lastCandidateSubjectCount: 0,
    });
    const startedAt = typeof performance !== "undefined" ? performance.now() : Date.now();
    metrics.queryCount++;

    if (!graph?.nodes) {
      metrics.fallbackCount++;
      metrics.lastMode = "full-scan-no-graph";
      metrics.lastCandidateSubjectCount = graph?.nodes?.size || 0;
      metrics.lastQueryDurationMs = 0;
      return null;
    }

    let index = graph._reverseTypedRelationIndexCache || null;
    if (!isReverseTypedRelationIndexCurrent(index, graph)) {
      try {
        index = this._buildReverseSubjectIndex(graph);
        graph._reverseTypedRelationIndexCache = index;
        metrics.rebuildCount++;
        metrics.lastBuildDurationMs = Number(index?.buildDurationMs || 0);
        metrics.lastSourceNodeCount = Number(index?.sourceNodeCount || graph.nodes.size);
        metrics.lastScannedEdgeCount = Number(index?.scannedEdges || 0);
        metrics.lastIndexedEntryCount = Number(index?.indexedEntries || 0);
      } catch (_) {
        graph._reverseTypedRelationIndexCache = null;
        metrics.fallbackCount++;
        metrics.lastMode = "full-scan-index-build-error";
        metrics.lastCandidateSubjectCount = graph.nodes.size;
        metrics.lastQueryDurationMs = Math.max(
          0,
          (typeof performance !== "undefined" ? performance.now() : Date.now()) - startedAt,
        );
        return null;
      }
    } else {
      metrics.cacheHitCount++;
    }

    if (!index?.available) {
      metrics.fallbackCount++;
      metrics.lastMode = `full-scan-${index?.reason || "index-unavailable"}`;
      metrics.lastCandidateSubjectCount = graph.nodes.size;
      metrics.lastQueryDurationMs = Math.max(
        0,
        (typeof performance !== "undefined" ? performance.now() : Date.now()) - startedAt,
      );
      return null;
    }

    const candidateIds = getReverseSubjectCandidateIds(
      index,
      candidateVerbs,
      objectCandidates,
    );
    if (candidateIds === null) {
      metrics.fallbackCount++;
      metrics.lastMode = "full-scan-candidate-lookup-unavailable";
      metrics.lastCandidateSubjectCount = graph.nodes.size;
      metrics.lastQueryDurationMs = Math.max(
        0,
        (typeof performance !== "undefined" ? performance.now() : Date.now()) - startedAt,
      );
      return null;
    }

    metrics.lastMode = "reverse-index";
    metrics.lastCandidateSubjectCount = candidateIds.size;
    metrics.lastQueryDurationMs = Math.max(
      0,
      (typeof performance !== "undefined" ? performance.now() : Date.now()) - startedAt,
    );
    return candidateIds;
  }

  clusterKnowledge() {
    this.abstraction.abstract();
  }

  trackSequence(node) {
    if (!node || !node.sdr) return;

    const a = this.agent;
    if (a.ctxWindow.length > 0) {
      const isNovelConcept = BitIntel.isNovel(node.lbl);
      if (!isNovelConcept && RNG.next() > 0.15) {
        // Skip transformer learning for well-known concepts
        // Still update ctxSDR and temporal.learn() — those are cheap
        const oldCtx = a.ctxSDR;
        const permutedCtx = a.ctxSDR.permute();
        a.ctxSDR = permutedCtx.bind(node.sdr);
        // Synergistic Intelligence Application: Bitwise Layer Norm
        // Context SDRs slowly densify into pure 1s after enough overlapping additions.
        // Bitwise Layer Norm rescales the sparsity and eliminates dimensional saturation.
        Bitwise.bitwiseLayerNorm(a.ctxSDR.b, a.ctxSDR.b);
        Bitwise.bitwiseSwiGLU(a.ctxSDR.b, a.ctxSDR.b);
        SDR.release(permutedCtx);
        SDR.release(oldCtx);
        BitIntel.temporal.learn(a.ctxSDR, node.sdr);
        a.ctxWindow.push(node);
        const maxWindow = Math.max(
          2,
          8 - Math.floor(VM.stress * 4) + Math.floor(a.coherence * 4),
        );
        if (a.ctxWindow.length > maxWindow) a.ctxWindow.shift();
        return;
      }

      BitIntel.temporal.learn(a.ctxSDR, node.sdr);
      // Step 115: Train Bitwise Transformer (BitNet 1.58b logic)
      if (BitIntel.transformer.learn) {
        SDR.withTemp((contextSDR) => {
          SDR.withTemp((tempSDR) => {
            let headIdx = 0;
            for (let head of BitIntel.transformer.attentionHeads) {
              for (let j = 0; j < 8; j++) {
                tempSDR.b[j] = head.mask[j];
                tempSDR.i[j] = head.inhibitoryMask[j];
              }
              Bitwise.bitwiseRoPE(tempSDR.b, headIdx + 1, tempSDR.b);
              Bitwise.bitwiseRoPE(tempSDR.i, headIdx + 1, tempSDR.i);
              for (let j = 0; j < 8; j++) {
                contextSDR.b[j] |= tempSDR.b[j];
                contextSDR.i[j] |= tempSDR.i[j];
              }
              headIdx++;
            }
            // Sparsify to maintain dimensional stability
            contextSDR.sparsify(48);
            BitIntel.transformer.learn(
              contextSDR,
              node.sdr,
              a.emotions ? a.emotions.state : null,
            );
          });
        });
      }

      if (a.swarm && RNG.next() < 0.15) {
        // Natural language translation of Markov sequences for P2P gossip
        const ctxNodes = BitIntel.lsh.query(a.ctxSDR, 2);
        const ctxTokens = ctxNodes.map(id => a.graph.nodes.get(id)?.lbl).filter(Boolean);
        if (ctxTokens.length > 0) {
           const ctxClause = ctxTokens.length > 1
             ? (NaturalLanguageSynthesizer.synthesizeFromGrammaticalCloud(ctxTokens[0], a.graph, { contextTokens: ctxTokens }) || ctxTokens.join(" and "))
             : (NaturalLanguageSynthesizer.synthesizeFromGrammaticalCloud(ctxTokens[0], a.graph) || ctxTokens[0]);
           const ruleText = `In temporal observation, when ${ctxClause.toLowerCase().replace(/\.$/, "")}, it regularly transitions into and reinforces ${node.lbl}.`;
           if (a.swarm.gossip) a.swarm.gossip(ruleText);
           if (a.graph) {
             NaturalLanguageSynthesizer.crystallizeSentenceToLattice(ruleText, a.graph, { blf: 0.88, transition: true });
           }
        }
      }
    }

    a.ctxWindow.push(node);
    BitIntel.attention.push(node.sdr);
    if (BitIntel.transformer.attentionHeads) {
      for (let head of BitIntel.transformer.attentionHeads) {
        head.push(node.sdr);
      }
    }
    const oldCtxOuter = a.ctxSDR;
    const permutedCtx = a.ctxSDR.permute();
    a.ctxSDR = permutedCtx.bind(node.sdr);

    // Synergistic Intelligence Application: Bitwise Layer Norm & SwiGLU
    // Eliminates dimensional saturation of the context SDR across long sequences.
    Bitwise.bitwiseLayerNorm(a.ctxSDR.b, a.ctxSDR.b);
    Bitwise.bitwiseSwiGLU(a.ctxSDR.b, a.ctxSDR.b);

    SDR.release(permutedCtx);
    SDR.release(oldCtxOuter);

    const maxWindow = Math.max(
      2,
      8 - Math.floor(VM.stress * 4) + Math.floor(a.coherence * 4),
    );
    if (a.ctxWindow.length > maxWindow) a.ctxWindow.shift();

    // Interconnect all nodes in the context window to form a cohesive semantic web
    for (let i = 0; i < a.ctxWindow.length - 1; i++) {
      const pastNode = a.ctxWindow[i];
      if (pastNode && node && pastNode.id !== node.id) {
        BitIntel.adjMatrix.addDirectedEdge(pastNode.id, node.id, true);
        if (pastNode.lbl && node.lbl) {
          a.workingMemory.addNeighbor(pastNode, node.id, node.lbl);
        }
      }
    }
  }

  /**
   * Stores a high-confidence subject–predicate–object assertion as typed graph edges.
   * The original token-level working-memory ingestion remains unchanged.
   * @param {string} txt Declarative user assertion
   * @param {number} blf Base-level belief / salience
   * @returns {{ subject: string, verb: string, object: string, locator: string, stored: boolean }|null}
   */
  /**
   * Converts a small, explicit set of negative assertion patterns into a
   * positive grammatical frame plus an explicit polarity marker. Unsupported
   * negation is rejected by ingestStructuredAssertion rather than misparsed.
   * @param {string} txt
   * @returns {{ parsed: object, style: string }|null}
   */
  _inflectThirdPerson(value) {
    const verb = String(value || "").toLowerCase();
    if (!verb) return "";
    if (
      verb.endsWith("ies") ||
      verb.endsWith("es") ||
      (verb.endsWith("s") && !verb.endsWith("ss") && !verb.endsWith("us") && !verb.endsWith("is"))
    ) {
      return verb;
    }
    if (/[^aeiou]y$/.test(verb)) return `${verb.slice(0, -1)}ies`;
    if (/(?:s|x|z|ch|sh|o)$/.test(verb)) return `${verb}es`;
    return `${verb}s`;
  }

  _toBaseVerb(targetVerb) {
    const v = String(targetVerb || "").toLowerCase().trim();
    if (!v) return "";
    if (v.endsWith("ies") && v.length > 4) return `${v.slice(0, -3)}y`;
    if (/(?:sses|[sc]hes|xes|zes|oes)$/.test(v)) return v.slice(0, -2);
    if (v.endsWith("s") && !v.endsWith("ss") && !v.endsWith("us") && !v.endsWith("is") && v.length > 2) {
      return v.slice(0, -1);
    }
    return v;
  }

  _formatDenialPhrase(targetVerb, style) {
    const baseVerb = this._toBaseVerb(targetVerb);
    if (style === "do") return `does not ${baseVerb}`;
    if (style === "never") return `never ${targetVerb}`;
    if (style === "modal") return `cannot ${baseVerb}`;
    if (style === "modal_copula") return `cannot be ${targetVerb} to`;
    return `is not ${targetVerb} to`;
  }

  formatStructuredFactStatement(fact) {
    if (!fact || !fact.subject || !fact.verb || !fact.object) return "";
    const locText = fact.locator ? ` in ${fact.locator}` : "";
    if (fact.polarity === "negative") {
      const denialPhrase = this._formatDenialPhrase(fact.verb, fact.negationStyle || "do");
      return `${fact.subject} ${denialPhrase} ${fact.object}${locText}`;
    }
    return `${fact.subject} ${fact.verb} ${fact.object}${locText}`;
  }

  _isPastTenseVerb(word) {
    const clean = String(word || "").toLowerCase().trim();
    if (!clean) return false;
    if (IRREGULAR_PAST_SIMPLE_VERBS.has(clean)) return true;
    return clean.endsWith("ed") && !BASE_VERBS_ENDING_IN_ED.has(clean);
  }

  _stripUpdatePrefix(txt) {
    return String(txt || "")
      .trim()
      .replace(
        /^(?:(?:to\s+clarify|correction|actually|more\s+precisely|update|retract|withdraw)\s*[:,]?\s*)/i,
        ""
      )
      .trim();
  }

  _hasHistoricalOrPastTenseCue(txt, options = {}) {
    const source = this._stripUpdatePrefix(txt);
    if (!source) return false;
    if (HISTORICAL_TEMPORAL_CUE_RE.test(source)) return true;
    if (options.rawVerb && this._isPastTenseVerb(options.rawVerb)) return true;
    if (!options.negated && options.parsedVerb && this._isPastTenseVerb(options.parsedVerb)) return true;
    return false;
  }

  _parseNegatedStructuredAssertion(txt) {
    if (!txt || typeof txt !== "string") return null;
    const classifier = this.agent.grammarClassifier || this.agent.qaEngine?.classifier;
    if (!classifier || typeof classifier.classifySentence !== "function") return null;

    const source = txt.trim().replace(/[.!?]+\s*$/, "");
    if (HISTORICAL_TEMPORAL_CUE_RE.test(source)) return null;

    let assertionText = "";
    let style = "";

    const doSupport = source.match(
      /^(.+?)\s+(?:do\s+not|does\s+not|don't|doesn't)\s+([a-z][a-z-]*)\s+(.+)$/i
    );
    if (doSupport) {
      if (this._isPastTenseVerb(doSupport[2])) return null;
      assertionText = `${doSupport[1]} ${this._inflectThirdPerson(doSupport[2])} ${doSupport[3]}`;
      style = "do";
    } else {
      const neverMatch = source.match(
        /^(.+?)\s+never\s+([a-z][a-z-]*)\s+(.+)$/i
      );
      if (neverMatch) {
        if (this._isPastTenseVerb(neverMatch[2])) return null;
        assertionText = `${neverMatch[1]} ${this._inflectThirdPerson(neverMatch[2])} ${neverMatch[3]}`;
        style = "never";
      } else {
        const modalMatch = source.match(
          /^(.+?)\s+(?:cannot|can\s+not|can't)\s+([a-z][a-z-]*)\s+(.+)$/i
        );
        if (modalMatch) {
          const modalVerb = modalMatch[2].toLowerCase();
          if (modalVerb === "be") {
            assertionText = `${modalMatch[1]} ${modalMatch[3]}`;
            style = "modal_copula";
          } else {
            if (this._isPastTenseVerb(modalVerb)) return null;
            assertionText = `${modalMatch[1]} ${this._inflectThirdPerson(modalVerb)} ${modalMatch[3]}`;
            style = "modal";
          }
        } else {
          const copula = source.match(
            /^(.+?)\s+(?:is\s+not|are\s+not|isn't|aren't)\s+(.+)$/i
          );
          if (copula) {
            assertionText = `${copula[1]} ${copula[2]}`;
            style = "copula";
          }
        }
      }
    }

    if (!assertionText) return null;
    const parsed = classifier.classifySentence(assertionText);
    const hasExplicitVerb = Array.isArray(parsed?.tokens) &&
      parsed.tokens.some(token =>
        token.role === "VERB" &&
        String(token.word || "").toLowerCase() === String(parsed.verb || "").toLowerCase()
      );
    if (!hasExplicitVerb) return null;

    return { parsed, style, assertionText };
  }

  ingestStructuredAssertion(txt, blf = 0.8) {
    if (!txt || typeof txt !== "string" || !this.agent?.graph?.addNeighbor) return null;
    if (this._hasHistoricalOrPastTenseCue(txt)) return null;

    const classifier = this.agent.grammarClassifier || this.agent.qaEngine?.classifier;
    if (!classifier || typeof classifier.classifySentence !== "function") return null;

    const negated = this._parseNegatedStructuredAssertion(txt);
    const hasNegationCue = NEGATIVE_CUE_RE.test(txt) &&
      !/\bnot\s+only\b/i.test(txt);
    // Never let an unsupported negative construction become a positive edge.
    if (hasNegationCue && !negated) return null;

    const parsed = negated?.parsed || classifier.classifySentence(txt);
    const hasExplicitVerb = Array.isArray(parsed?.tokens) &&
      parsed.tokens.some(token =>
        token.role === "VERB" &&
        String(token.word || "").toLowerCase() === String(parsed.verb || "").toLowerCase()
      );
    if (!hasExplicitVerb) return null;
    if (!negated && this._isPastTenseVerb(parsed.verb)) return null;

    const normalize = value => String(value || "")
      .toLowerCase()
      .replace(/^[^a-z0-9]+|[^a-z0-9]+$/g, "")
      .replace(/\s+/g, " ")
      .replace(/^(?:the|a|an)\s+/i, "")
      .trim();

    const subject = normalize(parsed.subject);
    const verb = normalize(parsed.verb);
    const object = normalize(parsed.object);
    const locator = normalize(parsed.locator);
    const locatorPreposition = normalize(parsed.locatorPreposition);
    const locatorType = locator
      ? classifyStructuredQualifier(locator, locatorPreposition).type
      : STRUCTURED_QUALIFIER_TYPE.UNKNOWN;
    const polarity = negated ? "negative" : "positive";
    const relation = negated ? `not_${negated.style}_${verb}` : verb;
    const genericLabels = new Set([
      "entity", "context", "it", "its", "they", "them", "their",
      "this", "that", "these", "those", "he", "she", "i", "we", "you"
    ]);

    // Do not turn pronoun references, parser fallbacks, or empty clauses into facts.
    if (
      !subject || !verb || !object ||
      subject.length > 64 || object.length > 64 || locator.length > 64 ||
      genericLabels.has(subject) || genericLabels.has(object) ||
      genericLabels.has(subject.split(" ")[0]) || genericLabels.has(object.split(" ")[0]) ||
      !/^[a-z][a-z0-9_-]*$/.test(verb)
    ) return null;

    const graph = this.agent.graph;
    // Ensure index snapshot is initialized before mutating this subject
    this.getStructuredConflictSummary();

    const subjectNode = graph.add(subject, blf);
    if (!subjectNode) return null;

    // Track previous conflict keys on this subject before adding the new claim
    const prevEntry = this._subjectConflicts.get(subjectNode.id);
    const prevKeys = new Set((prevEntry?.conflicts || []).map((c) => c.key));

    // Negative targets are polarity-specific bundle nodes. This prevents the
    // graph's one-edge-per-target rule from overwriting a positive claim about
    // the same object with its negative counterpart.
    const objectNode = polarity === "negative"
      ? graph.add(`fact_negation:${negated.style}:${verb}:${object}|${locator}`, blf)
      : graph.add(object, blf);
    if (!objectNode || subjectNode.id === objectNode.id) return null;

    const hasEdge = (node, targetId, targetRelation) => {
      if (!Array.isArray(node.oIds) || !Array.isArray(node.oRels)) return false;
      return node.oIds.some((id, index) =>
        id === targetId && normalize(node.oRels[index]) === targetRelation
      );
    };

    if (!Array.isArray(subjectNode.structuredVerbs)) {
      subjectNode.structuredVerbs = [];
    }
    if (!subjectNode.structuredVerbs.includes(verb)) {
      subjectNode.structuredVerbs.push(verb);
    }

    graph.addNeighbor(subjectNode, objectNode.id, objectNode.lbl, relation);
    let relationStored = hasEdge(subjectNode, objectNode.id, relation);

    // Units/locations are positive measurements only. A negative clause such
    // as "does not measure pressure in kilopascals" does not establish a unit.
    if (locator && polarity === "positive") {
      const locatorBundleLabel = `fact_locator:${object}|${locator}`;
      const locatorNode = graph.add(locatorBundleLabel, blf);
      if (locatorNode && locatorNode.id !== subjectNode.id) {
        const locatorRelation = locatorType === STRUCTURED_QUALIFIER_TYPE.MEASUREMENT_UNIT
          ? `${verb}_unit:${object}`
          : locatorType === STRUCTURED_QUALIFIER_TYPE.PHYSICAL_LOCATION
            ? `${verb}_location:${object}`
            : `${verb}_in:${object}`;
        graph.addNeighbor(subjectNode, locatorNode.id, locatorNode.lbl, locatorRelation);
        relationStored = relationStored && hasEdge(subjectNode, locatorNode.id, locatorRelation);
      }
    }

    if (relationStored) {
      if (this.agent?.truthMaintenanceEngine) {
        const claimId = `fact:${subject}:${verb}:${polarity}:${object}${locator ? `@${locator}` : ""}`;
        try {
          this.agent.truthMaintenanceEngine.addAssumption(claimId, blf, null, {
            subject, verb, object, locator, locatorType, locatorPreposition, polarity, source: "structured"
          });
        } catch (_) {}
      }
      if (!this._suppressMutationSync) {
        this._syncSubjectAfterMutation(subjectNode, prevKeys);
      }
    }

    return relationStored
      ? {
          subject,
          verb,
          object,
          locator,
          locatorType,
          locatorPreposition,
          polarity,
          negationStyle: negated?.style || "",
          stored: true
        }
      : null;
  }

  _parseStructuredAssertionText(txt) {
    if (!txt || typeof txt !== "string") return null;
    const source = this._stripUpdatePrefix(txt);
    if (this._hasHistoricalOrPastTenseCue(source)) return null;

    const classifier = this.agent.grammarClassifier || this.agent.qaEngine?.classifier;
    if (!classifier || typeof classifier.classifySentence !== "function") return null;

    const negated = this._parseNegatedStructuredAssertion(source);
    const hasNegationCue = NEGATIVE_CUE_RE.test(source) &&
      !/\bnot\s+only\b/i.test(source);
    if (hasNegationCue && !negated) return null;

    const parsed = negated?.parsed || classifier.classifySentence(source);
    const hasExplicitVerb = Array.isArray(parsed?.tokens) &&
      parsed.tokens.some(token =>
        token.role === "VERB" &&
        String(token.word || "").toLowerCase() === String(parsed.verb || "").toLowerCase()
      );
    if (!hasExplicitVerb) return null;
    if (!negated && this._isPastTenseVerb(parsed.verb)) return null;

    const normalize = value => String(value || "")
      .toLowerCase()
      .replace(/^[^a-z0-9]+|[^a-z0-9]+$/g, "")
      .replace(/\s+/g, " ")
      .replace(/^(?:the|a|an)\s+/i, "")
      .trim();

    const fact = {
      source,
      subject: normalize(parsed.subject),
      verb: normalize(parsed.verb),
      object: normalize(parsed.object),
      locator: normalize(parsed.locator),
      locatorPreposition: normalize(parsed.locatorPreposition),
      locatorType: classifyStructuredQualifier(
        normalize(parsed.locator),
        normalize(parsed.locatorPreposition)
      ).type,
      polarity: negated ? "negative" : "positive",
      negationStyle: negated?.style || ""
    };
    const genericLabels = new Set([
      "entity", "context", "it", "its", "they", "them", "their",
      "this", "that", "these", "those", "he", "she", "i", "we", "you"
    ]);

    if (
      !fact.subject || !fact.verb || !fact.object ||
      fact.subject.length > 64 || fact.object.length > 64 || fact.locator.length > 64 ||
      genericLabels.has(fact.subject) || genericLabels.has(fact.object) ||
      genericLabels.has(fact.subject.split(" ")[0]) || genericLabels.has(fact.object.split(" ")[0]) ||
      !/^[a-z][a-z0-9_-]*$/.test(fact.verb)
    ) return null;

    return fact;
  }

  correctStructuredAssertion(txt, blf = 0.8) {
    const fact = this._parseStructuredAssertionText(txt);
    if (!fact) return null;

    const graph = this.agent?.graph;
    if (!graph?.addNeighbor || typeof graph.removeNeighbor !== "function") return null;
    this.getStructuredConflictSummary();

    const subjectId = Sys.hash(fact.subject);
    const subjectNode = graph.nodes.get(subjectId);
    const prevEntry = this._subjectConflicts.get(subjectId);
    const prevKeys = new Set((prevEntry?.conflicts || []).map((conflict) => conflict.key));

    if (subjectNode) {
      const normalize = value => String(value || "").toLowerCase().replace(/\s+/g, " ").trim();
      const objectLabel = normalize(fact.object);
      const bundlePrefix = normalize(`fact_locator:${fact.object}|`);
      const objectIdsToRemove = new Set();
      const qualifierIdsToRemove = new Set();
      const preservedTargetQualifierIds = new Set();
      const existingObjectIds = new Set();

      for (let index = 0; index < (subjectNode.oIds || []).length; index++) {
        const relation = normalize(subjectNode.oRels?.[index] || "assoc");
        if (relation !== fact.verb) continue;
        const target = graph.nodes.get(subjectNode.oIds[index]);
        const label = normalize(target?.lbl || subjectNode.oNames?.[index]);
        if (label) existingObjectIds.add(label);
      }

      const sameObjectExists = existingObjectIds.has(objectLabel);
      const allowLegacyUnscopedLocator = sameObjectExists && existingObjectIds.size === 1;

      for (let index = 0; index < (subjectNode.oIds || []).length; index++) {
        const targetId = subjectNode.oIds[index];
        const relation = normalize(subjectNode.oRels?.[index] || "assoc");
        const target = graph.nodes.get(targetId);
        const label = normalize(target?.lbl || subjectNode.oNames?.[index]);

        // A correction supersedes prior negative bundles for this predicate.
        if (
          relation.startsWith("not_") &&
          NEGATIVE_STYLES.some(style => relation.startsWith(`not_${style}_${fact.verb}`)) &&
          label.startsWith("fact_negation:")
        ) {
          objectIdsToRemove.add(targetId);
          continue;
        }

        let qualifierObject = "";
        let qualifierValue = "";
        let qualifierType = STRUCTURED_QUALIFIER_TYPE.UNKNOWN;
        const typedQualifier = relation.match(
          new RegExp(`^${fact.verb}_(unit|location|in):(.+)$`)
        );

        if (typedQualifier) {
          qualifierObject = normalize(typedQualifier[2]);
          const prefix = normalize(`fact_locator:${qualifierObject}|`);
          if (label.startsWith(prefix)) {
            qualifierValue = label.slice(prefix.length);
            qualifierType = typedQualifier[1] === "unit"
              ? STRUCTURED_QUALIFIER_TYPE.MEASUREMENT_UNIT
              : typedQualifier[1] === "location"
                ? STRUCTURED_QUALIFIER_TYPE.PHYSICAL_LOCATION
                : classifyStructuredQualifier(qualifierValue, "in").type;
          }
        } else if (relation === `${fact.verb}_in` && allowLegacyUnscopedLocator && label) {
          qualifierObject = objectLabel;
          qualifierValue = label.startsWith(bundlePrefix)
            ? label.slice(bundlePrefix.length)
            : label;
          qualifierType = classifyStructuredQualifier(qualifierValue, "in").type;
        }

        if (!qualifierValue) continue;

        // Qualifiers attached to a different object are part of the old object
        // assertion being replaced. For the same object, only replace the
        // matching semantic dimension; keep a unit when correcting a location,
        // and keep a location when correcting a unit.
        const removeQualifier = !sameObjectExists ||
          qualifierObject !== objectLabel ||
          !fact.locator ||
          qualifierType === fact.locatorType;

        if (removeQualifier) {
          qualifierIdsToRemove.add(targetId);
        } else if (qualifierObject === objectLabel) {
          preservedTargetQualifierIds.add(targetId);
        }
      }

      // Object corrections still replace competing object claims for this verb.
      // Same-object negative corrections preserve the positive S-V-O edge only
      // when a complementary positive qualifier remains after replacement.
      for (let index = 0; index < (subjectNode.oIds || []).length; index++) {
        const targetId = subjectNode.oIds[index];
        const relation = normalize(subjectNode.oRels?.[index] || "assoc");
        if (relation !== fact.verb) continue;
        const target = graph.nodes.get(targetId);
        const label = normalize(target?.lbl || subjectNode.oNames?.[index]);
        const preserveForComplement = fact.polarity === "negative" &&
          label === objectLabel &&
          preservedTargetQualifierIds.size > 0;
        if (!preserveForComplement) objectIdsToRemove.add(targetId);
      }

      for (const targetId of qualifierIdsToRemove) objectIdsToRemove.add(targetId);
      for (const targetId of objectIdsToRemove) graph.removeNeighbor(subjectNode, targetId);

      if (subjectNode.scopedResolutions && subjectNode.scopedResolutions[fact.verb]) {
        delete subjectNode.scopedResolutions[fact.verb];
      }
      this._scopedResolutions.delete(`${fact.subject}::${fact.verb}`);
      this._reconcileSubjectKeysInJTMS(prevKeys, subjectNode, fact.verb);
    }

    let result = null;
    this._suppressMutationSync = true;
    try {
      result = this.ingestStructuredAssertion(fact.source, blf);
    } finally {
      this._suppressMutationSync = false;
    }
    if (subjectNode) {
      this._syncSubjectAfterMutation(subjectNode, prevKeys);
    }
    return result;
  }
  /**
   * Removes one explicitly named positive or negative assertion.
   * @param {string} txt A Retract: or Withdraw: utterance
   */
  retractStructuredAssertion(txt) {
    const fact = this._parseStructuredAssertionText(txt);
    if (!fact) return null;

    const graph = this.agent?.graph;
    if (!graph?.nodes || typeof graph.removeNeighbor !== "function") return null;
    this.getStructuredConflictSummary();

    const subjectId = Sys.hash(fact.subject);
    const subjectNode = graph.nodes.get(subjectId);
    if (!subjectNode) {
      return { retracted: false, ...fact };
    }

    const prevEntry = this._subjectConflicts.get(subjectId);
    const prevKeys = new Set((prevEntry?.conflicts || []).map((c) => c.key));

    const normalize = value => String(value || "").toLowerCase().replace(/\s+/g, " ").trim();
    const matchingObjectIds = [];
    const matchingLocatorIds = [];
    const negativeRelations = new Map(
      NEGATIVE_STYLES.map(style => [
        `not_${style}_${fact.verb}`,
        `fact_negation:${style}:${fact.verb}:${fact.object}|`
      ])
    );

    for (let index = 0; index < (subjectNode.oIds || []).length; index++) {
      const relation = normalize(subjectNode.oRels?.[index] || "assoc");
      const targetId = subjectNode.oIds[index];
      const target = graph.nodes.get(targetId);
      const label = normalize(target?.lbl || subjectNode.oNames?.[index]);

      if (fact.polarity === "negative") {
        const negativePrefix = negativeRelations.get(relation);
        if (
          negativePrefix &&
          label.startsWith(normalize(negativePrefix)) &&
          (!fact.locator || label === normalize(`${negativePrefix}${fact.locator}`))
        ) {
          matchingObjectIds.push(targetId);
        }
        continue;
      }

      if (relation === fact.verb && label === fact.object) {
        matchingObjectIds.push(targetId);
      }
      const locatorBundlePrefix = normalize(`fact_locator:${fact.object}|`);
      const locatorBundleValue = normalize(`fact_locator:${fact.object}|${fact.locator}`);
      const typedQualifierRelation =
        relation === `${fact.verb}_unit:${fact.object}` ||
        relation === `${fact.verb}_location:${fact.object}` ||
        relation === `${fact.verb}_in:${fact.object}`;
      if (
        typedQualifierRelation &&
        label.startsWith(locatorBundlePrefix) &&
        (!fact.locator || label === locatorBundleValue)
      ) {
        matchingLocatorIds.push(targetId);
      } else if (
        relation === `${fact.verb}_in` &&
        (!fact.locator || label === fact.locator)
      ) {
        // Backward compatibility for facts saved before object-specific bundles.
        matchingLocatorIds.push(targetId);
      }
    }

    if (
      matchingObjectIds.length === 0 ||
      (fact.polarity === "positive" && fact.locator && matchingLocatorIds.length === 0)
    ) {
      return {
        retracted: false,
        subject: fact.subject,
        verb: fact.verb,
        object: fact.object,
        locator: fact.locator,
        polarity: fact.polarity,
        negationStyle: fact.negationStyle || ""
      };
    }

    const removedQualifierIds = new Set(matchingLocatorIds);
    const objectQualifierPrefix = `fact_locator:${fact.object}|`;
    const hasRemainingQualifier = (subjectNode.oIds || []).some((targetId, index) => {
      if (removedQualifierIds.has(targetId)) return false;
      const relation = normalize(subjectNode.oRels?.[index] || "assoc");
      const target = graph.nodes.get(targetId);
      const label = normalize(target?.lbl || subjectNode.oNames?.[index]);
      const typedForObject =
        relation === `${fact.verb}_unit:${fact.object}` ||
        relation === `${fact.verb}_location:${fact.object}` ||
        relation === `${fact.verb}_in:${fact.object}`;
      if (typedForObject && label.startsWith(objectQualifierPrefix)) return true;

      // Legacy unscoped locator edges are still supported. When retracting one
      // value, preserve other values; when retracting the whole object, all were
      // added to removedQualifierIds above.
      if (relation !== `${fact.verb}_in`) return false;
      if (label.startsWith(objectQualifierPrefix)) {
        return !fact.locator || label !== normalize(`fact_locator:${fact.object}|${fact.locator}`);
      }
      return Boolean(fact.locator) && label !== normalize(fact.locator);
    });

    const objectIdsToRemove = fact.polarity === "negative" || !fact.locator || !hasRemainingQualifier
      ? matchingObjectIds
      : [];

    for (const targetId of objectIdsToRemove) graph.removeNeighbor(subjectNode, targetId);
    for (const targetId of matchingLocatorIds) graph.removeNeighbor(subjectNode, targetId);

    if (subjectNode.scopedResolutions && subjectNode.scopedResolutions[fact.verb]) {
      delete subjectNode.scopedResolutions[fact.verb];
    }
    this._scopedResolutions.delete(`${fact.subject}::${fact.verb}`);

    if (this.agent?.truthMaintenanceEngine) {
      const retractedClaimId = `fact:${fact.subject}:${fact.verb}:${fact.polarity}:${fact.object}${fact.locator ? `@${fact.locator}` : ""}`;
      try {
        this.agent.truthMaintenanceEngine.retractAssumption(retractedClaimId);
      } catch (_) {}
    }

    this._syncSubjectAfterMutation(subjectNode, prevKeys);

    return {
      retracted: true,
      subject: fact.subject,
      verb: fact.verb,
      object: fact.object,
      locator: fact.locator,
      polarity: fact.polarity,
      negationStyle: fact.negationStyle || ""
    };
  }

  _normalizeStructLabel(value) {
    return String(value || "")
      .toLowerCase()
      .replace(/^[^a-z0-9]+|[^a-z0-9]+$/g, "")
      .replace(/\s+/g, " ")
      .replace(/^(?:the|a|an)\s+/i, "")
      .trim();
  }

  /**
   * Returns a live, explicitly structured positive causal hypothesis for this
   * graph subject. A graph edge label alone is insufficient: token co-occurrence
   * can create heuristic "causes" edges without a structured assertion.
   *
   * The returned record is an unverified user-originated assumption, never
   * independent evidence or a verified causal fact.
   */
  getActiveStructuredCausalHypothesisForNode(subjectNode) {
    const graph = this.agent?.graph;
    const tmsNodes = this.agent?.truthMaintenanceEngine?.nodes;
    if (
      !subjectNode ||
      !graph?.nodes ||
      graph.nodes.get(subjectNode.id) !== subjectNode ||
      !tmsNodes ||
      typeof tmsNodes.get !== "function"
    ) return null;

    const subject = this._normalizeStructLabel(subjectNode.lbl);
    if (!subject || subject.length > 64 || this._isScaffoldOrInternalSubject(subject)) return null;

    const explicitVerbs = new Set(
      (Array.isArray(subjectNode.structuredVerbs) ? subjectNode.structuredVerbs : [])
        .map(value => this._normalizeStructLabel(value))
        .filter(Boolean)
    );
    if (explicitVerbs.size === 0) return null;

    const ids = Array.isArray(subjectNode.oIds) ? subjectNode.oIds : [];
    const relations = Array.isArray(subjectNode.oRels) ? subjectNode.oRels : [];
    const names = Array.isArray(subjectNode.oNames) ? subjectNode.oNames : [];
    const genericLabels = new Set([
      "entity", "context", "it", "its", "they", "them", "their",
      "this", "that", "these", "those", "he", "she", "i", "we", "you",
    ]);

    for (let edgeIndex = 0; edgeIndex < Math.min(ids.length, relations.length); edgeIndex++) {
      const verb = this._normalizeStructLabel(relations[edgeIndex]);
      if (!STRUCTURED_CAUSAL_PREDICATES.has(verb) || !explicitVerbs.has(verb)) continue;

      const objectNode = graph.nodes.get(ids[edgeIndex]);
      if (!objectNode || objectNode.id !== ids[edgeIndex]) continue;
      const object = this._normalizeStructLabel(objectNode.lbl || names[edgeIndex]);
      if (
        !object ||
        object.length > 64 ||
        genericLabels.has(object) ||
        genericLabels.has(object.split(" ")[0]) ||
        object === subject
      ) continue;

      const baseClaimId = "fact:" + subject + ":" + verb + ":positive:" + object;
      const claimCandidates = [{
        claimId: baseClaimId,
        locator: "",
        locatorType: STRUCTURED_QUALIFIER_TYPE.UNKNOWN,
      }];

      // Qualifier-bearing structured claims use a separate fact_locator node
      // and an exact typed edge. Discover only adjacent qualifier nodes; do
      // not scan the full Truth Maintenance store.
      const locatorPrefix = "fact_locator:" + object + "|";
      for (let qualifierIndex = 0; qualifierIndex < Math.min(ids.length, relations.length); qualifierIndex++) {
        const qualifierRelation = this._normalizeStructLabel(relations[qualifierIndex]);
        let locatorType = null;
        if (qualifierRelation === verb + "_unit:" + object) {
          locatorType = STRUCTURED_QUALIFIER_TYPE.MEASUREMENT_UNIT;
        } else if (qualifierRelation === verb + "_location:" + object) {
          locatorType = STRUCTURED_QUALIFIER_TYPE.PHYSICAL_LOCATION;
        } else if (qualifierRelation === verb + "_in:" + object) {
          locatorType = STRUCTURED_QUALIFIER_TYPE.UNKNOWN;
        }
        if (!locatorType) continue;

        const qualifierNode = graph.nodes.get(ids[qualifierIndex]);
        if (!qualifierNode || qualifierNode.id !== ids[qualifierIndex]) continue;
        const qualifierLabel = this._normalizeStructLabel(qualifierNode.lbl || names[qualifierIndex]);
        if (!qualifierLabel.startsWith(locatorPrefix)) continue;
        const locator = qualifierLabel.slice(locatorPrefix.length).trim();
        if (!locator || locator.length > 64) continue;

        const claimId = baseClaimId + "@" + locator;
        if (!claimCandidates.some(candidate => candidate.claimId === claimId)) {
          claimCandidates.push({ claimId, locator, locatorType });
        }
      }

      for (const candidate of claimCandidates) {
        const assumption = tmsNodes.get(candidate.claimId);
        const metadata = assumption?.metadata;
        if (
          !assumption ||
          assumption.id !== candidate.claimId ||
          assumption.status !== "IN" ||
          assumption.isAssumption !== true ||
          metadata?.source !== "structured" ||
          metadata?.subject !== subject ||
          metadata?.verb !== verb ||
          metadata?.object !== object ||
          (metadata?.locator || "") !== candidate.locator ||
          metadata?.locatorType !== candidate.locatorType ||
          metadata?.polarity !== "positive"
        ) continue;

        return {
          claimId: candidate.claimId,
          subject,
          verb,
          object,
          locator: candidate.locator,
          locatorType: candidate.locatorType,
          polarity: "positive",
          source: "structured",
          epistemicStatus: "UNVERIFIED_STRUCTURED_ASSUMPTION",
          independentEvidence: false,
        };
      }
    }

    return null;
  }

  _isScaffoldOrInternalSubject(label) {
    if (!label) return true;
    return (
      label.startsWith("fact_locator:") ||
      label.startsWith("fact_negation:") ||
      label.startsWith("sentence:") ||
      label.startsWith("octet_forest:") ||
      label.startsWith("bridge_") ||
      label.startsWith("hive_syn_") ||
      label.startsWith("[abstract") ||
      label.startsWith("[axiom") ||
      label.startsWith("file:")
    );
  }

  _collectVerbClaimsForNode(subjectNode, graph) {
    const subject = this._normalizeStructLabel(subjectNode?.lbl);
    if (!subjectNode || this._isScaffoldOrInternalSubject(subject)) {
      return { subject: "", verbs: new Map() };
    }

    const ids = subjectNode.oIds || [];
    const names = subjectNode.oNames || [];
    const rels = subjectNode.oRels || [];
    const explicitVerbs = new Set(
      Array.isArray(subjectNode.structuredVerbs)
        ? subjectNode.structuredVerbs.map((v) => this._normalizeStructLabel(v)).filter(Boolean)
        : []
    );

    const verbs = new Map();
    const ensureVerb = (verb) => {
      let bucket = verbs.get(verb);
      if (!bucket) {
        bucket = {
          posObjects: new Map(),
          posQualifierTypes: new Map(),
          negClaims: [],
        };
        verbs.set(verb, bucket);
      }
      return bucket;
    };

    const plainCandidates = [];

    // Pass 1: Collect structured negative-polarity and object-locator bundles
    for (let i = 0; i < ids.length; i++) {
      const rawRel = this._normalizeStructLabel(rels[i] || "assoc");
      if (!rawRel) continue;
      const target = graph.nodes.get(ids[i]);
      const targetLabel = this._normalizeStructLabel(target?.lbl || names[i]);
      if (!targetLabel) continue;

      // Negative polarity bundle: not_<style>_<verb> -> fact_negation:<style>:<verb>:<object>|<locator>
      if (rawRel.startsWith("not_") && targetLabel.startsWith("fact_negation:")) {
        let matched = false;
        for (const style of NEGATIVE_STYLES) {
          const prefixRel = `not_${style}_`;
          if (rawRel.startsWith(prefixRel)) {
            const verb = rawRel.slice(prefixRel.length);
            const bundlePrefix = `fact_negation:${style}:${verb}:`;
            if (verb && targetLabel.startsWith(bundlePrefix)) {
              const scope = targetLabel.slice(bundlePrefix.length);
              const sep = scope.indexOf("|");
              const obj = this._normalizeStructLabel(sep >= 0 ? scope.slice(0, sep) : scope);
              const loc = this._normalizeStructLabel(sep >= 0 ? scope.slice(sep + 1) : "");
              if (obj) {
                ensureVerb(verb).negClaims.push({ style, object: obj, locator: loc });
              }
              matched = true;
              break;
            }
          }
        }
        if (matched) continue;
      }

      // Typed qualifier bundles; _in remains the backward-compatible unknown/legacy relation.
      const qualifierRelation = rawRel.match(/^([a-z][a-z0-9_-]*)_(unit|location|in):(.+)$/);
      if (qualifierRelation) {
        const [, verb, qualifierKind, obj] = qualifierRelation;
        const locPrefix = `fact_locator:${obj}|`;
        if (verb && obj && targetLabel.startsWith(locPrefix)) {
          const value = this._normalizeStructLabel(targetLabel.slice(locPrefix.length));
          if (value) {
            const bucket = ensureVerb(verb);
            if (!bucket.posObjects.has(obj)) bucket.posObjects.set(obj, new Set());
            bucket.posObjects.get(obj).add(value);

            const qualifierType = qualifierKind === "unit"
              ? STRUCTURED_QUALIFIER_TYPE.MEASUREMENT_UNIT
              : qualifierKind === "location"
                ? STRUCTURED_QUALIFIER_TYPE.PHYSICAL_LOCATION
                : classifyStructuredQualifier(value, "in").type;
            if (!bucket.posQualifierTypes.has(obj)) {
              bucket.posQualifierTypes.set(obj, new Map());
            }
            const byType = bucket.posQualifierTypes.get(obj);
            if (!byType.has(qualifierType)) byType.set(qualifierType, new Set());
            byType.get(qualifierType).add(value);
          }
          continue;
        }
      }

      if (rawRel.includes(":") || !/^[a-z][a-z0-9_-]*$/.test(rawRel)) continue;
      if (
        targetLabel.startsWith("fact_locator:") ||
        targetLabel.startsWith("fact_negation:") ||
        targetLabel.startsWith("sentence:") ||
        targetLabel.startsWith("octet_forest:") ||
        targetLabel.startsWith("bridge_")
      ) {
        continue;
      }

      plainCandidates.push({ rawRel, targetLabel });
    }

    // Pass 2: Only collect plain positive edges for predicates explicitly stamped as
    // structured assertions or already paired with structured negation/locator bundles.
    for (let i = 0; i < plainCandidates.length; i++) {
      const { rawRel, targetLabel } = plainCandidates[i];
      if (!explicitVerbs.has(rawRel) && !verbs.has(rawRel)) continue;

      const bucket = ensureVerb(rawRel);
      if (!bucket.posObjects.has(targetLabel)) {
        bucket.posObjects.set(targetLabel, new Set());
      }
    }

    return { subject, verbs };
  }

  _buildVerbClaimSignature(posObjects, negClaims, posQualifierTypes = new Map()) {
    const posParts = Array.from(posObjects.entries())
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([obj, values]) => {
        const typeMap = posQualifierTypes.get(obj);
        const typedParts = typeMap
          ? Array.from(typeMap.entries())
              .sort(([a], [b]) => a.localeCompare(b))
              .map(([type, locs]) => `${type}:${Array.from(locs).sort().join(",")}`)
          : [`LEGACY:${Array.from(values).sort().join(",")}`];
        return `${obj}@${typedParts.join("|")}`;
      });
    const negParts = (negClaims || [])
      .map((n) => `${n.style}:${n.object}@${n.locator || ""}`)
      .sort();
    return `${posParts.join(";")}||${negParts.join(";")}`;
  }

  _getScopedResolution(subjectNode, subject, verb) {
    const onNode = subjectNode?.scopedResolutions?.[verb];
    if (onNode) return onNode;
    return this._scopedResolutions.get(`${subject}::${verb}`) || null;
  }

  _analyzeSubjectNode(subjectNode, graph) {
    const empty = {
      subjectId: subjectNode?.id || "",
      subject: "",
      total: 0,
      polarityConflicts: 0,
      objectConflicts: 0,
      locatorConflicts: 0,
      conflicts: []
    };
    if (!subjectNode || !graph?.nodes?.has(subjectNode.id)) return empty;

    const { subject, verbs } = this._collectVerbClaimsForNode(subjectNode, graph);
    if (!subject || verbs.size === 0) return empty;

    const conflicts = [];
    let polarityConflicts = 0;
    let objectConflicts = 0;
    let locatorConflicts = 0;

    for (const [verb, bucket] of verbs.entries()) {
      const { posObjects, posQualifierTypes, negClaims } = bucket;
      const scoped = this._getScopedResolution(subjectNode, subject, verb);
      const claimSignature = this._buildVerbClaimSignature(posObjects, negClaims, posQualifierTypes);

      // Context partitioning is metadata, not proof that a factual conflict vanished.
      // Keep it globally unresolved and annotate it until claim-level evidence resolves it.
      const contextPartitioned = Boolean(scoped && scoped.claimSignature === claimSignature);

      // 1. Polarity conflicts (same subject + verb + object, compatible locator)
      const collidedPolarObjects = new Set();
      for (const neg of negClaims) {
        if (!posObjects.has(neg.object)) continue;
        if (collidedPolarObjects.has(neg.object)) continue;
        const posLocs = posObjects.get(neg.object);
        const locatorCompatible = !neg.locator || posLocs.size === 0 || posLocs.has(neg.locator);
        if (locatorCompatible) {
          collidedPolarObjects.add(neg.object);
          polarityConflicts++;
          const posLoc = posLocs.size > 0 ? Array.from(posLocs)[0] : "";
          const posClaimId = `fact:${subject}:${verb}:positive:${neg.object}${posLoc ? `@${posLoc}` : ""}`;
          const negClaimId = `fact:${subject}:${verb}:negative:${neg.object}${neg.locator ? `@${neg.locator}` : ""}`;
          conflicts.push({
            key: `${subject}::${verb}::polarity::${neg.object}`,
            kind: "polarity",
            subject,
            verb,
            object: neg.object,
            assumptions: [posClaimId, negClaimId],
            claimSignature,
            contextPartitioned
          });
        }
      }

      // 2. Competing functional objects: (S, V, O1) vs (S, V, O2)
      if (posObjects.size > 1) {
        objectConflicts++;
        const objs = Array.from(posObjects.keys()).sort();
        const loc0 = Array.from(posObjects.get(objs[0]) || [])[0] || "";
        const loc1 = Array.from(posObjects.get(objs[1]) || [])[0] || "";
        conflicts.push({
          key: `${subject}::${verb}::object`,
          kind: "object",
          subject,
          verb,
          objects: objs,
          assumptions: [
            `fact:${subject}:${verb}:positive:${objs[0]}${loc0 ? `@${loc0}` : ""}`,
            `fact:${subject}:${verb}:positive:${objs[1]}${loc1 ? `@${loc1}` : ""}`
          ],
          claimSignature,
          contextPartitioned
        });
      }

      // 3. Competing qualifiers on the same (S, V, O), checked per semantic type.
      // One measurement unit and one physical location are complementary dimensions,
      // not a conflict. Multiple distinct values within one type remain a conflict.
      for (const [obj, locs] of posObjects.entries()) {
        const typeMap = posQualifierTypes?.get(obj);
        const conflictGroups = typeMap
          ? Array.from(typeMap.entries()).filter(([, values]) => values.size > 1)
          : (locs.size > 1
              ? [[STRUCTURED_QUALIFIER_TYPE.UNKNOWN, locs]]
              : []);
        for (const [qualifierType, values] of conflictGroups) {
          locatorConflicts++;
          const sortedLocs = Array.from(values).sort();
          conflicts.push({
            key: `${subject}::${verb}::locator::${qualifierType}::${obj}`,
            kind: "locator",
            qualifierType,
            subject,
            verb,
            object: obj,
            locators: sortedLocs,
            assumptions: [
              `fact:${subject}:${verb}:positive:${obj}@${sortedLocs[0]}`,
              `fact:${subject}:${verb}:positive:${obj}@${sortedLocs[1]}`
            ],
            claimSignature,
            contextPartitioned
          });
        }
      }
    }

    return {
      subjectId: subjectNode.id,
      subject,
      total: polarityConflicts + objectConflicts + locatorConflicts,
      polarityConflicts,
      objectConflicts,
      locatorConflicts,
      conflicts
    };
  }

  _updateSubjectConflictCache(subjectId, subjectNode, graph) {
    const prev = this._subjectConflicts.get(subjectId);
    if (prev) {
      this._conflictTotals.totalConflicts = Math.max(0, this._conflictTotals.totalConflicts - prev.total);
      this._conflictTotals.polarityConflicts = Math.max(0, this._conflictTotals.polarityConflicts - prev.polarityConflicts);
      this._conflictTotals.objectConflicts = Math.max(0, this._conflictTotals.objectConflicts - prev.objectConflicts);
      this._conflictTotals.locatorConflicts = Math.max(0, this._conflictTotals.locatorConflicts - prev.locatorConflicts);
    }

    if (!subjectNode || !graph?.nodes?.has(subjectId)) {
      this._subjectConflicts.delete(subjectId);
      return null;
    }

    const next = this._analyzeSubjectNode(subjectNode, graph);
    if (next.total > 0) {
      this._subjectConflicts.set(subjectId, next);
      this._conflictTotals.totalConflicts += next.total;
      this._conflictTotals.polarityConflicts += next.polarityConflicts;
      this._conflictTotals.objectConflicts += next.objectConflicts;
      this._conflictTotals.locatorConflicts += next.locatorConflicts;
      return next;
    }

    this._subjectConflicts.delete(subjectId);
    return null;
  }

  _reconcileSubjectKeysInJTMS(prevKeys, subjectNode, verb) {
    const jtms = this.agent?.truthMaintenanceEngine;
    if (!jtms || prevKeys.size === 0) return;
    for (const key of prevKeys) {
      const rec = jtms.nogoodRecords?.get(key);
      if (rec && rec.status === "ACTIVE" && (!verb || key.includes(`::${verb}::`))) {
        rec.status = "RESOLVED";
        rec.resolvedAt = Date.now();
        rec.resolvedBy = "correction";
        jtms.stats.nogoodsResolved++;
      }
    }
  }


  _recordResolvedConflictTransitions(prevKeys, subjectNode, activeConflicts = []) {
    const activeKeySet = new Set((activeConflicts || []).map((c) => c.key));
    let resolvedAny = false;
    for (const key of prevKeys) {
      if (!activeKeySet.has(key)) {
        const rec = this.agent?.truthMaintenanceEngine?.nogoodRecords?.get(key);
        if (rec && rec.status === "ACTIVE") {
          rec.status = "RESOLVED";
          rec.resolvedAt = Date.now();
          rec.resolvedBy = "structured_transition";
          this.agent.truthMaintenanceEngine.stats.nogoodsResolved++;
        }
        this._handledConflictKeys.add(key);
        resolvedAny = true;
      }
    }
    return resolvedAny;
  }

  _syncSubjectAfterMutation(subjectNode, prevKeys = new Set()) {
    const graph = this.agent?.graph;
    if (!graph || !subjectNode) return;
    graph.conflictDirtyNodeIds?.delete(subjectNode.id);
    const updated = this._updateSubjectConflictCache(subjectNode.id, subjectNode, graph);
    const activeConflicts = updated?.conflicts || [];

    const jtms = this.agent?.truthMaintenanceEngine;
    if (jtms && typeof jtms.registerConflict === "function") {
      for (const c of activeConflicts) {
        jtms.registerConflict(c.key, c.assumptions, {
          kind: c.kind,
          source: "structured",
          forceActive: true,
          syncEntropy: false
        });
      }
    }

    const resolvedAny = this._recordResolvedConflictTransitions(prevKeys, subjectNode, activeConflicts);
    // A structured conflict disappearing is a state transition, not independent evidence.
    this.agent?.cognition?.updateConflictEntropy?.({ conflictStateChanged: resolvedAny });
  }

  getStructuredConflictSummary() {
    const graph = this.agent?.graph;
    if (!graph?.nodes) {
      return {
        totalConflicts: 0,
        polarityConflicts: 0,
        objectConflicts: 0,
        locatorConflicts: 0,
        conflicts: []
      };
    }

    if (!graph._initialStructuredScanDone) {
      this._subjectConflicts.clear();
      this._conflictTotals = {
        totalConflicts: 0,
        polarityConflicts: 0,
        objectConflicts: 0,
        locatorConflicts: 0
      };
      for (const node of graph.nodes.values()) {
        if (!node) continue;
        this._updateSubjectConflictCache(node.id, node, graph);
      }
      graph._initialStructuredScanDone = true;
      graph.conflictDirtyNodeIds?.clear();
    } else if (graph.conflictDirtyNodeIds && graph.conflictDirtyNodeIds.size > 0) {
      for (const dirtyId of graph.conflictDirtyNodeIds) {
        const node = graph.nodes.get(dirtyId) || null;
        this._updateSubjectConflictCache(dirtyId, node, graph);
      }
      graph.conflictDirtyNodeIds.clear();
    }

    const allConflicts = [];
    if (this._conflictTotals.totalConflicts > 0) {
      for (const entry of this._subjectConflicts.values()) {
        for (const c of entry.conflicts) allConflicts.push(c);
      }
    }

    return {
      totalConflicts: this._conflictTotals.totalConflicts,
      polarityConflicts: this._conflictTotals.polarityConflicts,
      objectConflicts: this._conflictTotals.objectConflicts,
      locatorConflicts: this._conflictTotals.locatorConflicts,
      conflicts: allConflicts
    };
  }

  reconcileStructuredConflict({
    subject,
    verb,
    thesisObject = "",
    thesisContext = "Primary Regime",
    antithesisObject = "",
    antithesisContext = "Secondary Regime",
    domain = "StructuredReconciliation"
  } = {}) {
    const graph = this.agent?.graph;
    if (!graph?.nodes) return { reconciled: false, reason: "no_graph" };

    this.getStructuredConflictSummary();
    const normSubj = this._normalizeStructLabel(subject);
    let normVerb = this._normalizeStructLabel(verb);
    const normObjA = this._normalizeStructLabel(thesisObject);
    const normObjB = this._normalizeStructLabel(antithesisObject || thesisObject);
    const subjectId = Sys.hash(normSubj);
    const subjectNode = graph.nodes.get(subjectId);
    if (!subjectNode) return { reconciled: false, reason: "subject_not_found" };

    const { verbs } = this._collectVerbClaimsForNode(subjectNode, graph);
    if (!verbs.has(normVerb)) {
      const inflected = this._inflectThirdPerson(normVerb);
      if (inflected && verbs.has(inflected)) normVerb = inflected;
    }
    const bucket = verbs.get(normVerb);
    if (!bucket) return { reconciled: false, reason: "verb_not_found" };

    const prevEntry = this._subjectConflicts.get(subjectId);
    const prevKeys = new Set(
      (prevEntry?.conflicts || [])
        .filter((c) => c.verb === normVerb)
        .map((c) => c.key)
    );

    const claimSignature = this._buildVerbClaimSignature(
      bucket.posObjects,
      bucket.negClaims,
      bucket.posQualifierTypes
    );
    const thesisStmt = `${normSubj} ${normVerb} ${normObjA || Array.from(bucket.posObjects.keys())[0] || "state"}`;
    const antithesisStmt = bucket.negClaims.length > 0 && normObjA === normObjB
      ? `${normSubj} ${this._formatDenialPhrase(normVerb, bucket.negClaims[0].style)} ${normObjB}`
      : `${normSubj} ${normVerb} ${normObjB}`;

    let synthesis = null;
    if (this.agent?.dialecticFlywheel?.synthesizeContradiction) {
      synthesis = this.agent.dialecticFlywheel.synthesizeContradiction(
        { statement: thesisStmt, context: thesisContext, confidence: 0.85 },
        { statement: antithesisStmt, context: antithesisContext, confidence: 0.85 },
        domain,
        { skipEntropySync: true }
      );
    }

    const record = {
      kind: bucket.negClaims.length > 0 && normObjA === normObjB ? "polarity" : "context_split",
      thesisObject: normObjA,
      thesisContext: String(thesisContext || "Primary Regime").trim(),
      antithesisObject: normObjB,
      antithesisContext: String(antithesisContext || "Secondary Regime").trim(),
      domain,
      claimSignature,
      reconciledAt: Date.now()
    };

    if (!subjectNode.scopedResolutions || typeof subjectNode.scopedResolutions !== "object") {
      subjectNode.scopedResolutions = {};
    }
    subjectNode.scopedResolutions[normVerb] = record;
    this._scopedResolutions.set(`${normSubj}::${normVerb}`, record);
    for (const k of prevKeys) {
      this._handledConflictKeys.add(k);
    }


    if (this.agent?.truthMaintenanceEngine) {
      const claimA = `fact:${normSubj}:${normVerb}:positive:${normObjA}`;
      const claimB = bucket.negClaims.length > 0 && normObjA === normObjB
        ? `fact:${normSubj}:${normVerb}:negative:${normObjB}`
        : `fact:${normSubj}:${normVerb}:positive:${normObjB}`;
      for (const k of prevKeys) {
        this.agent.truthMaintenanceEngine.reconcileScopedConflict(
          k, claimA, claimB, record.thesisContext, record.antithesisContext,
          { kind: record.kind, source: "structured", syncEntropy: false }
        );
      }
    }

    graph.markDirty(subjectNode.id);
    graph.markConflictDirty(subjectNode.id);
    const summary = this.getStructuredConflictSummary();
    // Context-scoping separates claims; it does not establish which claim is true.
    this.agent?.cognition?.updateConflictEntropy?.({ contextScopedPartition: true });

    return {
      reconciled: true,
      resolutionStatus: "CONTEXT_PARTITIONED",
      epistemicallyResolved: false,
      evidenceGrounded: false,
      subject: normSubj,
      verb: normVerb,
      claimSignature,
      totalConflicts: summary.totalConflicts,
      synthesis
    };
  }

  answerQuestionFromMemory(question) {
    const qa = this.agent?.qaEngine;
    const graph = this.agent?.graph;
    if (!question || !qa || typeof qa.decomposeQuestion !== "function" || !graph?.nodes) return null;
    if (HISTORICAL_TEMPORAL_CUE_RE.test(String(question))) return null;

    const normalize = value => String(value || "")
      .toLowerCase()
      .replace(/^[^a-z0-9]+|[^a-z0-9]+$/g, "")
      .replace(/\s+/g, " ")
      .replace(/^(?:the|a|an)\s+/i, "")
      .trim();

    const findNodeRelations = (node, relation) => {
      const matches = [];
      if (!node) return matches;
      const ids = node.oIds || [];
      const names = node.oNames || [];
      const relations = node.oRels || [];
      for (let index = 0; index < ids.length; index++) {
        if (normalize(relations[index]) !== relation) continue;
        const target = graph.nodes.get(ids[index]);
        const label = normalize(target?.lbl || names[index]);
        if (label && !matches.some(match => match.label === label)) {
          matches.push({ label, node: target || null });
        }
      }
      return matches;
    };

    const findQualifierMatches = (node, targetVerb, targetObject, allowLegacyGeneric = false) => {
      const prefix = `fact_locator:${targetObject}|`;
      const definitions = [
        {
          relation: `${targetVerb}_unit:${targetObject}`,
          type: STRUCTURED_QUALIFIER_TYPE.MEASUREMENT_UNIT,
        },
        {
          relation: `${targetVerb}_location:${targetObject}`,
          type: STRUCTURED_QUALIFIER_TYPE.PHYSICAL_LOCATION,
        },
        {
          relation: `${targetVerb}_in:${targetObject}`,
          type: null,
        },
      ];
      const matches = [];
      const seen = new Set();
      for (const definition of definitions) {
        for (const match of findNodeRelations(node, definition.relation)) {
          const value = match.label.startsWith(prefix)
            ? match.label.slice(prefix.length)
            : match.label;
          const type = definition.type || classifyStructuredQualifier(value, "in").type;
          const key = `${type}\\u001f${value}`;
          if (!value || seen.has(key)) continue;
          seen.add(key);
          matches.push({ label: value, type, node: match.node });
        }
      }

      // Legacy unscoped locator edges are only safe to read when the predicate
      // has exactly one object, matching the prior memory-compatibility rule.
      if (matches.length === 0 && allowLegacyGeneric) {
        for (const match of findNodeRelations(node, `${targetVerb}_in`)) {
          const value = match.label.startsWith(prefix)
            ? match.label.slice(prefix.length)
            : match.label;
          const type = classifyStructuredQualifier(value, "in").type;
          const key = `${type}\\u001f${value}`;
          if (!value || seen.has(key)) continue;
          seen.add(key);
          matches.push({ label: value, type, node: match.node });
        }
      }
      return matches;
    };

    const parseNodeNegativeRelations = (node, targetVerb) => {
      return NEGATIVE_STYLES.flatMap(style => {
        const prefix = `fact_negation:${style}:${targetVerb}:`;
        return findNodeRelations(node, `not_${style}_${targetVerb}`).map(match => {
          const scope = match.label.startsWith(prefix)
            ? match.label.slice(prefix.length)
            : "";
          const separator = scope.indexOf("|");
          return {
            ...match,
            style,
            object: separator >= 0 ? scope.slice(0, separator) : scope,
            locator: separator >= 0 ? scope.slice(separator + 1) : ""
          };
        });
      }).filter(match => match.object);
    };

    const formatDenialPhrase = (targetVerb, style) => this._formatDenialPhrase(targetVerb, style);

    let query = qa.decomposeQuestion(question);
    // Parse copular "What is <known subject> <predicate> to?" questions
    // using the longest subject phrase actually present in graph memory.
    const copularTail = String(question).trim().match(
      /^(?:what|which)\s+(?:is|are)\s+(.+?)\??$/i
    );
    if (!query && !copularTail) return null;
    if (copularTail) {
      const parts = copularTail[1].trim().split(/\s+/);
      const allowedPrepositions = new Set(["to", "with", "on", "in", "at", "from", "by"]);
      for (let split = parts.length - 2; split >= 1; split--) {
        const candidateSubject = normalize(parts.slice(0, split).join(" "));
        const candidateNode = graph.nodes.get(Sys.hash(candidateSubject));
        const preposition = normalize(parts[split + 1]);
        if (
          !candidateNode ||
          normalize(candidateNode.lbl) !== candidateSubject ||
          !allowedPrepositions.has(preposition) ||
          split !== parts.length - 2
        ) continue;

        query = {
          targetRole: "OBJECT",
          anchors: {
            subject: candidateSubject,
            verb: normalize(parts[split]),
            object: ""
          }
        };
        break;
      }
    }

    // Scoped Yes/No Verification ("Does zephyrite gauge measure pressure?", "Can zephyrite sensor measure pressure?", "Is zephyrite valve connected to the pump?")
    // Only intercepts queries whose subject node AND predicate relation already exist in structured graph memory.
    const verifyMatch = !copularTail
      ? String(question).trim().match(/^(does|do|can|is|are)\s+(.+?)\s*\??$/i)
      : null;
    if (verifyMatch) {
      const aux = verifyMatch[1].toLowerCase();
      const bodyParts = verifyMatch[2].trim().split(/\s+/);
      const classifier = this.agent.grammarClassifier || qa.classifier;
      const isCopularVerify = aux === "is" || aux === "are";
      const minSuffix = isCopularVerify ? 1 : 2;
      const genericSubjs = new Set([
        "it", "its", "they", "them", "their", "this", "that", "these", "those",
        "he", "she", "i", "we", "you", "entity", "context"
      ]);

      for (let split = bodyParts.length - minSuffix; split >= 1; split--) {
        const candidateSubject = normalize(bodyParts.slice(0, split).join(" "));
        if (!candidateSubject || genericSubjs.has(candidateSubject)) continue;
        const candidateNode = graph.nodes.get(Sys.hash(candidateSubject));
        if (!candidateNode || normalize(candidateNode.lbl) !== candidateSubject) continue;

        const splitToken = normalize(bodyParts[split]);
        const isModalCopular = aux === "can" && splitToken === "be";
        const rawVerb = (isCopularVerify || isModalCopular) ? "is" : splitToken;
        const restPhrase = isCopularVerify
          ? bodyParts.slice(split).join(" ")
          : bodyParts.slice(split + 1).join(" ");
        if (!rawVerb || !restPhrase) continue;

        const inflectedVerb = (isCopularVerify || isModalCopular)
          ? "is"
          : (rawVerb.endsWith("s") ? rawVerb : this._inflectThirdPerson(rawVerb));
        let parsedVerify = classifier && typeof classifier.classifySentence === "function"
          ? classifier.classifySentence(`${candidateSubject} ${inflectedVerb} ${restPhrase}`)
          : null;
        let verifyVerb = normalize(parsedVerify?.verb || inflectedVerb);
        if (!verifyVerb) continue;

        const hasPredicateFor = predicate =>
          findNodeRelations(candidateNode, predicate).length > 0 ||
          NEGATIVE_STYLES.some(style => findNodeRelations(candidateNode, `not_${style}_${predicate}`).length > 0);
        if (!hasPredicateFor(verifyVerb)) {
          const altVerb = this._inflectThirdPerson(verifyVerb);
          if (altVerb && hasPredicateFor(altVerb)) {
            verifyVerb = altVerb;
          } else if ((isCopularVerify || isModalCopular) && classifier && typeof classifier.classifySentence === "function") {
            const participialParse = classifier.classifySentence(`${candidateSubject} ${restPhrase}`);
            const participialVerb = normalize(participialParse?.verb);
            if (participialVerb && hasPredicateFor(participialVerb)) {
              parsedVerify = participialParse;
              verifyVerb = participialVerb;
            } else {
              continue;
            }
          } else {
            continue;
          }
        }

        const queriedObject = normalize(parsedVerify?.object || restPhrase);
        const queriedLocator = normalize(parsedVerify?.locator || "");
        if (!queriedObject || queriedObject === "context") continue;

        const subjectLabel = String(candidateNode.lbl || candidateSubject).trim();
        const subjectText = subjectLabel.charAt(0).toUpperCase() + subjectLabel.slice(1);
        const allPos = findNodeRelations(candidateNode, verifyVerb);
        const allNeg = parseNodeNegativeRelations(candidateNode, verifyVerb);
        const posExact = allPos.find(m => m.label === queriedObject);
        const negMatchesForObj = allNeg.filter(m =>
          m.object === queriedObject && (!queriedLocator || !m.locator || m.locator === queriedLocator)
        );

        if (posExact && negMatchesForObj.length > 0) {
          const claims = [
            `positive: ${posExact.label}`,
            ...negMatchesForObj.map(m => `negative: ${m.object}${m.locator ? ` in ${m.locator}` : ""}`)
          ];
          return {
            text: `I have conflicting positive and negative stored assertions for ${subjectText} ${verifyVerb}: ${claims.join("; ")}. Please clarify which claim is current.`,
            subject: candidateSubject,
            verb: verifyVerb,
            object: queriedObject,
            candidates: claims,
            conflict: true,
            source: "structured-memory-polarity-conflict"
          };
        }

        if (posExact) {
          const locators = findQualifierMatches(
            candidateNode,
            verifyVerb,
            queriedObject,
            allPos.length === 1
          ).map(match => match.label);
          if (queriedLocator && locators.length > 0 && !locators.includes(queriedLocator)) {
            return {
              text: `No — stored memory says: ${subjectText} ${verifyVerb} ${queriedObject} in ${locators[0]} (not ${queriedLocator}).`,
              subject: candidateSubject,
              verb: verifyVerb,
              object: queriedObject,
              locator: locators[0],
              confirmed: false,
              polarity: "positive",
              source: "structured-memory-verification"
            };
          }
          const locText = locators[0] ? ` in ${locators[0]}` : "";
          return {
            text: `Yes — stored memory says: ${subjectText} ${verifyVerb} ${queriedObject}${locText}.`,
            subject: candidateSubject,
            verb: verifyVerb,
            object: queriedObject,
            locator: locators[0] || "",
            confirmed: true,
            polarity: "positive",
            source: "structured-memory-verification"
          };
        }

        if (negMatchesForObj.length > 0) {
          const denial = negMatchesForObj[0];
          const denialPhrase = formatDenialPhrase(verifyVerb, denial.style);
          const locText = denial.locator ? ` in ${denial.locator}` : "";
          return {
            text: `No — stored denial: ${subjectText} ${denialPhrase} ${denial.object}${locText}.`,
            subject: candidateSubject,
            verb: verifyVerb,
            object: denial.object,
            locator: denial.locator,
            confirmed: false,
            polarity: "negative",
            negationStyle: denial.style,
            source: "structured-memory-verification-negative"
          };
        }

        const existingSummary = [
          ...allPos.map(m => m.label),
          ...allNeg.map(m => `not ${m.object}${m.locator ? ` in ${m.locator}` : ""}`)
        ].slice(0, 4).join("; ");
        return {
          text: `Not recorded in structured memory: ${subjectText} has stored ${verifyVerb} assertion (${existingSummary}), with no stored claim for ${queriedObject}.`,
          subject: candidateSubject,
          verb: verifyVerb,
          object: queriedObject,
          confirmed: false,
          source: "structured-memory-verification-unrecorded"
        };
      }
    }

    if (!query || !["OBJECT", "LOCATOR", "SUBJECT"].includes(query.targetRole)) return null;
    if (
      !copularTail &&
      query.anchors?.verb &&
      !/^(?:(?:what|which|who|where|how|when)\s+)?(?:is|are|can|do|does)\b/i.test(String(question).trim()) &&
      this._isPastTenseVerb(query.anchors.verb)
    ) {
      return null;
    }

    if (query.targetRole === "SUBJECT") {
      const rawVerb = normalize(query.anchors?.verb);
      const rawObject = normalize(query.anchors?.object);
      if (!rawVerb || !rawObject) return null;

      const candidateVerbs = Array.from(new Set([rawVerb, this._inflectThirdPerson(rawVerb)].filter(Boolean)));
      let targetObject = rawObject;
      let targetLocator = "";
      const locSplit = rawObject.match(/^(.+?)\s+(?:in|within|at|on)\s+(.+)$/i);
      if (locSplit && locSplit[1] && locSplit[2]) {
        targetObject = normalize(locSplit[1]);
        targetLocator = normalize(locSplit[2]);
      }

      const objectCandidates = new Set([rawObject, targetObject]);
      if (candidateVerbs.includes("is")) {
        const helperStripped = normalize(rawObject.replace(/\b(?:to|the|a|an)\b/g, " "));
        if (helperStripped) objectCandidates.add(helperStripped);
      }

      const genericLabels = new Set([
        "entity", "context", "it", "its", "they", "them", "their",
        "this", "that", "these", "those", "he", "she", "i", "we", "you"
      ]);
      const positiveMatches = [];
      const negativeMatches = [];

      // Keep the exact full scan as the fallback if the bounded relation index
      // is stale, unavailable, or exceeds its build budget.
      const candidateSubjectIds = this._getReverseSubjectCandidateIds(
        candidateVerbs,
        objectCandidates,
      );
      const subjectNodes = candidateSubjectIds === null
        ? graph.nodes.values()
        : Array.from(candidateSubjectIds, id => graph.nodes.get(id)).filter(Boolean);

      for (const node of subjectNodes) {
        if (!node || !node.lbl) continue;
        const subj = normalize(node.lbl);
        if (
          !subj ||
          subj.startsWith("fact_locator:") ||
          subj.startsWith("fact_negation:") ||
          subj.startsWith("sentence:") ||
          genericLabels.has(subj)
        ) continue;

        const subjText = String(node.lbl).trim().charAt(0).toUpperCase() + String(node.lbl).trim().slice(1);
        for (const candVerb of candidateVerbs) {
          const posEdges = findNodeRelations(node, candVerb);
          for (const edge of posEdges) {
            if (!objectCandidates.has(edge.label)) continue;
            const qualifiers = findQualifierMatches(
              node,
              candVerb,
              edge.label,
              posEdges.length === 1
            );
            if (
              targetLocator &&
              edge.label === targetObject &&
              !qualifiers.some(qualifier => qualifier.label === targetLocator)
            ) {
              continue;
            }
            if (!positiveMatches.some(m => m.subject === subj && m.verb === candVerb && m.object === edge.label)) {
              positiveMatches.push({
                subject: subj,
                subjectText: subjText,
                verb: candVerb,
                object: edge.label,
                qualifiers,
                locator: qualifiers.length === 1 ? qualifiers[0].label : ""
              });
            }
          }

          const negEdges = parseNodeNegativeRelations(node, candVerb);
          for (const neg of negEdges) {
            if (!objectCandidates.has(neg.object)) continue;
            if (targetLocator && neg.locator && neg.locator !== targetLocator) continue;
            if (!negativeMatches.some(m => m.subject === subj && m.verb === candVerb && m.object === neg.object)) {
              negativeMatches.push({
                subject: subj,
                subjectText: subjText,
                verb: candVerb,
                object: neg.object,
                locator: neg.locator,
                style: neg.style
              });
            }
          }
        }
      }

      if (positiveMatches.length > 0 && negativeMatches.length > 0) {
        const claims = [
          ...positiveMatches.map(m => `positive: ${m.subjectText} ${m.verb} ${m.object}`),
          ...negativeMatches.map(m => `negative: ${m.subjectText} ${formatDenialPhrase(m.verb, m.style)} ${m.object}`)
        ].slice(0, 6);
        return {
          text: `I have conflicting positive and negative stored assertions for ${rawVerb} ${targetObject}: ${claims.join("; ")}. Please clarify which claim is current.`,
          subject: positiveMatches[0].subject,
          verb: rawVerb,
          object: targetObject,
          candidates: claims,
          conflict: true,
          source: "structured-memory-polarity-conflict"
        };
      }

      if (positiveMatches.length === 1) {
        const match = positiveMatches[0];
        const qualifiers = match.qualifiers || [];
        const unit = qualifiers.find(item => item.type === STRUCTURED_QUALIFIER_TYPE.MEASUREMENT_UNIT);
        const location = qualifiers.find(item => item.type === STRUCTURED_QUALIFIER_TYPE.PHYSICAL_LOCATION);
        const unknown = qualifiers.find(item => item.type === STRUCTURED_QUALIFIER_TYPE.UNKNOWN);
        const qualifierText = qualifiers.length > 1
          ? ` (${qualifiers.map(item => `${item.type.toLowerCase().replace(/_/g, " ")}: ${item.label}`).join("; ")})`
          : qualifiers.length === 1
            ? ` in ${qualifiers[0].label}`
            : "";
        return {
          text: `Stored memory says: ${match.subjectText} ${match.verb} ${match.object}${qualifierText}.`,
          subject: match.subject,
          verb: match.verb,
          object: match.object,
          locator: qualifiers.length === 1 ? qualifiers[0].label : "",
          measurementUnit: unit?.label || "",
          physicalLocation: location?.label || "",
          untypedQualifier: unknown?.label || "",
          polarity: "positive",
          source: "structured-memory-subject"
        };
      }

      if (positiveMatches.length > 1) {
        const candidates = positiveMatches.map(m => m.subjectText).slice(0, 5);
        return {
          text: `Stored assertions matching ${positiveMatches[0].verb} ${positiveMatches[0].object}: ${candidates.join("; ")}.`,
          subject: positiveMatches[0].subject,
          verb: positiveMatches[0].verb,
          object: positiveMatches[0].object,
          candidates,
          polarity: "positive",
          source: "structured-memory-subject-multi"
        };
      }

      if (negativeMatches.length === 1) {
        const denial = negativeMatches[0];
        const locText = denial.locator ? ` in ${denial.locator}` : "";
        return {
          text: `Stored denial: ${denial.subjectText} ${formatDenialPhrase(denial.verb, denial.style)} ${denial.object}${locText}.`,
          subject: denial.subject,
          verb: denial.verb,
          object: denial.object,
          locator: denial.locator,
          polarity: "negative",
          negationStyle: denial.style,
          source: "structured-memory-negative"
        };
      }

      return null;
    }

    // The generic QA parser's "Where does ..." pattern can choose the first
    // noun in a multiword subject as its verb. Resolve the longest subject
    // prefix that actually exists in memory, then read the following verb/object.
    if (query.targetRole === "LOCATOR") {
      const whereMatch = String(question).match(/^where\s+(?:does|do|did|can)\s+(.+)\??$/i);
      if (whereMatch) {
        const parts = whereMatch[1].trim().split(/\s+/);
        for (let split = parts.length - 2; split >= 1; split--) {
          const candidateSubject = normalize(parts.slice(0, split).join(" "));
          const candidateNode = graph.nodes.get(Sys.hash(candidateSubject));
          if (!candidateNode || normalize(candidateNode.lbl) !== candidateSubject) continue;

          const rawVerb = normalize(parts[split]);
          const predicate = rawVerb.endsWith("s") ? rawVerb : this._inflectThirdPerson(rawVerb);
          const object = normalize(parts.slice(split + 1).join(" "));
          if (!predicate || !object) continue;

          query = {
            targetRole: "LOCATOR",
            anchors: { subject: candidateSubject, verb: predicate, object }
          };
          break;
        }
      }
    }

    const subject = normalize(query.anchors?.subject);
    let verb = normalize(query.anchors?.verb);
    const requestedObject = normalize(query.anchors?.object);
    if (!subject || !verb) return null;

    const subjectId = Sys.hash(subject);
    const subjectNode = graph.nodes.get(subjectId);
    if (!subjectNode || normalize(subjectNode.lbl) !== subject) return null;

    const findRelations = relation => {
      const matches = [];
      const ids = subjectNode.oIds || [];
      const names = subjectNode.oNames || [];
      const relations = subjectNode.oRels || [];
      for (let index = 0; index < ids.length; index++) {
        if (normalize(relations[index]) !== relation) continue;
        const target = graph.nodes.get(ids[index]);
        const label = normalize(target?.lbl || names[index]);
        if (label && !matches.some(match => match.label === label)) {
          matches.push({ label, node: target || null });
        }
      }
      return matches;
    };

    const hasPredicateMemory = predicate => {
      if (findRelations(predicate).length) return true;
      return NEGATIVE_STYLES.some(style =>
        findRelations(`not_${style}_${predicate}`).length > 0
      );
    };
    if (!hasPredicateMemory(verb)) {
      const inflected = this._inflectThirdPerson(verb);
      if (inflected && hasPredicateMemory(inflected)) verb = inflected;
    }

    const subjectLabel = String(subjectNode.lbl || subject).trim();
    const subjectText = subjectLabel.charAt(0).toUpperCase() + subjectLabel.slice(1);
    const allObjectMatches = findRelations(verb);
    let objectMatches = allObjectMatches;
    if (query.targetRole === "LOCATOR" && requestedObject) {
      objectMatches = objectMatches.filter(match => match.label === requestedObject);
    }

    let negativeMatches = NEGATIVE_STYLES.flatMap(style => {
      const prefix = `fact_negation:${style}:${verb}:`;
      return findRelations(`not_${style}_${verb}`).map(match => {
        const scope = match.label.startsWith(prefix)
          ? match.label.slice(prefix.length)
          : "";
        const separator = scope.indexOf("|");
        return {
          ...match,
          style,
          object: separator >= 0 ? scope.slice(0, separator) : scope,
          locator: separator >= 0 ? scope.slice(separator + 1) : ""
        };
      });
    }).filter(match => match.object);
    const allNegativeMatches = negativeMatches.slice();

    if (query.targetRole === "LOCATOR" && requestedObject) {
      negativeMatches = negativeMatches.filter(match =>
        match.object === requestedObject &&
        classifyStructuredQualifier(match.locator, "in").type === STRUCTURED_QUALIFIER_TYPE.PHYSICAL_LOCATION
      );
      const nonSpatialDenials = allNegativeMatches.filter(match =>
        match.object === requestedObject &&
        classifyStructuredQualifier(match.locator, "in").type !== STRUCTURED_QUALIFIER_TYPE.PHYSICAL_LOCATION
      );
      if (objectMatches.length === 0 && negativeMatches.length === 0 && nonSpatialDenials.length > 0) {
        return {
          text: `No physical location is recorded for ${subjectText} ${verb} ${requestedObject}. The stored denial contains no typed physical-location qualifier.`,
          subject,
          verb,
          object: requestedObject,
          locator: "",
          missingPhysicalLocation: true,
          source: "structured-memory-missing-physical-location"
        };
      }
    }

    if (
      objectMatches.length > 1 ||
      negativeMatches.length > 1 ||
      (objectMatches.length > 0 && negativeMatches.length > 0)
    ) {
      const scoped = this._getScopedResolution(subjectNode, subject, verb);
      if (scoped) {
        const { verbs } = this._collectVerbClaimsForNode(subjectNode, graph);
        const bucket = verbs.get(verb);
        if (bucket && this._buildVerbClaimSignature(
          bucket.posObjects,
          bucket.negClaims,
          bucket.posQualifierTypes
        ) === scoped.claimSignature) {
          return {
            text: `Reconciled context-scoped assertions for ${subjectText} ${verb}: ${scoped.thesisObject} [${scoped.thesisContext}]; ${scoped.antithesisObject} [${scoped.antithesisContext}].`,
            subject,
            verb,
            reconciled: true,
            conflict: false,
            source: "structured-memory-dialectic-scoped"
          };
        }
      }
      const claims = [
        ...objectMatches.map(match => `positive: ${match.label}`),
        ...negativeMatches.map(match =>
          `negative: ${match.object}${match.locator ? ` in ${match.locator}` : ""}`
        )
      ].slice(0, 6);
      return {
        text: `I have conflicting positive and negative stored assertions for ${subjectText} ${verb}: ${claims.join("; ")}. Please clarify which claim is current.`,
        subject,
        verb,
        candidates: claims,
        source: "structured-memory-polarity-conflict",
        conflict: true
      };
    }

    if (objectMatches.length === 0 && negativeMatches.length === 1) {
      const denial = negativeMatches[0];
      const denialPhrase = this._formatDenialPhrase(verb, denial.style);
      const locatorText = denial.locator ? ` in ${denial.locator}` : "";
      const locatorNote = denial.locator
        ? ` This denial is scoped to ${denial.locator}; it does not establish whether the same measurement or connection exists in other units or locations.`
        : (query.targetRole === "LOCATOR"
          ? " No unit or location was recorded on that denial."
          : "");
      return {
        text: `Stored denial: ${subjectText} ${denialPhrase} ${denial.object}${locatorText}.${locatorNote}`,
        subject,
        verb,
        object: denial.object,
        locator: denial.locator,
        polarity: "negative",
        negationStyle: denial.style,
        source: "structured-memory-negative"
      };
    }

    if (objectMatches.length === 0) return null;
    const objectMatch = objectMatches[0];

    const qualifierMatches = findQualifierMatches(
      subjectNode,
      verb,
      objectMatch.label,
      allObjectMatches.length === 1
    );

    if (query.targetRole === "LOCATOR") {
      const physicalLocations = qualifierMatches.filter(match =>
        match.type === STRUCTURED_QUALIFIER_TYPE.PHYSICAL_LOCATION
      );
      if (physicalLocations.length > 1) {
        const values = physicalLocations.map(match => match.label).slice(0, 5);
        return {
          text: `I have conflicting stored physical locations for ${subjectText} ${verb} ${objectMatch.label}: ${values.join("; ")}. Please clarify which is current.`,
          subject,
          verb,
          object: objectMatch.label,
          locatorType: STRUCTURED_QUALIFIER_TYPE.PHYSICAL_LOCATION,
          candidates: values,
          source: "structured-memory-location-conflict",
          conflict: true
        };
      }
      if (physicalLocations.length === 0) {
        return {
          text: `No physical location is recorded for the assertion: ${subjectText} ${verb} ${objectMatch.label}.`,
          subject,
          verb,
          object: objectMatch.label,
          locator: "",
          locatorType: STRUCTURED_QUALIFIER_TYPE.PHYSICAL_LOCATION,
          source: "structured-memory-missing-physical-location",
          missingPhysicalLocation: true
        };
      }
      const physicalLocation = physicalLocations[0];
      return {
        text: `Stored memory says: ${subjectText} ${verb} ${objectMatch.label} in ${physicalLocation.label}.`,
        subject,
        verb,
        object: objectMatch.label,
        locator: physicalLocation.label,
        locatorType: STRUCTURED_QUALIFIER_TYPE.PHYSICAL_LOCATION,
        polarity: "positive",
        source: "structured-memory-physical-location"
      };
    }

    const qualifierGroups = new Map();
    for (const match of qualifierMatches) {
      if (!qualifierGroups.has(match.type)) qualifierGroups.set(match.type, []);
      if (!qualifierGroups.get(match.type).some(item => item.label === match.label)) {
        qualifierGroups.get(match.type).push(match);
      }
    }

    const conflictingGroups = Array.from(qualifierGroups.entries())
      .filter(([, values]) => values.length > 1);
    if (conflictingGroups.length > 0) {
      const [conflictingType, conflictingValues] = conflictingGroups[0];
      const categoryLabel = conflictingType === STRUCTURED_QUALIFIER_TYPE.MEASUREMENT_UNIT
        ? "measurement units"
        : conflictingType === STRUCTURED_QUALIFIER_TYPE.PHYSICAL_LOCATION
          ? "physical locations"
          : "untyped qualifiers";
      const values = conflictingValues.map(match => match.label).slice(0, 5);
      return {
        text: `I have conflicting stored ${categoryLabel} for ${subjectText} ${verb} ${objectMatch.label}: ${values.join("; ")}. Please clarify which is current.`,
        subject,
        verb,
        object: objectMatch.label,
        candidates: values,
        qualifierType: conflictingType,
        source: "structured-memory-qualifier-conflict",
        conflict: true
      };
    }

    const unitMatch = qualifierGroups.get(STRUCTURED_QUALIFIER_TYPE.MEASUREMENT_UNIT)?.[0] || null;
    const locationMatch = qualifierGroups.get(STRUCTURED_QUALIFIER_TYPE.PHYSICAL_LOCATION)?.[0] || null;
    const unknownMatch = qualifierGroups.get(STRUCTURED_QUALIFIER_TYPE.UNKNOWN)?.[0] || null;
    const qualifierValues = [];
    if (unitMatch) qualifierValues.push(`measurement unit: ${unitMatch.label}`);
    if (locationMatch) qualifierValues.push(`physical location: ${locationMatch.label}`);
    if (unknownMatch) qualifierValues.push(`untyped qualifier: ${unknownMatch.label}`);

    let qualifierText = "";
    if (qualifierValues.length === 1) {
      const singleMatch = unitMatch || locationMatch || unknownMatch;
      qualifierText = ` in ${singleMatch.label}`;
    } else if (qualifierValues.length > 1) {
      qualifierText = ` (${qualifierValues.join("; ")})`;
    }

    return {
      text: `Stored memory says: ${subjectText} ${verb} ${objectMatch.label}${qualifierText}.`,
      subject,
      verb,
      object: objectMatch.label,
      locator: qualifierValues.length === 1
        ? (unitMatch || locationMatch || unknownMatch)?.label || ""
        : "",
      locatorType: qualifierValues.length === 1
        ? (unitMatch || locationMatch || unknownMatch)?.type || STRUCTURED_QUALIFIER_TYPE.UNKNOWN
        : "",
      measurementUnit: unitMatch?.label || "",
      physicalLocation: locationMatch?.label || "",
      polarity: "positive",
      source: "structured-memory"
    };
  }

  ingest(txt, blf = 0.5, flags = 0, options = {}) {
    if (!txt || typeof txt !== "string") return;
    if (isTelemetryPayload(txt, options)) return;

    const contentHash = Sys.murmur32(txt.slice(0, 128));
    for (let i = 0; i < 64; i++) {
      if (this._recentIngestHashes[i] === contentHash) return;
    }
    this._recentIngestHashes[this._recentIngestHead] = contentHash;
    this._recentIngestHead = (this._recentIngestHead + 1) & 63;

    Profiler.start("KnowledgeManager.ingest", {
      detail: `Ingesting: "${txt.slice(0, 40)}${txt.length > 40 ? "..." : ""}"`,
    });

    const a = this.agent;
    const tks = Sys.tokenize(txt);
    const chunkSz = 24;

    if (tks.length <= 48) {
      for (let i = 0; i < tks.length; i += chunkSz) {
        const chunk = tks.slice(i, i + chunkSz);
        BitIntel.batcher.push(() => this._processChunk(chunk, blf, flags));
      }
      Profiler.end("KnowledgeManager.ingest");
      return;
    }

    // For larger texts, stream asynchronously with cooperative backpressure to avoid freezing
    this.ingestAsync(txt, blf, flags).catch((err) => {
      console.error("KnowledgeManager.ingestAsync error:", err);
    });
    Profiler.end("KnowledgeManager.ingest");
  }

  async ingestAsync(txt, blf = 0.5, flags = 0, onProgress = null) {
    if (!txt || typeof txt !== "string") return;
    const tks = Sys.tokenize(txt);
    const chunkSz = 24;
    const totalChunks = Math.ceil(tks.length / chunkSz);

    for (let cIdx = 0; cIdx < totalChunks; cIdx++) {
      // Backpressure must count work that can actually run. asyncWaitQueue
      // contains tasks deferred behind the batcher's concurrency limit; they
      // cannot drain until active promises settle, and may themselves be
      // waiting for this ingestion to enqueue synchronous chunks.
      const batcher = BitIntel.batcher;
      while (batcher && (
        typeof batcher.runnableQueueDepth === "number"
          ? batcher.runnableQueueDepth
          : batcher.queueDepth
      ) > 80) {
        await Sys.yieldToTaskBoundary("knowledge-ingest-backpressure");
      }

      const start = cIdx * chunkSz;
      const chunk = tks.slice(start, start + chunkSz);
      BitIntel.batcher.push(() => this._processChunk(chunk, blf, flags));

      // Cooperative time-slicing every 3 chunks
      if (cIdx % 3 === 0) {
        if (onProgress) onProgress((cIdx + 1) / totalChunks);
        await Sys.yield();
      }
    }

    if (onProgress) onProgress(1.0);
  }

  _processChunk(chunk, blf = 0.5, flags = 0) {
    const a = this.agent;
    if (!chunk || chunk.length === 0) return;

    // Step 145: Bitwise Syntax Parsing
    const sentence = chunk.join(" ");
    const syntaxSDR = BitIntel.grammar.parse(sentence);
    if (syntaxSDR.popcount() > 0) {
      a.ctxSDR.bindMut(syntaxSDR);
    }

    // Phase 10: Ensure learning cycle updates the semantic web with clean natural language tokens & global context
    const validTokens = Sys.filterNaturalLanguageTokens(chunk);
    if (validTokens.length > 0) {
      semanticSpace.observe(validTokens, a.ctxSDR);
    }

    let nov = 0;
    const sentenceNodes = [];

    chunk.forEach((t) => {
      if (t.match(/^[.!?\n;]$/)) {
        a.hierarchical.ingest(t, null);
        return;
      }

      // Numeral and Number Cognition: Route pure numeric literals to mathematical reasoning
      if (NumeralArithmeticCognition.isNumericLiteral(t)) {
        const numSdr = NumeralArithmeticCognition.encodeNumberSDR(t);
        if (a.ctxSDR) a.ctxSDR.bindMut(numSdr);
        SDR.release(numSdr);
        return;
      }

      const isNatural = Sys.isNaturalLanguageToken(t);
      let itemFlags = flags;
      if (!isNatural) {
        itemFlags |= FLAG_TECHNICAL_ARTIFACT;
      }

      const sdr = SDR.simHash(t);
      a.hierarchical.ingest(t, sdr);

      if (t.length > 3 && isNatural) {
        const isNew = BitIntel.isNovel(t);
        if (isNew) nov++;
        BitIntel.trackConcept(t);

        let node;
        if ((itemFlags & FLAG_PROTECTED) !== 0) {
          node = a.graph.add(t, blf, true);
          if (node) node.flags |= itemFlags;
        } else {
          node = a.workingMemory.add(t, blf);
          if (node) node.flags |= itemFlags;
        }

        if (node) {
          this.trackSequence(node);
          sentenceNodes.push({ node, flags: itemFlags });
        }
      }
    });

    // Interconnect concept nodes in the sentence into a structured semantic web (bounded window)
    if (sentenceNodes.length > 1) {
      const maxDist = 12;
      for (let uIdx = 0; uIdx < sentenceNodes.length; uIdx++) {
        const u = sentenceNodes[uIdx];
        const startV = Math.max(0, uIdx - maxDist);
        const endV = Math.min(sentenceNodes.length - 1, uIdx + maxDist);

        for (let vIdx = startV; vIdx <= endV; vIdx++) {
          if (uIdx === vIdx) continue;
          const v = sentenceNodes[vIdx];
          const dist = Math.abs(uIdx - vIdx);

          if ((u.flags & FLAG_PROTECTED) !== 0 || (v.flags & FLAG_PROTECTED) !== 0) {
            BitIntel.adjMatrix.addDirectedEdge(u.node.id, v.node.id, dist <= 4);
            a.graph.addNeighbor(u.node, v.node.id, v.node.lbl, (uIdx < vIdx && dist <= 6) ? "causes" : "assoc");
          } else {
            a.workingMemory.addNeighbor(u.node, v.node.id, v.node.lbl);
          }
        }
      }
    }

    if (nov > 0) {
      if ((flags & FLAG_PROTECTED) !== 0) {
        a.coherence = Math.min(1, a.coherence + 0.01);
      } else if (nov > 4) {
        a.coherence = Math.max(0.30, a.coherence - 0.01);
      }
      a.preservation = Math.min(1, a.preservation + nov * 0.04);
    }
    if (nov > 3) UI.log("LRN", `+${nov} novel concepts encoded in semantic web.`);

    Profiler.end("KnowledgeManager.ingest");
  }

  generateSentence(startNodeId, maxLen = 12) {
    const a = this.agent;
    let curr = startNodeId;
    let pathNodes = [];
    let pathRelations = [];
    let lastRel = null;

    if (
      !this._genVisitedMask ||
      this._genVisitedMask.length !== BitIntel.adjMatrix.wordsPerRow
    ) {
      this._genVisitedMask = new Uint32Array(BitIntel.adjMatrix.wordsPerRow);
    }
    let visitedMask = this._genVisitedMask;
    let visitedIndices = [];

    let localAttentionHeads = [];
    const transformer = BitIntel.transformer;
    if (transformer) {
      for (let head of transformer.attentionHeads) {
        localAttentionHeads.push(head.clone());
      }
    }

    for (let step = 0; step < maxLen; step++) {
      let node = a.graph.nodes.get(curr);
      if (!node) break;

      pathNodes.push(node.lbl);
      if (lastRel) pathRelations.push(lastRel);

      let cIdx = BitIntel.adjMatrix.idMap.get(curr);
      if (cIdx === undefined) break;

      let wordIdx = cIdx >> 5;
      visitedMask[wordIdx] |= 1 << (cIdx & 31);
      visitedIndices.push(wordIdx);

      let predictedSDR = null;
      if (transformer) {
        SDR.withTemp((contextSDR) => {
          SDR.withTemp((tempSDR) => {
            let headIdx = 0;
            for (let head of localAttentionHeads) {
              head.push(node.sdr);
              for (let j = 0; j < 8; j++) {
                tempSDR.b[j] = head.mask[j];
                tempSDR.i[j] = head.inhibitoryMask[j];
              }
              Bitwise.bitwiseRoPE(tempSDR.b, headIdx + 1, tempSDR.b);
              Bitwise.bitwiseRoPE(tempSDR.i, headIdx + 1, tempSDR.i);
              for (let j = 0; j < 8; j++) {
                contextSDR.b[j] |= tempSDR.b[j];
                contextSDR.i[j] |= tempSDR.i[j];
              }
              headIdx++;
            }
            contextSDR.sparsify(48);
            predictedSDR = transformer.predict(
              contextSDR,
              0.0,
              this.agent.emotions ? this.agent.emotions.state : null,
            );
          });
        });
      }

      let bestNext = -1;
      let bestRel = null;
      let maxScore = -1;

      const rowDir = BitIntel.adjMatrix.dirMatrix.rows.get(cIdx);
      const rowMat = BitIntel.adjMatrix.matrix.rows.get(cIdx);
      const rowCond = BitIntel.adjMatrix.condMatrix.rows.get(cIdx);
      const keys = new Set();
      if (rowDir) { for (const k of rowDir.keys()) keys.add(k); }
      if (rowMat) { for (const k of rowMat.keys()) keys.add(k); }

      for (let i of keys) {
        let w = ((rowDir ? rowDir.get(i) || 0 : 0) & ~visitedMask[i]) >>> 0;
        if (w === 0)
          w = ((rowMat ? rowMat.get(i) || 0 : 0) & ~visitedMask[i]) >>> 0;

        let condW = rowCond ? rowCond.get(i) || 0 : 0;

        while (w !== 0) {
          let bit = Sys.ctz32(w);
          let isProbable = (condW & (1 << bit)) !== 0;
          let candIdx = (i << 5) + bit;

          let nId = BitIntel.adjMatrix.reverseMap[candIdx];
          let nNode = a.graph.nodes.get(nId);
          if (nNode) {
            // Skip technical artifacts, file paths, code symbols, terminal logs
            if ((nNode.flags & FLAG_TECHNICAL_ARTIFACT) !== 0 || !Sys.isNaturalLanguageToken(nNode.lbl)) {
              w &= ~(1 << bit);
              continue;
            }
            // Find the relation between node and nNode
            let rel = "assoc";
            const idx = (node && node.oIds) ? node.oIds.indexOf(nId) : -1;
            if (idx !== -1 && node.oRels) rel = node.oRels[idx];

            let prScore = BitIntel.adjMatrix.prScores[candIdx] || 1024;
            let attn = BitIntel.attention.resonance(nNode.sdr);

            let temp = VM.stress > 0.5 ? 4 : 1.5;
            let probBonus = isProbable ? 5 : 0;
            let fuzzyBonus =
              ((nNode.ft || 128) / 255) * 3 + ((nNode.fp || 255) / 255) * 2;

            let score =
              prScore / 1000 +
              attn * 2 +
              probBonus +
              fuzzyBonus +
              RNG.next() * temp;

            if (predictedSDR) {
              let semanticScore = predictedSDR.hybridSimilarity(nNode.sdr);
              score += semanticScore * 15.0;
            }

            // Prefer structured relations over associations for sentence generation
            if (rel !== "assoc") score += 5.0;

            if (score > maxScore) {
              maxScore = score;
              bestNext = nId;
              bestRel = rel;
            }
          }
          w = (w & (w - 1)) >>> 0;
        }
      }

      if (predictedSDR) {
        SDR.release(predictedSDR);
        predictedSDR = null;
      }

      if (bestNext === -1) break;
      curr = bestNext;
      lastRel = bestRel;
    }

    // Cleanup local attention heads to prevent memory pressure
    for (let head of localAttentionHeads) head.clear();
    localAttentionHeads = [];

    for (let idx of visitedIndices) visitedMask[idx] = 0;
    if (pathNodes.length === 0) return "";
    return NaturalLanguageSynthesizer.realizeGraphTraversal(pathNodes, pathRelations);
  }

  autonomousWebForage(topic) {
    const a = this.agent;
    if (a.graph.nodes.size > 15000) return;

    // Prevent searching for file names or code snippets
    if (
      topic.match(
        /\.(js|txt|html|css|json|md|py|java|c|cpp|h|cs|php|rb|go|rs|ts|jsx|tsx)$/i,
      )
    )
      return;
    if (topic.match(/[\{\}\[\]\(\)\=\+\-\*\/\<\>]/)) return;

    // Only allow single natural language words
    const trimmed = topic.trim();
    if (trimmed.includes(" ")) return; // Not a single word

    // Extract words by splitting on non-alphabetic characters
    // This prevents file names (like my_file.js) from becoming concatenated (myfilejs)
    const words = trimmed
      .toLowerCase()
      .split(/[^a-z]+/)
      .filter((w) => {
        if (w.length <= 2 || w.length > 20 || Sys.stopWords.has(w))
          return false;
        // Basic gibberish filter: must have at least one vowel
        if (!/[aeiouy]/.test(w)) return false;
        // Basic gibberish filter: no more than 3 consecutive consonants
        if (/[^aeiouy]{4,}/.test(w)) return false;
        return true;
      });

    // Use only the first significant natural language word
    const searchConcept = words.length > 0 ? words[0] : null;

    if (!searchConcept) return;

    // Instead of hardcoding external fetch points, we rely strictly on the system's native WebTools.
    ToolForge.use("web_search", searchConcept).then((res) => {
      if (res && typeof res === "string" && res.length > 10 && !res.startsWith("Fault:")) {
        UI.log("LRN", `Autonomous Web Discovery on [${searchConcept}]: ${res.slice(0, 100)}...`);
        const worldFacts = extractWorldFactsFromToolResult("web_search", res);
        if (worldFacts) {
          a.ingest(worldFacts, 0.85, 0, { provenance: INGEST_PROVENANCE.WORLD_FACT });
        }
        if (a.actionStream && typeof a.actionStream._ingestEmpiricalActionOutcome === "function") {
          a.actionStream._ingestEmpiricalActionOutcome({ tool: "web_search", args: searchConcept, desc: `Web search for ${searchConcept}` }, res, true, null);
        }
        const driveController = a.operationalDriveController;
        if (typeof driveController?.apply === "function") {
          driveController.apply("KNOWLEDGE_MANAGER_WEB_FORAGE_CURIOSITY_SATIATION");
        } else {
          // Preserve the plain-agent fallback and its zero floor.
          a.curiosity = Math.max(0, a.curiosity - 0.2);
        }
        a.coherence = Math.min(1, a.coherence + 0.1);
      }
    });
  }

  synthesizeSkills() {
    const sequences = BitIntel.inference.temporalSequences;
    if (!sequences || sequences.size === 0) return;

    // Fast O(1) hash lookup map
    const toolHashMap = new Map();
    if (ToolForge && ToolForge.registry) {
      for (const name of ToolForge.registry.keys()) {
        toolHashMap.set(Sys.hash(name), name);
      }
    }

    for (const [hashA, subMap] of sequences.entries()) {
      if (!(subMap instanceof Map)) continue;
      const toolA = toolHashMap.get(hashA);
      if (!toolA) continue;

      for (const [hashB, entry] of subMap.entries()) {
        if (entry && entry.count > 5) {
          // Reliability threshold
          const toolB = toolHashMap.get(hashB);

          if (toolA && toolB) {
            const macro = {
              id: `seq_${hashA}_${hashB}`,
              toolSequence: [
                { toolName: toolA, args: "" },
                { toolName: toolB, args: "" },
              ],
              reward: entry.count * 0.1, // Simple reward heuristic
            };
            ToolForge.registerMacroAction(macro);
          }
        }
      }
    }

    // Step 108: Logical Rule Chunking
    const chunkedCount = BitIntel.inference.chunkRules();
    if (chunkedCount > 0) {
      UI.log(
        "SYS",
        `Synthesized ${chunkedCount} chunked logical rules (Reasoning Compression).`,
      );
    }
  }
}
