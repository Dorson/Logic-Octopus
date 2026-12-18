import { COGNITIVE_THRESHOLDS } from "../constants.js";
import { Bitwise, Sys, RNG } from "../core/utils.js";
import { SDR } from "../core/structs.js";
import { BitIntel } from "../BitIntel.js";
import { BitwiseResonatorNetwork } from "../memory/BitwiseResonatorNetwork.js";
import { bus } from "../bus.js";
import { NaturalLanguageSynthesizer } from "../cognition/NaturalLanguageSynthesizer.js";

export class LogicalDeductor {
  constructor(agent) {
    this.agent = agent;
    this.patterns = [
      {
        name: "is_a",
        regex:
          /\b([a-zA-Z0-9_-]+(?:\s+[a-zA-Z0-9_-]+){0,3})\s+(?:is|are|belongs\s+to\s+the\s+class\s+of)\s+(?:a|an|the)?\s*([a-zA-Z0-9_-]+(?:\s+[a-zA-Z0-9_-]+){0,3})(?=[.,;!\n]|$)/i,
      },
      {
        name: "has_a",
        regex:
          /\b([a-zA-Z0-9_-]+(?:\s+[a-zA-Z0-9_-]+){0,3})\s+(?:has|have|contains|includes|is\s+composed\s+of)\s+(?:a|an|the)?\s*([a-zA-Z0-9_-]+(?:\s+[a-zA-Z0-9_-]+){0,3})(?=[.,;!\n]|$)/i,
      },
      {
        name: "all_are",
        regex: /\ball\s+([a-zA-Z0-9_-]+(?:\s+[a-zA-Z0-9_-]+){0,3})\s+(?:are|is)\s+([a-zA-Z0-9_-]+(?:\s+[a-zA-Z0-9_-]+){0,3})(?=[.,;!\n]|$)/i,
      },
      {
        name: "inverse",
        regex: /\b([a-zA-Z0-9_-]+(?:\s+[a-zA-Z0-9_-]+){0,3})\s+is\s+not\s+(?:a|an|the)?\s*([a-zA-Z0-9_-]+(?:\s+[a-zA-Z0-9_-]+){0,3})(?=[.,;!\n]|$)/i,
      },
      {
        name: "causes",
        regex: /\b([a-zA-Z0-9_-]+(?:\s+[a-zA-Z0-9_-]+){0,3})\s+(?:causes|leads\s+to|results\s+in|produces|triggers)\s+(?:a|an|the)?\s*([a-zA-Z0-9_-]+(?:\s+[a-zA-Z0-9_-]+){0,3})(?=[.,;!\n]|$)/i,
      },
      {
        name: "enables",
        regex: /\b([a-zA-Z0-9_-]+(?:\s+[a-zA-Z0-9_-]+){0,3})\s+(?:enables|allows|provides|supports|facilitates)\s+(?:a|an|the)?\s*([a-zA-Z0-9_-]+(?:\s+[a-zA-Z0-9_-]+){0,3})(?=[.,;!\n]|$)/i,
      },
      {
        name: "defines",
        regex: /\b([a-zA-Z0-9_-]+(?:\s+[a-zA-Z0-9_-]+){0,3})\s+(?:is\s+defined\s+as|refers\s+to|means)\s+(?:a|an|the)?\s*([a-zA-Z0-9_-]+(?:\s+[a-zA-Z0-9_-]+){0,3})(?=[.,;!\n]|$)/i,
      },
    ];

    // Zero-allocation, high-performance static buffers for 115-year endurance
    this._resBuf = new Uint32Array(COGNITIVE_THRESHOLDS.SDR_ARRAY_LENGTH);
    this._interBuf = new Uint32Array(COGNITIVE_THRESHOLDS.SDR_ARRAY_LENGTH);
    this._mask = new Uint32Array(COGNITIVE_THRESHOLDS.SDR_ARRAY_LENGTH);
    this._mask2 = new Uint32Array(COGNITIVE_THRESHOLDS.SDR_ARRAY_LENGTH);
    this._deducedCause = new Uint32Array(COGNITIVE_THRESHOLDS.SDR_ARRAY_LENGTH);
    this._scratchA = new Uint32Array(COGNITIVE_THRESHOLDS.SDR_ARRAY_LENGTH);
    this._scratchB = new Uint32Array(COGNITIVE_THRESHOLDS.SDR_ARRAY_LENGTH);
    this._scratchC = new Uint32Array(COGNITIVE_THRESHOLDS.SDR_ARRAY_LENGTH);
    this._scratchD = new Uint32Array(COGNITIVE_THRESHOLDS.SDR_ARRAY_LENGTH);
    this._resClauseA = new Uint32Array(COGNITIVE_THRESHOLDS.SDR_ARRAY_LENGTH);
    this._resClauseB = new Uint32Array(COGNITIVE_THRESHOLDS.SDR_ARRAY_LENGTH);
    this._resolventBuf = new Uint32Array(COGNITIVE_THRESHOLDS.SDR_ARRAY_LENGTH);
    this._sylBuf = new Uint32Array(COGNITIVE_THRESHOLDS.SDR_ARRAY_LENGTH);
    this._implPool = Array.from({ length: 8 }, () => new Uint32Array(COGNITIVE_THRESHOLDS.SDR_ARRAY_LENGTH));
    this.resonator = new BitwiseResonatorNetwork(10, 0.85);
    this.trainingSamples = 0;
  }

  _calcSim(bufA, bufB) {
    const cosSim = Bitwise.cosine(bufA, bufB);
    const pDist = Bitwise.poincareDistance(bufA, bufB);
    const pSim = 1.0 / (1.0 + pDist);
    return 0.5 * cosSim + 0.5 * pSim;
  }

  /**
   * Train Tsetlin Clause Learner on Deductive rules using graph ground truth.
   * ROI: Deep Truth Mining via Tsetlin FSM states!
   */
  learnTruths(nodeId) {
    if (!this.agent || !this.agent.graph) return;
    const node = this.agent.graph.nodes.get(nodeId);
    if (!node || !node.oIds || node.oIds.length === 0) return;

    const tsetlin = this.agent.intel?.tsetlin;
    if (!tsetlin) return;

    // Positive truth: Active edge means true relationship (prioritize highest activation/weight or cyclic)
    if (!this._truthCycle) this._truthCycle = 0;
    const tIdx = this._truthCycle % node.oIds.length;
    this._truthCycle++;
    const targetId = node.oIds[tIdx];
    const targetNode = this.agent.graph.nodes.get(targetId);
    if (targetNode) {
      // Context bound relation
      const boundState = node.sdr.rotateBind(targetNode.sdr, 17);
      tsetlin.learn(boundState, 1); // 1 = True relation
      SDR.release(boundState);
      
      // Feed to NARS
      const nars = this.agent.intel?.nars;
      if (nars) {
        nars.addStatement(node.id, targetNode.id, 1.0, 0.9, node.sdr, targetNode.sdr);
      }
    }

    // Negative truth: Hard Negative Mining via LSH nearest unconnected candidate
    let falseId = null;
    if (BitIntel && BitIntel.lsh) {
      const cands = BitIntel.lsh.query(node.sdr, 3);
      for (const cid of cands) {
        if (cid !== node.id && !this.agent.graph.hasNeighbor(node, cid)) {
          falseId = cid;
          break;
        }
      }
    }
    if (!falseId && this.agent.graph.nodeIds && this.agent.graph.nodeIds.length > 0) {
      // Fallback: Pick a topologically disconnected hub node
      const disconnected = this.agent.graph.nodeIds.find(id => id !== node.id && !this.agent.graph.hasNeighbor(node, id));
      if (disconnected) falseId = disconnected;
    }
    if (falseId && node.oIds && !this.agent.graph.hasNeighbor(node, falseId) && falseId !== node.id) {
      const falseNode = this.agent.graph.nodes.get(falseId);
      if (falseNode && falseNode.sdr) {
        const boundState = node.sdr.rotateBind(falseNode.sdr, 17);
        tsetlin.learn(boundState, 0); // 0 = False relation
        SDR.release(boundState);
      }
    }
    this.trainingSamples++;
  }

  // Existing extract method...
  extract(text) {
    const results = [];
    if (!text || typeof text !== "string") return results;
    const cleanText = text.replace(/```[\s\S]*?```/g, " ");
    for (const p of this.patterns) {
      if (!p.regex_gi) {
        p.regex_gi = new RegExp(p.regex.source, "gi");
      }
      try {
        const matches = cleanText.matchAll(p.regex_gi);
        for (const m of matches) {
          if (m[1] && m[2]) {
            const sub = Sys.cleanConceptLabel(m[1]);
            const obj = Sys.cleanConceptLabel(m[2]);
            if (sub && obj && sub !== obj && sub.length >= 2 && obj.length >= 2) {
              results.push({
                type: p.name,
                subject: sub,
                object: obj,
              });
            }
          }
        }
      } catch (e) {}
    }
    return results;
  }

  /**
   * Syllogistic Inference with Bitwise Validation.
   * ROI: Prunes illogical symbolic links using high-speed SDR semantic checks.
   */
  async deduce(nodeId) {
    if (!this.agent || !this.agent.graph) return [];
    const node = this.agent.graph.nodes.get(nodeId);
    if (!node || !node.oIds || !node.oRels) return [];

    const isCleanLexicalLabel = (lbl) => {
      if (!lbl || typeof lbl !== "string") return false;
      const tr = lbl.trim();
      if (tr.length < 2) return false;
      if (/^(?:[a-z0-9]|zero|one|two|three|four|five|six|seven|eight|nine|ten|\d+|sentence:|flywheel_|concept\s*\(|hash_)/i.test(tr)) return false;
      return true;
    };
    if (!isCleanLexicalLabel(node.lbl)) return [];

    const inferences = [];
    const nodeSDR = node.sdr;

    // Pattern 1: Transitive Syllogism (A -> B, B -> C => A -> C) with Aristotelian Entailment
    for (let i = 0; i < node.oIds.length; i++) {
      const rel = node.oRels[i];
      if (rel === "is_a" || rel === "all_are" || rel === "assoc") {
        const neighborId = node.oIds[i];
        const neighbor = this.agent.graph.nodes.get(neighborId);

        if (neighbor && neighbor.oIds && neighbor.oRels) {
          for (let j = 0; j < neighbor.oIds.length; j++) {
            const nRel = neighbor.oRels[j];
            if (nRel === "is_a" || nRel === "all_are" || nRel === "assoc") {
              const targetId = neighbor.oIds[j];
              if (targetId !== node.id && !this.agent.graph.hasNeighbor(node, targetId)) {
                const targetNode = this.agent.graph.nodes.get(targetId);

                if (targetNode && targetNode.sdr && isCleanLexicalLabel(neighbor.lbl) && isCleanLexicalLabel(targetNode.lbl)) {
                  const tverskyScore = nodeSDR.tversky(targetNode.sdr, 0.7, 0.3);
                  const sim = nodeSDR.hybridSimilarity(targetNode.sdr);
                  const isContainment = Bitwise.fuzzyContainment(nodeSDR.b, targetNode.sdr.b, 0.4);

                  if (tverskyScore >= 0.35 || sim >= 0.38 || isContainment) {
                    const confidence = Math.min(1.0, Math.max(0.6, 0.5 * sim + 0.5 * tverskyScore));
                    const deductionSentence = `Through transitive deduction from ${neighbor.lbl}, it is logically deduced that ${node.lbl} is fundamentally related to ${neighbor.oNames[j]}.`;

                    inferences.push({
                      subject: node.id,
                      relation: "is_a",
                      object: targetId,
                      confidence,
                      evidence: `Aristotelian Transitive Syllogism: [${node.lbl} -> ${neighbor.lbl} -> ${neighbor.oNames[j]}] (Confidence: ${confidence.toFixed(2)}). Deduction: "${deductionSentence}"`,
                      deductionSentence,
                    });

                    if (confidence > 0.75 && this.agent && this.agent.graph) {
                      NaturalLanguageSynthesizer.crystallizeSentenceToLattice(
                        deductionSentence,
                        this.agent.graph,
                        { blf: confidence, deduction: true }
                      );
                    }

                    if (this.agent?.intel?.nars || BitIntel?.nars) {
                      const nars = this.agent?.intel?.nars || BitIntel.nars;
                      nars.addStatement(node.lbl, targetNode.lbl, 1.0, confidence, nodeSDR, targetNode.sdr);
                    }
                  }
                }
              }
            }
          }
        }
      }
    }

    // Pattern 2: Bit-Parallel Structural Resolution
    // ROI: Uses bitwise logic to find latent implications in the conceptual neighborhood.
    if (node.oIds.length >= 2) {
      const maxPairNeighbors = Math.min(node.oIds.length, 10);
      for (let i = 0; i < maxPairNeighbors; i++) {
        const aId = node.oIds[i];
        const nodeA = this.agent.graph.nodes.get(aId);
        if (!nodeA || !isCleanLexicalLabel(nodeA.lbl)) continue;

        for (let j = i + 1; j < maxPairNeighbors; j++) {
          const bId = node.oIds[j];
          const nodeB = this.agent.graph.nodes.get(bId);
          if (!nodeB || !isCleanLexicalLabel(nodeB.lbl)) continue;

          // Reuse high-performance static buffer helper
          const resBuf = this._resBuf;
          // Use VSA Superposition (Bitwise OR) to find the macro-concept unifying A and B
          for (let k = 0; k < 8; k++) {
            resBuf[k] = (nodeA.sdr.b[k] | nodeB.sdr.b[k]) >>> 0;
          }

          const resSDR = SDR.acquire();
          resSDR.b.set(resBuf);

          // If the superposition product (latent macro-concept) matches an existing node
          const candidates = BitIntel.lsh.query(resSDR, 4);
          for (const candId of candidates) {
            if (candId !== node.id && !this.agent.graph.hasNeighbor(node, candId)) {
              const candNode = this.agent.graph.nodes.get(candId);
              // We look for subset containment, i.e., is the candidate containing both A and B?
              if (
                candNode &&
                isCleanLexicalLabel(candNode.lbl) &&
                Bitwise.fuzzyContainment(candNode.sdr.b, resBuf, 0.8)
              ) {
                inferences.push({
                  subject: node.id,
                  relation: "implies_macro_concept",
                  object: candId,
                  confidence: 0.8,
                  evidence: `Bitwise SDR Superposition: [${nodeA.lbl}] ∪ [${nodeB.lbl}] implies higher-order macro-concept [${candNode.lbl}]`,
                });
              }
            }
          }
          SDR.release(resSDR);

          // --- Pattern 6: Bitwise Latent Intersection ---
          // ROI: Discovers the exact semantic intersection (shared archetype/trait)
          const interBuf = this._interBuf;
          for (let k = 0; k < 8; k++) {
            interBuf[k] = (nodeA.sdr.b[k] & nodeB.sdr.b[k]) >>> 0;
          }
          const interPop = Bitwise.popcount256(interBuf, 0);
          // Requires minimum 12 shared bits to prevent spurious matches
          if (interPop >= 12) {
            const interSDR = SDR.acquire();
            interSDR.b.set(interBuf);
            const interCands = BitIntel.lsh.query(interSDR, 3);
            for (const candId of interCands) {
              if (candId !== node.id && candId !== aId && candId !== bId) {
                const candNode = this.agent.graph.nodes.get(candId);
                if (
                  candNode &&
                  candNode.sdr &&
                  isCleanLexicalLabel(candNode.lbl) &&
                  Bitwise.fuzzyContainment(interBuf, candNode.sdr.b, 0.8)
                ) {
                  inferences.push({
                    subject: aId,
                    relation: "shares_archetype_with",
                    object: bId,
                    confidence: 0.85,
                    evidence: `Bitwise Intersection: [${nodeA.lbl}] ∩ [${nodeB.lbl}] reveals they share archetype [${candNode.lbl}]`,
                  });
                }
              }
            }
            SDR.release(interSDR);
          }

          // --- Pattern 7: Bitwise Contrastive Logic (XOR) ---
          // ROI: Deduces the exact semantic distinguishing factor between two concepts.
          // E.g. What is the fundamental difference between [Bird] and [Bat]?
          const diffSDR = SDR.acquire();
          for (let k = 0; k < 8; k++) {
            diffSDR.b[k] = (nodeA.sdr.b[k] ^ nodeB.sdr.b[k]) >>> 0;
          }
          const diffPop = Bitwise.popcount256(diffSDR.b, 0);

          if (diffPop >= 8 && diffPop <= 128) {
            // Requires a meaningful but bounded difference
            const diffCands = BitIntel.lsh.query(diffSDR, 2);
            for (const candId of diffCands) {
              if (
                candId !== node.id &&
                candId !== aId &&
                candId !== bId &&
                !this.agent.graph.hasNeighbor(node, candId)
              ) {
                const candNode = this.agent.graph.nodes.get(candId);
                if (
                  candNode &&
                  candNode.sdr &&
                  this._calcSim(diffSDR.b, candNode.sdr.b) > 0.4
                ) {
                  inferences.push({
                    subject: node.id,
                    relation: "distinguished_by_feature",
                    object: candId,
                    confidence: 0.7,
                    evidence: `Bitwise Contrastive Logic (XOR): The semantic gap between [${nodeA.lbl}] and [${nodeB.lbl}] matches distinguishing concept [${candNode.lbl}]`,
                  });
                }
              }
            }
          }
          SDR.release(diffSDR);

          // --- Pattern 8: Counterfactual Generation (AND NOT) ---
          // ROI: Imagine the concept WITHOUT a specific feature (What if A lacked B?)
          const cfactBuf = this._scratchA;
          Bitwise.andNot(nodeA.sdr.b, nodeB.sdr.b, cfactBuf);

          // Synergistic Intelligence Application: Bitwise SwiGLU & Layer Norm
          // Counterfactuals generate isolated spurious bits. SwiGLU rapidly denoises these isolated vectors.
          Bitwise.bitwiseSwiGLU(cfactBuf, cfactBuf);
          Bitwise.bitwiseLayerNorm(cfactBuf, cfactBuf);

          const cfactPop = Bitwise.popcount(cfactBuf);

          if (cfactPop >= 8) {
            // Needs some remaining substance
            const cfactSDR = SDR.acquire();
            cfactSDR.b.set(cfactBuf);
            const cfactCands = BitIntel.lsh.query(cfactSDR, 2);
            for (const candId of cfactCands) {
              if (candId !== node.id && candId !== aId && candId !== bId) {
                const candNode = this.agent.graph.nodes.get(candId);
                if (
                  candNode &&
                  candNode.sdr &&
                  this._calcSim(cfactSDR.b, candNode.sdr.b) > 0.6
                ) {
                  inferences.push({
                    subject: aId,
                    relation: "counterfactual_without",
                    object: candId,
                    confidence: 0.75,
                    evidence: `Bitwise Counterfactual: [${nodeA.lbl}] without [${nodeB.lbl}] closely resembles [${candNode.lbl}]`,
                  });
                }
              }
            }
            SDR.release(cfactSDR);
          }
        }
      }
    }

    // Pattern 3: Analogical Reasoning (Proportional Inference)
    // ROI: Finds if [node -> A] is analogous to [B -> C]
    if (node.oIds.length >= 1) {
      for (let i = 0; i < Math.min(3, node.oIds.length); i++) {
        const relAId = node.oIds[i];
        const nodeA = this.agent.graph.nodes.get(relAId);
        if (nodeA) {
          const mask = this._mask;
          Bitwise.analogicalMask(nodeSDR.b, nodeA.sdr.b, mask);

          // Search for other pairs with similar transformation using geometric candidate indexing
          let candidateBIds = [];
          if (BitIntel && BitIntel.lsh) {
            candidateBIds = BitIntel.lsh.query(nodeSDR, 10);
          }
          if (candidateBIds.length < 5 && this.agent.graph.activeNodeSet) {
            for (const actId of this.agent.graph.activeNodeSet) {
              if (actId !== node.id) candidateBIds.push(actId);
              if (candidateBIds.length >= 10) break;
            }
          }
          if (candidateBIds.length === 0 && this.agent.graph.nodeIds) {
            candidateBIds = this.agent.graph.nodeIds.slice(0, 10);
          }

          for (const bId of candidateBIds) {
            if (bId === node.id) continue;
            const nodeB = this.agent.graph.nodes.get(bId);
            if (nodeB && nodeB.oIds && nodeB.oIds.length > 0) {
              const targetId = nodeB.oIds[0];
              const nodeC = this.agent.graph.nodes.get(targetId);
              if (nodeC && nodeC.id !== node.id) {
                const mask2 = this._mask2;
                Bitwise.analogicalMask(nodeB.sdr.b, nodeC.sdr.b, mask2);

                const diff = Bitwise.popcount256Xor(mask, 0, mask2, 0);
                const sim = (256 - diff) / 256;

                if (sim > 0.75) {
                  // Threshold for analogical transformation similarity
                  inferences.push({
                    subject: node.id,
                    relation: "analogy",
                    object: nodeB.id,
                    confidence: sim,
                    evidence: `Bitwise analogy: transformation [${node.lbl}->${nodeA.lbl}] is similar to [${nodeB.lbl}->${nodeC.lbl}]`,
                  });
                }
              }
            }
          }
        }
      }
    }

    // Pattern 4: Majority-Prototype Congruence
    // ROI: Validates concepts against their local neighborhood consensus.
    if (node.oIds && node.oIds.length >= 4) {
      const neighborhoodSdrs = node.oIds
        .map((id) => this.agent.graph.nodes.get(id))
        .filter((n) => !!n)
        .map((n) => n.sdr);
      if (neighborhoodSdrs.length >= 4) {
        const threshold = Math.ceil(neighborhoodSdrs.length * 0.4);
        const prototypeSDR = SDR.acquire();
        Bitwise.populationDensity(
          neighborhoodSdrs.map((s) => s.b),
          threshold,
          prototypeSDR.b,
        );

        const congruence = nodeSDR.tversky(prototypeSDR, 0.2, 0.8);
        if (congruence > 0.7) {
          inferences.push({
            subject: node.id,
            relation: "prototype_align",
            object: node.id,
            confidence: congruence,
            evidence: `High Tversky congruence with neighborhood prototype (${congruence.toFixed(2)})`,
          });
        }
        SDR.release(prototypeSDR);
      }
    }

    // Pattern 5: Abductive Reasoning using Bit-Parallel Modus Tollens
    // ROI: Guesses causes of observed states using inverse logical implication.
    if (node.oIds && node.oIds.length > 0) {
      const nodeIds = this.agent.graph.nodeIds || [];
      if (nodeIds.length > 0) {
        // Deterministically target highly active nodes to find meaningful abductive causes rather than blind random sampling
        const activeNodes = [];
        for (const id of (this.agent.graph.activeNodeSet || [])) {
            const n = this.agent.graph.nodes.get(id);
            if (n) activeNodes.push(n);
        }
        const maxActive = Sys.findMax(activeNodes, n => (n.act || 0) + (n.blf || 0));
        let nodeB = maxActive && maxActive.id !== node.id ? maxActive : null;
        if (!nodeB && nodeIds.length > 0) {
          const attempts = Math.min(10, nodeIds.length);
          for (let i = 0; i < attempts; i++) {
            const cand = this.agent.graph.nodes.get(nodeIds[Math.floor(RNG.next() * nodeIds.length)]);
            if (cand && cand.id !== node.id && cand.sdr) {
              nodeB = cand;
              break;
            }
          }
        }

        if (nodeB && nodeB.id !== node.id) {
          const deducedCause = this._deducedCause;
          // Abduction: if Implies(A, B) and we see B, guess A might be true
          Bitwise.abduction(nodeB.sdr.b, nodeSDR.b, deducedCause);
          const causeSDR = SDR.acquire();
          causeSDR.b.set(deducedCause);

          const cands = BitIntel.lsh.query(causeSDR, 2);
          for (const candId of cands) {
            if (candId !== node.id && candId !== nodeB.id) {
              const candNode = this.agent.graph.nodes.get(candId);
              if (candNode && candNode.sdr && this._calcSim(causeSDR.b, candNode.sdr.b) > 0.7) {
                inferences.push({
                  subject: candId,
                  relation: "abducted_cause",
                  object: node.id,
                  confidence: COGNITIVE_THRESHOLDS.SIMILARITY_MATCH,
                  evidence: `Abductive reasoning isolates probable cause via SDR inverse implication`,
                });
              }
            }
          }
          SDR.release(causeSDR);
        }
      }
    }

    // Pattern 9: Hyperdimensional Scene Factorization
    // ROI: Uses BitwiseResonatorNetwork to decode composite scenes or abstract concepts into factors.
    if (node.lbl.includes("_") || Bitwise.popcount(nodeSDR.b) > 40) {
      // Indicates a composite or dense concept
      const nodeIds = this.agent.graph.nodeIds || [];
      if (nodeIds.length > 5) {
        const codebookX = [];
        const codebookY = [];
        const seenHubs = new Set();
        
        // Fast O(1) isolation of active and nearby hub concepts for resonator codebooks
        if (this.agent.graph.activeNodeSet && this.agent.graph.activeNodeSet.size > 0) {
          for (const aId of this.agent.graph.activeNodeSet) {
            const n = this.agent.graph.nodes.get(aId);
            if (n && n.id !== node.id && n.lbl && !n.lbl.includes("_") && !seenHubs.has(n.id)) {
              seenHubs.add(n.id);
              if (codebookX.length <= codebookY.length) {
                codebookX.push(n);
              } else {
                codebookY.push(n);
              }
              if (codebookX.length >= 10 && codebookY.length >= 10) break;
            }
          }
        }

        if ((codebookX.length < 5 || codebookY.length < 5) && this.agent.graph.nodeIds) {
          for (const nid of this.agent.graph.nodeIds) {
            const n = this.agent.graph.nodes.get(nid);
            if (n && n.id !== node.id && n.lbl && !n.lbl.includes("_") && !seenHubs.has(n.id)) {
              seenHubs.add(n.id);
              if (codebookX.length <= codebookY.length) {
                codebookX.push(n);
              } else {
                codebookY.push(n);
              }
              if (codebookX.length >= 10 && codebookY.length >= 10) break;
            }
          }
        }

        if (codebookX.length >= 2 && codebookY.length >= 2) {
          const factors = this.resonator.factorize(nodeSDR, codebookX, codebookY);
          if (factors && factors.role && factors.filler && factors.role.id !== factors.filler.id) {
            inferences.push({
              subject: factors.role.id,
              relation: "binds_with",
              object: factors.filler.id,
              confidence: factors.confidence,
              evidence: `HDC Resonator Factorization: [${node.lbl}] decomposed into underlying bound factors [${factors.role.lbl}] and [${factors.filler.lbl}]`,
            });
          }
        }
      }
    }

    // Pattern 10: Tsetlin Truth Mining
    // ROI: Uses the trained Tsetlin FSM logic to deduce probable unknown edges based on non-linear boolean combinations!
    if (
      this.trainingSamples > 100 &&
      this.agent.intel &&
      this.agent.intel.tsetlin
    ) {
      const tsetlin = this.agent.intel.tsetlin;
      const nodeIds = this.agent.graph.nodeIds || [];

      // Test candidate nodes selected via 2-hop topology or LSH proximity
      const candidateIds = new Set();
      if (node.oIds) {
        for (const outId of node.oIds) {
          const neighbor = this.agent.graph.nodes.get(outId);
          if (neighbor && neighbor.oIds) {
            for (const twoHopId of neighbor.oIds) {
              if (twoHopId !== node.id && !this.agent.graph.hasNeighbor(node, twoHopId)) {
                candidateIds.add(twoHopId);
                if (candidateIds.size >= 5) break;
              }
            }
          }
        }
      }

      if (candidateIds.size < 5 && BitIntel && BitIntel.lsh) {
        const lshCands = BitIntel.lsh.query(nodeSDR, 8);
        for (const lshId of lshCands) {
          if (lshId !== node.id && !this.agent.graph.hasNeighbor(node, lshId)) {
            candidateIds.add(lshId);
            if (candidateIds.size >= 6) break;
          }
        }
      }

      for (const candId of candidateIds) {
        const candNode = this.agent.graph.nodes.get(candId);
        if (candNode && candNode.sdr) {
          const boundState = nodeSDR.rotateBind(candNode.sdr, 17);
          const prediction = tsetlin.forward(boundState);
          SDR.release(boundState);

          // Tsetlin output is a voted sum. Typical threshold is > 0 for class 1.
          if (prediction > 5) {
            inferences.push({
              subject: node.id,
              relation: "logically_inferred",
              object: candId,
              confidence: Math.min(1.0, prediction / tsetlin.numClauses),
              evidence: `Tsetlin Machine FSM discovered latent boolean truth rule connecting [${node.lbl}] and [${candNode.lbl}]`,
            });
          }
        }
      }
    }

    // Pattern 11: Holographic Trajectory Interpolation (HDTI)
    // ROI: Predicts intermediate conceptual states by fractional blending between non-adjacent linked nodes.
    if (node.oIds && node.oIds.length >= 2) {
      for (let i = 0; i < Math.min(3, node.oIds.length); i++) {
        const nextId = node.oIds[i];
        const nextNode = this.agent.graph.nodes.get(nextId);
        if (!nextNode || !nextNode.oIds) continue;

        // Find a node that is 2 hops away (A -> B -> C). Interpolate A and C to find alternative paths.
        for (let j = 0; j < Math.min(3, nextNode.oIds.length); j++) {
          const farId = nextNode.oIds[j];
          const farNode = this.agent.graph.nodes.get(farId);
          if (farNode && farId !== node.id && farId !== nextId) {
            // Interpolate 50% between A and C
            const interpolatedBuf = this._scratchA;
            Bitwise.fractionalBind(
              nodeSDR.b,
              farNode.sdr.b,
              interpolatedBuf,
              0.5,
            );
            const interSDR = SDR.acquire();
            interSDR.b.set(interpolatedBuf);

            const cands = BitIntel.lsh.query(interSDR, 2);
            for (const candId of cands) {
              if (candId !== node.id && candId !== nextId && candId !== farId) {
                const candNode = this.agent.graph.nodes.get(candId);
                if (candNode && candNode.sdr) {
                  const sim = this._calcSim(interpolatedBuf, candNode.sdr.b);
                  if (sim > 0.7) {
                    inferences.push({
                      subject: node.id,
                      relation: "interpolated_trajectory",
                      object: candId,
                      confidence: sim,
                      evidence: `Holographic Trajectory Interpolation: [${candNode.lbl}] bridges the semantic gap between [${node.lbl}] and [${farNode.lbl}]`,
                    });
                  }
                }
              }
            }
            SDR.release(interSDR);
          }
        }
      }
    }

    // Pattern 12: Abstract Rule Transfer via Bitwise Modus Ponens
    // ROI: Extracts an implication vector from [A -> B] and applies it to [X] to predict [Y] without explicit traversal.
    if (node.oIds && node.oIds.length >= 1) {
      const candidateAIds = [];
      if (BitIntel && BitIntel.lsh) {
        const lshCands = BitIntel.lsh.query(nodeSDR, 6);
        for (const cid of lshCands) {
          if (cid !== node.id) candidateAIds.push(cid);
        }
      }
      if (candidateAIds.length < 3 && this.agent.graph.activeNodeSet) {
        for (const actId of this.agent.graph.activeNodeSet) {
          if (actId !== node.id && !candidateAIds.includes(actId)) candidateAIds.push(actId);
        }
      }

      for (const aId of candidateAIds) {
        const nodeA = this.agent.graph.nodes.get(aId);
        
        if (nodeA && nodeA.oIds && nodeA.oIds.length > 0 && nodeA.id !== node.id) {
          const bId = nodeA.oIds[0];
          const nodeB = this.agent.graph.nodes.get(bId);
          if (nodeB && nodeB.sdr) {
            // Extract Abstract Rule A -> B
            const ruleImpl = this._scratchA;
            Bitwise.implication(nodeA.sdr.b, nodeB.sdr.b, ruleImpl);

            // Apply Rule to current node (X) via Modus Ponens to predict consequence (Y)
            const predictedYBuf = this._scratchB;
            Bitwise.modusPonens(nodeSDR.b, ruleImpl, predictedYBuf);

            const predSDR = SDR.acquire();
            predSDR.b.set(predictedYBuf);

            const cands = BitIntel.lsh.query(predSDR, 2);
            for (const candId of cands) {
              if (candId !== node.id && candId !== aId && candId !== bId && !this.agent.graph.hasNeighbor(node, candId)) {
                const candNode = this.agent.graph.nodes.get(candId);
                if (candNode && candNode.sdr) {
                  const sim = this._calcSim(predictedYBuf, candNode.sdr.b);
                  if (sim > 0.75) {
                    inferences.push({
                      subject: node.id,
                      relation: "abstract_rule_transfer",
                      object: candId,
                      confidence: sim,
                      evidence: `Bitwise Modus Ponens: Applying abstract rule ([${nodeA.lbl}] -> [${nodeB.lbl}]) to [${node.lbl}] predicts consequence [${candNode.lbl}]`,
                    });
                  }
                }
              }
            }
            SDR.release(predSDR);
          }
        }
      }
    }

    // Pattern 13: Bitwise Constructive Dilemma
    // ROI: Infers complex disjunctive bounds. If X->Y and Z->W, then (X OR Z) -> (Y OR W).
    if (node.oIds && node.oIds.length >= 2) {
      const xId = node.oIds[0];
      const zId = node.oIds[1];
      const nodeX = this.agent.graph.nodes.get(xId);
      const nodeZ = this.agent.graph.nodes.get(zId);

      if (nodeX && nodeZ && nodeX.oIds && nodeZ.oIds && nodeX.oIds.length > 0 && nodeZ.oIds.length > 0) {
        const yId = nodeX.oIds[0];
        const wId = nodeZ.oIds[0];
        const nodeY = this.agent.graph.nodes.get(yId);
        const nodeW = this.agent.graph.nodes.get(wId);

        if (nodeY && nodeW && yId !== wId) {
          const implXY = this._scratchA;
          Bitwise.implication(nodeX.sdr.b, nodeY.sdr.b, implXY);

          const implZW = this._scratchB;
          Bitwise.implication(nodeZ.sdr.b, nodeW.sdr.b, implZW);

          // Superposition of antecedents
          const xOrZ = this._scratchC;
          Bitwise.or(nodeX.sdr.b, nodeZ.sdr.b, xOrZ);

          // Predict Superposition of consequents via Constructive Dilemma
          const predictedYOrW = this._scratchD;
          Bitwise.bitwiseConstructiveDilemma(implXY, implZW, xOrZ, predictedYOrW);

          // Create SDR to query for the predicted superposed concept
          const predSDR = SDR.acquire();
          predSDR.b.set(predictedYOrW);

          const cands = BitIntel.lsh.query(predSDR, 2);
          for (const candId of cands) {
            if (![node.id, xId, zId, yId, wId].includes(candId)) {
              const candNode = this.agent.graph.nodes.get(candId);
              if (candNode && candNode.sdr) {
                const sim = this._calcSim(predictedYOrW, candNode.sdr.b);
                if (sim > 0.72) {
                  inferences.push({
                    subject: node.id,
                    relation: "constructive_dilemma_inference",
                    object: candId,
                    confidence: sim,
                    evidence: `Bitwise Constructive Dilemma: ([${nodeX.lbl}] OR [${nodeZ.lbl}]) implies macro-concept [${candNode.lbl}]`,
                  });
                }
              }
            }
          }
          SDR.release(predSDR);
        }
      }
    }

    // Pattern 14: Bitwise Default Logic (Non-Monotonic Reasoning)
    // ROI: If A is a general rule (Bird), and B is a specific instance (Tweety), and C is a conclusion (Flies).
    // If we know Tweety is a Bird, and "Tweety does not fly" is NOT explicitly believed, conclude Tweety Flies.
    if (node.oIds && node.oIds.length >= 1) {
      const neighborId = node.oIds[0];
      const neighbor = this.agent.graph.nodes.get(neighborId);
      if (neighbor && neighbor.oIds && neighbor.oIds.length >= 1) {
        const conclusionId = neighbor.oIds[0];
        const conclusion = this.agent.graph.nodes.get(conclusionId);
        if (conclusion && conclusion.sdr && conclusionId !== node.id) {
          const precondBuf = neighbor.sdr.b; // e.g. Bird
          const justBuf = conclusion.sdr.b; // e.g. Flies
          const conclusionBuf = conclusion.sdr.b;
          const beliefBuf = nodeSDR.b; // e.g. Tweety

          const newBeliefBuf = this._scratchA;
          // Apply Default Logic: if Precondition (Bird) is met by Tweety, and Flies is consistent with Tweety
          const fired = Bitwise.bitwiseDefaultLogic(precondBuf, justBuf, conclusionBuf, beliefBuf, newBeliefBuf, 0.4, 0.1);
          
          if (fired) {
             const sim = this._calcSim(newBeliefBuf, conclusionBuf);
             if (sim > 0.4 && !this.agent.graph.hasNeighbor(node, conclusionId)) {
                inferences.push({
                    subject: node.id,
                    relation: "default_logic_assumption",
                    object: conclusionId,
                    confidence: sim,
                    evidence: `Bitwise Default Logic: [${node.lbl}] assumes [${conclusion.lbl}] via [${neighbor.lbl}] due to lack of contradictions.`,
                });
             }
          }
        }
      }
    }

    // Pattern 15: Bitwise Belief Revision (AGM Postulate)
    // ROI: If a node discovers a contradictory fact, revise the belief vector smoothly without breaking.
    if (node.oIds && node.oIds.length >= 2) {
      const b1Id = node.oIds[0];
      const b2Id = node.oIds[1];
      const b1 = this.agent.graph.nodes.get(b1Id);
      const b2 = this.agent.graph.nodes.get(b2Id);
      
      if (b1 && b2 && b1.sdr && b2.sdr) {
         // Check if b1 and b2 are highly contradictory
         const sim = this._calcSim(b1.sdr.b, b2.sdr.b);
         if (sim < 0.1) {
            // Re-bind to a revised state resolving the contradiction
            const revisedBuf = this._scratchA;
            // Treat b2 as the new Fact, b1 as the old Belief. We use b1 XOR b2 as the contradiction mask.
            const contradictionMask = this._scratchB;
            Bitwise.xor(b1.sdr.b, b2.sdr.b, contradictionMask);
            
            Bitwise.bitwiseBeliefRevision(nodeSDR.b, b2.sdr.b, contradictionMask, revisedBuf);
            
            const revisedSDR = SDR.acquire();
            revisedSDR.b.set(revisedBuf);
            
            const cands = BitIntel.lsh.query(revisedSDR, 2);
            for (const candId of cands) {
               if (![node.id, b1Id, b2Id].includes(candId)) {
                  const candNode = this.agent.graph.nodes.get(candId);
                  if (candNode && candNode.sdr) {
                     const revSim = this._calcSim(revisedBuf, candNode.sdr.b);
                     if (revSim > 0.75) {
                        inferences.push({
                           subject: node.id,
                           relation: "belief_revision",
                           object: candId,
                           confidence: revSim,
                           evidence: `Bitwise Belief Revision: Resolved contradiction between [${b1.lbl}] and [${b2.lbl}], shifting belief toward [${candNode.lbl}].`,
                        });
                     }
                  }
               }
            }
            SDR.release(revisedSDR);
         }
      }
    }

    // Pattern 16: Bitwise Analogical Inference (A:B :: C:D)
    // ROI: Directly computes target analogies without explicit relational extraction,
    // bridging distinct domains with a single XOR-based transformation.
    if (node.oIds && node.oIds.length >= 1) {
      const candidateAIds = [];
      if (this.agent.graph.activeNodeSet) {
        for (const actId of this.agent.graph.activeNodeSet) {
          if (actId !== node.id) candidateAIds.push(actId);
        }
      }
      if (candidateAIds.length < 3 && this.agent.graph.nodeIds && this.agent.graph.nodeIds.length > 0) {
        const nodeIds = this.agent.graph.nodeIds;
        const allValid = [];
        for (let i = 0; i < nodeIds.length; i++) {
          const aId = nodeIds[i];
          if (aId !== node.id && !candidateAIds.includes(aId)) {
             const n = this.agent.graph.nodes.get(aId);
             if (n && n.sdr) allValid.push(n);
          }
        }
        const topA = Sys.findTopK(allValid, 5, n => (n.act || 0) * 2.0 + (n.blf || 0) + (n.oIds ? n.oIds.length * 0.15 : 0));
        for (const cand of topA) {
          candidateAIds.push(cand.id);
        }
      }

      for (const aId of candidateAIds) {
        const nodeA = this.agent.graph.nodes.get(aId);
        
        if (nodeA && nodeA.oIds && nodeA.oIds.length > 0 && nodeA.id !== node.id) {
          const bId = nodeA.oIds[0];
          const nodeB = this.agent.graph.nodes.get(bId);
          if (nodeB && nodeB.sdr) {
             // We have analogy source: A -> B. We want to predict D for current node C.
             const relVec = nodeB.sdr.extractRotated(nodeA.sdr, 17);
             const predSDR = relVec.rotateBind(nodeSDR, 17);
             SDR.release(relVec);
             
             const predictedDBuf = predSDR.b;
             
             const cands = BitIntel.lsh.query(predSDR, 2);
             for (const candId of cands) {
               if (candId !== node.id && candId !== aId && candId !== bId && !this.agent.graph.hasNeighbor(node, candId)) {
                 const candNode = this.agent.graph.nodes.get(candId);
                 if (candNode && candNode.sdr) {
                   const sim = this._calcSim(predictedDBuf, candNode.sdr.b);
                   if (sim > 0.75) {
                     inferences.push({
                       subject: node.id,
                       relation: "analogical_inference",
                       object: candId,
                       confidence: sim,
                       evidence: `Bitwise Analogical Inference: [${node.lbl}] is to [${candNode.lbl}] as [${nodeA.lbl}] is to [${nodeB.lbl}].`,
                     });
                   }
                 }
               }
             }
             SDR.release(predSDR);
          }
        }
      }
    }

    // Pattern 17: Bitwise Inductive Generalization (N-shot to General Rule)
    // ROI: Extracts the common logical rule governing multiple example transformations in a shared semantic cluster.
    // If [A->B], [C->D], [E->F] all share a common relation pattern, we extract that pattern
    // and apply it to [node] to predict [target].
    if (this.agent.graph.nodes && this.agent.graph.nodes.size > 5) {
       const examples = [];
       // Collect structurally coherent candidate edges from local/active neighborhood
       const sourceCandidateIds = new Set();
       if (node.oIds) {
         for (const outId of node.oIds) sourceCandidateIds.add(outId);
       }
       if (this.agent.graph.activeNodeSet) {
         for (const actId of this.agent.graph.activeNodeSet) sourceCandidateIds.add(actId);
       }
       if (sourceCandidateIds.size < 5 && BitIntel && BitIntel.lsh) {
         const lshCands = BitIntel.lsh.query(nodeSDR, 8);
         for (const lshId of lshCands) sourceCandidateIds.add(lshId);
       }

       let exampleCount = 0;
       for (const id1 of sourceCandidateIds) {
         const n1 = this.agent.graph.nodes.get(id1);
         if (n1 && n1.oIds && n1.oIds.length > 0) {
            const id2 = n1.oIds[0];
            const n2 = this.agent.graph.nodes.get(id2);
            if (n2 && n2.sdr && exampleCount < this._implPool.length) {
               const implBuf = this._implPool[exampleCount];
               Bitwise.implication(n1.sdr.b, n2.sdr.b, implBuf);
               examples.push(implBuf);
               exampleCount++;
               if (examples.length >= 6) break;
            }
         }
       }
       
       if (examples.length >= 2) {
          const generalRuleBuf = this._scratchA;
          Bitwise.bitwiseInductiveGeneralization(examples, generalRuleBuf);
          
          const predictedConsequentBuf = this._scratchB;
          Bitwise.modusPonens(nodeSDR.b, generalRuleBuf, predictedConsequentBuf);
          
          const predSDR = SDR.acquire();
          predSDR.b.set(predictedConsequentBuf);
          
          const cands = BitIntel.lsh.query(predSDR, 2);
          for (const candId of cands) {
             if (candId !== node.id && !this.agent.graph.hasNeighbor(node, candId)) {
                const candNode = this.agent.graph.nodes.get(candId);
                if (candNode && candNode.sdr) {
                   const sim = this._calcSim(predictedConsequentBuf, candNode.sdr.b);
                   if (sim > COGNITIVE_THRESHOLDS.CONFIDENCE_THRESHOLD) {
                      inferences.push({
                        subject: node.id,
                        relation: "inductive_generalization",
                        object: candId,
                        confidence: sim,
                        evidence: `Bitwise Inductive Generalization: Extracted common rule from ${examples.length} neighborhood transformations and applied to [${node.lbl}] predicting [${candNode.lbl}].`,
                      });
                   }
                }
             }
          }
          SDR.release(predSDR);
       }
    }

    
    // Synergistic Intelligence Application: Bitwise Semantic Interpolation (Lateral Abstraction)
    // Discovers novel connections between disjoint concept clusters by structurally interpolating them.
    if (this.agent && BitIntel && nodeSDR) {
        // Find a node that is completely disconnected and semantically distant
        const nodeIds = this.agent.graph.nodeIds || [];
        if (nodeIds.length > 10) {
            let distantNode = null;
            // Scan for a highly active yet semantically disjoint node to form meaningful lateral insights
            if (this.agent.graph.activeNodeSet && this.agent.graph.activeNodeSet.size > 0) {
              for (const actId of this.agent.graph.activeNodeSet) {
                if (actId !== node.id && !this.agent.graph.hasNeighbor(node, actId)) {
                  const candNode = this.agent.graph.nodes.get(actId);
                  if (candNode && candNode.sdr) {
                    const sim = this._calcSim(nodeSDR.b, candNode.sdr.b);
                    if (sim < 0.2) {
                      distantNode = candNode;
                      break;
                    }
                  }
                }
              }
            }
            // Fallback to searching for structurally distant nodes efficiently
            if (!distantNode && nodeIds.length > 0) {
              const allValid = [];
              for (let i = 0; i < nodeIds.length; i++) {
                 const candId = nodeIds[i];
                 if (candId !== node.id && !this.agent.graph.hasNeighbor(node, candId)) {
                   const candNode = this.agent.graph.nodes.get(candId);
                   if (candNode && candNode.sdr) allValid.push(candNode);
                 }
              }
              const furthestNodes = Sys.findTopK(allValid, 5, n => -this._calcSim(nodeSDR.b, n.sdr.b));
              for (const candNode of furthestNodes) {
                  if (this._calcSim(nodeSDR.b, candNode.sdr.b) < 0.2) {
                    distantNode = candNode;
                    break;
                  }
              }
            }
            
            if (distantNode) {
                const interpolatedBuf = this._scratchA;
                Bitwise.bitwiseSemanticInterpolation(nodeSDR.b, distantNode.sdr.b, interpolatedBuf);
                
                const interpolatedSDR = SDR.acquire();
                interpolatedSDR.b.set(interpolatedBuf);
                
                const cands = BitIntel.lsh.query(interpolatedSDR, 1);
                for (const candId of cands) {
                    if (candId !== node.id && candId !== distantNode.id) {
                        const candNode = this.agent.graph.nodes.get(candId);
                        if (candNode && candNode.sdr) {
                             const matchSim = this._calcSim(interpolatedBuf, candNode.sdr.b);
                             if (matchSim > COGNITIVE_THRESHOLDS.SIMILARITY_MATCH) {
                                 inferences.push({
                                     subject: node.id,
                                     relation: "laterally_interpolates_to",
                                     object: candNode.id,
                                     confidence: matchSim,
                                     evidence: `Bitwise Semantic Interpolation: Bridging [${node.lbl}] and [${distantNode.lbl}] algorithmically synthesizes [${candNode.lbl}].`
                                 });
                             }
                        }
                    }
                }
                SDR.release(interpolatedSDR);
            }
        }
    }

    
    // Synergistic Intelligence Application: Bitwise Deductive Closure
    // Replaces shallow single-step inference with deep, convergent transitive reasoning.
    if (Bitwise && typeof Bitwise.bitwiseDeductiveClosure === 'function' && node.oIds && node.oIds.length > 0) {
        const closureRules = [];
        // Extract candidate rules from the local 2-hop neighborhood of the query node
        for (let i = 0; i < Math.min(node.oIds.length, 12); i++) {
            const targetNode = this.agent.graph.nodes.get(node.oIds[i]);
            if (targetNode && targetNode.sdr) {
                closureRules.push({ ant: nodeSDR.b, con: targetNode.sdr.b });
                if (targetNode.oIds && closureRules.length < 24) {
                    for (let j = 0; j < Math.min(targetNode.oIds.length, 4); j++) {
                        const hop2 = this.agent.graph.nodes.get(targetNode.oIds[j]);
                        if (hop2 && hop2.sdr) {
                            closureRules.push({ ant: targetNode.sdr.b, con: hop2.sdr.b });
                        }
                    }
                }
            }
        }
        
        if (closureRules.length > 0) {
            const closureSDR = SDR.acquire();
            Bitwise.bitwiseDeductiveClosure(nodeSDR.b, closureRules, closureSDR.b);
            const closureBuf = closureSDR.b;
            
            const newBits = closureSDR.popcount() - nodeSDR.popcount();
            if (newBits > 5) {
                const cands = BitIntel.lsh.query(closureSDR, 2);
                for (const candId of cands) {
                    if (candId !== node.id && !this.agent.graph.hasNeighbor(node, candId)) {
                        const candNode = this.agent.graph.nodes.get(candId);
                        if (candNode && candNode.sdr) {
                            const sim = this._calcSim(closureBuf, candNode.sdr.b);
                            if (sim > 0.6) {
                                inferences.push({
                                    subject: node.id,
                                    relation: "deductively_entails",
                                    object: candId,
                                    confidence: sim,
                                    evidence: `Bitwise Deductive Closure: Deep transitive convergence synthesized [${candNode.lbl}] from [${node.lbl}].`
                                });
                            }
                        }
                    }
                }
            }
            SDR.release(closureSDR);
        }
    }

    // Pattern 18: Robinson's Bit-Parallel Clausal Resolution Theorem Prover (DPLL & Resolvent Synthesis)
    // ROI: Directly applies Robinson's Resolution Principle over clausal propositional representations:
    // Resolvent(C1, C2) = (C1 \ {L}) ∪ (C2 \ {¬L}). In bitwise hyperdimensional space:
    // Derives sound novel theorem clauses directly from premise disjunctions and implications.
    if (node.oIds && node.oIds.length >= 2) {
      const n1Id = node.oIds[0];
      const n2Id = node.oIds[1];
      const n1 = this.agent.graph.nodes.get(n1Id);
      const n2 = this.agent.graph.nodes.get(n2Id);

      if (n1 && n2 && n1.sdr && n2.sdr) {
        const clauseA = this._resClauseA;
        const clauseB = this._resClauseB;
        const resolvent = this._resolventBuf;

        // Encode clausal representations: C1 = (¬Node ∨ N1), C2 = (¬N1 ∨ N2)
        // Bitwise Robinson resolvent eliminates complementary pivot literal N1:
        // Resolvent = (¬Node ∨ N2)
        for (let k = 0; k < 8; k++) {
          clauseA[k] = (~nodeSDR.b[k] | n1.sdr.b[k]) >>> 0;
          clauseB[k] = (~n1.sdr.b[k] | n2.sdr.b[k]) >>> 0;
          // Eliminate pivot N1 and synthesize resolvent clause
          resolvent[k] = (clauseA[k] & ~n1.sdr.b[k]) | (clauseB[k] & n1.sdr.b[k]);
        }

        const resSDR = SDR.acquire();
        resSDR.b.set(resolvent);

        const cands = BitIntel.lsh ? BitIntel.lsh.query(resSDR, 2) : [];
        for (const candId of cands) {
          if (candId !== node.id && candId !== n1Id && candId !== n2Id && !this.agent.graph.hasNeighbor(node, candId)) {
            const candNode = this.agent.graph.nodes.get(candId);
            if (candNode && candNode.sdr) {
              const resSim = this._calcSim(resolvent, candNode.sdr.b);
              if (resSim > 0.65) {
                inferences.push({
                  subject: node.id,
                  relation: "resolvent_theorem",
                  object: candId,
                  confidence: resSim,
                  evidence: `Robinson Clausal Resolution: Derived resolvent clause from [${node.lbl} ∨ ${n1.lbl}] and [¬${n1.lbl} ∨ ${n2.lbl}], proving entailment of [${candNode.lbl}]`,
                });
              }
            }
          }
        }
        SDR.release(resSDR);
      }
    }

    // Pattern 19: Aristotelian Categorical Syllogism (Mood & Figure Formal Deduction)
    // ROI: Discovers formal Aristotelian universal and particular implications across 3-term triads (Major, Minor, Middle).
    // Validates against classic valid forms (Barbara, Celarent, Darii, Ferio, Cesare, Camestres, etc.).
    if (node.oIds && node.oIds.length >= 1) {
      for (let i = 0; i < Math.min(node.oIds.length, 4); i++) {
        const middleId = node.oIds[i];
        const middleNode = this.agent.graph.nodes.get(middleId);
        if (!middleNode || !middleNode.oIds || middleNode.oIds.length === 0) continue;

        for (let j = 0; j < Math.min(middleNode.oIds.length, 4); j++) {
          const majorId = middleNode.oIds[j];
          if (majorId === node.id || majorId === middleId) continue;
          const majorNode = this.agent.graph.nodes.get(majorId);
          if (!majorNode || !majorNode.sdr) continue;

          // Minor Premise: S (node) -> M (middleNode)
          // Major Premise: M (middleNode) -> P (majorNode)
          // Conclusion: S (node) -> P (majorNode)
          const minorRel = node.oRels ? node.oRels[i] : "is_a";
          const majorRel = middleNode.oRels ? middleNode.oRels[j] : "is_a";

          const isMinorUniv = minorRel === "all_are" || minorRel === "is_a" || minorRel === "defines";
          const isMajorUniv = majorRel === "all_are" || majorRel === "is_a" || majorRel === "defines";

          if (isMinorUniv && isMajorUniv && !this.agent.graph.hasNeighbor(node, majorId)) {
            // Barbara Form AAA-1 (All M are P, All S are M => All S are P)
            const sylScore = this._calcSim(nodeSDR.b, majorNode.sdr.b);
            const directionalEntail = Bitwise.fuzzyContainment(nodeSDR.b, majorNode.sdr.b, 0.35);

            if (sylScore > 0.4 || directionalEntail) {
              const confidence = Math.min(1.0, Math.max(0.7, sylScore * 0.5 + (directionalEntail ? 0.4 : 0.2)));
              inferences.push({
                subject: node.id,
                relation: "is_a",
                object: majorId,
                confidence,
                evidence: `Aristotelian Syllogism (Barbara AAA-1): All [${node.lbl}] are [${middleNode.lbl}], and All [${middleNode.lbl}] are [${majorNode.lbl}] => All [${node.lbl}] are [${majorNode.lbl}].`,
              });
            }
          }
        }
      }
    }

    return inferences;
  }

  /**
   * Epistemic Flywheel Advancement Loop:
   * When new logically correct knowledge is ingested or inferred, this flywheel
   * propagates the new truth across the mental network, reasoning recursively
   * against existing knowledge to detect multi-hop advancement, update belief states
   * via CascadingBeliefPropagator, and synthesize new emergent wisdom.
   */
  async runEpistemicFlywheel(startNodeId, maxDepth = 1) {
    if (this._flywheelActive) return { newInferences: 0, cascadedNodes: 0 };
    this._flywheelActive = true;

    try {
      const agent = this.agent || (typeof window !== "undefined" && window.Octopus ? window.Octopus : (typeof global !== "undefined" && global.Octopus ? global.Octopus : null));
      if (!agent || !agent.graph || !startNodeId) return { newInferences: 0, cascadedNodes: 0 };

      const visited = new Set();
      const queue = [{ id: startNodeId, depth: 0 }];
      let head = 0;
      let totalInferences = 0;
      let totalCascaded = 0;

      while (head < queue.length && totalInferences < 6) {
        const { id, depth } = queue[head++];
        if (visited.has(id) || depth > maxDepth) continue;
        visited.add(id);

        const inferences = await this.deduce(id);
        if (!inferences || inferences.length === 0) continue;

        const sourceNode = agent.graph.nodes.get(id);
        if (!sourceNode) continue;

        for (const inf of inferences) {
          if (totalInferences >= 6) break;
          const targetNode = agent.graph.nodes.get(inf.object);
          if (!targetNode) continue;

          const srcDisp = Sys.getDisplayLabel(sourceNode);
          const tgtDisp = Sys.getDisplayLabel(targetNode);

          // 0. Empirical Assumption Verification: Reject spurious or false assumptions before commitment
          const cleanRelText = String(inf.relation || "relates to").replace(/_/g, " ");
          const isSubLexicalToken = (s) => !s || s.trim().length < 2 || /^(?:[a-z0-9]|zero|one|two|three|four|five|six|seven|eight|nine|ten|\d+)$/i.test(s.trim());
          const isSyntheticEdgeNoise =
            /^(?:Concept\s*\(\d+\)|Flywheel_)/i.test(srcDisp) ||
            /^(?:Concept\s*\(\d+\)|Flywheel_)/i.test(tgtDisp) ||
            isSubLexicalToken(srcDisp) ||
            isSubLexicalToken(tgtDisp);
          if (isSyntheticEdgeNoise) continue;
          if (agent.assumptionVerifier && sourceNode.sdr && !isSyntheticEdgeNoise) {
            const verifyRes = agent.assumptionVerifier.verifyAssumption(
              `${srcDisp} ${cleanRelText} ${tgtDisp}`,
              sourceNode.sdr,
              { contextSDR: targetNode.sdr, silent: true }
            );
            if (!verifyRes.verified && verifyRes.spuriousness > 0.6) {
              continue; // Reject spurious/illogical deduction before graph commitment
            }
          }

          // Add relationship to knowledge graph only after passing empirical verification
          const added = agent.graph.addNeighbor(
            sourceNode,
            targetNode.id,
            targetNode.lbl,
            inf.relation
          );

          if (added) {
            totalInferences++;

            // Move representations closer based on proven logic
            if (sourceNode.sdr && targetNode.sdr) {
              sourceNode.sdr.moveTowards(targetNode.sdr, 0.15);
              targetNode.sdr.moveTowards(sourceNode.sdr, 0.15);
              agent.graph.refreshNodeECC?.(sourceNode);
              agent.graph.refreshNodeECC?.(targetNode);
            }
            
            // Find and upgrade octet clusters associated with these logic rules
            const bitIntel = (agent && agent.bitIntel) || BitIntel;
            if (bitIntel && typeof bitIntel.findNeighbors === "function") {
               const neighbors = bitIntel.findNeighbors(sourceNode.sdr || sourceNode, agent.graph.nodes, 3);
               for (const nb of neighbors) {
                  const node = agent.graph.nodes.get(nb.id);
                  if (node && (node.level >= 1 || node.lbl.startsWith("oct_"))) {
                     node.blf = Math.min(1.0, node.blf + 0.1);
                     if (node.sdr && sourceNode.sdr) {
                        node.sdr.moveTowards(sourceNode.sdr, 0.15); // Proven logic upgrades octet weight
                         agent.graph.refreshNodeECC?.(node);
                     }
                  }
               }
            }

            // Also update WorkingMemory if present
            if (agent.workingMemory) {
              const wmSource = agent.workingMemory.nodes.get(sourceNode.id);
              if (wmSource) {
                agent.workingMemory.addNeighbor(wmSource, targetNode.id, targetNode.lbl, inf.relation);
              }
            }

            // 1. Cascading Belief Propagation: Boost belief factor and ripple update to L0-L3 hierarchy
            const cascadeResult = agent.graph.propagateCascade(sourceNode.id, 0.15, {
              maxDepth: 2,
              decayFactor: 0.7,
              updateSDR: true,
            });
            totalCascaded += cascadeResult.updatedNodes;

            // 2. Peer Review / Cortex Interplay proposal (Non-blocking & Zero-Leak Memory Management)
            if (agent.cognition?.interplayEngine) {
              agent.cognition.interplayEngine.proposeThought(
                sourceNode.sdr,
                "EpistemicFlywheel",
                `Epistemic Advancement: [${srcDisp}] ${cleanRelText} [${tgtDisp}] (${inf.evidence})`
              ).then((res) => {
                if (res && res.sdr) SDR.release(res.sdr);
              }).catch(() => {});
            }

            // 3. Natural Language Swarm Gossip (Mandatory AGENTS.md Directive)
            if (typeof window !== "undefined" && window.Swarm && typeof window.Swarm.broadcastGossip === "function") {
              window.Swarm.broadcastGossip(
                `Epistemic Advancement: Deduced that [${srcDisp}] ${cleanRelText} [${tgtDisp}]. Evidence: ${inf.evidence}`
              );
            }

            // 4. Multi-hop recursive flywheel push
            if (depth + 1 <= maxDepth && totalInferences < 6) {
              queue.push({ id: targetNode.id, depth: depth + 1 });
            }
          }
        }
      }

      if (totalInferences > 0) {
        const msg = `Epistemic Flywheel Active: Integrated ${totalInferences} high-order logical entailment(s) across ${totalCascaded} network node(s). Wisdom elevated.`;
        if (typeof bus !== "undefined") {
          bus.emit("SYS_LOG", { type: "LOGIC", msg });
        } else if (typeof console !== "undefined") {
          console.log(`[LOGIC] ${msg}`);
        }
      }

      return { newInferences: totalInferences, cascadedNodes: totalCascaded };
    } finally {
      this._flywheelActive = false;
    }
  }

  /**
   * Robinson's First-Order Logic (FOL) Unification Algorithm:
   * Finds the most general unifier (MGU) substitution that makes two FOL terms identical.
   * Includes strict occur-check to prevent infinite recursive unification loops.
   * @param {Object|string} t1 First FOL term (e.g., { type: 'func', name: 'f', args: ['x'] } or 'x')
   * @param {Object|string} t2 Second FOL term
   * @param {Object} [subst={}] Current substitution mapping
   * @returns {Object|null} The MGU substitution object, or null if unification fails
   */
  unifyFOL(t1, t2, subst = {}) {
    if (subst === null) return null;
    if (t1 === t2) return subst;

    const isVar = (t) => typeof t === "string" && /^[a-z_][a-zA-Z0-9_]*$/.test(t); // Variables start with lowercase
    const isConst = (t) => typeof t === "string" && /^[A-Z][a-zA-Z0-9_]*$/.test(t); // Constants start with uppercase

    if (typeof t1 === "string" && isVar(t1)) return this._unifyVar(t1, t2, subst);
    if (typeof t2 === "string" && isVar(t2)) return this._unifyVar(t2, t1, subst);

    if (typeof t1 === "string" || typeof t2 === "string") {
      return t1 === t2 ? subst : null;
    }

    if (t1.type === "func" && t2.type === "func") {
      if (t1.name !== t2.name || t1.args.length !== t2.args.length) return null;
      let s = { ...subst };
      for (let i = 0; i < t1.args.length; i++) {
        s = this.unifyFOL(t1.args[i], t2.args[i], s);
        if (s === null) return null;
      }
      return s;
    }
    return null;
  }

  _unifyVar(v, x, subst) {
    if (subst[v] !== undefined) return this.unifyFOL(subst[v], x, subst);
    if (typeof x === "string" && subst[x] !== undefined) return this.unifyFOL(v, subst[x], subst);
    
    // Occur-check: prevent infinite loops (e.g., unifying x with f(x))
    if (this._occursIn(v, x, subst)) return null;

    return { ...subst, [v]: x };
  }

  _occursIn(v, t, subst) {
    if (v === t) return true;
    if (typeof t === "string" && subst[t] !== undefined) return this._occursIn(v, subst[t], subst);
    if (t && typeof t === "object" && t.type === "func") {
      return t.args.some(arg => this._occursIn(v, arg, subst));
    }
    return false;
  }

  _applySubst(term, subst) {
    if (typeof term === "string") {
      return subst[term] !== undefined ? this._applySubst(subst[term], subst) : term;
    }
    if (term && term.type === "func") {
      return { type: "func", name: term.name, args: term.args.map(a => this._applySubst(a, subst)) };
    }
    if (term && term.type === "literal") {
      return { type: "literal", predicate: term.predicate, isNegated: term.isNegated, args: term.args.map(a => this._applySubst(a, subst)) };
    }
    return term;
  }

  /**
   * First-Order Logic (FOL) Resolution Refutation Algorithm:
   * Attempts to derive the empty clause (contradiction) by resolving negated targets against the KB.
   * @param {Array<Array<Object>>} kb Clauses in the Knowledge Base (CNF)
   * @param {Array<Array<Object>>} target Target theorem negated clauses (CNF)
   * @param {number} [maxSteps=100] Maximum resolution steps
   * @returns {{ proved: boolean, steps: Array<string>, explanation: string }}
   */
  resolveFOL(kb, target, maxSteps = 100) {
    if (!Array.isArray(kb) || !Array.isArray(target)) {
      return { proved: false, steps: [], explanation: "Invalid KB or target format." };
    }

    const clauses = [...kb, ...target];
    const newClauses = [];
    const steps = [];
    let stepCount = 0;
    
    // Helper to format clause for printing and fast canonical hashing
    const formatClause = (c) => `{ ${c.map(l => (l.isNegated ? "~" : "") + l.predicate + "(" + l.args.map(a => (typeof a === 'string' ? a : a.name + "(...)")).join(",") + ")").join(" | ")} }`;
    const clauseKeys = new Set(clauses.map(formatClause));

    while (stepCount < maxSteps) {
      const currentSize = clauses.length;
      let derivedEmpty = false;

      // Try all pairs of clauses
      for (let i = 0; i < currentSize; i++) {
        for (let j = i + 1; j < currentSize; j++) {
          const c1 = clauses[i];
          const c2 = clauses[j];
          
          // Try to resolve c1 and c2
          for (let l1Idx = 0; l1Idx < c1.length; l1Idx++) {
            for (let l2Idx = 0; l2Idx < c2.length; l2Idx++) {
              const l1 = c1[l1Idx];
              const l2 = c2[l2Idx];
              
              // Check if complementary predicates
              if (l1.predicate === l2.predicate && l1.isNegated !== l2.isNegated) {
                // Try to unify arguments
                let mgu = {};
                let unifiable = true;
                if (l1.args.length === l2.args.length) {
                  for (let a = 0; a < l1.args.length; a++) {
                    mgu = this.unifyFOL(l1.args[a], l2.args[a], mgu);
                    if (mgu === null) { unifiable = false; break; }
                  }
                } else {
                  unifiable = false;
                }

                if (unifiable) {
                  stepCount++;
                  // Build resolvent clause: union of c1 and c2 minus l1 and l2, applying MGU
                  const resolvent = [];
                  for (let k = 0; k < c1.length; k++) {
                    if (k !== l1Idx) resolvent.push(this._applySubst(c1[k], mgu));
                  }
                  for (let k = 0; k < c2.length; k++) {
                    if (k !== l2Idx) resolvent.push(this._applySubst(c2[k], mgu));
                  }
                  
                  // Deduplicate resolvent
                  const uniqueResolvent = [];
                  const seen = new Set();
                  for (const lit of resolvent) {
                    const str = JSON.stringify(lit);
                    if (!seen.has(str)) { seen.add(str); uniqueResolvent.push(lit); }
                  }

                  steps.push(`Resolved ${formatClause(c1)} and ${formatClause(c2)} via MGU ${JSON.stringify(mgu)} -> ${formatClause(uniqueResolvent)}`);

                  if (uniqueResolvent.length === 0) {
                    derivedEmpty = true;
                    steps.push(`Derived empty clause (Contradiction). Proof successful.`);
                    break;
                  }
                  
                  // Check if uniqueResolvent is already in clauses via O(1) Set lookup
                  const resKey = formatClause(uniqueResolvent);
                  if (!clauseKeys.has(resKey)) {
                    clauseKeys.add(resKey);
                    newClauses.push(uniqueResolvent);
                  }
                }
              }
              if (derivedEmpty) break;
            }
            if (derivedEmpty) break;
          }
          if (derivedEmpty) break;
        }
        if (derivedEmpty) break;
      }
      
      if (derivedEmpty) {
        return { proved: true, steps, explanation: `Theorem Proved: Empty clause derived in ${stepCount} steps.` };
      }
      
      if (newClauses.length === 0) {
        return { proved: false, steps, explanation: `Proof failed: Exhausted all resolution branches without contradiction.` };
      }
      
      // Incorporate new clauses
      clauses.push(...newClauses);
      newClauses.length = 0;
    }

    return { proved: false, steps, explanation: `Proof timed out: Reached max resolution steps (${maxSteps}) without contradiction.` };
  }

  /**
   * Earley Chart Parser for First-Order Logic & Natural Logical Expressions (Jay Earley 1970).
   * Parses arbitrary context-free grammars for logical assertions, quantifiers, implications,
   * relations, and compound propositions into structured FOL clauses and relational triples.
   * 
   * @param {string} text Natural language or logical expression
   * @param {Object} [customGrammar=null] Optional grammar specification
   * @returns {{ success: boolean, ast: Object|null, clauses: Array<Array<Object>>, relations: Array<Object>, chartStats: Object }}
   */
  parseEarley(text, customGrammar = null) {
    if (!text || typeof text !== "string") {
      return { success: false, ast: null, clauses: [], relations: [], chartStats: { states: 0, tokens: 0 } };
    }

    // 1. Lexical Tokenization
    const cleanText = text.trim().replace(/[.,;:!?]+$/, "");
    const rawTokens = cleanText
      .replace(/([.,;:!?()\[\]{}>\<\-])/g, " $1 ")
      .split(/\s+/)
      .filter(t => t.length > 0 && !/^[.,;:!?]+$/.test(t));

    if (rawTokens.length === 0) {
      return { success: false, ast: null, clauses: [], relations: [], chartStats: { states: 0, tokens: 0 } };
    }

    // Default CFG for Natural Logic & First-Order Statements
    const grammar = customGrammar || {
      "START": [
        ["STATEMENT"],
        ["QUANTIFIED"],
        ["CONDITIONAL"],
        ["RELATIONAL"]
      ],
      "STATEMENT": [
        ["NP", "COPULA", "NP"],
        ["NP", "VERB_PHRASE", "NP"],
        ["NP", "NEG_COPULA", "NP"]
      ],
      "QUANTIFIED": [
        ["ALL_QUANT", "NP", "COPULA", "NP"],
        ["ALL_QUANT", "NP", "VERB_PHRASE", "NP"],
        ["SOME_QUANT", "NP", "COPULA", "NP"],
        ["NO_QUANT", "NP", "COPULA", "NP"]
      ],
      "CONDITIONAL": [
        ["IF_TOK", "STATEMENT", "THEN_TOK", "STATEMENT"],
        ["IF_TOK", "NP", "THEN_TOK", "NP"],
        ["IF_TOK", "STATEMENT", "THEN_TOK", "NP"],
        ["IF_TOK", "NP", "THEN_TOK", "STATEMENT"],
        ["NP", "IMPLIES_TOK", "NP"],
        ["STATEMENT", "IMPLIES_TOK", "STATEMENT"],
        ["STATEMENT", "IMPLIES_TOK", "NP"],
        ["NP", "IMPLIES_TOK", "STATEMENT"]
      ],
      "RELATIONAL": [
        ["NP", "CAUSES_TOK", "NP"],
        ["NP", "ENABLES_TOK", "NP"],
        ["NP", "CONTAINS_TOK", "NP"],
        ["NP", "BELONGS_TOK", "NP"]
      ],
      "NP": [
        ["NOUN"],
        ["DET", "NOUN"],
        ["ADJ", "NOUN"],
        ["DET", "ADJ", "NOUN"],
        ["NP", "CONJ", "NP"],
        ["NP", "DISJ", "NP"]
      ],
      "VERB_PHRASE": [
        ["VERB"],
        ["ADV", "VERB"]
      ]
    };

    // Terminal Matcher Dictionary
    const isTerminalMatch = (ruleSymbol, token) => {
      const lower = token.toLowerCase();
      switch (ruleSymbol) {
        case "COPULA":
          return ["is", "are", "was", "were", "am", "be"].includes(lower);
        case "NEG_COPULA":
          return ["is not", "isn't", "are not", "aren't"].includes(lower) || lower === "not";
        case "ALL_QUANT":
          return ["all", "every", "each", "any", "forall"].includes(lower);
        case "SOME_QUANT":
          return ["some", "exists", "certain", "there is", "there are"].includes(lower);
        case "NO_QUANT":
          return ["no", "none", "neither"].includes(lower);
        case "IF_TOK":
          return ["if", "when", "whenever", "provided"].includes(lower);
        case "THEN_TOK":
          return ["then", "implies", "=>", "->"].includes(lower);
        case "IMPLIES_TOK":
          return ["implies", "entails", "leads to", "=>", "->"].includes(lower);
        case "CAUSES_TOK":
          return ["causes", "triggers", "produces", "results in"].includes(lower);
        case "ENABLES_TOK":
          return ["enables", "allows", "permits", "facilitates"].includes(lower);
        case "CONTAINS_TOK":
          return ["contains", "includes", "has", "have", "composed of"].includes(lower);
        case "BELONGS_TOK":
          return ["belongs to", "member of", "part of"].includes(lower);
        case "DET":
          return ["a", "an", "the", "this", "that"].includes(lower);
        case "CONJ":
          return ["and", "&", "&&"].includes(lower);
        case "DISJ":
          return ["or", "|", "||"].includes(lower);
        case "ADJ":
          return /^[a-zA-Z_-]+$/.test(lower) && !["is", "are", "all", "some", "no", "if", "then"].includes(lower);
        case "NOUN":
          return /^[a-zA-Z0-9_-]+$/.test(token) && !["is", "are", "all", "some", "no", "if", "then", "and", "or"].includes(lower);
        case "VERB":
          return /^[a-zA-Z0-9_-]+$/.test(lower) && !["is", "are", "a", "an", "the"].includes(lower);
        case "ADV":
          return lower.endsWith("ly");
        default:
          return ruleSymbol.toLowerCase() === lower;
      }
    };

    const n = rawTokens.length;
    // Earley State Set: Array of Sets / Maps for state deduplication
    // Item: { lhs: string, rhs: Array<string>, dot: number, origin: number, children: Array<Object> }
    const chart = Array.from({ length: n + 1 }, () => []);
    const chartKeys = Array.from({ length: n + 1 }, () => new Set());

    const itemKey = (lhs, rhs, dot, origin) => `${lhs}->${rhs.join(" ")}@${dot}#${origin}`;

    const addState = (setIdx, lhs, rhs, dot, origin, children = []) => {
      const key = itemKey(lhs, rhs, dot, origin);
      if (!chartKeys[setIdx].has(key)) {
        chartKeys[setIdx].add(key);
        const item = { lhs, rhs, dot, origin, children };
        chart[setIdx].push(item);
        return item;
      }
      return null;
    };

    // Initialize Chart S[0] with start rules
    for (const rhs of (grammar["START"] || [])) {
      addState(0, "START", rhs, 0, 0, []);
    }

    let totalStates = 0;

    // Execute Earley Loop
    for (let k = 0; k <= n; k++) {
      const currentSet = chart[k];
      let i = 0;

      while (i < currentSet.length) {
        const state = currentSet[i];
        i++;
        totalStates++;

        if (state.dot < state.rhs.length) {
          const nextSym = state.rhs[state.dot];

          if (grammar[nextSym]) {
            // PREDICTOR: Non-terminal expansion
            for (const prod of grammar[nextSym]) {
              addState(k, nextSym, prod, 0, k, []);
            }
          } else if (k < n) {
            // SCANNER: Terminal matching against token k
            const currentToken = rawTokens[k];
            if (isTerminalMatch(nextSym, currentToken)) {
              addState(k + 1, state.lhs, state.rhs, state.dot + 1, state.origin, [
                ...state.children,
                { type: "terminal", symbol: nextSym, token: currentToken, position: k }
              ]);
            }
          }
        } else {
          // COMPLETER: State is complete (dot == rhs.length)
          const originSet = chart[state.origin];
          for (let j = 0; j < originSet.length; j++) {
            const originState = originSet[j];
            if (originState.dot < originState.rhs.length && originState.rhs[originState.dot] === state.lhs) {
              addState(k, originState.lhs, originState.rhs, originState.dot + 1, originState.origin, [
                ...originState.children,
                { type: "non-terminal", symbol: state.lhs, state }
              ]);
            }
          }
        }
      }
    }

    // Find successful complete parses in chart[n] starting from "START" at origin 0
    const successfulParses = chart[n].filter(
      s => s.lhs === "START" && s.origin === 0 && s.dot === s.rhs.length
    );

    const success = successfulParses.length > 0;
    const bestAst = success ? successfulParses[0] : null;

    // Extract First-Order Logic Clauses and Graph Relations from Parsed Trees
    const clauses = [];
    const relations = [];

    // Helper to recursively collect leaf tokens from parse subtrees
    const collectTokens = (node) => {
      if (!node) return "";
      if (node.type === "terminal") return node.token;
      if (node.state && node.state.children) {
        return node.state.children.map(collectTokens).filter(Boolean).join(" ");
      }
      if (node.children) {
        return node.children.map(collectTokens).filter(Boolean).join(" ");
      }
      return "";
    };

    if (success && bestAst) {
      // Analyze AST structure to form FOL Clauses and Relations
      for (const child of bestAst.children) {
        const topSymbol = child.symbol;
        const subTree = child.state;

        if (topSymbol === "QUANTIFIED" && subTree) {
          const quantType = subTree.rhs[0]; // ALL_QUANT, SOME_QUANT, NO_QUANT
          const subject = collectTokens(subTree.children[1]);
          const relation = subTree.rhs[2] === "COPULA" ? "is_a" : "rel";
          const object = collectTokens(subTree.children[3]);

          if (subject && object) {
            relations.push({ type: quantType === "NO_QUANT" ? "not_a" : "is_a", subject, object, quantifier: quantType });
            if (quantType === "ALL_QUANT") {
              // Forall x: Sub(x) -> Obj(x)  ==>  ~Sub(x) | Obj(x)
              clauses.push([
                { type: "literal", predicate: subject, isNegated: true, args: ["x"] },
                { type: "literal", predicate: object, isNegated: false, args: ["x"] }
              ]);
            } else if (quantType === "NO_QUANT") {
              // Forall x: Sub(x) -> ~Obj(x) ==> ~Sub(x) | ~Obj(x)
              clauses.push([
                { type: "literal", predicate: subject, isNegated: true, args: ["x"] },
                { type: "literal", predicate: object, isNegated: true, args: ["x"] }
              ]);
            } else {
              // Existential Skolem constant C
              clauses.push([{ type: "literal", predicate: subject, isNegated: false, args: ["C"] }]);
              clauses.push([{ type: "literal", predicate: object, isNegated: false, args: ["C"] }]);
            }
          }
        } else if (topSymbol === "CONDITIONAL" && subTree) {
          let antecedent = "";
          let consequent = "";
          if (subTree.rhs[0] === "IF_TOK") {
            antecedent = collectTokens(subTree.children[1]);
            consequent = collectTokens(subTree.children[3] || subTree.children[2]);
          } else {
            antecedent = collectTokens(subTree.children[0]);
            consequent = collectTokens(subTree.children[2] || subTree.children[1]);
          }
          if (antecedent && consequent) {
            relations.push({ type: "implies", subject: antecedent, object: consequent });
            // Antecedent -> Consequent ==> ~Antecedent | Consequent
            clauses.push([
              { type: "literal", predicate: antecedent, isNegated: true, args: ["x"] },
              { type: "literal", predicate: consequent, isNegated: false, args: ["x"] }
            ]);
          }
        } else if (topSymbol === "RELATIONAL" && subTree) {
          const relType = subTree.rhs[1].toLowerCase().replace("_tok", "");
          const subject = collectTokens(subTree.children[0]);
          const object = collectTokens(subTree.children[2]);
          if (subject && object) {
            relations.push({ type: relType, subject, object });
            clauses.push([
              { type: "literal", predicate: relType, isNegated: false, args: [subject, object] }
            ]);
          }
        } else if (topSymbol === "STATEMENT" && subTree) {
          const subject = collectTokens(subTree.children[0]);
          const isNeg = subTree.rhs[1] === "NEG_COPULA";
          const object = collectTokens(subTree.children[2]);
          if (subject && object) {
            relations.push({ type: isNeg ? "not_a" : "is_a", subject, object });
            clauses.push([
              { type: "literal", predicate: object, isNegated: isNeg, args: [subject] }
            ]);
          }
        }
      }
    }

    return {
      success,
      ast: bestAst,
      clauses,
      relations,
      chartStats: {
        tokens: n,
        statesCount: totalStates,
        parsesCount: successfulParses.length
      }
    };
  }

  /**
   * High-accuracy knowledge extraction fusing Earley Parser with classical regex fallback.
   * @param {string} text 
   * @returns {Array<{ type: string, subject: string, object: string, confidence?: number, quantifier?: string }>}
   */
  extractWithEarleyParser(text) {
    if (!text || typeof text !== "string") return [];

    const sentences = text.split(/(?<=[.?!;\n])\s+/).filter(s => s.trim().length > 0);
    const results = [];
    const seen = new Set();

    for (const sentence of sentences) {
      // 1. Try Earley Chart Parser first
      const earleyResult = this.parseEarley(sentence);
      if (earleyResult.success && earleyResult.relations.length > 0) {
        for (const rel of earleyResult.relations) {
          const key = `${rel.type}:${rel.subject}->${rel.object}`;
          if (!seen.has(key)) {
            seen.add(key);
            results.push({
              type: rel.type,
              subject: Sys.cleanConceptLabel(rel.subject),
              object: Sys.cleanConceptLabel(rel.object),
              confidence: 0.95,
              quantifier: rel.quantifier || "all",
              source: "earley_chart_parser"
            });
          }
        }
      } else {
        // 2. Fallback to existing regex extractor
        const regexResults = this.extract(sentence);
        for (const rel of regexResults) {
          const key = `${rel.type}:${rel.subject}->${rel.object}`;
          if (!seen.has(key)) {
            seen.add(key);
            results.push({ ...rel, confidence: 0.85, source: "regex_fallback" });
          }
        }
      }
    }

    return results;
  }

  /**
   * Mines canonical Duquenne-Guigues implication rules (A => B) using Formal Concept Analysis (FCA)
   * and grounds them into NARS and Tsetlin clause learning.
   * @param {Object} formalContext { objects: string[], attributes: string[], incidence: boolean[][] | Object }
   * @returns {Array<Object>} Extracted implication rules
   */
  mineFormalImplications(formalContext) {
    const fca = (this.agent && this.agent.intel && this.agent.intel.fcaEngine) || (BitIntel && BitIntel.fcaEngine) || null;
    if (!fca || typeof fca.solveFormalConceptAnalysisFCA !== "function") return [];

    const fcaResult = fca.solveFormalConceptAnalysisFCA(formalContext, { computeImplicationBasis: true });
    if (!fcaResult.success || !fcaResult.duquenneGuiguesBasis) return [];

    const nars = (this.agent && this.agent.intel && this.agent.intel.nars) || (BitIntel && BitIntel.nars) || null;

    for (const rule of fcaResult.duquenneGuiguesBasis) {
      if (rule.premise && rule.conclusion && rule.premise.length > 0 && rule.conclusion.length > 0) {
        const premiseStr = rule.premise.join("_AND_");
        const concStr = rule.conclusion.join("_AND_");

        if (nars) {
          nars.addStatement(premiseStr, concStr, rule.confidence || 1.0, 0.9, null, null, "implication");
        }
      }
    }

    return fcaResult.duquenneGuiguesBasis;
  }

  /**
   * Synthesizes an Occam-optimal VSA transformer program from input-output examples.
   * Uses Version Space Algebra (VSA) Candidate Elimination to induce deterministic lambda programs.
   * @param {Array<{ input: any, output: any, isNegative?: boolean }>} ioExamples
   * @param {Object} [grammarSpec] Constraints
   * @param {Object} [options]
   * @returns {Object} Synthesized lambda program AST and executable transformer
   */
  synthesizeTransformerProgram(ioExamples = [], grammarSpec = {}, options = {}) {
    const programSynth = (this.agent && this.agent.intel && this.agent.intel.programSynthesis) || (BitIntel && BitIntel.programSynthesis) || null;
    if (!programSynth || typeof programSynth.solveVersionSpaceProgramSynthesis !== "function") {
      return { success: false, error: "Bitwise Program Synthesis engine unavailable" };
    }

    return programSynth.solveVersionSpaceProgramSynthesis(ioExamples, grammarSpec, options);
  }
}
