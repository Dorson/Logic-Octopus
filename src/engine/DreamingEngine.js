import { ToolForge } from "../ToolForge.js";
import { BitIntel } from "../BitIntel.js";
import { SDR } from "../structs.js";
import { Sys, Bitwise, RNG } from "../utils.js";
import { bus } from "../bus.js";
import { autobiographicalMemory } from "../memory/AutobiographicalMemory.js";
import { VFS } from "../vfs.js";
import { NaturalLanguageSynthesizer } from "../cognition/NaturalLanguageSynthesizer.js";

/**
 * Dreaming Engine (Memory Consolidation)
 * Replays episodic memories to train the Neuro-Symbolic Reasoner and Forward Model offline.
 */
export class DreamingEngine {
  constructor(agent) {
    this.agent = agent;
    this.isDreaming = false;
    // Pre-allocated buffers for simulateBitwiseTreeOfThoughts to prevent GC pressure
    this._implRootA = new Uint32Array(8);
    this._implAB = new Uint32Array(8);
    this._attendedImpl = new Uint32Array(8);
    this._implRootB = new Uint32Array(8);
    this._predictedDestBuf = new Uint32Array(8);
    this._bestImpl = new Uint32Array(8);
    this._bestImpl2 = new Uint32Array(8);
    this._finalImpl = new Uint32Array(8);
    this._weightMask = new Uint32Array(8).fill(0xFFFFFFFF);
  }

  /**
   * Starts the dreaming phase.
   */
  async startDreaming() {
    if (this.isDreaming) return;
    this.isDreaming = true;
    bus.emit("SYS_LOG", {
      type: "SYS",
      msg: "Starting memory consolidation phase (Dreaming)...",
    });

    try {
      // Deep Episodic Consolidation: Move high-value structural states from WorkingMemory into persistent store
      if (this.agent && this.agent.workingMemory) {
         autobiographicalMemory.consolidateFromWorkingMemory(this.agent.workingMemory);
      }

      await this.learnFromFailureHistory();
      await Sys.yield();
      await this.replayEpisodicMemory();
      await Sys.yield();
      await this.consolidateEpisodicMemories();
      await Sys.yield();
      await this.refineForwardModel();
      await Sys.yield();
      await this.synthesizeOntologicalAbstractions();
      await Sys.yield();
      await this.generateCreativeInterpolations();
      await Sys.yield();
      await this.simulateBitwiseDiffusionSynthesis();
      await Sys.yield();
      await this.simulateGenerativeAdversarialDreaming();
      await Sys.yield();
      await this.simulateBitwiseTreeOfThoughts();
    } catch (e) {
      console.error("Dreaming Error:", e);
    } finally {
      this.isDreaming = false;
      bus.emit("SYS_LOG", {
        type: "SYS",
        msg: "Consolidation phase complete. AI mind refined.",
      });
    }
  }

  /**
   * Consolidates episodic, structural, and lateral memory pathways.
   * @returns {Promise<Object>}
   */
  async consolidate() {
    await this.startDreaming();
    return {
      consolidated: true,
      interpolationsCount: this.interpolationsCount || 0,
      timestamp: Date.now()
    };
  }

  /**
   * Simulates future conceptual trajectories using a Bitwise Tree of Thoughts (ToT).
   * ROI: Proactively discovers high-energy abstract branches to strengthen the mental model offline.
   */

  _isValidDreamConcept(node) {
    if (!node || !node.lbl || !node.sdr) return false;
    const lbl = node.lbl.trim();
    if (lbl.length < 3) return false;
    if (/^\d+$/.test(lbl) || /^[0-9.]+[a-z%]?$/i.test(lbl)) return false;
    if (lbl.startsWith("tool:") || lbl.startsWith("file:") || lbl.startsWith("tot_") || lbl.startsWith("sys_") || lbl.startsWith("raw_")) return false;
    if (Sys.stopWords && Sys.stopWords.has(lbl.toLowerCase())) return false;
    if (!/^[a-zA-Z\s_-]+$/.test(lbl)) return false;
    return true;
  }

  /**
   * Synergistic Intelligence Application: Bitwise Semantic Interpolation in Dreaming
   * Selects distantly related concepts and generates structural bridges between them.
   * ROI: Fosters algorithmic creativity, lateral thinking, and novel hypothesis generation.
   */
  async generateCreativeInterpolations() {
    bus.emit("SYS_LOG", {
      type: "SYS",
      msg: "Generating creative bitwise interpolations between distant concepts...",
    });

    const candidateNodes = [];
    if (this.agent.graph.activeNodeSet && this.agent.graph.activeNodeSet.size > 0) {
      for (const id of this.agent.graph.activeNodeSet) {
        const n = this.agent.graph.nodes.get(id);
        if (this._isValidDreamConcept(n)) {
          candidateNodes.push(n);
          if (candidateNodes.length >= 50) break;
        }
      }
    }

    if (candidateNodes.length < 10 && this.agent.graph.nodeIds) {
      // Intelligently fallback to foundational nodes (high frequency/belief) rather than dumb strided sampling
      // We scan the full node list in O(N log K) time with stochastic importance weighting
      const ids = this.agent.graph.nodeIds;
      const seenIds = new Set(candidateNodes.map(n => n.id));
      
      const allValidNodes = [];
      for (let i = 0; i < ids.length; i++) {
         const n = this.agent.graph.nodes.get(ids[i]);
         if (this._isValidDreamConcept(n) && !seenIds.has(n.id)) {
            allValidNodes.push(n);
         }
      }
      
      const topFoundational = Sys.findTopK(
        allValidNodes,
        50,
        n => ((n.ft || 0) + (n.blf || 0.1) * 100 + (n.act || 0) * 50) * (0.7 + RNG.next() * 0.6)
      );
      
      for (const fn of topFoundational) {
        candidateNodes.push(fn);
      }
    }

    if (candidateNodes.length < 5) return;

    // Dynamically scale creative interpolation budget based on allostatic throttle & uncertainty
    const throttle = this.agent?.drives?.getThrottleFactor ? this.agent.drives.getThrottleFactor() : 0.0;
    const maxPairs = Math.max(3, Math.min(14, Math.floor(10 * (1.0 - throttle * 0.6))));

    let evaluatedPairs = 0;
    for (let i = 0; i < candidateNodes.length && evaluatedPairs < maxPairs; i++) {
        const a = candidateNodes[i];
        if (!a || !a.sdr) continue;

        // Better Computer Science Method: Hyperdimensional Cross-Domain Lateral Synthesis
        // Replaces early loop cutoff with multi-candidate lateral interpolation and LSH radius querying
        for (let j = i + 1; j < candidateNodes.length && evaluatedPairs < maxPairs; j++) {
            const b = candidateNodes[j];
            if (!b || !b.sdr || a.id === b.id) continue;

            const sim = a.sdr.hybridSimilarity(b.sdr);
            // Only interpolate if they are distinct concept spaces (orthogonal or lateral domain bridge)
            if (sim < 0.40 && sim > 0.02) {
                evaluatedPairs++;
                const interpolatedSdr = SDR.acquire();
                Bitwise.bitwiseSemanticInterpolation(a.sdr.b, b.sdr.b, interpolatedSdr.b);
                
                // Check if this new "dreamed" concept aligns with anything existing
                if (BitIntel && BitIntel.lsh) {
                    const cands = BitIntel.lsh.query(interpolatedSdr, 4);
                    for (const candId of cands) {
                        if (candId !== a.id && candId !== b.id) {
                            const candNode = this.agent.graph.nodes.get(candId);
                            if (this._isValidDreamConcept(candNode)) {
                                 const matchSim = interpolatedSdr.hybridSimilarity(candNode.sdr);
                                 if (matchSim > 0.50) {
                                     // We found a bridge! A & B somehow interpolate to C
                                     const bridgeSentence = (NaturalLanguageSynthesizer.synthesizeConceptualBlend &&
                                       NaturalLanguageSynthesizer.synthesizeConceptualBlend(a.lbl, b.lbl, { emergentFeatures: [candNode.lbl], harmony: matchSim })) ||
                                       `In conceptual dreaming, blending ${a.lbl} and ${b.lbl} analogically bridges to ${candNode.lbl}.`;

                                     bus.emit("SYS_LOG", {
                                         type: "META",
                                         msg: `Dreaming: Discovered conceptual bridge! ${bridgeSentence} (Resonance: ${matchSim.toFixed(2)})`
                                     });

                                     if (this.agent && this.agent.graph) {
                                         NaturalLanguageSynthesizer.crystallizeSentenceToLattice(
                                             bridgeSentence,
                                             this.agent.graph,
                                             { blf: 0.88, dream: true }
                                         );
                                     }

                                     // Add an analogical edge
                                     this.agent.graph.addNeighbor(a, candNode.id, candNode.lbl, "analogically_relates_to");
                                     this.agent.graph.addNeighbor(b, candNode.id, candNode.lbl, "analogically_relates_to");
                                     break;
                                 }
                            }
                        }
                    }
                }
                SDR.release(interpolatedSdr);
            }
        }
    }
  }

  async simulateBitwiseTreeOfThoughts() {
    if (!this.agent || !this.agent.graph) return;
    const nsr = this.agent.reasoning?.logicEngine?.nsr;
    if (!nsr) return;

    bus.emit("SYS_LOG", {
      type: "SYS",
      msg: "Simulating structural futures using Bitwise Tree of Thoughts (ToT)...",
    });

    const nodeIds = this.agent.graph.nodeIds || [];
    if (nodeIds.length === 0) return;

    // Semantic Importance-Weighted Topology Sampling
    // Replaces dumb strided sampling to intelligently discover graph hubs
    const allValidNodes = [];
    for (let i = 0; i < nodeIds.length; i++) {
        const n = this.agent.graph.nodes.get(nodeIds[i]);
        if (n && n.oIds && n.oIds.length > 1 && !n.lbl.startsWith("tool:") && !n.lbl.startsWith("file:") && !n.lbl.startsWith("dir:")) {
            allValidNodes.push(n);
        }
    }

    // Prioritize graph hubs (high out-degree) for Tree of Thoughts expansion, with stochastic exploration
    const hubCandidates = Sys.findTopK(
      allValidNodes,
      10,
      n => (n.oIds.length * 2.0 + (n.blf || 0.1) * 10) * (0.8 + RNG.next() * 0.4)
    );

    if (hubCandidates.length === 0) return;

    // Dynamically scale Tree of Thoughts simulation budget by allostatic throttle
    const throttle = this.agent?.drives?.getThrottleFactor ? this.agent.drives.getThrottleFactor() : 0.0;
    const baseSample = Math.max(2, Math.min(8, Math.floor(6 * (1.0 - throttle * 0.5))));
    const sampleSize = Math.min(baseSample, hubCandidates.length);
    const weightMask = this._weightMask;

    for (let i = 0; i < sampleSize; i++) {
      const rootNode = hubCandidates[i];
      if (!rootNode || !rootNode.oIds || rootNode.oIds.length === 0) continue;
      if (rootNode.lbl === "Available Tools") continue;

      let bestEnergy = -Infinity;
      let bestRuleA = null;
      let bestRuleB = null;

      // Extract logical paths from the root scaled by allostatic budget
      const maxBranches = Math.max(2, Math.min(5, Math.floor(4 * (1.0 - throttle * 0.4))));
      const numBranches = Math.min(maxBranches, rootNode.oIds.length);
      for (let j = 0; j < numBranches; j++) {
        const branchAId = rootNode.oIds[j];
        const nodeA = this.agent.graph.nodes.get(branchAId);
        if (!nodeA || !nodeA.oIds || nodeA.oIds.length === 0) continue;

        const branchBId = nodeA.oIds[0];
        const nodeB = this.agent.graph.nodes.get(branchBId);
        if (!nodeB) continue;

        // Path: Root -> nodeA -> nodeB. Compute Hypothetical Syllogism
        const implRootA = this._implRootA;
        Bitwise.implication(rootNode.sdr.b, nodeA.sdr.b, implRootA);

        const implAB = this._implAB;
        Bitwise.implication(nodeA.sdr.b, nodeB.sdr.b, implAB);

        // Route through Hyper-Dimensional Attention core to extract salient features
        const attendedImpl = this._attendedImpl;
        Bitwise.bitwiseHDA(implRootA, implAB, nodeB.sdr.b, attendedImpl, 0.6);

        const implRootB = this._implRootB;
        Bitwise.bitwiseHypotheticalSyllogism(implRootA, attendedImpl, implRootB);

        // Evaluate Energy of the deduced implication
        const energy = Bitwise.bitwiseHopfieldEnergy(implRootB, weightMask);

        if (energy > bestEnergy) {
          bestEnergy = energy;
          bestRuleA = nodeA;
          bestRuleB = nodeB;
        }
      }

      // Reinforce the most coherent trajectory branch via DPO and NSR learning
      if (bestRuleA && bestRuleB && bestEnergy > -100) {
        const cleanRoot = Sys.cleanConceptLabel(rootNode.lbl);
        const cleanDest = Sys.cleanConceptLabel(bestRuleB.lbl);
        if (!cleanRoot || !cleanDest || cleanRoot === cleanDest) continue;
        const isSyntheticOrMetaConceptLabel = (lbl) =>
          !lbl ||
          /^(?:sentence:|tot_implied_|nexus\(|file:|directory:|tool:|affordance:|octet_forest:|meta_domain_)/i.test(String(lbl).trim()) ||
          /^\d+(?:\.\d+)?$/.test(String(lbl).trim());
        if (isSyntheticOrMetaConceptLabel(rootNode.lbl) || isSyntheticOrMetaConceptLabel(bestRuleB.lbl)) continue;

        const maxTotImplied = 12;
        if ((this._totImpliedCount || 0) >= maxTotImplied) continue;

        const abstractLbl = `tot_implied_${cleanRoot}_to_${cleanDest}`;
        const abstractId = Sys.hash(abstractLbl);
        
        if (!this.agent.graph.nodes.has(abstractId)) {
          // Synthesize the predicted destination concept
          const predictedDestBuf = this._predictedDestBuf;
          const bestImpl = this._bestImpl;
          Bitwise.implication(rootNode.sdr.b, bestRuleA.sdr.b, bestImpl);
          const bestImpl2 = this._bestImpl2;
          Bitwise.implication(bestRuleA.sdr.b, bestRuleB.sdr.b, bestImpl2);
          const finalImpl = this._finalImpl;
          Bitwise.bitwiseHypotheticalSyllogism(bestImpl, bestImpl2, finalImpl);
          
          Bitwise.modusPonens(rootNode.sdr.b, finalImpl, predictedDestBuf);
          
          const predictedDestSDR = SDR.acquire();
          predictedDestSDR.b.set(predictedDestBuf);

          const newNode = {
            id: abstractId,
            lbl: abstractLbl,
            sdr: predictedDestSDR,
            act: 0.7,
            blf: 0.45,
            ft: 115,
            flags: 8192,
            oIds: [],
            oNames: [],
            oRels: [],
          };
          this._totImpliedCount = (this._totImpliedCount || 0) + 1;
          this.agent.graph.setNode(abstractId, newNode);
          this.agent.graph.addNeighbor(rootNode, abstractId, abstractLbl, "tot_predicted");
          this.agent.graph.addNeighbor(newNode, rootNode.id, rootNode.lbl, "tot_origin");
          if (BitIntel?.lsh) {
            BitIntel.lsh.insert(abstractId, predictedDestSDR);
          }

          const relSdr = nsr.getRelationVector("tot_predicted");
          nsr.learnRule(rootNode.sdr, relSdr, predictedDestSDR);

          bus.emit("SYS_LOG", {
            type: "META",
            msg: `ToT Path Discovered: Reinforced structural chain from [${rootNode.lbl}] to predicted destination [${abstractLbl}] (Energy: ${bestEnergy})`,
          });
        }
      }
    }
  }

  /**
   * Learns from failures by synthesizing Truth and updating NSR rules dynamically.
   */
  async learnFromFailureHistory() {
    const errorHistory =
      ToolForge.errorHistory || [];
    const successHistory =
      ToolForge.successHistory || [];

    if (!errorHistory || errorHistory.length < 2) return;

    if (
      !this.agent ||
      !this.agent.reasoning ||
      !this.agent.reasoning.logicEngine
    )
      return;
    const nsr = this.agent.reasoning.logicEngine.nsr;

    bus.emit("SYS_LOG", {
      type: "SYS",
      msg: `Refining intelligence by Bitwise Truth Synthesis over ${errorHistory.length} failures...`,
    });

    // Group errors by concept/action
    const errorMap = new Map();
    for (const e of errorHistory) {
      if (!e.name || !e.sdr) continue;
      if (!errorMap.has(e.name)) errorMap.set(e.name, []);
      errorMap.get(e.name).push(e);
    }

    for (const [conceptName, failures] of errorMap.entries()) {
      if (failures.length < 2) continue; // Need a pattern
      const successes = successHistory.filter(
        (s) => s.name === conceptName && s.sdr,
      );

      // Perform deep diagnosis
      const diagnosis = this.agent.reasoning.logicEngine.diagnoseFailure(
        conceptName,
        failures,
        successes,
      );
      if (!diagnosis) continue;

      if (parseFloat(diagnosis.failureCohesiveness) > 0.5) {
        // Learn explicit avoidance rule for spurious patterns
        if (
          diagnosis.rawSpuriousSDR &&
          diagnosis.rawSpuriousSDR.popcount() > 5
        ) {
          const avoidRel = nsr.getRelationVector("should_avoid");
          // Synthesize pseudo-concept for the action/concept
          const conceptId = Sys.hash(conceptName);
          let conceptSDR = this.agent.graph.nodes.has(conceptId)
            ? this.agent.graph.nodes.get(conceptId).sdr
            : null;

          if (conceptSDR) {
            nsr.learnRule(conceptSDR, avoidRel, diagnosis.rawSpuriousSDR);
            bus.emit("SYS_LOG", {
              type: "META",
              msg: `Learned to structurally avoid spurious context for [${conceptName}] in future execution.`,
            });
          }
        }

        // Learn explicit requirement rule for missing patterns (constructive proof)
        if (diagnosis.rawMissingSDR && diagnosis.rawMissingSDR.popcount() > 5) {
          const requiresRel = nsr.getRelationVector("requires_context");
          const conceptId = Sys.hash(conceptName);
          let conceptSDR = this.agent.graph.nodes.has(conceptId)
            ? this.agent.graph.nodes.get(conceptId).sdr
            : null;

          if (conceptSDR) {
            nsr.learnRule(conceptSDR, requiresRel, diagnosis.rawMissingSDR);
            bus.emit("SYS_LOG", {
              type: "META",
              msg: `Verified required structural context synthesized for [${conceptName}].`,
            });
          }
        }

        // Learn semantic inversion (Method of Difference) to explicitly fix inverted facts
        if (diagnosis.rawSpuriousSDR && diagnosis.rawMissingSDR) {
          let differenceMask = SDR.acquire();
          Bitwise.bitwiseMethodOfDifference(
            diagnosis.rawSpuriousSDR.b,
            diagnosis.rawMissingSDR.b,
            differenceMask.b,
          );
          if (differenceMask.popcount() > 5) {
            const inversionRel = nsr.getRelationVector(
              "requires_semantic_inversion",
            );
            const conceptId = Sys.hash(conceptName);
            let conceptSDR = this.agent.graph.nodes.has(conceptId)
              ? this.agent.graph.nodes.get(conceptId).sdr
              : null;

            if (conceptSDR) {
              // Create an SDR representing the inversion mask
              const inversionSDR = SDR.from(differenceMask);
              nsr.learnRule(conceptSDR, inversionRel, inversionSDR);
              bus.emit("SYS_LOG", {
                type: "META",
                msg: `Learned semantic inversion rule to correct inverted facts for [${conceptName}].`,
              });

              // Synergistic Intelligence Application: Bitwise Direct Preference Optimization (DPO)
              // Adjust the internal Neural Ensemble directly to prefer the successful traits over the failing traits.
              nsr.ensemble.learnDPO(
                conceptSDR,
                diagnosis.rawMissingSDR,
                diagnosis.rawSpuriousSDR,
              );
              // Further optimize the mental representation itself using Bitwise DPO
              Bitwise.bitwiseDPOApprox(
                conceptSDR.b,
                diagnosis.rawMissingSDR.b,
                diagnosis.rawSpuriousSDR.b,
                conceptSDR.b
              );
              bus.emit("SYS_LOG", {
                type: "META",
                msg: `Applied Bitwise DPO to steer Ensemble routing and intrinsic concept for [${conceptName}] towards success structural factors.`,
              });

              SDR.release(inversionSDR);
            }
          }
          SDR.release(differenceMask);
        }

        // Deduce causal errors via Modus Tollens and explicitly learn to prevent them
        if (
          diagnosis.rawSpuriousSDR &&
          diagnosis.rawSpuriousSDR.popcount() > 5
        ) {
          const causeRel = nsr.getRelationVector("causes");
          const antecedentToEliminate = SDR.acquire();
          // ~B ^ R = ~A
          Bitwise.modusTollens(
            diagnosis.rawSpuriousSDR.b,
            causeRel.b,
            antecedentToEliminate.b,
          );

          if (antecedentToEliminate.popcount() > 5) {
            const eliminateRel = nsr.getRelationVector(
              "must_eliminate_antecedent",
            );
            const conceptId = Sys.hash(conceptName);
            let conceptSDR = this.agent.graph.nodes.has(conceptId)
              ? this.agent.graph.nodes.get(conceptId).sdr
              : null;

            if (conceptSDR) {
              const eliminateSDR = SDR.from(antecedentToEliminate);
              nsr.learnRule(conceptSDR, eliminateRel, eliminateSDR);
              bus.emit("SYS_LOG", {
                type: "META",
                msg: `Verified Modus Tollens elimination rule for flawed antecedent in [${conceptName}].`,
              });
              SDR.release(eliminateSDR);
            }
          }
          SDR.release(antecedentToEliminate);
        }
      }

      if (diagnosis.rawSpuriousSDR) SDR.release(diagnosis.rawSpuriousSDR);
      if (diagnosis.rawMissingSDR) SDR.release(diagnosis.rawMissingSDR);
    }
  }

  /**
   * Identifies structural isomorphisms in the NSR's rule base and synthesizes higher-level abstract concepts.
   */
  async synthesizeOntologicalAbstractions() {
    const nsr = this.agent.reasoning?.logicEngine?.nsr;
    const graph = this.agent.graph;
    if (!nsr || !graph || graph.nodes.size < 10) return;

    bus.emit("SYS_LOG", {
      type: "SYS",
      msg: "Searching for structural isomorphisms to synthesize ontological abstractions...",
    });

    const relations = Array.from(nsr.relationVectors.keys());
    if (relations.length === 0) return;

    const sample = [];
    const ids = graph.nodeIds || [];
    
    // Better Computer Science Method: O(N log K) Stochastic Hub Topology Sampling
    // Replaces dumb strided sampling with robust active array extraction
    const allValidNodes = [];
    for (let i = 0; i < ids.length; i++) {
        const n = graph.nodes.get(ids[i]);
        if (n && n.sdr && !n.lbl.startsWith("tool:") && !n.lbl.startsWith("file:")) {
            allValidNodes.push(n);
        }
    }
    
    // 1. Isolate the most structurally significant nodes (hubs)
    const hubCandidates = Sys.findTopK(
      allValidNodes,
      100,
      n => ((n.oIds ? n.oIds.length : 0) * 2.0 + (n.act || 0) * 10 + (n.blf || 0) * 5) * (0.8 + RNG.next() * 0.4)
    );

    if (hubCandidates.length < 2) return;

    const sampleSize = Math.min(20, hubCandidates.length);
    let pairCount = 0;

    // Iteratively test the highest-weight structural hubs against each other
    for (let i = 0; i < sampleSize; i++) {
      for (let j = i + 1; j < sampleSize; j++) {
        pairCount++;
        if (pairCount % 4 === 0) {
          await Sys.yield();
        }

        if (RNG.next() > 0.3) continue; // Throttle $O(N^2)$ to keep compute bounded
        
        const nodeA = hubCandidates[i];
        const nodeB = hubCandidates[j];

      if (!nodeA || !nodeB || !nodeA.sdr || !nodeB.sdr || nodeA.id === nodeB.id) continue;

      // If they are already very similar lexically/semantically, they are synonyms, not an abstraction opportunity
      const initialSim = nodeA.sdr.hybridSimilarity(nodeB.sdr);
      if (initialSim > 0.6) continue;

      let isomorphicScore = 0;
      let sharedPredictions = [];

      try {
        for (const rel of relations) {
          const relSdr = nsr.getRelationVector(rel);
          if (!relSdr) continue;

          const queryA = nsr.bind(nodeA.sdr, relSdr);
          const predA = nsr.settle(queryA);
          const queryB = nsr.bind(nodeB.sdr, relSdr);
          const predB = nsr.settle(queryB);

          const actA = predA.popcount();
          const actB = predB.popcount();

          if (actA > 5 && actB > 5) {
            const sim = predA.hybridSimilarity(predB);
            if (sim > 0.7) {
              isomorphicScore++;
              sharedPredictions.push({ rel, sdr: predA.clone() });
            }
          }
          
          SDR.release(queryA);
          SDR.release(predA);
          SDR.release(queryB);
          SDR.release(predB);
        }

        // If they share multiple structural relationships, synthesize an abstraction
        if (isomorphicScore >= 2) {
          let cleanA = Sys.cleanConceptLabel(nodeA.lbl);
          let cleanB = Sys.cleanConceptLabel(nodeB.lbl);

          if (!cleanA) cleanA = "concept_a";
          if (!cleanB) cleanB = "concept_b";
          if (cleanA === cleanB) continue; // Prevent self-referential abstraction

          const abstractLbl = `abstract_${cleanA}_${cleanB}`;

          // O(1) existence check by hashed concept key
          const abstractId = Sys.hash(abstractLbl);
          if (graph.nodes.has(abstractId)) continue;

          const dreamSentence = `Dreaming Memory Consolidation: Synthesized ontological archetype "${abstractLbl}" generalizing concepts (${nodeA.lbl}, ${nodeB.lbl}) across ${isomorphicScore} shared relational isomorphisms.`;

          bus.emit("SYS_LOG", {
            type: "SYS",
            msg: `Synthesized ontological abstraction: [${abstractLbl}] from (${nodeA.lbl}, ${nodeB.lbl})`,
          });

          // ROI: Morphological HDC Abstraction Synthesis.
          // We construct the "Archetype" of A and B by binding them together and eroding outliers.
          // This ensures the abstract concept inherits the intrinsic, shared structural features.
          const unionSdr = SDR.acquire();
          Bitwise.or(nodeA.sdr.b, nodeB.sdr.b, unionSdr.b);
          
          // Counterfactual Latent Diffusion: Introduce structural noise then erode
          const noiseSdr = SDR.acquire();
          Bitwise.bitwiseRandomize(noiseSdr.b, 0.1); 
          Bitwise.xor(unionSdr.b, noiseSdr.b, unionSdr.b);
          
          // Structural Denoising: keep core topological features
          const abstractSdr = unionSdr.erode(1).adaptiveSparsify();
          
          SDR.release(noiseSdr);
          SDR.release(unionSdr);

          // Add to graph
          const newNode = {
            id: abstractId,
            lbl: abstractLbl,
            sdr: abstractSdr,
            act: 1.0,
            oIds: [],
            oNames: [],
            oRels: [],
            dreamSentence,
          };
          graph.setNode(abstractId, newNode);
          graph.addNeighbor(nodeA, abstractId, abstractLbl, "is_a");
          graph.addNeighbor(nodeB, abstractId, abstractLbl, "is_a");
          graph.addNeighbor(newNode, nodeA.id, nodeA.lbl, "generalizes");
          graph.addNeighbor(newNode, nodeB.id, nodeB.lbl, "generalizes");
          if (BitIntel?.lsh) {
            BitIntel.lsh.insert(abstractId, abstractSdr);
          }

          NaturalLanguageSynthesizer.crystallizeSentenceToLattice(
            dreamSentence,
            graph,
            { blf: 0.94, ontologicalAbstraction: true }
          );

          // Learn the hierarchical rules: A is_a Abstract, B is_a Abstract
          const isARelation = nsr.getRelationVector("is_a");
          nsr.learnRule(nodeA.sdr, isARelation, abstractSdr);
          nsr.learnRule(nodeB.sdr, isARelation, abstractSdr);

          // Transfer the shared knowledge to the abstract concept
          for (const shared of sharedPredictions) {
            const relSdr = nsr.getRelationVector(shared.rel);
            nsr.learnRule(abstractSdr, relSdr, shared.sdr);
          }

          // We only do a few per dream to avoid exploding the graph
          break;
        }
      } finally {
        for (let sp of sharedPredictions) {
          if (sp && sp.sdr) SDR.release(sp.sdr);
        }
      }
      }
    }
  }

  /**
   * Replays bitwise episodic memories to train the Neuro-Symbolic Reasoner.
   */
  async replayEpisodicMemory() {
    if (!this.agent.episodicMemory || !this.agent.episodicMemory.sequenceMemory)
      return;

    bus.emit("SYS_LOG", {
      type: "SYS",
      msg: "Replaying bitwise episodic memory sequences...",
    });

    // We can sample random states from the forward model as starting points for replay
    const fm = this.agent.reasoning?.forwardModel;
    if (!fm || !fm.stateSDRs || fm.stateSDRs.size === 0) return;
    const nsr = this.agent.reasoning?.logicEngine?.nsr;
    if (!nsr || typeof nsr.getRelationVector !== "function" || typeof nsr.learnRule !== "function") return;
    if (!this.agent.episodicMemory?.sequenceMemory) return;

    // Pick states prioritized by active working memory or novelty
    const candidateSDRs = [];
    if (this.agent.workingMemory?.contextSDR) {
      candidateSDRs.push(this.agent.workingMemory.contextSDR);
    }
    const stateVals = Array.from(fm.stateSDRs.values());
    for (let i = 0; i < Math.min(8, stateVals.length); i++) {
      candidateSDRs.push(stateVals[i]);
    }

    for (let i = 0; i < candidateSDRs.length; i++) {
      let currentSDR = candidateSDRs[i];

      // Replay a sequence of up to 5 steps
      for (let step = 0; step < 5; step++) {
        const predictedEventSDR =
          this.agent.episodicMemory.sequenceMemory.predict(currentSDR);

        // If the prediction is too sparse/empty, stop the sequence
        if (predictedEventSDR.popcount() < 5) {
          SDR.release(predictedEventSDR);
          break;
        }

        // Learn a temporal rule: current state leads to predicted event
        const leadsToRelation = nsr.getRelationVector("leads_to");
        if (leadsToRelation) {
          nsr.learnRule(
            currentSDR,
            leadsToRelation,
            predictedEventSDR,
          );
        }

        if (step > 0 && currentSDR && currentSDR !== candidateSDRs[i]) {
          SDR.release(currentSDR);
        }
        currentSDR = predictedEventSDR;
      }
      if (currentSDR && currentSDR !== candidateSDRs[i]) {
        SDR.release(currentSDR);
      }
    }
  }

  /**
   * Replays successful plans from HTNEngine to extract semantic rules.
   */
  async consolidateEpisodicMemories() {
    const htn = this.agent.reasoning.htnEngine;
    if (!htn || !htn.planRegistry) return;

    bus.emit("SYS_LOG", {
      type: "SYS",
      msg: `Consolidating ${htn.planRegistry.size} plans from episodic memory using HRR compression...`,
    });

    let planIdx = 0;
    for (const [hash, entry] of htn.planRegistry.entries()) {
      planIdx++;
      if (planIdx % 8 === 0) {
        await Sys.yield();
      }

      const { tasks, sdr: planSDR, goalSDR } = entry;

      if (!goalSDR || !tasks || tasks.length === 0) continue;

      const fm = this.agent.reasoning?.forwardModel;
      const nsr = this.agent.reasoning?.logicEngine?.nsr;
      if (!fm || !nsr || typeof nsr.getRelationVector !== "function" || typeof nsr.learnRule !== "function") continue;

      const taskSDRs = tasks.map((task) =>
        fm.encodeAction(task),
      );

      // 1. Holographic Memory Compression (HRR-like)
      // Compress the entire sequence of tasks into a single dense SDR using circular shifts and binding
      const compressedPlanSDR = SDR.sentence(taskSDRs);

      // Synergistic Intelligence Application: Hierarchical RL Options Framework Integration
      // Export this successfully generated sequence of actions directly into BitwiseRL as a temporal Option (Macro-Action).
      if (this.agent.optimizer && this.agent.optimizer.bitwiseRL) {
        this.agent.optimizer.bitwiseRL.registerHTNOption(goalSDR, tasks, 1.0);
      }

      // 2. Learn the macro-rule: The compressed plan achieves the goal
      const achievesRelation = nsr.getRelationVector("achieves");
      if (achievesRelation) {
        nsr.learnRule(
          compressedPlanSDR,
          achievesRelation,
          goalSDR,
        );
      }

      // 3. Learn the inverse: The goal requires this compressed plan
      const requiresRelation = nsr.getRelationVector("requires");
      if (requiresRelation) {
        nsr.learnRule(
          goalSDR,
          requiresRelation,
          compressedPlanSDR,
        );
      }

      // 4. Retain the individual task relationships
      const partOfRelation = nsr.getRelationVector("part_of");
      for (const taskSDR of taskSDRs) {
        if (partOfRelation) {
          nsr.learnRule(
            taskSDR,
            partOfRelation,
            goalSDR,
          );
        }
        SDR.release(taskSDR);
      }
      SDR.release(compressedPlanSDR);
    }
  }

  /**
   * Replays transitions in the Forward Model to strengthen logical associations.
   */
  async refineForwardModel() {
    const fm = this.agent.reasoning?.forwardModel;
    if (!fm || !fm.transitions || fm.transitions.size === 0) return;
    const nsr = this.agent.reasoning?.logicEngine?.nsr;
    if (!nsr || typeof nsr.bind !== "function" || typeof nsr.learnRule !== "function" || typeof nsr.getRelationVector !== "function") return;

    bus.emit("SYS_LOG", {
      type: "SYS",
      msg: `Refining Forward Model transitions (${fm.transitions.size} states)...`,
    });

    const relationSDR = nsr.getRelationVector("causes");
    if (!relationSDR) return;

    let transitionIdx = 0;
    for (const [stateHash, actionMap] of fm.transitions.entries()) {
      const stateSDR = fm.stateSDRs.get(stateHash);
      if (!stateSDR) continue;

      for (const [actionHash, nextStateSDR] of actionMap.entries()) {
        transitionIdx++;
        if (transitionIdx % 8 === 0) {
          await Sys.yield();
        }

        const actionSDR = fm.actionSDRs.get(actionHash);
        if (!actionSDR) continue;

        // Solidify the transition as a logical rule in the NSR
        // (State * Action) -> NextState
        const boundState = nsr.bind(
          stateSDR,
          actionSDR,
        );

        nsr.learnRule(
          boundState,
          relationSDR,
          nextStateSDR,
        );
        SDR.release(boundState);

        // Synergistic Intelligence Application: Counterfactual Simulation via Bitwise Spatial Dropout
        // Generates a structural perturbation of the current state to test the generalizability of the causal rule.
        // It helps the NSR learn that minor missing context doesn't necessarily break the causation.
        const counterfactualState = SDR.acquire();
        Bitwise.bitwiseDropout(stateSDR.b, counterfactualState.b);

        const cfBoundState = nsr.bind(
          counterfactualState,
          actionSDR,
        );

        nsr.learnRule(
          cfBoundState,
          relationSDR,
          nextStateSDR,
        );

        SDR.release(cfBoundState);
        SDR.release(counterfactualState);

        // Synergistic Intelligence Application: Bitwise CutMix Chimeric Memory Generation
        // We synthesize a novel conceptual scenario by hybridizing this state with the agent's core context.
        // This structural crossover forces the Neuro-Symbolic Reasoner to learn robust relational abstractions
        // that generalize across different operational scopes, avoiding episodic overfitting.
        const chimericState = SDR.acquire();
        if (this.agent.ctxSDR && this.agent.ctxSDR.b) {
          Bitwise.bitwiseCutMix(stateSDR.b, this.agent.ctxSDR.b, chimericState.b);
        } else {
          for (let k = 0; k < chimericState.b.length; k++) chimericState.b[k] = stateSDR.b[k];
        }
        chimericState.sparsify(30);

        const chimBoundState = nsr.bind(
          chimericState,
          actionSDR,
        );

        nsr.learnRule(
          chimBoundState,
          relationSDR,
          nextStateSDR,
        );

        SDR.release(chimBoundState);
        SDR.release(chimericState);

        // Synergistic Intelligence Application: Bitwise Concept Blending
        // Synthesizes an entirely novel emergent causal context by blending the current state and next state.
        // ROI: Enhances zero-shot generalization by discovering topological invariants of cause-effect pairs.
        const blendedCausalState = SDR.acquire();
        Bitwise.bitwiseConceptBlending(stateSDR.b, nextStateSDR.b, blendedCausalState.b);
        blendedCausalState.sparsify(30);

        const blendBoundState = nsr.bind(
           blendedCausalState,
           actionSDR,
        );
        nsr.learnRule(
           blendBoundState,
           relationSDR,
           nextStateSDR,
        );
        SDR.release(blendBoundState);
        SDR.release(blendedCausalState);
      }
    }
  }

  /**
   * Synergistic Intelligence Application: Bitwise Diffusion Synthesis
   * Generates profoundly novel but contextually aligned concepts by "denoising" 
   * a purely random SDR against the agent's current abstract context.
   * ROI: This acts as the ultimate "Shower Thought" generator, achieving 
   * leaps of insight that purely logical deduction cannot reach.
   */
  async simulateBitwiseDiffusionSynthesis() {
    bus.emit("SYS_LOG", {
      type: "SYS",
      msg: "Initiating Bitwise Diffusion Concept Synthesis (Deep Dreaming)...",
    });
    
    if (!this.agent.ctxSDR) return;
    
    // 1. Generate pure noise
    const noiseSdr = SDR.acquire();
    for(let i = 0; i < noiseSdr.b.length; i++) {
        noiseSdr.b[i] = RNG.next() * 0xffffffff;
    }
    
    // 2. Flow Matching (Optimal Transport) over T steps
    const T = 5; // Flow matching is faster and more stable, requires fewer steps
    const generatedSdr = SDR.acquire();
    for (let i = 0; i < noiseSdr.b.length; i++) generatedSdr.b[i] = noiseSdr.b[i];
    
    for (let step = 1; step <= T; step++) {
        // Evaluate continuous time t
        const t = step / T; 
        Bitwise.bitwiseFlowMatching(generatedSdr.b, this.agent.ctxSDR.b, t, generatedSdr.b);
    }
    
    // 3. Ensure sparsity constraints (kWTA)
    Bitwise.bitwiseKWTA(generatedSdr.b, 64, generatedSdr.b);
    
    // 4. Decode the synthesized dream
    if (BitIntel && BitIntel.lsh) {
        const isSyntheticOrMetaConceptLabel = (lbl) =>
          !lbl ||
          /^(?:sentence:|tot_implied_|nexus\(|file:|directory:|tool:|affordance:|octet_forest:|meta_domain_)/i.test(String(lbl).trim()) ||
          /^\d+(?:\.\d+)?$/.test(String(lbl).trim());
        const cands = BitIntel.lsh.query(generatedSdr, 6);
        const cleanPairs = [];
        for (const id of cands) {
          const lbl = this.agent.graph.nodes.get(id)?.lbl;
          if (!isSyntheticOrMetaConceptLabel(lbl)) {
            cleanPairs.push({ id, lbl });
            if (cleanPairs.length >= 2) break;
          }
        }
        
        if (cleanPairs.length >= 2) {
            const labels = cleanPairs.map(p => p.lbl);
            bus.emit("SYS_LOG", {
                type: "META",
                msg: `Dream Diffusion Synthesis: Hallucinated a novel connection between [${labels.join("] and [")}]`
            });
            // Create a conceptual nexus in the graph
            const nexusName = `Nexus(${labels[0]}, ${labels[1]})`;
            const nexusNode = this.agent.graph.add(nexusName, 0.45);
            if (nexusNode) {
                 nexusNode.flags = (nexusNode.flags || 0) | 4096;
                 for(let i=0; i<generatedSdr.b.length; i++) nexusNode.sdr.b[i] = generatedSdr.b[i];
                 this.agent.graph.refreshNodeECC?.(nexusNode);
                 this.agent.graph.addNeighbor(nexusNode, cleanPairs[0].id, cleanPairs[0].lbl, "diffused_from");
                 this.agent.graph.addNeighbor(nexusNode, cleanPairs[1].id, cleanPairs[1].lbl, "diffused_from");

                 // Contextual Epistemic Validation: Differentiate dream context vs global reality
                 if (this.agent.reasoning?.logicEngine) {
                   this.agent.reasoning.logicEngine.validateTruthAndContext(nexusNode, "dream_rem_diffusion");
                 }
            }
        }
    }
    SDR.release(noiseSdr);
    SDR.release(generatedSdr);
  }


  /**
   * Generative Adversarial Dreaming (GAD)
   * A discriminative loop evaluating generated "what-if" scenarios from the ForwardModel.
   * If the NSR (Discriminator) finds the transition logically incoherent, ActiveInference learns a boundary penalty.
   */
  async simulateGenerativeAdversarialDreaming() {
    bus.emit("SYS_LOG", { type: "SYS", msg: "Initiating Generative Adversarial Dreaming (REM)..." });
    const fm = this.agent.reasoning?.forwardModel;
    if (!fm || !fm.transitions || fm.transitions.size === 0) return;

    // Pick base state prioritizing active working memory or top transition confidence boundaries
    const states = Array.from(fm.stateSDRs.values());
    if (states.length === 0) return;
    const baseState = this.agent.workingMemory?.contextSDR || states[0];

    // Pick action strategically
    const actions = Array.from(fm.actionSDRs.values());
    if (actions.length === 0) return;
    const actionSdr = actions[0];

    const nsr = this.agent.reasoning?.logicEngine?.nsr;
    if (!nsr || typeof nsr.bind !== "function" || typeof nsr.settle !== "function") return;

    // Generate adversarial state (CutMix with rotational perturbation)
    const adversarialState = SDR.acquire();
    const noise = SDR.acquire();
    Bitwise.permute(baseState.b, noise.b, 7);
    Bitwise.bitwiseCutMix(baseState.b, noise.b, adversarialState.b);
    adversarialState.sparsify(30);

    // Forward model predicts the next state based on the adversarial input
    const predictedNextState = fm.predictNextState(adversarialState, actionSdr);
    
    // Discriminator: evaluate coherence of the prediction using Neuro-Symbolic Reasoner
    const relationSDR = typeof nsr.getRelationVector === "function" ? nsr.getRelationVector("causes") : null;
    const bound = nsr.bind(adversarialState, actionSdr);
    const nsrPrediction = nsr.settle(bound);
    
    // Calculate hybrid similarity between FM prediction and NSR logical deduction
    const sim = (predictedNextState && nsrPrediction) ? predictedNextState.hybridSimilarity(nsrPrediction) : 0;
    
    if (sim < 0.2) {
      // Discriminator wins, Forward Model prediction is fragile/incoherent for this edge case.
      // We calibrate the NSR to recognize this failure mode, preventing future ActiveInference hallucinations.
      if (typeof nsr.calibrate === "function" && relationSDR) {
        nsr.calibrate(bound, relationSDR, predictedNextState);
      }
      bus.emit("SYS_LOG", { type: "META", msg: `GAD: Refined fragile causal boundary (Coherence: ${sim.toFixed(2)})`});
    } else {
      // Generator wins, the transition is structurally plausible even under noise.
      // Solidify the abstract transition rule.
      if (typeof nsr.learnRule === "function" && relationSDR) {
        nsr.learnRule(bound, relationSDR, predictedNextState);
      }
      if (typeof fm.recordTransition === "function") {
        fm.recordTransition(adversarialState, actionSdr, predictedNextState);
      } else if (typeof fm.trainTransition === "function") {
        fm.trainTransition(adversarialState, actionSdr, predictedNextState);
      }
    }
    
    SDR.release(adversarialState);
    SDR.release(noise);
    if (predictedNextState) SDR.release(predictedNextState);
    if (bound) SDR.release(bound);
    if (nsrPrediction) SDR.release(nsrPrediction);
  }

  /**
   * Synergistic Intelligence Application: Bitwise Syntax Reconstruction (Self-Supervised NLP Learning)
   * Takes sentences from VFS, breaks them into a bag of unordered semantic concepts,
   * attempts to reconstruct the structural order using Holographic Sequence Memory,
   * and computes a Bitwise prediction error (DPO) against the ground-truth sequence.
   * This aligns the semantic mesh (Octet Forest) with human natural language syntax.
   */
  async simulateSyntaxReconstruction() {
    if (!VFS || !VFS.semanticIndex || VFS.semanticIndex.size === 0) return;

    if (this.agent.syntaxFlywheel && typeof this.agent.syntaxFlywheel.runSyntaxFlywheelCycle === "function") {
      await this.agent.syntaxFlywheel.runSyntaxFlywheelCycle();
      return;
    }

    bus.emit("SYS_LOG", {
      type: "SYS",
      msg: "Simulating Syntax Reconstruction (Self-Supervised Sequence Learning)...",
    });

    const fm = this.agent.reasoning?.forwardModel;
    const nsr = this.agent.reasoning?.logicEngine?.nsr;
    if (!fm || !nsr || !this.agent.episodicMemory) return;

    // Traverse VFS semantic index systematically
    const paths = Array.from(VFS.semanticIndex.keys());
    if (paths.length === 0) return;
    if (!this._dreamTextCursor || this._dreamTextCursor >= paths.length) this._dreamTextCursor = 0;
    
    let chunk = null;
    for (let attempts = 0; attempts < paths.length; attempts++) {
      const pIdx = (this._dreamTextCursor + attempts) % paths.length;
      const chunks = VFS.semanticIndex.get(paths[pIdx]);
      if (!chunks || chunks.length === 0) continue;
      const validChunk = chunks.find(c => c.text && c.text.length >= 20 && c.text.length <= 200);
      if (validChunk) {
        chunk = validChunk;
        this._dreamTextCursor = (pIdx + 1) % paths.length;
        break;
      }
    }
    if (!chunk) return;

    // Extract basic natural language words (tokens)
    const words = Sys.tokenize(chunk.text).filter(w => w.length > 2 && Sys.isNaturalLanguageToken(w));
    if (words.length < 3 || words.length > 10) return;

    // Convert words into Ground-Truth Sequence SDRs
    const truthSequence = [];
    for (const w of words) {
       const id = Sys.hash(w);
       let sdr = null;
       if (this.agent.graph.nodes.has(id)) {
           sdr = this.agent.graph.nodes.get(id).sdr;
       } else {
           sdr = SDR.simHash(w);
           this.agent.graph.setNode(id, { id, lbl: w, sdr, act: 0.5, oIds: [], oNames: [], oRels: [] });
           if (BitIntel?.lsh) {
             BitIntel.lsh.insert(id, sdr);
           }
       }
       truthSequence.push(sdr);
    }

    // Push the boundary: Masked Language Modeling (Cloze Test) with Grammar Clustering
    // We mask a target word and predict it from the bidirectional surrounding context.
    let errorCount = 0;
    let grammarClusters = 0;

    for (let i = 0; i < truthSequence.length; i++) {
        const targetWordSDR = truthSequence[i];

        // 1. Build bidirectional context (all words EXCEPT the masked one)
        const ctxSDR = SDR.acquire();
        for (let j = 0; j < truthSequence.length; j++) {
           if (i !== j) Bitwise.or(ctxSDR.b, truthSequence[j].b, ctxSDR.b);
        }

        // 2. Predict the masked word using Holographic Sequence Memory & NSR
        const predictedNextSDR = this.agent.episodicMemory.sequenceMemory.predict(ctxSDR);
        const sim = predictedNextSDR.hybridSimilarity(targetWordSDR);

        if (sim < 0.4) {
            errorCount++;
            
            // The agent incorrectly guessed the masked syntax. Learn the correction!
            // 1. DPO correction on the sequence memory (Direct Preference Optimization)
            nsr.learnDPO(ctxSDR, targetWordSDR, predictedNextSDR); 

            // 2. Add explicit contextual grammar rules
            const sequenceRel = nsr.getRelationVector("syntactic_fill");
            nsr.learnRule(ctxSDR, sequenceRel, targetWordSDR);
            
            // 3. Modus Tollens to eliminate the hallucination
            const eliminateRel = nsr.getRelationVector("syntax_error_avoid");
            nsr.learnRule(ctxSDR, eliminateRel, predictedNextSDR);
            
            // 4. Synergistic training of the internal transformer if available
            if (BitIntel.transformer) {
                BitIntel.transformer.learn(ctxSDR, targetWordSDR);
            }
        }

        // 3. Grammar Clustering via Adaptive Resonance Theory (ART)
        // Group words that appear in similar grammatical contexts!
        // We fold the Target Word and the Context to create a Syntax-Semantic Signature
        if (BitIntel.art) {
            const signature = SDR.acquire();
            // XORing Word with Context creates a rotationally distinct signature
            Bitwise.xor(ctxSDR.b, targetWordSDR.b, signature.b);
            const categoryId = BitIntel.art.process(signature);
            if (categoryId >= 0) grammarClusters++;
            SDR.release(signature);
        }

        // 4. Reinforce the Octet Graph semantic mesh
        const wordId = Sys.hash(words[i]);
        const node = this.agent.graph.nodes.get(wordId);
        if (node) {
            // Reinforce belief due to natural language grounding
            node.blf = Math.min(1.0, node.blf + 0.05);
            node.act = Math.min(1.0, node.act + 0.1);
            
            // Build directed syntax edges
            if (i > 0) {
               const prevId = Sys.hash(words[i-1]);
               BitIntel.adjMatrix.addDirectedEdge(prevId, wordId, true);
            }
        }

        SDR.release(predictedNextSDR);
        SDR.release(ctxSDR);
    }

    if (errorCount > 0 || grammarClusters > 0) {
       // Boost overall cognitive coherence as a reward for self-supervised learning
       this.agent.coherence = Math.min(1.0, this.agent.coherence + 0.05);
       
       bus.emit("SYS_LOG", {
           type: "META",
           msg: `Syntax Reconstruction Task (MLM): Corrected ${errorCount} structural errors and clustered ${grammarClusters} syntactic categories from a sequence of ${words.length} tokens. Semantic meaning reinforced.`,
       });
    }
  }

  /**
   * Complete lifecycle destruction and buffer cleanup.
   */
  destroy() {
    if (this._implRootA) this._implRootA.fill(0);
    if (this._implAB) this._implAB.fill(0);
    if (this._attendedImpl) this._attendedImpl.fill(0);
    if (this._implRootB) this._implRootB.fill(0);
    if (this._predictedDestBuf) this._predictedDestBuf.fill(0);
    if (this._bestImpl) this._bestImpl.fill(0);
    if (this._bestImpl2) this._bestImpl2.fill(0);
    if (this._finalImpl) this._finalImpl.fill(0);
    if (this._weightMask) this._weightMask.fill(0);
  }
}
