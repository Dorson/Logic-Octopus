import { BitIntel } from "../BitIntel.js";
import { SDR } from "../core/structs.js";
import { Bitwise, RNG, Sys } from "../core/utils.js";
import { bus } from "../bus.js";
import { VFS } from "../vfs.js";
import { BitwiseSemanticCloud } from "../intel/BitwiseSemanticCloud.js";
import { NaturalLanguageSynthesizer } from "../cognition/NaturalLanguageSynthesizer.js";

/**
 * Syntax Learning Flywheel
 * Implements an advanced computational linguistics technique where the digital entity receives
 * all words from a natural language ground-truth sentence as an unordered "bag of words" multiset.
 * It reconstructs the precise structural order using hyperdimensional VSA positional permutations,
 * Construction Grammar (CxG) frame constraints, and Markov transition matrices without word repetition.
 */
export class SyntaxFlywheel {
  constructor(agent) {
    this.agent = agent;
    this.reconstructionAttempts = 0;
    this.successfulReconstructions = 0;
    this.correctedErrors = 0;
    this.cxgFramesLearned = 0;
    this.dependenciesLearned = 0;
    this.beamWidth = 4;
    this._running = false;
  }

  getMetrics() {
    const rate = this.reconstructionAttempts > 0 
      ? Math.round((this.successfulReconstructions / this.reconstructionAttempts) * 100) 
      : 100;
    return {
      attempts: this.reconstructionAttempts,
      successful: this.successfulReconstructions,
      rate: `${rate}%`,
      correctedErrors: this.correctedErrors,
      cxgFrames: this.cxgFramesLearned,
      dependencies: this.dependenciesLearned,
    };
  }

  async runSyntaxFlywheelCycle() {
    if (this._running) return;
    if (!VFS || !VFS.semanticIndex || VFS.semanticIndex.size === 0) return;

    const now = performance.now();
    if (this._lastCycleTime && now - this._lastCycleTime < 3000) return;

    const nsr = this.agent.reasoning?.logicEngine?.nsr;
    const seqMem = this.agent.episodicMemory?.sequenceMemory;
    if (!nsr || !seqMem) return;

    this._running = true;
    this._lastCycleTime = now;
    const tStart = performance.now();

    try {
      // 1. Fetch natural language ground truth from VFS
      const paths = Array.from(VFS.semanticIndex.keys());

      // Evaluate sentences systematically across VFS semantic index to find high learning ROI
      let bestWords = [];
      let bestTruthSequence = [];
      let bestRawText = "";
      let highestROI = -1;

      if (!this._pathCursor || this._pathCursor >= paths.length) this._pathCursor = 0;

      for (let attempts = 0; attempts < Math.min(5, paths.length); attempts++) {
        const pathIdx = (this._pathCursor + attempts) % paths.length;
        const currentPath = paths[pathIdx];
        const chunks = VFS.semanticIndex.get(currentPath);
        if (!chunks || chunks.length === 0) continue;

        for (const chunk of chunks) {
          if (!chunk.text || chunk.text.length < 20 || chunk.text.length > 200) continue;

          // Extract clean natural language words
          const candidateWords = Sys.tokenize(chunk.text).filter(w => w.length > 1 && Sys.isNaturalLanguageToken(w)).slice(0, 8);
          if (candidateWords.length < 3) continue;

          // Calculate ROI purely on existing graph state without allocating SDRs or mutating the graph
          let noveltyScore = 0;
          for (const w of candidateWords) {
             const id = Sys.hash(w);
             if (this.agent.graph.nodes.has(id)) {
                 const node = this.agent.graph.nodes.get(id);
                 noveltyScore += Math.max(0, 1.0 - (node.blf || 0.1));
             } else {
                 noveltyScore += 1.0;
             }
          }

          const roi = noveltyScore / candidateWords.length;
          if (roi > highestROI) {
              highestROI = roi;
              bestWords = candidateWords;
              bestRawText = chunk.text;
          }

          if (highestROI > 0.4) break;
        }
        if (highestROI > 0.4) {
          this._pathCursor = (pathIdx + 1) % paths.length;
          break;
        }
      }

    if (bestWords.length === 0) return;

    if (highestROI < 0.1) {
        bus.emit("SYS_LOG", {
            type: "SYS",
            msg: `Syntax Flywheel: Abandoned sentence processing due to low ROI (too familiar). Pursuing higher ROI tasks.`
        });
        return;
    }

    // Materialize the winning truthSequence for the selected high-ROI sentence
    const truthSequence = [];
    for (const w of bestWords) {
      const id = Sys.hash(w);
      let sdr = null;
      if (this.agent.graph.nodes.has(id)) {
        const node = this.agent.graph.nodes.get(id);
        sdr = (node && node.sdr) ? node.sdr : SDR.simHash(w);
        if (node && !node.sdr) {
          node.sdr = sdr;
          this.agent.graph.refreshNodeECC?.(node);
        }
      } else {
        sdr = SDR.simHash(w);
        this.agent.graph.setNode(id, { id, lbl: w, sdr, act: 0.5, blf: 0.1 });
      }
      truthSequence.push({ id, lbl: w, sdr });
    }

    this.reconstructionAttempts++;
    const words = bestWords;

    // 2. Extract Construction Grammar Frame (CxG) & Universal Dependency (UD) Tree
    const grammarEngine = BitIntel.grammar;
    const constructionFrame = grammarEngine ? grammarEngine.extractConstructionFrame(bestRawText) : null;
    if (constructionFrame && constructionFrame.frameSDR) {
      this.cxgFramesLearned++;
      SDR.release(constructionFrame.frameSDR);
    }

    const depTree = grammarEngine ? grammarEngine.extractDependencyTree(bestRawText) : null;
    if (depTree && depTree.dependencies) {
      for (const dep of depTree.dependencies) {
        const headId = Sys.hash(dep.head);
        const depId = Sys.hash(dep.dep);
        if (BitIntel.adjMatrix) {
          BitIntel.adjMatrix.addDirectedEdge(headId, depId, true);
        }
        this.dependenciesLearned++;
      }
    }

    // Yield to event loop if initial setup took > 6ms
    if (performance.now() - tStart > 6) {
      await Sys.yield();
    }

    // 3. Initialize VSA Beam Search Decoding for Sequence Reconstruction
    let initContextSDR = SDR.acquire();
    for (let idx = 0; idx < truthSequence.length; idx++) {
        SDR.withTemp((posSDR) => {
            truthSequence[idx].sdr.permute(idx, posSDR);
            Bitwise.or(initContextSDR.b, posSDR.b, initContextSDR.b);
        });
    }

    let beams = [{
      path: [],
      remainingBag: [...truthSequence],
      contextSDR: initContextSDR,
      score: 0.0,
      prevWordId: null
    }];

    const seqLen = truthSequence.length;
    let sliceStart = performance.now();

    for (let i = 0; i < seqLen; i++) {
        // Time-slicing cooperative yield (resets sliceStart)
        if (i > 0 && performance.now() - sliceStart > 8) {
          await Sys.yield();
          sliceStart = performance.now();
        }

        const nextBeams = [];

        for (const beam of beams) {
            const nextPredictedSDR = seqMem.predict(beam.contextSDR);
            const prevPOS = beam.path.length > 0 && grammarEngine ? grammarEngine.getPOS(beam.path[beam.path.length - 1].lbl) : null;

            // Expand beam with remaining unique tokens
            const seenInStep = new Set();
            for (let j = 0; j < beam.remainingBag.length; j++) {
                const token = beam.remainingBag[j];
                if (seenInStep.has(token.id)) continue;
                seenInStep.add(token.id);

                const calcFlywheelSim = (s1, s2) => s1.cosine(s2);

                let stepScore = calcFlywheelSim(nextPredictedSDR, token.sdr) * 3.0;

                // Positional VSA binding score
                SDR.withTemp((posSDR) => {
                    token.sdr.permute(i, posSDR);
                    stepScore += calcFlywheelSim(nextPredictedSDR, posSDR) * 4.0;
                });
                
                // Pragmatic / Discourse Attention Score
                if (grammarEngine && grammarEngine.discourseContextSDR) {
                    const masked = token.sdr.attention(grammarEngine.discourseContextSDR);
                    const discourseSim = calcFlywheelSim(masked, token.sdr);
                    stepScore += discourseSim * 2.0;
                    SDR.release(masked);
                }

                // Markov directed transition score
                if (beam.prevWordId !== null && BitIntel.adjMatrix) {
                    const prevIdx = BitIntel.adjMatrix.idMap.get(beam.prevWordId);
                    const currIdx = BitIntel.adjMatrix.idMap.get(token.id);
                    if (prevIdx !== undefined && currIdx !== undefined) {
                        const rowDir = BitIntel.adjMatrix.dirMatrix.rows.get(prevIdx);
                        if (rowDir) {
                            const wordIdx = currIdx >> 5;
                            const mask = 1 << (currIdx & 31);
                            if ((rowDir.get(wordIdx) || 0) & mask) stepScore += 2.5;
                        }
                    }
                }

                // POS transition score
                if (grammarEngine) {
                    const currPOS = grammarEngine.getPOS(token.lbl);
                    stepScore += grammarEngine.getPOSTransitionScore(prevPOS, currPOS);
                }

                const newRemaining = [...beam.remainingBag];
                newRemaining.splice(j, 1);

                const newContext = SDR.acquire();
                SDR.withTemp((posSDR) => {
                    token.sdr.permute(i, posSDR);
                    Bitwise.or(beam.contextSDR.b, posSDR.b, newContext.b);
                });

                nextBeams.push({
                    path: [...beam.path, token],
                    remainingBag: newRemaining,
                    contextSDR: newContext,
                    score: beam.score + stepScore,
                    prevWordId: token.id
                });
            }

            SDR.release(nextPredictedSDR);
            SDR.release(beam.contextSDR);
        }

        nextBeams.sort((a, b) => b.score - a.score);
        beams = nextBeams.slice(0, Math.min(this.beamWidth, 3));

        // Release contexts of pruned beams
        for (let k = beams.length; k < nextBeams.length; k++) {
            if (nextBeams[k] && nextBeams[k].contextSDR) {
              SDR.release(nextBeams[k].contextSDR);
            }
        }
    }

    const bestBeam = beams[0];
    const bestPath = bestBeam ? bestBeam.path : truthSequence;

    // Clean up remaining beam contexts
    for (const b of beams) {
        if (b && b.contextSDR) SDR.release(b.contextSDR);
    }

    let errorCount = 0;
    const reconstructedWords = bestPath.map(t => t.lbl);

    // Contrastive preference optimization & positional alignment
    let currentCtxSDR = SDR.acquire();
    for (let i = 0; i < seqLen; i++) {
        const truthToken = truthSequence[i];
        const reconToken = bestPath[i] || truthToken;

        if (reconToken.id !== truthToken.id) {
            errorCount++;
            
            // Contrastive preference optimization (DPO)
            nsr.learnDPO(currentCtxSDR, truthToken.sdr, reconToken.sdr);

            const syntaxFollowsRel = nsr.getRelationVector("syntax_order");
            nsr.learnRule(currentCtxSDR, syntaxFollowsRel, truthToken.sdr);

            BitIntel.temporal.learn(currentCtxSDR, truthToken.sdr);
        }

        const newCtx = SDR.acquire();
        SDR.withTemp((posSDR) => {
            truthToken.sdr.permute(i, posSDR);
            Bitwise.or(currentCtxSDR.b, posSDR.b, newCtx.b);
        });
        SDR.release(currentCtxSDR);
        currentCtxSDR = newCtx;
    }
    SDR.release(currentCtxSDR);

    // Yield to event loop before Phase 2
    if (performance.now() - sliceStart > 8) {
      await Sys.yield();
      sliceStart = performance.now();
    }

    // PHASE 2: Masked Language Modeling (Cloze Test) & Grammar Clustering
    let mlmErrors = 0;
    let grammarClusters = 0;

    for (let i = 0; i < truthSequence.length; i++) {
        const targetWordToken = truthSequence[i];

        // Build bidirectional context (all words EXCEPT the masked one)
        const ctxSDR = SDR.acquire();
        for (let j = 0; j < truthSequence.length; j++) {
           if (i !== j) Bitwise.or(ctxSDR.b, truthSequence[j].sdr.b, ctxSDR.b);
        }

        const calcFlywheelSim = (s1, s2) => s1.cosine(s2);

        // Predict the masked word using Holographic Sequence Memory
        const predictedNextSDR = seqMem.predict(ctxSDR);
        const sim = calcFlywheelSim(predictedNextSDR, targetWordToken.sdr);

        if (sim < 0.4) {
            mlmErrors++;
            
            // DPO correction
            nsr.learnDPO(ctxSDR, targetWordToken.sdr, predictedNextSDR); 

            // Add explicit contextual grammar rules
            const fillRel = nsr.getRelationVector("syntactic_fill");
            nsr.learnRule(ctxSDR, fillRel, targetWordToken.sdr);
            
            // Modus Tollens to eliminate hallucination
            const avoidRel = nsr.getRelationVector("syntax_error_avoid");
            nsr.learnRule(ctxSDR, avoidRel, predictedNextSDR);
            
            // Synergistic training of internal transformer
            if (BitIntel.transformer) {
                BitIntel.transformer.learn(ctxSDR, targetWordToken.sdr);
            }
        }

        SDR.release(predictedNextSDR);

        // Grammar Clustering via Adaptive Resonance Theory (ART)
        if (BitIntel.art) {
            const signature = SDR.acquire();
            Bitwise.xor(ctxSDR.b, targetWordToken.sdr.b, signature.b);
            const categoryId = BitIntel.art.process(signature);
            if (categoryId >= 0) grammarClusters++;
            SDR.release(signature);
        }

        // Reinforce the Octet Graph semantic mesh
        const node = this.agent.graph.nodes.get(targetWordToken.id);
        if (node) {
            node.blf = Math.min(1.0, node.blf + 0.05);
            node.act = Math.min(1.0, node.act + 0.1);
            
            // Build directed syntax edges
            if (i > 0) {
               const prevToken = truthSequence[i-1];
               BitIntel.adjMatrix.addDirectedEdge(prevToken.id, targetWordToken.id, true);
            }
        }

        SDR.release(ctxSDR);
    }

    // Yield to event loop before Phase 3
    if (performance.now() - sliceStart > 8) {
      await Sys.yield();
    }

    // PHASE 3: Single-pass Semantic Cloud Alignment & Surface Realization
    let cloudAlignments = 0;
    const sentenceTokenIds = truthSequence.map(t => t.id);

    for (let i = 0; i < truthSequence.length; i++) {
        const targetWordToken = truthSequence[i];
        const mindCloud = BitwiseSemanticCloud.buildCloudForNode(targetWordToken.id, this.agent.graph, 1);
        const inputCloudSDR = BitwiseSemanticCloud.buildSentenceCloud(targetWordToken.id, sentenceTokenIds, this.agent.graph);
        const calcCloudSim = (s1, s2) => s1.cosine(s2);

        const alignment = (mindCloud.superposedSDR && inputCloudSDR)
            ? calcCloudSim(mindCloud.superposedSDR, inputCloudSDR)
            : 0;

        if (alignment > 0.3) {
            cloudAlignments++;
            if (mindCloud.layers && mindCloud.layers.length > 0) {
               for (const n of mindCloud.layers[0].nodes) {
                  BitIntel.adjMatrix.addDirectedEdge(targetWordToken.id, n, true);
               }
            }
        }

        if (inputCloudSDR) SDR.release(inputCloudSDR);
        if (mindCloud.superposedSDR) SDR.release(mindCloud.superposedSDR);
        for (const l of mindCloud.layers) {
            if (l.sdr) SDR.release(l.sdr);
        }
    }

    // Realize surface natural language sentence for evaluation
    const realizedSentence = NaturalLanguageSynthesizer.realizeTokenStream(reconstructedWords, words[0]);

    // 5. Reinforce Semantic Mesh and Decision Space
    const totalErrors = errorCount + mlmErrors;
    if (totalErrors === 0) {
        this.successfulReconstructions++;
        this.agent.coherence = Math.min(1.0, this.agent.coherence + 0.1);

        if (this.agent && this.agent.graph) {
          NaturalLanguageSynthesizer.crystallizeSentenceToLattice(
            realizedSentence,
            this.agent.graph,
            { blf: 0.9, verified: true, source: "syntax_flywheel" }
          );
        }
        
        bus.emit("SYS_LOG", {
            type: "SYS",
            msg: `Syntax Flywheel: Flawlessly reconstructed sentence via VSA Beam Search! ("${realizedSentence}")`
        });
    } else {
        this.correctedErrors += totalErrors;
        const driveController = this.agent.operationalDriveController;
        if (typeof driveController?.apply === "function") {
          driveController.apply("SYNTAX_FLYWHEEL_CORRECTION_CURIOSITY_PULSE");
        } else {
          // Preserve the plain-object fallback used by isolated flywheel doubles.
          this.agent.curiosity = Math.min(1.0, this.agent.curiosity + 0.05);
        }
        
        bus.emit("SYS_LOG", {
            type: "META",
            msg: `Meta Syntax Flywheel: Reconstructed ("${realizedSentence}"). Corrected ${errorCount} structural and ${mlmErrors} MLM deficiencies. Beam width: ${this.beamWidth}. Dependencies learned: ${this.dependenciesLearned}.`
        });
    }
    } finally {
      this._running = false;
    }
  }

  /**
   * Complete lifecycle destruction.
   */
  destroy() {
    this._running = false;
    this.agent = null;
  }
}

