import { NaturalLanguageSynthesizer } from "../cognition/NaturalLanguageSynthesizer.js";
import { BitwiseSemanticCloud } from "../intel/BitwiseSemanticCloud.js";
import { ToolForge } from "../ToolForge.js";
import { SDR } from "../structs.js";
import { BitIntel } from "../BitIntel.js";
import { Sys, RNG, Bitwise } from "../utils.js";
import { semanticSpace } from "../core/SemanticSpace.js";
import { vocabularyManager } from "../cognition/VocabularyManager.js";
import { VFS } from "../vfs.js";
import { VM } from "../core/VM.js";
import { bus } from "../bus.js";

const UI = {
  log: (type, msg) => bus.emit("SYS_LOG", { type, msg }),
};

export class ResponseGenerator {
  constructor(reasoningEngine) {
    this.reasoningEngine = reasoningEngine;
    this.agent = reasoningEngine.agent;
    this.logicEngine = reasoningEngine.logicEngine;
  }

  async _generateResponse(bestCand, sortedCands, options = {}) {
    const queryWords = Array.isArray(options.queryWords) ? options.queryWords : [];
    const queryText = typeof options.queryText === "string" ? options.queryText : "";
    const contentQueryWords = queryWords.filter((w) => w.length > 2 && (!Sys.stopWords || !Sys.stopWords.has(w)));
    const best =
      this.agent.graph.nodes.get(bestCand.id) ||
      this.agent.hierarchical.nodes.get(bestCand.id) ||
      this.agent.workingMemory.nodes.get(bestCand.id);
    if (!best) {
      return {
        text: queryText
          ? NaturalLanguageSynthesizer.synthesizeEpistemicFallback(queryText, contentQueryWords, [])
          : "I do not have enough grounded context to answer that yet.",
        src: "NATIVE",
      };
    }

    best.act = 1;
    best.rep = Math.min(1, (best.rep || 0.5) + 0.01);
    this.agent.trackSequence(best);

    let thought = "";

    let cleanFocal = best.wordEquivalent || best.lbl;
    if (vocabularyManager.isPlaceholder(cleanFocal) || !Sys.isNaturalLanguageToken(cleanFocal)) {
      cleanFocal = best.wordEquivalent || vocabularyManager.resolve(cleanFocal) || Sys.sanitizeConceptLabel(best.lbl);
    }

    if (queryText && contentQueryWords.length > 0 && !(best.flags & 64 || best.flags & 128)) {
      const focalLow = String(cleanFocal || "").toLowerCase();
      const hasTokenOverlap = contentQueryWords.some((w) => focalLow.includes(w) || w.includes(focalLow));
      if ((bestCand.sim ?? 0) < 0.65 && !hasTokenOverlap) {
        const verifiedRels = NaturalLanguageSynthesizer.collectVerifiedGraphRelations(contentQueryWords, this.agent.graph, 3);
        return {
          text: NaturalLanguageSynthesizer.synthesizeEpistemicFallback(queryText, contentQueryWords, verifiedRels),
          src: "NATIVE",
        };
      }
    }

    if (best.flags & 64 || best.flags & 128) {
      const raw = best.fullText || cleanFocal;
      if (raw && raw.split(" ").length > 3) {
        thought = raw;
      } else {
        thought = (this.agent && this.agent.graph && NaturalLanguageSynthesizer.synthesizeFromGrammaticalCloud(raw, this.agent.graph, { strictGrounding: true })) ||
                  NaturalLanguageSynthesizer.realizeTokenStream([cleanFocal], cleanFocal);
      }
    } else {
      let sentence = this.logicEngine.describeConcept(cleanFocal);

      if (!sentence) {
        if (BitIntel.transformer) {
          // Generate context-aware natural language output using the agent's temporal reasoning context
          let genContext = SDR.acquire();
          genContext.b.set(best.sdr.b);
          if (this.agent.ctxSDR) {
            Bitwise.or(genContext.b, this.agent.ctxSDR.b, genContext.b);
          }
          const generatedSDRs = await BitIntel.transformer.generate(
            genContext,
            12,
            0.2,
            this.agent.emotions?.state,
          );
          SDR.release(genContext);
          let words = [];
          let seen = new Set();
          for (let sdr of generatedSDRs) {
            // Synergistic Intelligence Application: Bitwise Contradiction Detection in Natural Language Output
            if (this.agent.ctxSDR && Bitwise) {
               const semBase = this.agent.workingMemory?.sdm?.read(this.agent.ctxSDR) || this.agent.ctxSDR;
               const contradiction = Bitwise.bitwiseContradictionDetection(sdr.b, this.agent.ctxSDR.b, semBase.b);
               if (contradiction > 0.3) {
                  continue;
               }
            }

            let cands = BitIntel.findNeighbors(sdr, this.agent.graph.nodes, 6);
            if (cands.length > 0) {
               // --- OCTET CLOUD CONTEXTUAL ALIGNMENT ---
               let bestCandIdx = -1;
               let highestAlignment = -1;
               const hebbian = this.agent?.bitIntel?.hebbianRefinement || this.agent?.hebbianRefinement;
               
               for (let i = 0; i < cands.length; i++) {
                   const candSim = cands[i].sim ?? (cands[i].sdr ? sdr.hybridSimilarity(cands[i].sdr) : 0);
                   if (candSim < 0.58) continue;
                   const rawCand = cands[i].wordEquivalent || cands[i].lbl;
                   const candWord = (semanticSpace.isPlaceholderHash(rawCand) || !Sys.isNaturalLanguageToken(rawCand))
                     ? (cands[i].wordEquivalent || semanticSpace.resolvePlaceholder(rawCand))
                     : rawCand;
                   if (!candWord || seen.has(candWord) || candWord.length <= 1) continue;
                   if (!Sys.isNaturalLanguageToken(candWord) || !NaturalLanguageSynthesizer._isValidNominalConcept(candWord)) continue;
                   if (NaturalLanguageSynthesizer._OFF_DOMAIN_LEXICAL_BLOCKLIST?.has(candWord.toLowerCase())) continue;
                   
                   const alignment = BitwiseSemanticCloud.evaluateContextualAlignment(
                       cands[i].id,
                       [best.id, ...words.map(w => Sys.hash(w))],
                       this.agent.graph
                   );
                   
                   const synWeight = hebbian ? hebbian.getSynapticWeight(best.id, cands[i].id) : 0.5;
                   const compositeScore = alignment * 0.65 + synWeight * 0.35;
                   
                   if (compositeScore > highestAlignment) {
                      highestAlignment = compositeScore;
                      bestCandIdx = i;
                   }
               }
               
               const choice = bestCandIdx >= 0 ? cands[bestCandIdx] : null;
               if (choice) {
                   const rawChoice = choice.wordEquivalent || choice.lbl;
                   const choiceWord = (semanticSpace.isPlaceholderHash(rawChoice) || !Sys.isNaturalLanguageToken(rawChoice))
                     ? (choice.wordEquivalent || semanticSpace.resolvePlaceholder(rawChoice))
                     : rawChoice;
                   if (choiceWord && Sys.isNaturalLanguageToken(choiceWord) && NaturalLanguageSynthesizer._isValidNominalConcept(choiceWord) && !seen.has(choiceWord)) {
                       words.push(choiceWord);
                       seen.add(choiceWord);
                   }
               }
            }

          }
          if (words.length > 0) {
            sentence = NaturalLanguageSynthesizer.synthesizePathParagraph(words, this.agent.graph, { focal: cleanFocal });
            if (!sentence || sentence.length < 10) {
              sentence = NaturalLanguageSynthesizer.realizeTokenStream(words, cleanFocal);
            }
          }
        }

        if (!sentence || sentence.split(" ").length < 3) {
          const isExplicitExplain = /^(?:explain|describe|define)\b/i.test(queryText.trim());
          const hasStrongMatch = (bestCand.sim ?? 0) >= 0.65;
          if ((queryText && !isExplicitExplain) || !hasStrongMatch) {
            const rels = NaturalLanguageSynthesizer.collectVerifiedGraphRelations(
              contentQueryWords.length > 0 ? contentQueryWords : [cleanFocal],
              this.agent.graph,
              3
            );
            sentence = NaturalLanguageSynthesizer.synthesizeEpistemicFallback(
              queryText || cleanFocal,
              contentQueryWords.length > 0 ? contentQueryWords : [cleanFocal],
              rels
            );
          } else {
            sentence = NaturalLanguageSynthesizer.synthesizeExplanation(cleanFocal, best, {
              contextTokens: contentQueryWords,
              graph: this.agent.graph,
            });
          }
        }

        if (!sentence || sentence.length < 5) {
          const secondCand = (sortedCands && sortedCands.length > 1) ? sortedCands[1] : null;
          const secondBest = (secondCand && (secondCand.sim ?? 0) >= 0.65)
            ? (this.agent.graph.nodes.get(secondCand.id) || this.agent.workingMemory.nodes.get(secondCand.id))
            : null;
          const secondLbl = secondBest ? (Sys.isNaturalLanguageToken(secondBest.lbl) ? secondBest.lbl : Sys.sanitizeConceptLabel(secondBest.lbl)) : null;
          if (secondBest && secondLbl && secondLbl !== cleanFocal && NaturalLanguageSynthesizer._isValidNominalConcept(secondLbl)) {
            sentence = NaturalLanguageSynthesizer.synthesizeRelationalReasoning(cleanFocal, secondLbl, best, secondBest);
          } else {
            sentence = NaturalLanguageSynthesizer.synthesizeEpistemicFallback(
              queryText || cleanFocal,
              contentQueryWords.length > 0 ? contentQueryWords : [cleanFocal],
              []
            );
          }
        }
      }

      thought = sentence;
    }

    return { text: thought, src: "NATIVE" };
  }

  _scoreCandidates(rawCands) {
    const scored = [];
    for (const c of rawCands) {
      let n =
        this.agent.graph.nodes.get(c.id) ||
        this.agent.hierarchical.nodes.get(c.id) ||
        this.agent.workingMemory.nodes.get(c.id);
      if (!n) continue;
      let idx = BitIntel.adjMatrix.idMap.get(c.id);
      let pr = idx !== undefined ? BitIntel.adjMatrix.prScores[idx] : 1024;
      let attnResonance = BitIntel.attention.resonance(n.sdr);

      let simWeight = 100;
      let prWeight = 1 / 1000;
      let attnWeight = 1;

      if (VM.stress > 0.7) {
        prWeight = 5 / 1000;
        simWeight = 50;
      } else if (this.agent.curiosity > 0.7) {
        simWeight = 150;
        prWeight = 0.5 / 1000;
      }

      if (this.agent.coherence > 0.8) {
        attnWeight = 2;
      }

      // --- SPERBER & WILSON PRAGMATIC RELEVANCE THEORY ---
      // Relevance = Cognitive Effect / Processing Effort
      let cognitiveEffect = c.sim;
      if (this.agent && this.agent.ctxSDR && n.sdr) {
        // Measure semantic cloud expansion effect relative to current context
        const cloudAlign = BitwiseSemanticCloud.evaluateContextualAlignment(n.id, [this.agent.ctxSDR.hash()], this.agent.graph);
        cognitiveEffect += cloudAlign * 0.5;
      }
      const popcount = n.sdr ? n.sdr.popcount() : 32;
      const processingEffort = (popcount / 256.0) + 0.1;
      const pragmaticRelevance = (cognitiveEffect / processingEffort) * 15.0;

      let score =
        c.sim * simWeight + attnResonance * attnWeight + pr * prWeight + pragmaticRelevance;

      // Abstract node boost: if this node is a constituent of a highly relevant super-node
      if (!n.isAbstract && n.oIds) {
        for (let i = 0; i < n.oIds.length; i++) {
          if (n.oRels && n.oRels[i] === "part_of") {
            const superNodeId = n.oIds[i];
            const superNodeCand = rawCands.find(
              (rc) => rc.id === superNodeId && rc.src === "ABSTRACT",
            );
            if (superNodeCand) {
              score += superNodeCand.sim * 20; // Hierarchical relevance boost
            }
          }
        }
      }

      if (n.flags & 64) score += 50;
      if (n.flags & 128) score += 75;

      scored.push({ id: c.id, sim: c.sim, score: score });
    }
    return scored.sort((a, b) => b.score - a.score);
  }

  _findCandidates(querySdr, words) {
    // Step X: Apply Dynamic Scalable Attention to output generation via Bitwise Constraint Propagation
    let constrainedSdr = querySdr;
    if (BitIntel.attention && BitIntel.attention.mask) {
      constrainedSdr = querySdr.clone();
      const attentionSDR = SDR.acquire();
      attentionSDR.b.set(BitIntel.attention.mask);
      // Constrain search space to what is actively being attended to
      constrainedSdr.bitwiseBooleanConstraintPropagationMut(attentionSDR);
      SDR.release(attentionSDR);
    }

    // Apply logical constraints from historical structural patterns (Method of Elimination & Deductive Synthesis)
    if (
      this.agent &&
      this.agent.reasoning &&
      this.agent.reasoning.logicEngine
    ) {
      if (ToolForge) {
        if (constrainedSdr === querySdr) constrainedSdr = querySdr.clone();
        this.agent.reasoning.logicEngine.synthesizeTruthFromFailure(
          constrainedSdr,
          "OUTPUT_CANDIDATE",
          ToolForge.errorHistory || [],
          ToolForge.successHistory || [],
        );
      }
    }

    let wmCands = BitIntel.findNeighbors(
      constrainedSdr,
      this.agent.workingMemory.nodes,
      4,
    );

    const mask = BitIntel.adjMatrix.contextMask;
    const hasMask = mask && mask.some((w) => w !== 0);
    let graphCands = hasMask
      ? BitIntel.findNeighborsInMask(
          constrainedSdr,
          this.agent.graph.nodes,
          4,
          mask,
          BitIntel.adjMatrix.idMap,
        )
      : BitIntel.findNeighbors(constrainedSdr, this.agent.graph.nodes, 4);

    let hCands = BitIntel.findNeighbors(
      constrainedSdr,
      this.agent.hierarchical.nodes,
      4,
    );

    // Find abstract super-nodes using LSH
    let abstractCands = [];
    const lshResults = BitIntel.lsh.query(constrainedSdr, 40);
    for (const id of lshResults) {
      const node = this.agent.graph.nodes.get(id);
      if (node && node.isAbstract && node.sdr) {
        const sim = constrainedSdr.hybridSimilarity(node.sdr);
        if (sim > 0.6)
          abstractCands.push({ id: node.id, sim, src: "ABSTRACT" });
      }
    }
    abstractCands = abstractCands.sort((a, b) => b.sim - a.sim).slice(0, 2);

    let cands = [...wmCands, ...graphCands, ...hCands, ...abstractCands]
      .sort((a, b) => b.sim - a.sim)
      .slice(0, 6);

    if (constrainedSdr !== querySdr) {
      SDR.release(constrainedSdr);
    }
    // If candidates are weak (<0.50), trigger 1024-Path Hyperdimensional Working Sphere condensation
    if (cands.length === 0 || cands[0].sim < 0.50) {
      const forestReasoner = this.agent?.memory?.forestReasoner || this.agent?.forestReasoner;
      if (forestReasoner && typeof forestReasoner.reasonWith1024PathSphere === "function") {
        const sphereRes = forestReasoner.reasonWith1024PathSphere(querySdr, this.agent.graph, 1024, 0.50);
        if (sphereRes && sphereRes.condensedSDR) {
          const sphereNeighbors = BitIntel.findNeighbors(sphereRes.condensedSDR, this.agent.graph.nodes, 4);
          cands = [...cands, ...sphereNeighbors].sort((a, b) => b.sim - a.sim).slice(0, 6);
          SDR.release(sphereRes.condensedSDR);
        }
      }
    }

    if (cands.length > 0 && cands[0].sim >= 0.4) return cands;

    // If no good candidates found, try contextual search
    if (cands.length === 0 || cands[0].sim < 0.6) {
      const contextualCands = this._findContextualCandidates(words);
      cands = [...cands, ...contextualCands]
        .sort((a, b) => b.sim - a.sim)
        .slice(0, 6);
    }

    return cands;
  }

  _findContextualCandidates(words) {
    let wordNodes = [];
    const limit = Math.min(words.length, 30);
    for (let i = 0; i < limit; i++) {
      let word = words[i];
      if (Sys.stopWords && Sys.stopWords.has(word)) continue;
      let wordSdr = SDR.simHash(word);
      let nbs = BitIntel.findNeighbors(wordSdr, this.agent.graph.nodes, 1);
      if (nbs.length > 0 && nbs[0].sim > 0.8) wordNodes.push(nbs[0].id);
      SDR.release(wordSdr);
    }
    
    // Process end of long inputs to catch recent context
    if (words.length > 30) {
      const tail = Math.max(30, words.length - 10);
      for (let i = tail; i < words.length; i++) {
        let word = words[i];
        if (Sys.stopWords && Sys.stopWords.has(word)) continue;
        let wordSdr = SDR.simHash(word);
        let nbs = BitIntel.findNeighbors(wordSdr, this.agent.graph.nodes, 1);
        if (nbs.length > 0 && nbs[0].sim > 0.8) wordNodes.push(nbs[0].id);
        SDR.release(wordSdr);
      }
    }

    if (wordNodes.length === 0) return [];

    const maxNodes = BitIntel.adjMatrix.size;
    if (
      !this._activationScratchpad ||
      this._activationScratchpad.length !== maxNodes
    ) {
      this._activationScratchpad = new Float32Array(maxNodes);
      this._nextActivationScratchpad = new Float32Array(maxNodes);
    }

    const activations = this._activationScratchpad;
    const nextActivations = this._nextActivationScratchpad;
    activations.fill(0);

    for (let id of wordNodes) {
      const u = BitIntel.adjMatrix.idMap.get(id);
      if (u !== undefined) activations[u] = 2.0;
    }

    const MAX_DEPTH = 2;
    const DECAY = 0.4;

    for (let depth = 0; depth < MAX_DEPTH; depth++) {
      nextActivations.fill(0);
      let activeCount = 0;

      for (let u = 0; u < maxNodes; u++) {
        if (activations[u] < 0.1) continue;

        const spreadAmount = activations[u] * DECAY;

        // Spread dirMatrix
        let row = BitIntel.adjMatrix.dirMatrix.rows.get(u);
        if (row) {
          for (let i = 0; i < row.wordIdxs.length; i++) {
            const wordIdx = row.wordIdxs[i];
            let w = row.words[i];
            while (w !== 0) {
              const bit = Sys.ctz32(w);
              const vIdx = (wordIdx << 5) + bit;
              nextActivations[vIdx] += spreadAmount * 1.0;
              w = (w & (w - 1)) >>> 0;
            }
          }
        }

        // Spread matrix
        row = BitIntel.adjMatrix.matrix.rows.get(u);
        if (row) {
          for (let i = 0; i < row.wordIdxs.length; i++) {
            const wordIdx = row.wordIdxs[i];
            let w = row.words[i];
            while (w !== 0) {
              const bit = Sys.ctz32(w);
              const vIdx = (wordIdx << 5) + bit;
              nextActivations[vIdx] += spreadAmount * 0.6;
              w = (w & (w - 1)) >>> 0;
            }
          }
        }
      }

      // Accumulate and prepare for next depth
      for (let u = 0; u < maxNodes; u++) {
        activations[u] += nextActivations[u];
      }
    }

    // Fast O(N) bounded Top-6 selection for spreading activation
    const topCands = [];
    const MAX_TOP = 6;
    for (let u = 0; u < maxNodes; u++) {
      const act = activations[u];
      if (act > 0.1) {
        const id = BitIntel.adjMatrix.reverseMap[u];
        if (id) {
          if (topCands.length < MAX_TOP) {
            topCands.push({ id, activation: act });
            if (topCands.length === MAX_TOP) {
              topCands.sort((a, b) => a.activation - b.activation);
            }
          } else if (act > topCands[0].activation) {
            topCands[0] = { id, activation: act };
            topCands.sort((a, b) => a.activation - b.activation);
          }
        }
      }
    }

    // Sort descending for final resolution
    topCands.sort((a, b) => b.activation - a.activation);

    let finalCands = [];
    for (let i = 0; i < topCands.length; i++) {
      let id = topCands[i].id;
      let node =
        this.agent.graph.nodes.get(id) ||
        this.agent.hierarchical.nodes.get(id) ||
        this.agent.workingMemory.nodes.get(id);
      if (node) {
        finalCands.push({
          id: id,
          sim: 0.4 + Math.min(0.5, topCands[i].activation / 5),
        });
      }
    }
    return finalCands;
  }

  async _handleNoCandidates(txt, words) {
    const vfsHits = await VFS.retrieve(txt, 1);
    if (vfsHits.length > 0) {
      BitIntel.attention.clearGate();
      const best = vfsHits[0];
      return {
        text: `I recall reading about this in [${best.path}]: "...${best.text}..."`,
        src: "VFS",
      };
    }

    // Step 186: Local Morphological Triangulation (strict similarity & token overlap gate)
    const contentTokens = words.filter((w) => w.length > 2 && (!Sys.stopWords || !Sys.stopWords.has(w)));
    const querySdr = SDR.simHash(txt);
    const neighbors = BitIntel.findNeighbors(
      querySdr,
      this.agent.graph.nodes,
      3,
    );
    const strongNeighbors = neighbors.filter((n) => {
      if ((n.sim ?? 0) < 0.72) return false;
      const lbl = String(n.lbl || "").toLowerCase();
      if (!lbl || !NaturalLanguageSynthesizer._isValidNominalConcept(lbl)) return false;
      return contentTokens.some((w) => lbl.includes(w) || w.includes(lbl));
    });
    if (strongNeighbors.length > 0) {
      BitIntel.attention.clearGate();
      const parts = strongNeighbors.map((n) => n.lbl);
      let response = NaturalLanguageSynthesizer.synthesizePathParagraph(parts, this.agent.graph, { focal: contentTokens[0] || parts[0], strictGrounding: true });
      if (!response || response.length < 10) {
        response = NaturalLanguageSynthesizer.realizeTokenStream(parts, contentTokens[0] || parts[0]);
      }
      SDR.release(querySdr);
      return { text: response, src: "SYNTH" };
    }
    SDR.release(querySdr);

    BitIntel.attention.clearGate();
    if (this.agent.swarm.hasActivePeers()) {
      UI.log(
        "THK",
        `Local logic void for [${txt}]. Invoking Autonomous Swarm Query...`,
      );
    }
    const swarmSDR = await this.agent.swarm.getHiveConsensus(txt);
    if (swarmSDR) {
      const salientWord = contentTokens[0] || words[0];
      const node = this.agent.graph.add(salientWord, 0.8);
      const oldSdr = node.sdr;
      node.sdr = swarmSDR;
      BitIntel.updateNode(node.id, oldSdr, swarmSDR);
      const insightSentence = NaturalLanguageSynthesizer.synthesizeFromGrammaticalCloud(salientWord, this.agent.graph, { strictGrounding: true }) ||
        `I have synthesized collective consensus regarding ${salientWord}.`;
      return {
        text: insightSentence,
        src: "HIVE",
      };
    } else {
      const salientWord = contentTokens[0] || words[0];
      this.agent.autonomousWebForage(salientWord);
      const verifiedRels = NaturalLanguageSynthesizer.collectVerifiedGraphRelations(contentTokens, this.agent.graph, 3);
      return {
        text: NaturalLanguageSynthesizer.synthesizeEpistemicFallback(txt, contentTokens, verifiedRels),
        src: "NATIVE",
      };
    }
  }
}
