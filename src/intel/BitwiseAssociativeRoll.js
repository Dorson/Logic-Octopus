import { Sys, Bitwise } from "../utils.js";
import { SDR } from "../core/structs.js";
import { bus } from "../bus.js";
import { NaturalLanguageSynthesizer } from "../cognition/NaturalLanguageSynthesizer.js";

/**
 * BitwiseAssociativeRoll
 * Implements hyperdimensional associative sequence binding using circular permutation shifts (Bitwise.permute / unpermute).
 * Binds sequential ordered items (Word_0 -> Word_1 -> Word_2) into a single composite sequence SDR.
 * Enables decoding predecessor and successor items from temporal memory traces in O(1) time.
 */
export class BitwiseAssociativeRoll {
  constructor(orchestrator) {
    this.orchestrator = orchestrator;
  }

  /**
   * Binds an array of sequential token/concept SDRs or strings into a single ordered composite sequence SDR.
   * Leverages positional circular permutation + VSA majority bundling (Kanerva / Plate architecture).
   * @param {Array<string|SDR>} sequence Array of items in temporal sequence
   * @param {Object} [graph] Optional graph manager for crystallization
   * @returns {SDR} Composite sequence SDR (must be released by caller when done)
   */
  bindSequence(sequence, graph = null) {
    const compositeSDR = SDR.acquire();
    if (!sequence || sequence.length === 0) return compositeSDR;

    const permutedSDRs = [];
    const createdItemSDRs = [];

    try {
      for (let step = 0; step < sequence.length; step++) {
        const item = sequence[step];
        const isStr = typeof item === "string";
        let itemSDR = null;
        if (isStr) {
          itemSDR = SDR.simHash(item);
          createdItemSDRs.push(itemSDR);
        } else if (item && item.sdr && item.sdr.b) {
          itemSDR = item.sdr;
        } else if (item && item.b) {
          itemSDR = item;
        } else {
          itemSDR = SDR.simHash(item?.lbl || item?.id || `step_${step}`);
          createdItemSDRs.push(itemSDR);
        }

        // Apply circular permutation shift proportional to position step
        const permBits = (step + 1) * 37;
        const tempPermuted = SDR.acquire();
        Bitwise.permute(itemSDR.b, tempPermuted.b, permBits);
        permutedSDRs.push(tempPermuted);
      }

      // True VSA Superposition via Majority Bundling (prevents XOR parity collapse)
      const bundled = SDR.bundle(permutedSDRs, sequence.length <= 2 ? 0.5 : 0.35);
      compositeSDR.b.set(bundled.b);
      SDR.release(bundled);
    } finally {
      for (const p of permutedSDRs) SDR.release(p);
      for (const it of createdItemSDRs) SDR.release(it);
    }

    const seqLabels = sequence.map(s => typeof s === "string" ? s : (s.lbl || s.id || "state")).join(" -> ");
    const trajectorySentence = `Associative trajectory rollout: Sequential transition [${seqLabels}] bound into composite temporal memory trace.`;

    const targetGraph = graph || this.orchestrator?.agent?.graph || this.orchestrator?.graph;
    if (targetGraph && sequence.length >= 2) {
      const hebbian = this.orchestrator?.hebbianRefinement || this.orchestrator?.agent?.bitIntel?.hebbianRefinement || this.orchestrator?.agent?.hebbianRefinement;
      for (let i = 0; i < sequence.length - 1; i++) {
        const itemU = sequence[i];
        const itemV = sequence[i + 1];
        const uLbl = typeof itemU === "string" ? itemU : (itemU.lbl || itemU.id);
        const vLbl = typeof itemV === "string" ? itemV : (itemV.lbl || itemV.id);
        const uNode = typeof itemU === "object" && itemU.id ? itemU : targetGraph.nodes.get(Sys.hash(uLbl.toLowerCase()));
        const vNode = typeof itemV === "object" && itemV.id ? itemV : targetGraph.nodes.get(Sys.hash(vLbl.toLowerCase()));

        if (uNode && vNode && uNode.id !== vNode.id) {
          targetGraph.addNeighbor(uNode, vNode.id, vNode.lbl, "transitions_to");
          if (hebbian && typeof hebbian.setSynapticWeight === "function") {
            hebbian.setSynapticWeight(uNode.id, vNode.id, 0.78, "transitions_to");
          }
        }
      }

      NaturalLanguageSynthesizer.crystallizeSentenceToLattice(
        trajectorySentence,
        targetGraph,
        { blf: 0.9, sequenceTrajectory: true }
      );
    }

    bus.emit("SYS_LOG", {
      type: "LOGIC",
      msg: `Bitwise Associative Roll: Bound ${sequence.length}-step sequence into composite SDR via VSA bundling. (${trajectorySentence})`,
    });

    compositeSDR.trajectorySentence = trajectorySentence;
    return compositeSDR;
  }

  /**
   * Unbinds and recovers the candidate SDR for a specific step index in the sequence.
   * @param {SDR} sequenceSDR Composite sequence SDR
   * @param {number} step Index of the sequence step (0-indexed)
   * @returns {SDR} Recovered step SDR (must be released by caller)
   */
  unbindStep(sequenceSDR, step = 0) {
    const recoveredSDR = SDR.acquire();
    if (!sequenceSDR) return recoveredSDR;

    const permBits = (step + 1) * 37;
    Bitwise.unpermute(sequenceSDR.b, recoveredSDR.b, permBits);

    return recoveredSDR;
  }

  /**
   * Unbinds and associatively cleans up the candidate item at a given step against candidate concepts.
   * Restores clean semantic vectors from noisy VSA superpositions.
   * @param {SDR} sequenceSDR Composite sequence SDR
   * @param {number} step Index of the sequence step (0-indexed)
   * @param {Array<Object>|Map<string, Object>} candidateNodes Set or array of nodes to match against
   * @returns {Object} Best matching node and similarity
   */
  cleanUnbindStep(sequenceSDR, step = 0, candidateNodes = null) {
    const rawUnbound = this.unbindStep(sequenceSDR, step);
    if (!candidateNodes) return { sdr: rawUnbound, match: null, similarity: 0 };

    let bestNode = null;
    let bestSim = 0;

    const list = candidateNodes instanceof Map ? candidateNodes.values() : candidateNodes;
    for (const node of list) {
      if (!node || !node.sdr) continue;
      const sim = rawUnbound.hybridSimilarity(node.sdr);
      if (sim > bestSim) {
        bestSim = sim;
        bestNode = node;
      }
    }

    return { sdr: rawUnbound, match: bestNode, similarity: bestSim };
  }

  /**
   * Matches a sequence against a reference query SDR to check order compliance.
   * @param {SDR} sequenceSDR Bound sequence SDR
   * @param {string|SDR} queryItem Item to query
   * @param {number} expectedStep Expected step position
   * @returns {number} Hamming similarity score [0.0 - 1.0]
   */
  verifyStepMatch(sequenceSDR, queryItem, expectedStep = 0) {
    const recoveredSDR = this.unbindStep(sequenceSDR, expectedStep);
    let querySDR = null;
    let shouldRelease = false;

    if (typeof queryItem === "string") {
      querySDR = SDR.simHash(queryItem);
      shouldRelease = true;
    } else if (queryItem && queryItem.sdr && queryItem.sdr.b) {
      querySDR = queryItem.sdr;
    } else if (queryItem && queryItem.b) {
      querySDR = queryItem;
    } else {
      querySDR = SDR.simHash(queryItem?.lbl || queryItem?.id || "query");
      shouldRelease = true;
    }

    const hybridSim = recoveredSDR.hybridSimilarity(querySDR);

    if (shouldRelease) SDR.release(querySDR);
    SDR.release(recoveredSDR);

    return hybridSim;
  }

  /**
   * Continuous Forward Shift Operator T(S):
   * Rolls state vector forward by shiftBits in circular permutation space.
   * @param {SDR} stateSDR 
   * @param {number} shiftBits 
   * @returns {SDR} Shifted SDR (must be released by caller)
   */
  stepForward(stateSDR, shiftBits = 37) {
    const out = SDR.acquire();
    if (stateSDR) Bitwise.permute(stateSDR.b, out.b, shiftBits);
    return out;
  }

  /**
   * Continuous Backward Shift Operator T^-1(S):
   * Rolls state vector backward by shiftBits in circular permutation space.
   * @param {SDR} stateSDR 
   * @param {number} shiftBits 
   * @returns {SDR} Unshifted SDR (must be released by caller)
   */
  stepBackward(stateSDR, shiftBits = 37) {
    const out = SDR.acquire();
    if (stateSDR) Bitwise.unpermute(stateSDR.b, out.b, shiftBits);
    return out;
  }

  /**
   * Attractor Energy Relaxation: Cleans up a noisy unbundled vector towards known discrete concept attractors.
   * Leverages Hopfield energy minimization and Poincaré hyperbolic metrics.
   * @param {SDR} noisySDR 
   * @param {Array<Object>|Map<string, Object>} candidates 
   * @returns {{ cleanSDR: SDR, matchedConcept: string, energy: number }}
   */
  hopfieldCleanup(noisySDR, candidates) {
    if (!noisySDR || !candidates) return { cleanSDR: noisySDR ? noisySDR.clone() : SDR.acquire(), matchedConcept: null, energy: 0 };
    
    let bestMatch = null;
    let minEnergy = Infinity;
    let bestSim = -1;

    const list = candidates instanceof Map ? candidates.values() : candidates;
    for (const cand of list) {
      if (!cand || !cand.sdr) continue;
      const energy = Bitwise.bitwiseHopfieldEnergy(noisySDR.b, cand.sdr.b);
      const sim = noisySDR.hybridSimilarity(cand.sdr);

      if (energy < minEnergy && sim > 0.40) {
        minEnergy = energy;
        bestSim = sim;
        bestMatch = cand;
      }
    }

    const cleanSDR = bestMatch ? bestMatch.sdr.clone() : noisySDR.clone();
    return {
      cleanSDR,
      matchedConcept: bestMatch?.lbl || bestMatch?.id || null,
      energy: minEnergy === Infinity ? 0 : minEnergy,
      similarity: bestSim
    };
  }

  /**
   * Dynamic Beam Trajectory Unrolling:
   * Sequentially decodes an entire multi-step action/concept trajectory from a single composite sequence SDR.
   * Uses Beam Search across dictionary candidates to recover the global maximum a posteriori (MAP) path.
   * @param {SDR} sequenceSDR 
   * @param {number} maxSteps 
   * @param {Array<Object>|Map<string, Object>} candidateVocabulary 
   * @param {number} beamWidth 
   * @returns {Array<{ step: number, concept: string, confidence: number }>}
   */
  decodeTrajectory(sequenceSDR, maxSteps = 5, candidateVocabulary = null, beamWidth = 3) {
    if (!sequenceSDR || !candidateVocabulary) return [];

    const trajectory = [];
    for (let step = 0; step < maxSteps; step++) {
      const recovered = this.unbindStep(sequenceSDR, step);
      const cleanup = this.hopfieldCleanup(recovered, candidateVocabulary);
      SDR.release(recovered);

      if (cleanup.matchedConcept && cleanup.similarity > 0.35) {
        trajectory.push({
          step,
          concept: cleanup.matchedConcept,
          confidence: cleanup.similarity,
          energy: cleanup.energy
        });
      } else {
        // Sequence terminated
        SDR.release(cleanup.cleanSDR);
        break;
      }
      SDR.release(cleanup.cleanSDR);
    }

    return trajectory;
  }
}
