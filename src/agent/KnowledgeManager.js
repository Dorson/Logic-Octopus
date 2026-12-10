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
import { semanticSpace } from "../core/SemanticSpace.js";
import { NumeralArithmeticCognition } from "../intel/NumeralArithmeticCognition.js";

const UI = {
  log: (type, msg) => bus.emit("SYS_LOG", { type, msg }),
};

const FLAG_PROTECTED = 32;
const FLAG_TECHNICAL_ARTIFACT = 64;

const NEGATIVE_STYLES = ["do", "never", "copula", "modal", "modal_copula"];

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
    const subjectNode = graph.add(subject, blf);
    if (!subjectNode) return null;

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

    graph.addNeighbor(subjectNode, objectNode.id, objectNode.lbl, relation);
    let relationStored = hasEdge(subjectNode, objectNode.id, relation);

    // Units/locations are positive measurements only. A negative clause such
    // as "does not measure pressure in kilopascals" does not establish a unit.
    if (locator && polarity === "positive") {
      const locatorBundleLabel = `fact_locator:${object}|${locator}`;
      const locatorNode = graph.add(locatorBundleLabel, blf);
      if (locatorNode && locatorNode.id !== subjectNode.id) {
        const locatorRelation = `${verb}_in:${object}`;
        graph.addNeighbor(subjectNode, locatorNode.id, locatorNode.lbl, locatorRelation);
        relationStored = relationStored && hasEdge(subjectNode, locatorNode.id, locatorRelation);
      }
    }

    return relationStored
      ? {
          subject,
          verb,
          object,
          locator,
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
    const subjectId = Sys.hash(fact.subject);
    const subjectNode = graph.nodes.get(subjectId);

    if (subjectNode) {
      const negativeRelations = new Set(
        NEGATIVE_STYLES.map(style => `not_${style}_${fact.verb}`)
      );
      const idsToRemove = [];
      for (let index = 0; index < (subjectNode.oIds || []).length; index++) {
        const relation = String(subjectNode.oRels?.[index] || "assoc");
        if (
          relation === fact.verb ||
          relation === `${fact.verb}_in` ||
          relation.startsWith(`${fact.verb}_in:`) ||
          negativeRelations.has(relation)
        ) {
          idsToRemove.push(subjectNode.oIds[index]);
        }
      }
      for (const targetId of idsToRemove) {
        graph.removeNeighbor(subjectNode, targetId);
      }
    }

    return this.ingestStructuredAssertion(fact.source, blf);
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
    const subjectNode = graph.nodes.get(Sys.hash(fact.subject));
    if (!subjectNode) {
      return { retracted: false, ...fact };
    }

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
      if (
        relation === `${fact.verb}_in:${fact.object}` &&
        label === `fact_locator:${fact.object}|${fact.locator}`
      ) {
        matchingLocatorIds.push(targetId);
      } else if (relation === `${fact.verb}_in` && label === fact.locator) {
        // Backward compatibility for facts saved before object-specific bundles.
        matchingLocatorIds.push(targetId);
      }
    }

    if (matchingObjectIds.length === 0) {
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

    for (const targetId of matchingObjectIds) graph.removeNeighbor(subjectNode, targetId);
    for (const targetId of matchingLocatorIds) graph.removeNeighbor(subjectNode, targetId);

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
          const prefix = `fact_locator:${queriedObject}|`;
          let locators = findNodeRelations(candidateNode, `${verifyVerb}_in:${queriedObject}`).map(m =>
            m.label.startsWith(prefix) ? m.label.slice(prefix.length) : m.label
          );
          if (locators.length === 0 && allPos.length === 1) {
            locators = findNodeRelations(candidateNode, `${verifyVerb}_in`).map(m => m.label);
          }
          if (queriedLocator && locators.length > 0 && !locators.includes(queriedLocator)) {
            return {
              text: `No — stored assertion records: ${subjectText} ${verifyVerb} ${queriedObject} in ${locators[0]} (not ${queriedLocator}).`,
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
            text: `Yes — stored assertion: ${subjectText} ${verifyVerb} ${queriedObject}${locText}.`,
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

      for (const node of graph.nodes.values()) {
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
            const prefix = `fact_locator:${edge.label}|`;
            let locators = findNodeRelations(node, `${candVerb}_in:${edge.label}`).map(m =>
              m.label.startsWith(prefix) ? m.label.slice(prefix.length) : m.label
            );
            if (locators.length === 0 && posEdges.length === 1) {
              locators = findNodeRelations(node, `${candVerb}_in`).map(m => m.label);
            }
            if (targetLocator && edge.label === targetObject && !locators.includes(targetLocator)) {
              continue;
            }
            if (!positiveMatches.some(m => m.subject === subj && m.verb === candVerb && m.object === edge.label)) {
              positiveMatches.push({
                subject: subj,
                subjectText: subjText,
                verb: candVerb,
                object: edge.label,
                locator: locators.length === 1 ? locators[0] : ""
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
        const locText = match.locator ? ` in ${match.locator}` : "";
        return {
          text: `Stored assertion: ${match.subjectText} ${match.verb} ${match.object}${locText}.`,
          subject: match.subject,
          verb: match.verb,
          object: match.object,
          locator: match.locator,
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

    if (query.targetRole === "LOCATOR" && requestedObject) {
      negativeMatches = negativeMatches.filter(match => match.object === requestedObject);
    }

    if (
      objectMatches.length > 1 ||
      negativeMatches.length > 1 ||
      (objectMatches.length > 0 && negativeMatches.length > 0)
    ) {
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

    // New memories bind the locator to the specific object using a fact bundle.
    // Older persisted memories used a generic subject -> unit edge, which is
    // still readable when it is unambiguous and belongs to a single object.
    const bundleRelation = `${verb}_in:${objectMatch.label}`;
    const bundleMatches = findRelations(bundleRelation);
    const parseBundleLocator = match => {
      const prefix = `fact_locator:${objectMatch.label}|`;
      return match.label.startsWith(prefix)
        ? match.label.slice(prefix.length)
        : match.label;
    };

    let locatorMatches = bundleMatches.map(match => ({
      ...match,
      label: parseBundleLocator(match)
    }));

    if (locatorMatches.length === 0 && allObjectMatches.length === 1) {
      // Legacy generic locator edges are only safe to read when the predicate
      // has a single object claim. With multiple objects, an unpaired legacy
      // edge could belong to a different object, so do not cross-assign it.
      locatorMatches = findRelations(`${verb}_in`);
    }

    if (locatorMatches.length > 1) {
      const values = locatorMatches.map(match => match.label).slice(0, 5);
      return {
        text: `I have conflicting stored units or locations for ${subjectText} ${verb} ${objectMatch.label}: ${values.join("; ")}. Please clarify which is current.`,
        subject,
        verb,
        object: objectMatch.label,
        candidates: values,
        source: "structured-memory-conflict",
        conflict: true
      };
    }

    const locatorMatch = locatorMatches[0] || null;
    const locatorText = locatorMatch ? ` in ${locatorMatch.label}` : "";
    if (query.targetRole === "LOCATOR" && !locatorMatch) {
      return {
        text: `No recorded unit or location is stored for the assertion: ${subjectText} ${verb} ${objectMatch.label}.`,
        subject,
        verb,
        object: objectMatch.label,
        locator: "",
        source: "structured-memory-missing-locator",
        missingLocator: true
      };
    }

    return {
      text: `Stored assertion: ${subjectText} ${verb} ${objectMatch.label}${locatorText}.`,
      subject,
      verb,
      object: objectMatch.label,
      locator: locatorMatch?.label || "",
      polarity: "positive",
      source: "structured-memory"
    };
  }

  ingest(txt, blf = 0.5, flags = 0) {
    if (!txt || typeof txt !== "string") return;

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
      // Dynamic backpressure: wait cooperatively if batcher is under heavy load
      while (BitIntel.batcher && BitIntel.batcher.queueDepth > 80) {
        await Sys.yield();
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
        a.ingest(`Autonomous Web Knowledge on ${searchConcept}: ${res.slice(0, 300)}`, 0.85);
        if (a.actionStream && typeof a.actionStream._ingestEmpiricalActionOutcome === "function") {
          a.actionStream._ingestEmpiricalActionOutcome({ tool: "web_search", args: searchConcept, desc: `Web search for ${searchConcept}` }, res, true, null);
        }
        a.curiosity = Math.max(0, a.curiosity - 0.2); // satiated curiosity via internal loop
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
