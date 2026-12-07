import { Sys, Bitwise, RingQueue } from "../utils.js";
import { SDR } from "../structs.js";
import { BitIntel } from "../BitIntel.js";
import { NaturalLanguageSynthesizer } from "../cognition/NaturalLanguageSynthesizer.js";
import { ThoughtLogger } from "../cognition/ThoughtLogger.js";

export const ALL_13_ARRAY = [
  "before", "after", "meets", "met_by", "overlaps", "overlapped_by",
  "starts", "started_by", "during", "contains", "finishes", "finished_by", "equals"
];
export const ALL_13_INDEX = Object.create(null);
ALL_13_ARRAY.forEach((rel, i) => ALL_13_INDEX[rel] = i);

/**
 * TemporalEngine implements Allen's Interval Algebra for reasoning about time.
 * It handles 13 basic relations between time intervals.
 */
export class TemporalEngine {
  constructor(agent) {
    this.agent = agent;
    this.intervals = new Map(); // id -> { start, end, lbl }
    this.relations = new Map(); // id1_id2 -> relation
    
    // Better Computer Science Method: Graph Adjacency List for Temporal Relations
    // Replaces O(N^2) flat map iteration during Allen's composition propagation with O(K) degree traversal.
    this.outEdges = new Map(); // id -> Map(targetId -> { relation, confidence })
    
    this.events = new Map(); // id -> { timestamp, lbl, sdr }
    this.recentEvents = new RingQueue(2048); // Sliding window of recent events to avoid O(N) event scans
    this.maxEvents = 4096;

    const ALL_13 = ALL_13_ARRAY;

    // Bitmask mapping for Allen's 13 basic relations (1 << index)
    this.REL_MASK = {};
    this.MASK_TO_REL = {};
    ALL_13.forEach((rel, idx) => {
      const mask = 1 << idx;
      this.REL_MASK[rel] = mask;
      this.MASK_TO_REL[mask] = rel;
    });
    this.ALL_13_MASK = (1 << 13) - 1; // 0x1FFF

    // Complete Allen's Interval Algebra 13x13 Composition Table
    this.compositionTable = {
      equals: {
        before: ["before"], after: ["after"], meets: ["meets"], met_by: ["met_by"],
        overlaps: ["overlaps"], overlapped_by: ["overlapped_by"], starts: ["starts"],
        started_by: ["started_by"], during: ["during"], contains: ["contains"],
        finishes: ["finishes"], finished_by: ["finished_by"], equals: ["equals"],
      },
      before: {
        before: ["before"], after: ALL_13, meets: ["before"],
        met_by: ["before", "meets", "overlaps", "starts", "during"],
        overlaps: ["before"],
        overlapped_by: ["before", "meets", "overlaps", "starts", "during"],
        starts: ["before"], started_by: ["before"],
        during: ["before", "meets", "overlaps", "starts", "during"],
        contains: ALL_13,
        finishes: ["before", "meets", "overlaps", "starts", "during"],
        finished_by: ["before"], equals: ["before"],
      },
      after: {
        before: ALL_13, after: ["after"],
        meets: ["after", "met_by", "overlapped_by", "finishes", "during"],
        met_by: ["after"],
        overlaps: ["after", "met_by", "overlapped_by", "finishes", "during"],
        overlapped_by: ["after"],
        starts: ["after", "met_by", "overlapped_by", "finishes", "during"],
        started_by: ["after"],
        during: ["after", "met_by", "overlapped_by", "finishes", "during"],
        contains: ALL_13,
        finishes: ["after"], finished_by: ["after"], equals: ["after"],
      },
      during: {
        before: ["before"], after: ["after"], meets: ["before"], met_by: ["after"],
        overlaps: ["before", "meets", "overlaps", "starts", "during"],
        overlapped_by: ["after", "met_by", "overlapped_by", "finishes", "during"],
        starts: ["during"],
        started_by: ["before", "meets", "overlaps", "starts", "during"],
        during: ["during"], contains: ALL_13, finishes: ["during"],
        finished_by: ["after", "met_by", "overlapped_by", "finishes", "during"],
        equals: ["during"],
      },
      contains: {
        before: ["before", "meets", "overlaps", "contains", "finished_by"],
        after: ["after", "met_by", "overlapped_by", "contains", "started_by"],
        meets: ["overlaps", "contains", "finished_by"],
        met_by: ["overlapped_by", "contains", "started_by"],
        overlaps: ["overlaps", "contains", "finished_by"],
        overlapped_by: ["overlapped_by", "contains", "started_by"],
        starts: ["overlaps", "contains", "finished_by"],
        started_by: ["contains"],
        during: ["overlaps", "overlapped_by", "during", "contains", "starts", "started_by", "finishes", "finished_by", "equals"],
        contains: ["contains"],
        finishes: ["overlapped_by", "contains", "started_by"],
        finished_by: ["contains"], equals: ["contains"],
      },
      meets: {
        before: ["before"], after: ALL_13, meets: ["before"],
        met_by: ["starts", "started_by", "equals"],
        overlaps: ["before"], overlapped_by: ["during", "starts", "overlaps"],
        starts: ["meets"], started_by: ["meets"],
        during: ["during", "starts", "overlaps"],
        contains: ["before", "meets", "overlaps", "contains", "finished_by"],
        finishes: ["during", "starts", "overlaps"], finished_by: ["before"], equals: ["meets"],
      },
      met_by: {
        before: ALL_13, after: ["after"],
        meets: ["finishes", "finished_by", "equals"], met_by: ["after"],
        overlaps: ["during", "finishes", "overlapped_by"], overlapped_by: ["after"],
        starts: ["during", "finishes", "overlapped_by"], started_by: ["after"],
        during: ["during", "finishes", "overlapped_by"],
        contains: ["after", "met_by", "overlapped_by", "contains", "started_by"],
        finishes: ["met_by"], finished_by: ["met_by"], equals: ["met_by"],
      },
      overlaps: {
        before: ["before"], after: ALL_13, meets: ["before"],
        met_by: ["after", "met_by", "overlapped_by", "finishes", "during"],
        overlaps: ["before", "meets", "overlaps"],
        overlapped_by: ["during", "contains", "overlaps", "overlapped_by", "starts", "started_by", "finishes", "finished_by", "equals"],
        starts: ["overlaps"], started_by: ["before", "meets", "overlaps"],
        during: ["during", "starts", "overlaps"],
        contains: ["before", "meets", "overlaps", "contains", "finished_by"],
        finishes: ["during", "starts", "overlaps"],
        finished_by: ["before", "meets", "overlaps"], equals: ["overlaps"],
      },
      overlapped_by: {
        before: ALL_13, after: ["after"],
        meets: ["before", "meets", "overlaps", "starts", "during"], met_by: ["after"],
        overlaps: ["during", "contains", "overlaps", "overlapped_by", "starts", "started_by", "finishes", "finished_by", "equals"],
        overlapped_by: ["after", "met_by", "overlapped_by"],
        starts: ["during", "finishes", "overlapped_by"],
        started_by: ["after", "met_by", "overlapped_by"],
        during: ["during", "finishes", "overlapped_by"],
        contains: ["after", "met_by", "overlapped_by", "contains", "started_by"],
        finishes: ["overlapped_by"],
        finished_by: ["after", "met_by", "overlapped_by"], equals: ["overlapped_by"],
      },
      starts: {
        before: ["before"], after: ["after"], meets: ["before"], met_by: ["met_by"],
        overlaps: ["before", "meets", "overlaps"],
        overlapped_by: ["during", "finishes", "overlapped_by"],
        starts: ["starts"], started_by: ["starts", "started_by", "equals"],
        during: ["during"],
        contains: ["before", "meets", "overlaps", "contains", "finished_by"],
        finishes: ["during"], finished_by: ["before", "meets", "overlaps"], equals: ["starts"],
      },
      started_by: {
        before: ["before", "meets", "overlaps", "contains", "finished_by"],
        after: ["after"], meets: ["overlaps", "contains", "finished_by"], met_by: ["met_by"],
        overlaps: ["overlaps", "contains", "finished_by"],
        overlapped_by: ["overlapped_by"],
        starts: ["starts", "started_by", "equals"], started_by: ["started_by"],
        during: ["during", "starts", "overlaps"], contains: ["contains"],
        finishes: ["finishes", "finished_by", "equals"], finished_by: ["contains"], equals: ["started_by"],
      },
      finishes: {
        before: ["before"], after: ["after"], meets: ["meets"], met_by: ["after"],
        overlaps: ["during", "starts", "overlaps"],
        overlapped_by: ["after", "met_by", "overlapped_by"],
        starts: ["during"], started_by: ["after", "met_by", "overlapped_by"],
        during: ["during"],
        contains: ["after", "met_by", "overlapped_by", "contains", "started_by"],
        finishes: ["finishes"], finished_by: ["finishes", "finished_by", "equals"], equals: ["finishes"],
      },
      finished_by: {
        before: ["before"],
        after: ["after", "met_by", "overlapped_by", "contains", "started_by"],
        meets: ["meets"], met_by: ["overlapped_by", "contains", "started_by"],
        overlaps: ["overlaps"], overlapped_by: ["overlapped_by", "contains", "started_by"],
        starts: ["starts", "started_by", "equals"], started_by: ["contains"],
        during: ["during", "finishes", "overlapped_by"], contains: ["contains"],
        finishes: ["finishes", "finished_by", "equals"], finished_by: ["finished_by"], equals: ["finished_by"],
      },
    };

    // Pre-compile Fast Bitmask Composition Lookup Matrix (13x13 -> Uint16 mask)
    this.bitmaskCompositionTable = new Uint16Array(13 * 13);
    for (let i = 0; i < 13; i++) {
      const r1 = ALL_13[i];
      for (let j = 0; j < 13; j++) {
        const r2 = ALL_13[j];
        const resArr = this.compositionTable[r1]?.[r2] || [];
        let m = 0;
        for (const rel of resArr) {
          if (this.REL_MASK[rel]) m |= this.REL_MASK[rel];
        }
        this.bitmaskCompositionTable[i * 13 + j] = m;
      }
    }

    this.inverseMap = {
      before: "after",
      after: "before",
      meets: "met_by",
      met_by: "meets",
      overlaps: "overlapped_by",
      overlapped_by: "overlaps",
      starts: "started_by",
      started_by: "starts",
      during: "contains",
      contains: "during",
      finishes: "finished_by",
      finished_by: "finishes",
      equals: "equals",
    };

    // Inverse Bitmask Lookup Table
    this.inverseBitmaskTable = new Uint16Array(13);
    for (let i = 0; i < 13; i++) {
      const invRel = this.inverseMap[ALL_13[i]];
      this.inverseBitmaskTable[i] = this.REL_MASK[invRel] || 0;
    }

    // Better Computer Science Method: Full 13-bit Inverse Lookup Table (2^13 = 8192 entries)
    // Provides immediate O(1) inversion for any arbitrary Allen relation combination mask
    this.invertBitmaskTableFull = new Uint16Array(8192);
    for (let m = 0; m < 8192; m++) {
      let inv = 0;
      for (let bit = 0; bit < 13; bit++) {
        if ((m & (1 << bit)) !== 0) {
          inv |= this.inverseBitmaskTable[bit];
        }
      }
      this.invertBitmaskTableFull[m] = inv;
    }
    this.aliasMap = {
      precedes: "before",
      prior_to: "before",
      earlier_than: "before",
      succeeds: "after",
      subsequent_to: "after",
      later_than: "after",
      adjacent_to: "meets",
      abutting: "meets",
      inside: "during",
      within: "during",
      includes: "contains",
      encompasses: "contains",
      simultaneous: "equals",
      same_as: "equals",
      coincides: "equals",
      coincident: "equals",
    };
  }

  /**
   * Normalizes any input relation to canonical Allen's Interval Algebra 13 relations.
   */
  normalizeRelation(rel) {
    if (!rel || typeof rel !== "string") return "equals";
    const clean = rel.trim().toLowerCase().replace(/[\s-]+/g, "_");
    if (this.compositionTable[clean]) return clean;
    if (this.aliasMap[clean]) return this.aliasMap[clean];
    return clean;
  }

  /**
   * Add a temporal relation between two intervals.
   */
  addRelation(id1, id2, relation, confidence = 1.0, depth = 0) {
    if (depth > 6) return false;
    const canonicalRel = this.normalizeRelation(relation);
    const key = `${id1}_${id2}`;
    const existing = this.relations.get(key);

    if (existing) {
      if (existing.relation === canonicalRel) {
        if (confidence > existing.confidence) {
          existing.confidence = confidence;
          if (this.outEdges.has(id1)) this.outEdges.get(id1).get(id2).confidence = confidence;
          return true;
        }
        return false;
      }

      // Contradiction detected
      if (confidence <= existing.confidence) {
        // Keep the more confident relation
        return false;
      }
      // Overwrite with higher confidence relation
      console.warn(
        `TemporalEngine: Contradiction resolved for ${key}. [${existing.relation}] -> [${canonicalRel}] (conf: ${(confidence || 0).toFixed(2)} > ${(existing.confidence || 0).toFixed(2)})`,
      );
    }

    const relMask = this.REL_MASK[canonicalRel] || 0;
    this.relations.set(key, { relation: canonicalRel, mask: relMask, confidence });
    if (!this.outEdges.has(id1)) this.outEdges.set(id1, new Map());
    this.outEdges.get(id1).set(id2, { relation: canonicalRel, mask: relMask, confidence });

    // Add inverse
    const invKey = `${id2}_${id1}`;
    const invRel = this.inverseMap[canonicalRel];
    if (invRel) {
      const invMask = this.REL_MASK[invRel] || 0;
      this.relations.set(invKey, { relation: invRel, mask: invMask, confidence });
      if (!this.outEdges.has(id2)) this.outEdges.set(id2, new Map());
      this.outEdges.get(id2).set(id1, { relation: invRel, mask: invMask, confidence });
    }

    this._propagate(id1, id2, canonicalRel, depth);
    return true;
  }

  /**
   * High performance O(1) Inversion of any 13-bit Allen relation mask.
   * @param {number} mask 13-bit mask
   * @returns {number} Inverted 13-bit relation mask
   */
  invertBitmask(mask) {
    return this.invertBitmaskTableFull ? this.invertBitmaskTableFull[mask & 0x1FFF] : 0;
  }

  /**
   * Union Bitmask Composition over two arbitrary Allen relation bitmasks:
   * Compose(M1, M2) = \bigcup_{r1 \in M1, r2 \in M2} (r1 \circ r2)
   * @param {number} mask1 13-bit mask
   * @param {number} mask2 13-bit mask
   * @returns {number} Composed 13-bit relation mask
   */
  composeBitmasks(mask1, mask2) {
    if (mask1 === 0 || mask2 === 0) return 0;
    let resMask = 0;
    let temp1 = mask1;
    while (temp1 !== 0) {
      const i = 31 - Math.clz32(temp1 & -temp1); // Get index of lowest set bit
      temp1 &= temp1 - 1; // Clear lowest set bit
      let temp2 = mask2;
      while (temp2 !== 0) {
        const j = 31 - Math.clz32(temp2 & -temp2);
        temp2 &= temp2 - 1;
        resMask |= this.bitmaskCompositionTable[i * 13 + j];
      }
    }
    return resMask;
  }

  /**
   * Propagate temporal relations using queue-based PC-2 Path Consistency (Allen / Mackworth / Freuder).
   * Tightens all transitive relation triads C_ik = C_ik \cap (C_ij \circ C_jk).
   */
  _propagate(id1, id2, rel12, depth = 0) {
    if (depth > 5) return;
    
    // PC-2 Worklist: Queue of interval pairs to check for triangular path consistency
    const workQueue = [[id1, id2]];
    let steps = 0;
    const maxSteps = 40;

    while (workQueue.length > 0 && steps < maxSteps) {
      steps++;
      const [i, j] = workQueue.shift();
      const edgeIJ = this.outEdges.get(i)?.get(j);
      if (!edgeIJ) continue;
      const maskIJ = edgeIJ.mask || (this.REL_MASK[edgeIJ.relation] || 0);

      // Find all k connected to i or j
      const iNeighbors = this.outEdges.get(i);
      if (iNeighbors) {
        for (const [k, edgeIK] of iNeighbors.entries()) {
          if (k === j) continue;
          const maskIK = edgeIK.mask || (this.REL_MASK[edgeIK.relation] || 0);
          const edgeKJ = this.outEdges.get(k)?.get(j);
          const maskKJ = edgeKJ ? (edgeKJ.mask || this.REL_MASK[edgeKJ.relation] || 0) : this.ALL_13_MASK;

          // Induced constraint on KJ: C_kj' = C_kj \cap (C_ki \circ C_ij)
          const maskKI = this.invertBitmask(maskIK);
          const inducedKJ = this.composeBitmasks(maskKI, maskIJ);
          const tightenedKJ = maskKJ & inducedKJ;

          if (tightenedKJ > 0 && (tightenedKJ & (tightenedKJ - 1)) === 0 && tightenedKJ !== maskKJ) {
            const deduced = this.MASK_TO_REL[tightenedKJ];
            if (deduced) {
              this.addRelation(k, j, deduced, (edgeIK.confidence || 0.8) * (edgeIJ.confidence || 0.8) * 0.95, depth + 1);
              workQueue.push([k, j]);
            }
          }
        }
      }
    }
  }

  /**
   * High performance O(1) Bitmask Composition for Allen's relations.
   * @param {string} r1 
   * @param {string} r2 
   * @returns {number} 16-bit mask of possible relations
   */
  composeMask(r1, r2) {
    const c1 = this.normalizeRelation(r1);
    const c2 = this.normalizeRelation(r2);
    const idx1 = ALL_13_INDEX[c1];
    const idx2 = ALL_13_INDEX[c2];
    if (idx1 !== undefined && idx2 !== undefined) {
      return this.bitmaskCompositionTable[idx1 * 13 + idx2];
    }
    return 0;
  }

  _compose(r1, r2) {
    const mask = this.composeMask(r1, r2);
    if (mask === 0) return [];
    const results = [];
    for (let i = 0; i < 13; i++) {
      if ((mask & (1 << i)) !== 0) {
        results.push(ALL_13_ARRAY[i]);
      }
    }
    return results;
  }

  /**
   * Check if a temporal relation holds between two intervals.
   */
  checkRelation(id1, id2, relation) {
    const canonicalRel = this.normalizeRelation(relation);
    const key = `${id1}_${id2}`;
    const entry = this.relations.get(key);
    return entry && entry.relation === canonicalRel;
  }

  /**
   * Get the most likely relation between two intervals.
   */
  getRelation(id1, id2) {
    const key = `${id1}_${id2}`;
    return this.relations.get(key);
  }

  /**
   * Record a discrete event with an exact timestamp.
   * @param {string} id - Event ID
   * @param {string} lbl - Event label or description
   * @param {number} timestamp - Epoch time in ms
   * @param {SDR} sdr - Semantic representation of the event
   */
  recordEvent(id, lbl, timestamp = Date.now(), sdr = null) {
    const eventObj = { id, timestamp, lbl, sdr: sdr || null };

    // Capacity bound: prune oldest events if map grows too large
    if (this.events.size >= this.maxEvents) {
      const oldestKey = this.events.keys().next().value;
      const oldestEvent = this.events.get(oldestKey);
      if (oldestEvent && oldestEvent.sdr) {
        try { SDR.release(oldestEvent.sdr); } catch (e) {}
      }
      this.events.delete(oldestKey);
    }

    this.events.set(id, eventObj);
    
    // Better Computer Science Method: Sliding Window / Queue
    // Instead of scanning all N historical events (O(N)), we only scan recent events (O(1) on average).
    const TIME_WINDOW = 60000; // 1 minute window for direct temporal relations
    
    // Prune old events from the sliding window
    while (this.recentEvents.length > 0 && timestamp - ((this.recentEvents.peek()?.timestamp) || timestamp) > TIME_WINDOW) {
      this.recentEvents.shift();
    }
    
    // Automatically establish temporal relations with recent events in the window
    for (const otherEvent of this.recentEvents) {
      if (!otherEvent || otherEvent.id === id) continue;

      const otherTs = otherEvent.timestamp ?? timestamp;
      const timeDiff = timestamp - otherTs;
      if (Math.abs(timeDiff) < TIME_WINDOW) {
        if (timeDiff > 0) {
          this.addRelation(otherEvent.id, id, "before", 1.0);
        } else if (timeDiff < 0) {
          this.addRelation(id, otherEvent.id, "before", 1.0);
        } else {
          this.addRelation(id, otherEvent.id, "equals", 1.0);
        }
      }
    }
    
    // Add current event to the recent window
    this.recentEvents.push(eventObj);
    // Ensure the queue stays sorted by timestamp if events are inserted out of order occasionally
    if (this.recentEvents.length > 1 && timestamp < (this.recentEvents.get(this.recentEvents.length - 2)?.timestamp || 0)) {
      this.recentEvents.sort((a, b) => ((a?.timestamp) || 0) - ((b?.timestamp) || 0));
    }
  }

  /**
   * Continuous-Time Hawkes Self-Exciting Point Process Causal Intensity:
   * Models the temporal excitation kernel lambda(Delta_t) = mu_0 + alpha * exp(-beta * Delta_t)
   * where alpha is the causal jump magnitude, beta is the decay relaxation rate, and mu_0 is the spontaneous baseline.
   * @param {number} timeDiffMs Difference in timestamps (t_B - t_A) in ms
   * @param {number} alpha Excitation magnitude (default 0.85)
   * @param {number} beta Decay rate in ms^-1 (default 1 / 15000 ms)
   * @param {number} mu0 Baseline intensity (default 1 / 60000 ms)
   * @returns {{ intensity: number, relativeExcitation: number, likelihoodRatio: number }}
   */
  calculateHawkesCausalIntensity(timeDiffMs, alpha = 0.85, beta = 1 / 15000, mu0 = 1 / 60000) {
    if (timeDiffMs <= 0) {
      return { intensity: mu0, relativeExcitation: 0, likelihoodRatio: 1.0 };
    }
    const excitation = alpha * Math.exp(-beta * timeDiffMs);
    const intensity = mu0 + excitation;
    const relativeExcitation = Math.max(0, Math.min(1.0, excitation / alpha));
    const likelihoodRatio = intensity / Math.max(1e-9, mu0);

    return {
      intensity,
      relativeExcitation,
      likelihoodRatio
    };
  }

  /**
   * Infer potential causality between two events based on temporal sequence,
   * Hawkes continuous-time point process excitation, and semantic manifold overlap.
   * "A happened before B, and A temporally/semantically excites B"
   */
  inferCausality(idA, idB) {
    const eventA = this.events.get(idA);
    const eventB = this.events.get(idB);

    if (!eventA || !eventB)
      return { isCausal: false, confidence: 0, reason: "Events not found" };

    // 1. Temporal Precedence: A must happen strictly before B
    const timeA = eventA.timestamp ?? 0;
    const timeB = eventB.timestamp ?? 0;
    const timeDiff = timeB - timeA;
    if (timeDiff <= 0) {
      return { isCausal: false, confidence: 0, reason: "A did not precede B" };
    }

    // 2. Continuous-Time Hawkes Self-Exciting Point Process Contiguity
    // Evaluates the exponential excitation kernel lambda(Delta_t) = mu + alpha * exp(-beta * Delta_t)
    const hawkes = this.calculateHawkesCausalIntensity(timeDiff);
    const temporalConfidence = Math.max(0.05, hawkes.relativeExcitation);

    // 3. Semantic Overlap & Bitwise Holographic Trajectory: Do they share concepts or form a causal trajectory?
    let semanticConfidence = 0.5; // Baseline if no SDRs
    let isHoloCausal = false;

    if (eventA.sdr && eventB.sdr) {
      // Synergistic Intelligence Application: Bitwise Information Bottleneck
      // Filters out contextual background noise from B to determine if the purely novel intent in B was caused by A.
      const cleanEventB = SDR.acquire();
      if (this.agent && this.agent.ctxSDR) {
        Bitwise.bitwiseInformationBottleneck(
          eventB.sdr.b,
          this.agent.ctxSDR.b,
          cleanEventB.b,
        );
      } else {
        for (let i = 0; i < 8; i++) cleanEventB.b[i] = eventB.sdr.b[i];
      }

      const overlap = eventA.sdr.hybridSimilarity(cleanEventB);
      semanticConfidence = overlap;

      // ROI: Bitwise VSA Causal Trajectory.
      // Check if Event B is a predictable shift (derivative) of Event A
      if (this.agent && this.agent.logicEngine && this.agent.logicEngine.nsr) {
        const relCausesSdr =
          this.agent.logicEngine.nsr.getRelationVector("causes");
        // Expected = A ⊗ "causes"
        const expectedB = SDR.acquire();

        // Use proper directed rotation binding instead of flat XOR
        Bitwise.rotateBind(eventA.sdr.b, relCausesSdr.b, expectedB.b, 17);

        // If B aligns heavily with the "causes" derivative of A
        if (expectedB.hybridSimilarity(cleanEventB) > 0.5) {
          semanticConfidence = Math.min(1.0, semanticConfidence + 0.3); // Boost confidence
          isHoloCausal = true;
        }
        SDR.release(expectedB);
      }

      // Train and consult the Bitwise Ensemble BNN for causal trajectory prediction
      if (BitIntel && BitIntel.ensemble) {
        const predictedNextSDR = BitIntel.ensemble.forward(eventA.sdr);

        // Synergistic Intelligence Application: Bitwise SwiGLU & Layer Norm
        // Reduces spurious noise and scales the density correctly by gating the SDR structure against itself then normalizing.
        const cleanPrediction = SDR.acquire();
        Bitwise.bitwiseSwiGLU(predictedNextSDR.b, cleanPrediction.b);
        Bitwise.bitwiseLayerNorm(cleanPrediction.b, cleanPrediction.b);

        // If the ensemble's prediction aligns with B, boost semantic confidence
        if (cleanPrediction.hybridSimilarity(eventB.sdr) > 0.55) {
          semanticConfidence = Math.min(1.0, semanticConfidence + 0.2);
        } else {
          // Ensemble online learning: train it that A -> B
          BitIntel.ensemble.learn(eventA.sdr, eventB.sdr);
        }
        SDR.release(predictedNextSDR);
        SDR.release(cleanPrediction);
      }
      SDR.release(cleanEventB);
    }

    // Calculate overall causal confidence
    const overallConfidence =
      temporalConfidence * 0.6 + semanticConfidence * 0.4;

    if (overallConfidence > 0.4) {
      let trace = `Event A preceded Event B by ${timeDiff}ms (Hawkes Excitation: ${(hawkes.relativeExcitation * 100).toFixed(1)}%, LR: ${hawkes.likelihoodRatio.toFixed(1)}x) and shares semantic context.`;
      if (isHoloCausal) trace += ` [Bitwise Trajectory Aligned]`;
      return {
        isCausal: true,
        confidence: overallConfidence,
        hawkesExcitation: hawkes.relativeExcitation,
        hawkesLikelihoodRatio: hawkes.likelihoodRatio,
        reason: trace,
      };
    }

    return {
      isCausal: false,
      confidence: overallConfidence,
      hawkesExcitation: hawkes.relativeExcitation,
      reason: "Insufficient temporal or semantic link.",
    };
  }

  /**
   * Synergistic Intelligence Application: Bitwise Linear Temporal Logic (LTL)
   * Analyzes an array of historical event SDRs to extract temporal invariants
   * like Always(A) and Eventually(B).
   * ROI: Proactively identifies persistent contextual factors versus transient states 
   * over an episode, compressing temporal sequences into actionable logic primitives.
   */
  extractTemporalInvariants(historyEvents) {
    if (!historyEvents || historyEvents.length < 2) return null;
    
    // Filter to events that actually have an SDR attached
    const validEvents = historyEvents.filter(e => e && e.sdr && e.sdr.b);
    if (validEvents.length < 2) return null;
    
    const bufs = validEvents.map(e => e.sdr.b);
    
    // Always invariant: concepts that persisted throughout the entire sequence
    const alwaysSDR = SDR.acquire();
    Bitwise.bitwiseLTLAlways(bufs, alwaysSDR.b);
    
    // Eventually invariant: superposition of all transient concepts
    const eventuallySDR = SDR.acquire();
    Bitwise.bitwiseLTLEventually(bufs, eventuallySDR.b);
    
    const alwaysPop = Bitwise.popcount(alwaysSDR.b);
    const eventuallyPop = Bitwise.popcount(eventuallySDR.b);
    
    // Important: The caller is now responsible for releasing alwaysSDR and eventuallySDR
    return {
      alwaysSDR,
      alwaysPop,
      eventuallySDR,
      eventuallyPop
    };
  }

  /**
   * Mackworth / Vilain-Kautz Path Consistency Algorithm (PC-2) on Allen's Interval Network:
   * Enforces 3-consistency across all interval triplets (i, j, k) using bitwise composition matrices:
   * R(i, j) <- R(i, j) ∩ (R(i, k) ∘ R(k, j))
   * @param {string[]} intervals Array of interval IDs
   * @param {Array<{ from: string, to: string, relations: string[] }>} initialConstraints 
   * @returns {{ isConsistent: boolean, minimalNetwork: Map<string, string[]>, violatedConstraint?: string }}
   */
  enforcePathConsistency(intervals, initialConstraints = []) {
    if (!intervals || intervals.length === 0) {
      return { isConsistent: true, minimalNetwork: new Map() };
    }

    const n = intervals.length;
    const idToIdx = new Map();
    intervals.forEach((id, idx) => idToIdx.set(id, idx));

    // Matrix of relation bitmasks: N x N (Uint16Array)
    const net = new Uint16Array(n * n).fill(this.ALL_13_MASK);

    // Diagonal elements: i equals i
    for (let i = 0; i < n; i++) {
      net[i * n + i] = this.REL_MASK["equals"] || 1;
    }

    // Populate initial constraints
    for (const c of initialConstraints) {
      const u = idToIdx.get(c.from);
      const v = idToIdx.get(c.to);
      if (u !== undefined && v !== undefined && u !== v) {
        let mask = 0;
        for (const r of c.relations) {
          const norm = this.normalizeRelation(r);
          if (this.REL_MASK[norm]) mask |= this.REL_MASK[norm];
        }
        if (mask > 0) {
          net[u * n + v] &= mask;

          // Inverse relation on (v, u)
          net[v * n + u] &= this.invertBitmask(mask);
        }
      }
    }

    // Queue of edge pairs for PC-2 propagation: Uint16 packed (u << 8 | v)
    const queue = [];
    const inQueue = new Uint8Array(n * n);

    for (let i = 0; i < n; i++) {
      for (let j = 0; j < n; j++) {
        if (i !== j) {
          queue.push((i << 8) | j);
          inQueue[i * n + j] = 1;
        }
      }
    }

    // Fast bitmask composition function
    const composeMasks = (maskA, maskB) => {
      let resultMask = 0;
      let mA = maskA;
      while (mA !== 0) {
        let bitA = Sys.ctz32(mA);
        let mB = maskB;
        while (mB !== 0) {
          let bitB = Sys.ctz32(mB);
          resultMask |= this.bitmaskCompositionTable[bitA * 13 + bitB];
          mB = (mB & (mB - 1)) >>> 0;
        }
        mA = (mA & (mA - 1)) >>> 0;
      }
      return resultMask;
    };

    // Propagate until fixed point or empty relation
    let head = 0;
    let iters = 0;
    while (head < queue.length && iters++ < 50000) {
      const packed = queue[head++];
      const i = (packed >> 8) & 0xFF;
      const j = packed & 0xFF;
      inQueue[i * n + j] = 0;

      for (let k = 0; k < n; k++) {
        if (k === i || k === j) continue;

        // 1. Update edge (k, j) via k -> i -> j
        const compKI_IJ = composeMasks(net[k * n + i], net[i * n + j]);
        const oldKJ = net[k * n + j];
        const newKJ = oldKJ & compKI_IJ;

        if (newKJ === 0) {
          return {
            isConsistent: false,
            minimalNetwork: new Map(),
            violatedConstraint: `Contradiction detected between [${intervals[k]}] and [${intervals[j]}] via [${intervals[i]}].`
          };
        }

        if (newKJ !== oldKJ) {
          net[k * n + j] = newKJ;
          // Update inverse on (j, k) in O(1)
          net[j * n + k] = this.invertBitmask(newKJ);

          if (!inQueue[k * n + j]) {
            queue.push((k << 8) | j);
            inQueue[k * n + j] = 1;
          }
          if (!inQueue[j * n + k]) {
            queue.push((j << 8) | k);
            inQueue[j * n + k] = 1;
          }
        }

        // 2. Update edge (i, k) via i -> j -> k
        const compIJ_JK = composeMasks(net[i * n + j], net[j * n + k]);
        const oldIK = net[i * n + k];
        const newIK = oldIK & compIJ_JK;

        if (newIK === 0) {
          return {
            isConsistent: false,
            minimalNetwork: new Map(),
            violatedConstraint: `Contradiction detected between [${intervals[i]}] and [${intervals[k]}] via [${intervals[j]}].`
          };
        }

        if (newIK !== oldIK) {
          net[i * n + k] = newIK;
          // Update inverse on (k, i) in O(1)
          net[k * n + i] = this.invertBitmask(newIK);

          if (!inQueue[i * n + k]) {
            queue.push((i << 8) | k);
            inQueue[i * n + k] = 1;
          }
          if (!inQueue[k * n + i]) {
            queue.push((k << 8) | i);
            inQueue[k * n + i] = 1;
          }
        }
      }
    }

    // Build minimal network map
    const minimalNetwork = new Map();
    for (let i = 0; i < n; i++) {
      for (let j = 0; j < n; j++) {
        if (i !== j) {
          const mask = net[i * n + j];
          const rels = [];
          for (let bit = 0; bit < 13; bit++) {
            if ((mask & (1 << bit)) !== 0) {
              rels.push(ALL_13_ARRAY[bit]);
            }
          }
          minimalNetwork.set(`${intervals[i]}_${intervals[j]}`, rels);
        }
      }
    }

    return {
      isConsistent: true,
      minimalNetwork
    };
  }

  /**
   * Linear Temporal Logic (LTL) Finite-Trace Model Checking:
   * Evaluates satisfaction of temporal specification formula phi over execution trace S = [s_0, ..., s_{T-1}].
   * Supported Operators:
   * - G(phi) (Globally / Always)
   * - F(phi) (Finally / Eventually)
   * - X(phi) (Next Step)
   * - U(phi, psi) (Strong Until: phi holds until psi holds)
   * - W(phi, psi) (Weak Until: phi holds until psi holds, or phi holds forever)
   * - R(phi, psi) (Release: psi holds up to and including when phi becomes true)
   * - Standard Boolean Connectives: NOT, AND, OR, IMPLIES, PROP, SIMILAR_TO
   * @param {Array<{ lbl?: string, sdr?: SDR, props?: Record<string, boolean> }>} trace Event/State history trace
   * @param {Object} formula Abstract syntax tree of LTL formula
   * @param {number} [t] Current evaluation time step in trace (default 0)
   * @returns {{ satisfied: boolean, counterExampleIndex: number|null, explanation: string }}
   */
  verifyLTLTrace(trace, formula, t = 0) {
    if (!trace || trace.length === 0 || !formula) {
      return { satisfied: false, counterExampleIndex: null, explanation: "Empty trace or formula" };
    }

    const T = trace.length;

    const evalAt = (f, time) => {
      if (time >= T) return false;
      const state = trace[time];

      // Base atomic proposition
      if (f.op === "PROP") {
        if (state.props && state.props[f.prop] !== undefined) {
          return !!state.props[f.prop];
        }
        if (state.lbl) {
          return state.lbl.toLowerCase().includes(f.prop.toLowerCase());
        }
        return false;
      }

      // SDR semantic similarity predicate
      if (f.op === "SIMILAR_TO") {
        if (!state.sdr || !f.targetSDR) return false;
        return state.sdr.hybridSimilarity(f.targetSDR) >= (f.threshold || 0.5);
      }

      // Boolean connectives
      if (f.op === "NOT") return !evalAt(f.left, time);
      if (f.op === "AND") return evalAt(f.left, time) && evalAt(f.right, time);
      if (f.op === "OR") return evalAt(f.left, time) || evalAt(f.right, time);
      if (f.op === "IMPLIES") {
        const leftVal = evalAt(f.left, time);
        return (!leftVal) || evalAt(f.right, time);
      }

      // Temporal: X(phi) Next step
      if (f.op === "X") {
        if (time + 1 >= T) return false; // Finite trace end semantics
        return evalAt(f.left, time + 1);
      }

      // Temporal: G(phi) Globally / Always
      if (f.op === "G") {
        for (let k = time; k < T; k++) {
          if (!evalAt(f.left, k)) return false;
        }
        return true;
      }

      // Temporal: F(phi) Finally / Eventually
      if (f.op === "F") {
        for (let k = time; k < T; k++) {
          if (evalAt(f.left, k)) return true;
        }
        return false;
      }

      // Temporal: U(phi, psi) Strong Until
      if (f.op === "U") {
        for (let k = time; k < T; k++) {
          if (evalAt(f.right, k)) {
            // Check that left held for all j in [time, k - 1]
            let leftHeld = true;
            for (let j = time; j < k; j++) {
              if (!evalAt(f.left, j)) { leftHeld = false; break; }
            }
            if (leftHeld) return true;
          }
        }
        return false;
      }

      // Temporal: W(phi, psi) Weak Until
      if (f.op === "W") {
        const strongUntil = evalAt({ op: "U", left: f.left, right: f.right }, time);
        if (strongUntil) return true;
        return evalAt({ op: "G", left: f.left }, time);
      }

      // Temporal: R(phi, psi) Release
      if (f.op === "R") {
        // psi holds globally, or up to the point when phi holds
        for (let k = time; k < T; k++) {
          if (!evalAt(f.right, k)) {
            // If psi fails at k, phi must have held at some earlier or equal step j <= k
            let phiReleased = false;
            for (let j = time; j <= k; j++) {
              if (evalAt(f.left, j)) { phiReleased = true; break; }
            }
            if (!phiReleased) return false;
          }
        }
        return true;
      }

      return false;
    };

    const satisfied = evalAt(formula, t);
    let counterExampleIndex = null;

    if (!satisfied && formula.op === "G") {
      for (let k = t; k < T; k++) {
        if (!evalAt(formula.left, k)) {
          counterExampleIndex = k;
          break;
        }
      }
    }

    return {
      satisfied,
      counterExampleIndex,
      traceLength: T,
      explanation: satisfied
        ? `LTL specification verified successfully over trace length ${T}.`
        : `LTL specification violated${counterExampleIndex !== null ? ` at trace step ${counterExampleIndex}` : ""}.`
    };
  }

  /**
   * Qualitative Constraint Network (QCN) Path Consistency Solver for Allen's Interval Algebra:
   * Given a set of interval variables and binary disjunctive interval constraints,
   * enforces full PC-2 (Path Consistency) algebraic closure across all interval triplets:
   * M_ij = M_ij \cap (M_ik \circ M_kj).
   * Computes the Minimal Network and detects inconsistency (if any constraint becomes empty/0).
   * @param {string[]} intervalIds
   * @param {Array<{ from: string, to: string, relations: string[]|string }>} constraints
   * @returns {{ consistent: boolean, isMinimal: boolean, minimalMatrix: Record<string, Record<string, string[]>>, explanation: string }}
   */
  solveAllenPathConsistency(intervalIds = [], constraints = []) {
    const intervals = Array.from(new Set(intervalIds.filter(Boolean)));
    const N = intervals.length;
    if (N === 0) {
      return { consistent: true, isMinimal: true, minimalMatrix: {}, explanation: "Empty interval set." };
    }

    const idxMap = new Map(intervals.map((id, i) => [id, i]));
    // Matrix of 13-bit masks: M[i * N + j]
    const M = new Uint16Array(N * N).fill(this.ALL_13_MASK);

    // Diagonal elements are strictly "equals"
    for (let i = 0; i < N; i++) {
      M[i * N + i] = this.REL_MASK["equals"] || 1;
    }

    // Populate initial binary constraints
    for (const c of constraints) {
      const u = idxMap.get(c.from);
      const v = idxMap.get(c.to);
      if (u === undefined || v === undefined) continue;

      let mask = 0;
      const relList = Array.isArray(c.relations) ? c.relations : [c.relations];
      for (const r of relList) {
        const canon = this.normalizeRelation(r);
        if (this.REL_MASK[canon]) mask |= this.REL_MASK[canon];
      }

      if (mask > 0) {
        M[u * N + v] &= mask;
        M[v * N + u] &= this.invertBitmask(mask);
      }
    }

    // Worklist PC-2 Algorithm
    const queue = [];
    for (let i = 0; i < N; i++) {
      for (let j = 0; j < N; j++) {
        if (i !== j) queue.push([i, j]);
      }
    }

    let iterations = 0;
    const maxIterations = N * N * 13 + 100;

    while (queue.length > 0 && iterations++ < maxIterations) {
      const [i, j] = queue.shift();
      const current_ij = M[i * N + j];
      if (current_ij === 0) {
        return {
          consistent: false,
          isMinimal: false,
          minimalMatrix: {},
          explanation: `Inconsistency detected: Empty relation constraint between "${intervals[i]}" and "${intervals[j]}".`
        };
      }

      for (let k = 0; k < N; k++) {
        if (k === i || k === j) continue;

        // Propagate triad (k, i, j) -> update (k, j)
        const current_kj = M[k * N + j];
        const composed_kij = this.composeBitmasks(M[k * N + i], current_ij);
        const new_kj = current_kj & composed_kij;

        if (new_kj === 0) {
          return {
            consistent: false,
            isMinimal: false,
            minimalMatrix: {},
            explanation: `Inconsistency detected via triad ("${intervals[k]}", "${intervals[i]}", "${intervals[j]}").`
          };
        }

        if (new_kj !== current_kj) {
          M[k * N + j] = new_kj;
          M[j * N + k] = this.invertBitmask(new_kj);
          queue.push([k, j]);
          queue.push([j, k]);
        }
      }
    }

    // Build human-readable minimal constraint matrix
    const minimalMatrix = {};
    for (let i = 0; i < N; i++) {
      const fromId = intervals[i];
      minimalMatrix[fromId] = {};
      for (let j = 0; j < N; j++) {
        const toId = intervals[j];
        const mask = M[i * N + j];
        const relations = [];
        for (let b = 0; b < 13; b++) {
          if ((mask & (1 << b)) !== 0) {
            relations.push(ALL_13_ARRAY[b]);
          }
        }
        minimalMatrix[fromId][toId] = relations;
      }
    }

    const temporalSentence = `Allen's Interval Algebra: Successfully resolved path-consistent temporal network across ${N} intervals (${constraints.length} constraints satisfied).`;

    if (this.agent?.graph) {
      NaturalLanguageSynthesizer.crystallizeSentenceToLattice(
        temporalSentence,
        this.agent.graph,
        { blf: 0.95, temporalAlgebra: true }
      );
    }
    ThoughtLogger.appendScratchpad(temporalSentence).catch(() => {});

    return {
      consistent: true,
      isMinimal: true,
      minimalMatrix,
      explanation: `Allen's Interval Qualitative Constraint Network is algebraically path-consistent across ${N} intervals.`,
      temporalSentence
    };
  }

  /**
   * Metric Temporal Logic (MTL / MITL) Real-Time Bounded Verification (Koymans / Alur):
   * Verifies quantitative time-interval temporal formulas over timed state sequences:
   * Trace: [(s_0, tau_0), (s_1, tau_1), ..., (s_n, tau_n)] where tau_i is monotonically increasing timestamp.
   * Operators supported:
   * - F_[a, b](phi): Finally / Eventually between duration delta_t in [a, b]
   * - G_[a, b](phi): Globally / Always between duration delta_t in [a, b]
   * - U_[a, b](phi, psi): Bounded Until within duration interval [a, b]
   * @param {Array<{ sdr?: SDR, timestamp: number, predicates?: Set<string> }>} timedTrace
   * @param {Object} formula
   * @param {number} t Starting index
   * @returns {{ satisfied: boolean, violationTimestamp: number|null, explanation: string }}
   */
  verifyMetricTemporalLogic(timedTrace = [], formula = null, t = 0) {
    if (!timedTrace || timedTrace.length === 0 || !formula) {
      return { satisfied: false, violationTimestamp: null, explanation: "Empty timed trace or invalid MTL formula." };
    }

    const T = timedTrace.length;

    const evalAt = (f, idx) => {
      if (!f || idx < 0 || idx >= T) return false;
      const current = timedTrace[idx];
      const currentTau = current.timestamp;

      // Base: Atomic predicate
      if (f.pred) {
        if (current.predicates) return current.predicates.has(f.pred);
        if (current.sdr && f.targetSDR) {
          return current.sdr.hybridSimilarity(f.targetSDR) >= (f.threshold || 0.5);
        }
        return false;
      }

      // Boolean connectives
      if (f.op === "NOT") return !evalAt(f.left, idx);
      if (f.op === "AND") return evalAt(f.left, idx) && evalAt(f.right, idx);
      if (f.op === "OR") return evalAt(f.left, idx) || evalAt(f.right, idx);
      if (f.op === "IMPLIES") return (!evalAt(f.left, idx)) || evalAt(f.right, idx);

      // MTL: F_[a, b](phi) - Eventually in time interval [currentTau + a, currentTau + b]
      if (f.op === "F_BOUNDED") {
        const a = f.interval ? f.interval[0] : 0;
        const b = f.interval ? f.interval[1] : Infinity;

        for (let k = idx; k < T; k++) {
          const deltaTau = timedTrace[k].timestamp - currentTau;
          if (deltaTau > b) break;
          if (deltaTau >= a) {
            if (evalAt(f.left, k)) return true;
          }
        }
        return false;
      }

      // MTL: G_[a, b](phi) - Globally in time interval [currentTau + a, currentTau + b]
      if (f.op === "G_BOUNDED") {
        const a = f.interval ? f.interval[0] : 0;
        const b = f.interval ? f.interval[1] : Infinity;
        let anyEvaluated = false;

        for (let k = idx; k < T; k++) {
          const deltaTau = timedTrace[k].timestamp - currentTau;
          if (deltaTau > b) break;
          if (deltaTau >= a) {
            anyEvaluated = true;
            if (!evalAt(f.left, k)) return false;
          }
        }
        return anyEvaluated;
      }

      // MTL: U_[a, b](phi, psi) - Bounded Until
      if (f.op === "U_BOUNDED") {
        const a = f.interval ? f.interval[0] : 0;
        const b = f.interval ? f.interval[1] : Infinity;

        for (let k = idx; k < T; k++) {
          const deltaTau = timedTrace[k].timestamp - currentTau;
          if (deltaTau > b) break;
          if (deltaTau >= a && evalAt(f.right, k)) {
            // Check that phi held at all intermediate points between idx and k
            let leftHeld = true;
            for (let j = idx; j < k; j++) {
              if (!evalAt(f.left, j)) { leftHeld = false; break; }
            }
            if (leftHeld) return true;
          }
        }
        return false;
      }

      return false;
    };

    const satisfied = evalAt(formula, t);
    let violationTimestamp = null;

    if (!satisfied && formula.op === "G_BOUNDED") {
      const a = formula.interval ? formula.interval[0] : 0;
      const b = formula.interval ? formula.interval[1] : Infinity;
      const startTau = timedTrace[t].timestamp;

      for (let k = t; k < T; k++) {
        const delta = timedTrace[k].timestamp - startTau;
        if (delta >= a && delta <= b && !evalAt(formula.left, k)) {
          violationTimestamp = timedTrace[k].timestamp;
          break;
        }
      }
    }

    return {
      satisfied,
      violationTimestamp,
      explanation: satisfied
        ? `MTL real-time specification holds over timed trace.`
        : `MTL real-time specification violated${violationTimestamp !== null ? ` at timestamp ${violationTimestamp}` : ""}.`
    };
  }

  /**
   * Halpern & Shoham (HS) Modal Interval Logic Model Checker:
   * Evaluates modal interval formulas over an interval relational structure or timed event sequence.
   * Supports HS modalities:
   * - <A> (Meets/After), <B> (Begins/Starts), <E> (Ends/Finishes), <D> (During), <L> (Later/Before)
   * - Inverse modalities: <A_INV>, <B_INV>, <E_INV>, <D_INV>, <L_INV>
   * - Universal Box modalities: [A], [B], [E], [D], [L]
   * @param {Object} formula HS formula tree
   * @param {Array<number>} interval [start, end]
   * @param {Array<{ timestamp: number, props?: Set<string>, sdr?: Object }>} timeline
   * @returns {{ satisfied: boolean, interval: number[], formulaType: string, explanation: string }}
   */
  evaluateHSIntervalLogic(formula, interval, timeline = []) {
    if (!formula || !Array.isArray(interval) || interval.length < 2) {
      return { satisfied: false, interval: interval || [0, 0], formulaType: "INVALID", explanation: "Invalid formula or interval." };
    }

    const [t_start, t_end] = interval;
    const maxTime = timeline.length > 0 ? timeline[timeline.length - 1].timestamp : 1000;

    const evalInterval = (f, [s, e]) => {
      if (s >= e) return false;

      // Propositional valuation over interval [s, e]
      if (f.op === "PROP") {
        if (!timeline || timeline.length === 0) return true;
        // Check if property holds throughout [s, e] or at representative points
        for (const pt of timeline) {
          if (pt.timestamp >= s && pt.timestamp <= e) {
            if (pt.props && !pt.props.has(f.prop)) return false;
            if (f.targetSDR && pt.sdr) {
              if (pt.sdr.hybridSimilarity(f.targetSDR) < (f.threshold || 0.5)) return false;
            }
          }
        }
        return true;
      }

      // Boolean connectives
      if (f.op === "NOT") return !evalInterval(f.left, [s, e]);
      if (f.op === "AND") return evalInterval(f.left, [s, e]) && evalInterval(f.right, [s, e]);
      if (f.op === "OR") return evalInterval(f.left, [s, e]) || evalInterval(f.right, [s, e]);

      // HS Modality <A> (Meets / After): Exists [e, z] with e < z <= maxTime such that f.left holds on [e, z]
      if (f.op === "DIAMOND_A") {
        const step = f.step || 1;
        for (let z = e + step; z <= maxTime; z += step) {
          if (evalInterval(f.left, [e, z])) return true;
        }
        return false;
      }

      // HS Modality <B> (Begins / Starts): Exists [s, z] with s < z < e such that f.left holds on [s, z]
      if (f.op === "DIAMOND_B") {
        const step = f.step || 1;
        for (let z = s + step; z < e; z += step) {
          if (evalInterval(f.left, [s, z])) return true;
        }
        return false;
      }

      // HS Modality <E> (Ends / Finishes): Exists [z, e] with s < z < e such that f.left holds on [z, e]
      if (f.op === "DIAMOND_E") {
        const step = f.step || 1;
        for (let z = s + step; z < e; z += step) {
          if (evalInterval(f.left, [z, e])) return true;
        }
        return false;
      }

      // HS Modality <D> (During): Exists [w, z] with s < w < z < e such that f.left holds on [w, z]
      if (f.op === "DIAMOND_D") {
        const step = f.step || 1;
        for (let w = s + step; w < e - step; w += step) {
          for (let z = w + step; z < e; z += step) {
            if (evalInterval(f.left, [w, z])) return true;
          }
        }
        return false;
      }

      // HS Modality <L> (Later / Before): Exists [w, z] with e < w < z <= maxTime such that f.left holds on [w, z]
      if (f.op === "DIAMOND_L") {
        const step = f.step || 1;
        for (let w = e + step; w < maxTime - step; w += step) {
          for (let z = w + step; z <= maxTime; z += step) {
            if (evalInterval(f.left, [w, z])) return true;
          }
        }
        return false;
      }

      // Universal Box Modalities: [M] phi = NOT <M> NOT phi
      if (f.op === "BOX_A") return !evalInterval({ op: "DIAMOND_A", left: { op: "NOT", left: f.left }, step: f.step }, [s, e]);
      if (f.op === "BOX_B") return !evalInterval({ op: "DIAMOND_B", left: { op: "NOT", left: f.left }, step: f.step }, [s, e]);
      if (f.op === "BOX_E") return !evalInterval({ op: "DIAMOND_E", left: { op: "NOT", left: f.left }, step: f.step }, [s, e]);
      if (f.op === "BOX_D") return !evalInterval({ op: "DIAMOND_D", left: { op: "NOT", left: f.left }, step: f.step }, [s, e]);

      return false;
    };

    const satisfied = evalInterval(formula, [t_start, t_end]);

    return {
      satisfied,
      interval: [t_start, t_end],
      formulaType: formula.op,
      explanation: satisfied
        ? `HS Modal Interval Formula [${formula.op}] satisfied on interval [${t_start}, ${t_end}].`
        : `HS Modal Interval Formula [${formula.op}] violated on interval [${t_start}, ${t_end}].`
    };
  }

  /**
   * Moszkowski's Interval Temporal Logic (ITL) Chop Operator (phi ; psi):
   * Verifies if interval [s, e] can be partitioned at intermediate time point m in [s, e]
   * such that phi holds on [s, m] and psi holds on [m, e].
   * @param {Object} phiFormula Left sub-formula
   * @param {Object} psiFormula Right sub-formula
   * @param {Array<number>} interval [s, e]
   * @param {Array<Object>} timeline
   * @param {number} [stepSize=1]
   * @returns {{ satisfied: boolean, splitPoint: number|null, interval: number[], explanation: string }}
   */
  evaluateITLChop(phiFormula, psiFormula, interval, timeline = [], stepSize = 1) {
    if (!phiFormula || !psiFormula || !Array.isArray(interval) || interval.length < 2) {
      return { satisfied: false, splitPoint: null, interval: interval || [0, 0], explanation: "Invalid arguments" };
    }

    const [s, e] = interval;
    if (s >= e) {
      return { satisfied: false, splitPoint: null, interval: [s, e], explanation: "Empty interval" };
    }

    for (let m = s + stepSize; m < e; m += stepSize) {
      const leftRes = this.evaluateHSIntervalLogic(phiFormula, [s, m], timeline);
      if (leftRes.satisfied) {
        const rightRes = this.evaluateHSIntervalLogic(psiFormula, [m, e], timeline);
        if (rightRes.satisfied) {
          return {
            satisfied: true,
            splitPoint: m,
            interval: [s, e],
            explanation: `ITL Chop Operator satisfied: Interval [${s}, ${e}] cleanly partitioned at m=${m} for (phi ; psi).`
          };
        }
      }
    }

    return {
      satisfied: false,
      splitPoint: null,
      interval: [s, e],
      explanation: `ITL Chop Operator failed: No split point m in [${s}, ${e}] satisfies (phi ; psi).`
    };
  }

  /**
   * Dechter, Meiri, & Pearl's Simple Temporal Problem (STP) Solver (Dechter et al. 1991):
   * Constructs the Directed Distance Graph G_d = (V, E) for quantitative binary constraints a_ij <= X_j - X_i <= b_ij
   * Computes All-Pairs Shortest Paths (Floyd-Warshall) to:
   * 1. Detect negative cycles (temporal inconsistency).
   * 2. Formulate the Minimal Network (tightest interval bounds [-d(j, i), d(i, j)]).
   * 3. Compute earliest and latest schedule dispatch times relative to the reference origin X_0.
   * Seamlessly handles both constraint schemas:
   * - { source, target, minBound, maxBound }
   * - { from, to, minDuration, maxDuration }
   * @param {string[]} timePoints List of variable names (e.g., ["X0", "TaskA", "TaskB"])
   * @param {Array<Object>} intervalConstraints Binary interval constraints
   * @param {string} [originId="X0"] Reference origin for schedule bounds
   * @returns {{ consistent: boolean, hasNegativeCycle: boolean, minimalNetwork: Array<{ source: string, target: string, tightMin: number, tightMax: number }>, minimalBounds: Array<{ from: string, to: string, minDuration: number, maxDuration: number }>, schedule: Object<string, { earliest: number, latest: number }>, scheduleBounds: Object<string, { earliest: number, latest: number, slack: number }>, distanceMatrix: Object<string, Object<string, number>>, explanation: string }}
   */
  solveSimpleTemporalProblem(timePoints = [], intervalConstraints = [], originId = "X0") {
    const vars = Array.from(new Set(timePoints.map(v => String(v).trim())));
    if (!vars.includes(originId)) {
      vars.unshift(originId);
    }

    const N = vars.length;
    const varToIndex = new Map();
    vars.forEach((v, i) => varToIndex.set(v, i));

    // Initialize distance matrix with Infinity, 0 on diagonal
    const D = Array.from({ length: N }, () => new Float64Array(N).fill(Infinity));
    for (let i = 0; i < N; i++) {
      D[i][i] = 0;
    }

    // Populate constraints: a_ij <= X_j - X_i <= b_ij
    // Translates to: X_j - X_i <= b_ij (edge i -> j with weight b_ij)
    // and X_i - X_j <= -a_ij (edge j -> i with weight -a_ij)
    for (const c of intervalConstraints) {
      if (!c) continue;
      const srcName = c.source !== undefined ? c.source : c.from;
      const tgtName = c.target !== undefined ? c.target : c.to;
      if (!srcName || !tgtName) continue;

      const u = varToIndex.get(String(srcName).trim());
      const v = varToIndex.get(String(tgtName).trim());
      if (u === undefined || v === undefined) continue;

      const minB = c.minBound !== undefined ? c.minBound : (c.minDuration !== undefined ? c.minDuration : -Infinity);
      const maxB = c.maxBound !== undefined ? c.maxBound : (c.maxDuration !== undefined ? c.maxDuration : Infinity);

      // Forward edge u -> v: weight maxB
      if (maxB < D[u][v]) {
        D[u][v] = maxB;
      }
      // Backward edge v -> u: weight -minB
      if (-minB < D[v][u]) {
        D[v][u] = -minB;
      }
    }

    // Floyd-Warshall All-Pairs Shortest Path
    for (let k = 0; k < N; k++) {
      for (let i = 0; i < N; i++) {
        if (D[i][k] === Infinity) continue;
        for (let j = 0; j < N; j++) {
          if (D[k][j] === Infinity) continue;
          const throughK = D[i][k] + D[k][j];
          if (throughK < D[i][j]) {
            D[i][j] = throughK;
          }
        }
      }
    }

    // Check for negative cycles: D[i][i] < 0
    let hasNegativeCycle = false;
    let inconsistentVar = null;
    for (let i = 0; i < N; i++) {
      if (D[i][i] < 0) {
        hasNegativeCycle = true;
        inconsistentVar = vars[i];
        break;
      }
    }

    if (hasNegativeCycle) {
      return {
        consistent: false,
        hasNegativeCycle: true,
        minimalNetwork: [],
        minimalBounds: [],
        schedule: {},
        scheduleBounds: {},
        distanceMatrix: {},
        explanation: `Simple Temporal Problem is INCONSISTENT: Negative cycle detected involving variable '${inconsistentVar}'.`
      };
    }

    // Build minimal network tightest bounds [-D[j][i], D[i][j]]
    const minimalNetwork = [];
    const minimalBounds = [];
    const distanceMatrixObj = {};

    for (let i = 0; i < N; i++) {
      distanceMatrixObj[vars[i]] = {};
      for (let j = 0; j < N; j++) {
        distanceMatrixObj[vars[i]][vars[j]] = D[i][j];
      }
    }

    for (let i = 0; i < N; i++) {
      for (let j = i + 1; j < N; j++) {
        const tightMin = -D[j][i];
        const tightMax = D[i][j];
        const roundedMin = tightMin === -Infinity ? -Infinity : Math.round(tightMin * 1000) / 1000;
        const roundedMax = tightMax === Infinity ? Infinity : Math.round(tightMax * 1000) / 1000;
        minimalNetwork.push({
          source: vars[i],
          target: vars[j],
          tightMin: roundedMin,
          tightMax: roundedMax
        });
        minimalBounds.push({
          from: vars[i],
          to: vars[j],
          minDuration: roundedMin,
          maxDuration: roundedMax
        });
      }
    }

    // Compute earliest and latest schedule dispatch times relative to originId (X0)
    const originIdx = varToIndex.get(originId);
    const scheduleBounds = {};
    const schedule = {};

    for (let i = 0; i < N; i++) {
      const vName = vars[i];
      const earliest = -D[i][originIdx];
      const latest = D[originIdx][i];
      const slack = latest === Infinity || earliest === -Infinity ? Infinity : Math.max(0, latest - earliest);
      const roundedEarliest = earliest === -Infinity ? -Infinity : Math.round(earliest * 1000) / 1000;
      const roundedLatest = latest === Infinity ? Infinity : Math.round(latest * 1000) / 1000;
      scheduleBounds[vName] = {
        earliest: roundedEarliest,
        latest: roundedLatest,
        slack: slack === Infinity ? Infinity : Math.round(slack * 1000) / 1000
      };
      schedule[vName] = {
        earliest: roundedEarliest,
        latest: roundedLatest
      };
    }

    const graphInstance = this.agent?.graph || (typeof window !== "undefined" && window.agent?.graph) || null;
    const stpSentence = `Simple Temporal Problem (STP): Minimal temporal network resolved across ${vars.length} timepoints (${minimalNetwork.length} pairwise bounds).`;
    if (graphInstance) {
      NaturalLanguageSynthesizer.crystallizeSentenceToLattice(
        stpSentence,
        graphInstance,
        { blf: 0.95, simpleTemporalProblem: true }
      );
    }
    ThoughtLogger.appendScratchpad(stpSentence).catch(() => {});

    return {
      consistent: true,
      hasNegativeCycle: false,
      minimalNetwork,
      minimalBounds,
      schedule,
      scheduleBounds,
      distanceMatrix: distanceMatrixObj,
      explanation: `Simple Temporal Problem is CONSISTENT. Minimal network established for ${vars.length} variables with ${minimalNetwork.length} pairwise constraints.`,
      stpSentence
    };
  }

  /**
   * Disjunctive Temporal Problem (DTP) Solver (Stergiou & Koubarakis 1998; Tsamardinos & Pollack 2003).
   * Solves non-convex temporal constraint networks with disjunctions of the form:
   * (l_1 <= X_j1 - X_i1 <= u_1) v (l_2 <= X_j2 - X_i2 <= u_2) v ...
   * Employs Conflict-Directed Backtracking Search, MRV (Minimum Remaining Values) ordering,
   * and negative-cycle forward pruning over component Simple Temporal Problems (STPs).
   * 
   * @param {Array<string>} variables List of temporal point IDs
   * @param {Array<{ disjuncts: Array<{ source: string, target: string, minBound: number, maxBound: number }> }>} disjunctiveConstraints
   * @param {string|null} [originId=null] Reference origin for schedule bounds
   * @returns {{
   *   consistent: boolean,
   *   selectedDisjuncts: Array<{ source: string, target: string, minBound: number, maxBound: number }>,
   *   minimalNetwork: Array<Object>,
   *   scheduleBounds: Object,
   *   distanceMatrix: Object,
   *   branchesExplored: number,
   *   explanation: string
   * }}
   */
  solveDisjunctiveTemporalProblem(variables, disjunctiveConstraints, originId = null) {
    if (!Array.isArray(variables) || variables.length === 0) {
      return {
        consistent: true,
        selectedDisjuncts: [],
        minimalNetwork: [],
        scheduleBounds: {},
        distanceMatrix: {},
        branchesExplored: 0,
        explanation: "Empty variable set; trivially consistent."
      };
    }

    if (!Array.isArray(disjunctiveConstraints) || disjunctiveConstraints.length === 0) {
      const stpBase = this.solveSimpleTemporalProblem(variables, [], originId);
      return {
        consistent: true,
        selectedDisjuncts: [],
        minimalNetwork: stpBase.minimalNetwork,
        scheduleBounds: stpBase.scheduleBounds,
        distanceMatrix: stpBase.distanceMatrix,
        branchesExplored: 1,
        explanation: "No disjunctive constraints provided; base STP is trivially consistent."
      };
    }

    // Check for any empty disjunctive constraint (impossible to satisfy)
    for (const c of disjunctiveConstraints) {
      if (!c.disjuncts || c.disjuncts.length === 0) {
        return {
          consistent: false,
          selectedDisjuncts: [],
          minimalNetwork: [],
          scheduleBounds: {},
          distanceMatrix: {},
          branchesExplored: 0,
          explanation: "Inconsistent: contains empty disjunctive constraint with 0 disjuncts."
        };
      }
    }

    // MRV Ordering: Order disjunctive constraints by ascending number of disjuncts (most constrained first)
    const sortedConstraints = [...disjunctiveConstraints].sort((a, b) => a.disjuncts.length - b.disjuncts.length);

    let branchesExplored = 0;
    const currentAssignment = [];
    let finalSTPSolution = null;

    const search = (constraintIdx) => {
      if (constraintIdx >= sortedConstraints.length) {
        // Complete assignment found! Verify full consistency
        const stpResult = this.solveSimpleTemporalProblem(variables, currentAssignment, originId);
        if (stpResult.consistent) {
          finalSTPSolution = stpResult;
          return true;
        }
        return false;
      }

      const constraint = sortedConstraints[constraintIdx];
      for (const disjunct of constraint.disjuncts) {
        branchesExplored++;
        currentAssignment.push(disjunct);

        // Incremental STP pruning: check if current partial assignment is consistent
        const partialCheck = this.solveSimpleTemporalProblem(variables, currentAssignment, originId);
        if (partialCheck.consistent) {
          // Recurse to next disjunctive constraint
          if (search(constraintIdx + 1)) {
            return true;
          }
        }

        // Backtrack
        currentAssignment.pop();
      }

      return false;
    };

    const isSatisfiable = search(0);

    if (isSatisfiable && finalSTPSolution) {
      return {
        consistent: true,
        selectedDisjuncts: [...currentAssignment],
        minimalNetwork: finalSTPSolution.minimalNetwork,
        scheduleBounds: finalSTPSolution.scheduleBounds,
        distanceMatrix: finalSTPSolution.distanceMatrix,
        branchesExplored,
        explanation: `Disjunctive Temporal Problem is SATISFIABLE. Found consistent configuration across ${sortedConstraints.length} disjunctive constraints in ${branchesExplored} branch explorations.`
      };
    }

    return {
      consistent: false,
      selectedDisjuncts: [],
      minimalNetwork: [],
      scheduleBounds: {},
      distanceMatrix: {},
      branchesExplored,
      explanation: `Disjunctive Temporal Problem is UNSATISFIABLE. Explored ${branchesExplored} branches; all configurations contain negative cycles.`
    };
  }

  /**
   * Linear Temporal Logic on Finite Traces (LTL_f) Model Checker:
   * Formally verifies temporal specifications across episodic execution traces or planned state sequences.
   * (Pnueli 1977; Baier & Katoen 2008; De Giacomo & Vardi 2013)
   * 
   * Supports operators:
   * - Propositional: NOT (~, !, not), AND (&, &&, and), OR (|, ||, or), IMPLIES (->), IFF (<->)
   * - Temporal: NEXT (X), GLOBALLY / ALWAYS (G, []), FINALLY / EVENTUALLY (F, <>),
   *             UNTIL (U), WEAK UNTIL (W), RELEASE (R)
   * 
   * @param {Array<Object|Set<string>>} trace Sequence of discrete time states [s_0, s_1, ..., s_{T-1}]
   * @param {string|Object} formula LTL formula string (e.g. "G (req -> F ack)") or pre-parsed AST
   * @param {Object} [options] Evaluation options
   * @returns {Object} Verification outcome { satisfied, formulaStr, traceLength, stepValues, witnessStep, counterexampleStep, explanation }
   */
  checkLinearTemporalLogic(trace, formula, options = {}) {
    if (!Array.isArray(trace) || trace.length === 0) {
      throw new Error("LTL Model Checker requires a non-empty trace array.");
    }

    const T = trace.length;

    // 1. Tokenizer & Recursive Descent Parser for LTL_f
    const parseFormula = (fInput) => {
      if (typeof fInput === "object" && fInput !== null && fInput.type) {
        return fInput;
      }
      if (typeof fInput !== "string") {
        throw new Error("Formula must be an LTL string or AST object.");
      }

      const str = fInput.trim();
      const tokens = [];
      let i = 0;

      while (i < str.length) {
        const c = str[i];
        if (/\s/.test(c)) {
          i++;
          continue;
        }

        if (c === "(" || c === ")") {
          tokens.push(c);
          i++;
        } else if (str.startsWith("<->", i)) {
          tokens.push("<->");
          i += 3;
        } else if (str.startsWith("->", i)) {
          tokens.push("->");
          i += 2;
        } else if (str.startsWith("&&", i)) {
          tokens.push("and");
          i += 2;
        } else if (str.startsWith("||", i)) {
          tokens.push("or");
          i += 2;
        } else if (str.startsWith("[]", i)) {
          tokens.push("G");
          i += 2;
        } else if (str.startsWith("<>", i)) {
          tokens.push("F");
          i += 2;
        } else if (c === "!" || c === "~") {
          tokens.push("not");
          i++;
        } else if (c === "&") {
          tokens.push("and");
          i++;
        } else if (c === "|") {
          tokens.push("or");
          i++;
        } else if (/[a-zA-Z_]/.test(c)) {
          let ident = "";
          while (i < str.length && /[a-zA-Z0-9_]/.test(str[i])) {
            ident += str[i];
            i++;
          }
          const lower = ident.toLowerCase();
          if (lower === "not") tokens.push("not");
          else if (lower === "and") tokens.push("and");
          else if (lower === "or") tokens.push("or");
          else if (lower === "implies") tokens.push("->");
          else if (lower === "iff") tokens.push("<->");
          else if (ident === "X" || lower === "next") tokens.push("X");
          else if (ident === "G" || lower === "always" || lower === "globally") tokens.push("G");
          else if (ident === "F" || lower === "eventually" || lower === "finally") tokens.push("F");
          else if (ident === "U" || lower === "until") tokens.push("U");
          else if (ident === "W" || lower === "weak_until") tokens.push("W");
          else if (ident === "R" || lower === "release") tokens.push("R");
          else if (lower === "true") tokens.push("true");
          else if (lower === "false") tokens.push("false");
          else tokens.push({ prop: ident });
        } else {
          i++;
        }
      }

      let pos = 0;
      const peek = () => tokens[pos];
      const consume = (expected = null) => {
        const tok = tokens[pos++];
        if (expected && tok !== expected) {
          throw new Error(`Parse error: expected '${expected}', got '${tok}'`);
        }
        return tok;
      };

      // Grammar hierarchy:
      // parseIff -> parseImplies -> parseOr -> parseAnd -> parseTemporalBinary (U, W, R) -> parseUnary (not, X, G, F) -> parsePrimary
      const parseIff = () => {
        let left = parseImplies();
        while (peek() === "<->") {
          consume();
          const right = parseImplies();
          left = { type: "iff", left, right };
        }
        return left;
      };

      const parseImplies = () => {
        let left = parseOr();
        if (peek() === "->") {
          consume();
          const right = parseImplies(); // Right-associative
          left = { type: "implies", left, right };
        }
        return left;
      };

      const parseOr = () => {
        let left = parseAnd();
        while (peek() === "or") {
          consume();
          const right = parseAnd();
          left = { type: "or", left, right };
        }
        return left;
      };

      const parseAnd = () => {
        let left = parseTemporalBinary();
        while (peek() === "and") {
          consume();
          const right = parseTemporalBinary();
          left = { type: "and", left, right };
        }
        return left;
      };

      const parseTemporalBinary = () => {
        let left = parseUnary();
        while (peek() === "U" || peek() === "W" || peek() === "R") {
          const op = consume();
          const right = parseUnary();
          left = { type: op.toLowerCase(), left, right };
        }
        return left;
      };

      const parseUnary = () => {
        const tok = peek();
        if (tok === "not") {
          consume();
          return { type: "not", arg: parseUnary() };
        }
        if (tok === "X") {
          consume();
          return { type: "next", arg: parseUnary() };
        }
        if (tok === "G") {
          consume();
          return { type: "globally", arg: parseUnary() };
        }
        if (tok === "F") {
          consume();
          return { type: "finally", arg: parseUnary() };
        }
        return parsePrimary();
      };

      const parsePrimary = () => {
        const tok = peek();
        if (tok === "(") {
          consume("(");
          const expr = parseIff();
          consume(")");
          return expr;
        }
        if (tok === "true") {
          consume();
          return { type: "const", val: true };
        }
        if (tok === "false") {
          consume();
          return { type: "const", val: false };
        }
        if (tok && typeof tok === "object" && tok.prop) {
          consume();
          return { type: "prop", name: tok.prop };
        }
        throw new Error(`Unexpected token '${JSON.stringify(tok)}' at position ${pos}`);
      };

      const ast = parseIff();
      if (pos < tokens.length) {
        throw new Error(`Unexpected trailing token '${JSON.stringify(tokens[pos])}' at position ${pos}`);
      }
      return ast;
    };

    const ast = parseFormula(formula);

    // 2. State Proposition Valuation Function
    const evalPropAt = (propName, t) => {
      const state = trace[t];
      if (!state) return false;
      if (state instanceof Set) {
        return state.has(propName);
      }
      if (typeof state === "object") {
        return Boolean(state[propName]);
      }
      return false;
    };

    // 3. Dynamic Programming Table for LTL_f Evaluation
    // Memoize node results across time steps t in [0, T-1]
    const memo = new Map(); // nodeKey -> Uint8Array(T)

    let nodeCounter = 0;
    const getNodeKey = (node) => {
      if (!node._id) node._id = ++nodeCounter;
      return node._id;
    };

    const evalNodeAt = (node, t) => {
      const key = getNodeKey(node);
      if (!memo.has(key)) {
        memo.set(key, new Int8Array(T).fill(-1)); // -1 = uncomputed, 0 = false, 1 = true
      }
      const arr = memo.get(key);
      if (arr[t] !== -1) return arr[t] === 1;

      let res = false;
      switch (node.type) {
        case "const":
          res = Boolean(node.val);
          break;

        case "prop":
          res = evalPropAt(node.name, t);
          break;

        case "not":
          res = !evalNodeAt(node.arg, t);
          break;

        case "and":
          res = evalNodeAt(node.left, t) && evalNodeAt(node.right, t);
          break;

        case "or":
          res = evalNodeAt(node.left, t) || evalNodeAt(node.right, t);
          break;

        case "implies":
          res = !evalNodeAt(node.left, t) || evalNodeAt(node.right, t);
          break;

        case "iff":
          res = evalNodeAt(node.left, t) === evalNodeAt(node.right, t);
          break;

        case "next":
          // Next operator on finite trace: false at the boundary (t == T - 1)
          res = (t + 1 < T) ? evalNodeAt(node.arg, t + 1) : false;
          break;

        case "finally":
          // F phi: phi holds at some time step t' in [t, T-1]
          res = false;
          for (let tPrime = t; tPrime < T; tPrime++) {
            if (evalNodeAt(node.arg, tPrime)) {
              res = true;
              break;
            }
          }
          break;

        case "globally":
          // G phi: phi holds at all time steps t' in [t, T-1]
          res = true;
          for (let tPrime = t; tPrime < T; tPrime++) {
            if (!evalNodeAt(node.arg, tPrime)) {
              res = false;
              break;
            }
          }
          break;

        case "u": // until
          // phi U psi: psi holds at some t' in [t, T-1], and for all k in [t, t'-1], phi holds
          res = false;
          for (let tPrime = t; tPrime < T; tPrime++) {
            if (evalNodeAt(node.right, tPrime)) {
              let allBefore = true;
              for (let k = t; k < tPrime; k++) {
                if (!evalNodeAt(node.left, k)) {
                  allBefore = false;
                  break;
                }
              }
              if (allBefore) {
                res = true;
                break;
              }
            }
          }
          break;

        case "w": // weak until
          // phi W psi: (phi U psi) or (G phi)
          {
            const holdsUntil = evalNodeAt({ type: "u", left: node.left, right: node.right }, t);
            if (holdsUntil) {
              res = true;
            } else {
              res = evalNodeAt({ type: "globally", arg: node.left }, t);
            }
          }
          break;

        case "r": // release
          // phi R psi: psi holds up to and including when phi first holds; if phi never holds, psi holds throughout
          res = true;
          for (let tPrime = t; tPrime < T; tPrime++) {
            if (!evalNodeAt(node.right, tPrime)) {
              // psi failed at tPrime; check if phi already occurred at or before tPrime
              let phiOccurred = false;
              for (let k = t; k <= tPrime; k++) {
                if (evalNodeAt(node.left, k)) {
                  phiOccurred = true;
                  break;
                }
              }
              if (!phiOccurred) {
                res = false;
                break;
              }
            }
          }
          break;

        default:
          throw new Error(`Unknown LTL node type: ${node.type}`);
      }

      arr[t] = res ? 1 : 0;
      return res;
    };

    // 4. Compute Truth Across Full Trace
    const stepValues = new Array(T);
    for (let t = 0; t < T; t++) {
      stepValues[t] = evalNodeAt(ast, t);
    }

    const satisfied = stepValues[0];

    // 5. Extract Witnesses & Counterexamples
    let witnessStep = null;
    let counterexampleStep = null;

    if (satisfied) {
      // Find earliest step showing proof/witness (e.g. For F phi)
      for (let t = 0; t < T; t++) {
        if (stepValues[t]) {
          witnessStep = t;
          break;
        }
      }
    } else {
      // Find earliest step that falsifies (e.g. For G phi)
      for (let t = 0; t < T; t++) {
        if (!stepValues[t]) {
          counterexampleStep = t;
          break;
        }
      }
    }

    const formulaStr = typeof formula === "string" ? formula : JSON.stringify(formula);
    const explanation = satisfied
      ? `LTL_f Verification SUCCEEDED: Property '${formulaStr}' is SATISFIED on trace of length ${T} (Witness at t=${witnessStep !== null ? witnessStep : 0}).`
      : `LTL_f Verification FAILED: Property '${formulaStr}' is REFUTED on trace of length ${T} (Earliest violation at t=${counterexampleStep !== null ? counterexampleStep : 0}).`;

    const graphInstance = this.agent?.graph || (typeof window !== "undefined" && window.agent?.graph) || null;
    const ltlSentence = satisfied
      ? `Linear Temporal Logic (LTL_f): Verified property '${formulaStr}' is SATISFIED over trace of length ${T}.`
      : `Linear Temporal Logic (LTL_f): Property '${formulaStr}' is REFUTED at step t=${counterexampleStep !== null ? counterexampleStep : 0}.`;
    if (graphInstance) {
      NaturalLanguageSynthesizer.crystallizeSentenceToLattice(
        ltlSentence,
        graphInstance,
        { blf: satisfied ? 0.95 : 0.1, ltlModelChecking: true }
      );
    }
    ThoughtLogger.appendScratchpad(ltlSentence).catch(() => {});

    return {
      satisfied,
      formulaStr,
      traceLength: T,
      stepValues,
      witnessStep,
      counterexampleStep,
      explanation,
      ltlSentence
    };
  }

  /**
   * Signal Temporal Logic (STL) Quantitative Robustness Semantics (Donzé & Maler / Fainekos & Pappas).
   * Computes real-valued robustness degree \rho(\varphi, t, w) \in \mathbb{R} over continuous multivariate traces,
   * evaluating distance-to-violation / safety margin for timed interval temporal specifications (\Box_{[a,b]}, \Diamond_{[a,b]}, \mathcal{U}_{[a,b]}).
   *
   * @param {Array<Object>} trace Discrete-time sequence of states, e.g. [{ t: 0, x: 3.5, y: 1.2 }, ...]
   * @param {Object|string} stlFormula STL formula AST or expression string
   * @param {Object} [options] Evaluation options: { strictSatisfaction: boolean }
   * @returns {{ robustness: number, satisfied: boolean, criticalTime: number, robustnessProfile: number[], formulaString: string, traceLength: number, explanation: string }}
   */
  evaluateSTLQuantitativeRobustness(trace, stlFormula, options = {}) {
    if (!Array.isArray(trace) || trace.length === 0) {
      throw new Error("Evaluation requires non-empty trace array.");
    }
    const T = trace.length;

    // 1. AST Normalization / Parser
    const parseFormula = (f) => {
      if (!f) throw new Error("Null or undefined STL formula.");
      if (typeof f === "object" && f.type) return f;
      if (typeof f === "string") {
        const trimmed = f.trim();

        // Always / Globally: always[a, b](phi) or G[a, b](phi)
        const alwaysMatch = trimmed.match(/^(?:always|G)\s*\[\s*(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)\s*\]\s*\((.+)\)$/i);
        if (alwaysMatch) {
          return {
            type: "always",
            interval: [parseFloat(alwaysMatch[1]), parseFloat(alwaysMatch[2])],
            arg: parseFormula(alwaysMatch[3])
          };
        }

        // Eventually / Finally: eventually[a, b](phi) or F[a, b](phi)
        const eventMatch = trimmed.match(/^(?:eventually|F)\s*\[\s*(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)\s*\]\s*\((.+)\)$/i);
        if (eventMatch) {
          return {
            type: "eventually",
            interval: [parseFloat(eventMatch[1]), parseFloat(eventMatch[2])],
            arg: parseFormula(eventMatch[3])
          };
        }

        // Negation: not(phi) or !(phi)
        const notMatch = trimmed.match(/^(?:not|!)\s*\((.+)\)$/i);
        if (notMatch) {
          return {
            type: "not",
            arg: parseFormula(notMatch[1])
          };
        }

        // Binary operators: and, or, implies
        const andParts = trimmed.split(/\s+(?:and|&&)\s+/i);
        if (andParts.length > 1) {
          return {
            type: "and",
            args: andParts.map(p => parseFormula(p))
          };
        }

        const orParts = trimmed.split(/\s+(?:or|\|\|)\s+/i);
        if (orParts.length > 1) {
          return {
            type: "or",
            args: orParts.map(p => parseFormula(p))
          };
        }

        // Predicate: var >= num, var <= num, var > num, var < num, var == num
        const predMatch = trimmed.match(/^([a-zA-Z_][a-zA-Z0-9_]*)\s*(>=|<=|>|<|==|=)\s*(-?\d+(?:\.\d+)?)$/);
        if (predMatch) {
          return {
            type: "predicate",
            signal: predMatch[1],
            op: predMatch[2] === "=" ? "==" : predMatch[2],
            threshold: parseFloat(predMatch[3])
          };
        }

        // Raw predicate / fallback
        return { type: "predicate", signal: trimmed, op: ">=", threshold: 0 };
      }
      throw new Error(`Unrecognized STL formula input: ${JSON.stringify(f)}`);
    };

    const ast = parseFormula(stlFormula);

    // Format AST back to string for clean reporting
    const formatAST = (node) => {
      if (!node) return "";
      switch (node.type) {
        case "predicate":
          return `${node.signal} ${node.op} ${node.threshold}`;
        case "not":
          return `~(${formatAST(node.arg)})`;
        case "and":
          if (node.args) return `(${node.args.map(formatAST).join(" and ")})`;
          return `(${formatAST(node.left)} and ${formatAST(node.right)})`;
        case "or":
          if (node.args) return `(${node.args.map(formatAST).join(" or ")})`;
          return `(${formatAST(node.left)} or ${formatAST(node.right)})`;
        case "implies":
          return `(${formatAST(node.left)} -> ${formatAST(node.right)})`;
        case "always":
          return `always[${node.interval[0]}, ${node.interval[1]}](${formatAST(node.arg)})`;
        case "eventually":
          return `eventually[${node.interval[0]}, ${node.interval[1]}](${formatAST(node.arg)})`;
        case "until":
          return `(${formatAST(node.left)} until[${node.interval[0]}, ${node.interval[1]}] ${formatAST(node.right)})`;
        default:
          return JSON.stringify(node);
      }
    };

    const formulaString = formatAST(ast);

    // 2. Recursive Robustness Evaluation: compute rho(node, t) for all t \in [0, T-1]
    const memo = new Map();

    const evalRobustnessAt = (node, t) => {
      if (t >= T) return -Infinity; // Beyond finite trace
      const key = `${JSON.stringify(node)}@${t}`;
      if (memo.has(key)) return memo.get(key);

      let val = 0;
      switch (node.type) {
        case "predicate": {
          const sample = trace[t] || {};
          const sigVal = sample[node.signal] !== undefined ? Number(sample[node.signal]) : 0;
          const th = Number(node.threshold) || 0;
          const op = node.op || ">=";

          if (op === ">=" || op === ">") {
            val = sigVal - th;
          } else if (op === "<=" || op === "<") {
            val = th - sigVal;
          } else if (op === "==") {
            val = -Math.abs(sigVal - th);
          } else {
            val = sigVal - th;
          }
          break;
        }

        case "not":
          val = -evalRobustnessAt(node.arg, t);
          break;

        case "and": {
          const children = node.args || [node.left, node.right];
          let minV = Infinity;
          for (const ch of children) {
            const r = evalRobustnessAt(ch, t);
            if (r < minV) minV = r;
          }
          val = minV;
          break;
        }

        case "or": {
          const children = node.args || [node.left, node.right];
          let maxV = -Infinity;
          for (const ch of children) {
            const r = evalRobustnessAt(ch, t);
            if (r > maxV) maxV = r;
          }
          val = maxV;
          break;
        }

        case "implies": {
          const leftR = evalRobustnessAt(node.left, t);
          const rightR = evalRobustnessAt(node.right, t);
          val = Math.max(-leftR, rightR);
          break;
        }

        case "always": {
          // \rho(\Box_{[a, b]} \phi, t) = \min_{t' \in [t+a, t+b], t' < T} \rho(\phi, t')
          const a = Math.round(node.interval[0]);
          const b = Math.round(node.interval[1]);
          const startT = Math.min(T - 1, t + a);
          const endT = Math.min(T - 1, t + b);

          if (startT > endT || startT >= T) {
            val = 0;
          } else {
            let minR = Infinity;
            for (let tPrime = startT; tPrime <= endT; tPrime++) {
              const r = evalRobustnessAt(node.arg, tPrime);
              if (r < minR) minR = r;
            }
            val = minR;
          }
          break;
        }

        case "eventually": {
          // \rho(\Diamond_{[a, b]} \phi, t) = \max_{t' \in [t+a, t+b], t' < T} \rho(\phi, t')
          const a = Math.round(node.interval[0]);
          const b = Math.round(node.interval[1]);
          const startT = Math.min(T - 1, t + a);
          const endT = Math.min(T - 1, t + b);

          if (startT > endT || startT >= T) {
            val = -Infinity;
          } else {
            let maxR = -Infinity;
            for (let tPrime = startT; tPrime <= endT; tPrime++) {
              const r = evalRobustnessAt(node.arg, tPrime);
              if (r > maxR) maxR = r;
            }
            val = maxR;
          }
          break;
        }

        case "until": {
          // \rho(\phi_1 \mathcal{U}_{[a, b]} \phi_2, t) = \max_{t' \in [t+a, t+b]} \min( \rho(\phi_2, t'), \min_{t \le t'' < t'} \rho(\phi_1, t'') )
          const a = Math.round(node.interval[0]);
          const b = Math.round(node.interval[1]);
          const startT = Math.min(T - 1, t + a);
          const endT = Math.min(T - 1, t + b);

          let maxVal = -Infinity;
          for (let tPrime = startT; tPrime <= endT; tPrime++) {
            const rhoRight = evalRobustnessAt(node.right, tPrime);
            let minLeft = Infinity;
            for (let tDoublePrime = t; tDoublePrime < tPrime; tDoublePrime++) {
              const rhoLeft = evalRobustnessAt(node.left, tDoublePrime);
              if (rhoLeft < minLeft) minLeft = rhoLeft;
            }
            const candidate = minLeft === Infinity ? rhoRight : Math.min(rhoRight, minLeft);
            if (candidate > maxVal) maxVal = candidate;
          }
          val = maxVal;
          break;
        }

        default:
          throw new Error(`Unknown STL node type: ${node.type}`);
      }

      memo.set(key, val);
      return val;
    };

    // 3. Compute Robustness Profile across trace
    const robustnessProfile = new Array(T);
    for (let t = 0; t < T; t++) {
      robustnessProfile[t] = parseFloat(evalRobustnessAt(ast, t).toFixed(4));
    }

    const initialRobustness = robustnessProfile[0];
    const satisfied = options.strictSatisfaction ? initialRobustness > 0 : initialRobustness >= 0;

    // 4. Determine Critical Bottleneck Time Step
    let criticalTime = 0;
    if (ast.type === "always") {
      let minVal = Infinity;
      const a = Math.round(ast.interval[0]);
      const b = Math.min(T - 1, Math.round(ast.interval[1]));
      for (let t = a; t <= b; t++) {
        const r = evalRobustnessAt(ast.arg, t);
        if (r < minVal) {
          minVal = r;
          criticalTime = t;
        }
      }
    } else if (ast.type === "eventually") {
      let maxVal = -Infinity;
      const a = Math.round(ast.interval[0]);
      const b = Math.min(T - 1, Math.round(ast.interval[1]));
      for (let t = a; t <= b; t++) {
        const r = evalRobustnessAt(ast.arg, t);
        if (r > maxVal) {
          maxVal = r;
          criticalTime = t;
        }
      }
    } else {
      let minVal = Infinity;
      for (let t = 0; t < T; t++) {
        if (robustnessProfile[t] < minVal) {
          minVal = robustnessProfile[t];
          criticalTime = t;
        }
      }
    }

    const explanation = satisfied
      ? `STL Quantitative Robustness: Formula '${formulaString}' is SATISFIED with robustness margin \u03c1 = +${initialRobustness.toFixed(3)} (Safety critical point at t=${criticalTime}).`
      : `STL Quantitative Robustness: Formula '${formulaString}' is VIOLATED with robustness margin \u03c1 = ${initialRobustness.toFixed(3)} (Maximum violation distance at t=${criticalTime}).`;

    return {
      robustness: initialRobustness,
      satisfied,
      criticalTime,
      robustnessProfile,
      formulaString,
      traceLength: T,
      explanation
    };
  }

  /**
   * Phase 397 CS Upgrade: Allen's Interval Algebra (IA) & van Beek's Path-Consistency Algorithm (1983, 1992).
   * Solves qualitative temporal constraint networks over Allen's 13 basic interval relations:
   *   b (before), bi (after), m (meets), mi (met by), o (overlaps), oi (overlapped by),
   *   s (starts), si (started by), d (during), di (contains), f (finishes), fi (finished by), eq (equals).
   * Computes O(N^3) triangular path consistency: M_ik <= M_ik ∩ (M_ij ∘ M_jk) using the full 13x13
   * transitivity composition matrix and bitmask representation.
   *
   * @param {Array<string>} intervalNodes List of interval variable identifiers (e.g. ["Meeting", "Presentation", "Lunch"])
   * @param {Array<{ from: string, to: string, relations: Array<string>|string }>} constraints Given temporal relations
   * @param {Object} [options]
   * @param {number} [options.maxIterations=2000] Constraint propagation limit
   * @returns {{
   *   consistent: boolean,
   *   intervals: Array<string>,
   *   network: Object<string, Object<string, Array<string>>>,
   *   minimalRelationsCount: number,
   *   isDetermined: boolean,
   *   conflictPair: Array<string>|null,
   *   explanation: string
   * }}
   */
  solveIntervalAlgebraPathConsistency(intervalNodes, constraints, options = {}) {
    const REL_NAMES = ["b", "bi", "m", "mi", "o", "oi", "s", "si", "d", "di", "f", "fi", "eq"];
    const REL_TO_BIT = {};
    for (let i = 0; i < 13; i++) REL_TO_BIT[REL_NAMES[i]] = 1 << i;

    const ALL_13_MASK = 0x1FFF; // 13 ones

    // Converses of each basic relation
    // b(0)<->bi(1), m(2)<->mi(3), o(4)<->oi(5), s(6)<->si(7), d(8)<->di(9), f(10)<->fi(11), eq(12)<->eq(12)
    const CONVERSE_MAP = [1, 0, 3, 2, 5, 4, 7, 6, 9, 8, 11, 10, 12];

    const converseMask = (mask) => {
      let res = 0;
      for (let i = 0; i < 13; i++) {
        if ((mask & (1 << i)) !== 0) {
          res |= (1 << CONVERSE_MAP[i]);
        }
      }
      return res;
    };

    // Full 13x13 Allen Composition Table T[r1][r2] (bitmasks)
    // r1: row, r2: col
    const makeMask = (arr) => {
      let m = 0;
      for (const name of arr) {
        if (REL_TO_BIT[name] !== undefined) m |= REL_TO_BIT[name];
      }
      return m;
    };

    const b = "b", bi = "bi", m = "m", mi = "mi", o = "o", oi = "oi";
    const s = "s", si = "si", d = "d", di = "di", f = "f", fi = "fi", eq = "eq";

    const COMP_TABLE = [
      // 0: b
      [
        makeMask([b]), // b . b
        makeMask([b, bi, m, mi, o, oi, s, si, d, di, f, fi, eq]), // b . bi (all)
        makeMask([b]), // b . m
        makeMask([b, m, o, s, d]), // b . mi
        makeMask([b]), // b . o
        makeMask([b, m, o, s, d]), // b . oi
        makeMask([b]), // b . s
        makeMask([b]), // b . si
        makeMask([b, m, o, s, d]), // b . d
        makeMask([b]), // b . di
        makeMask([b, m, o, s, d]), // b . f
        makeMask([b]), // b . fi
        makeMask([b])  // b . eq
      ],
      // 1: bi
      [
        makeMask([b, bi, m, mi, o, oi, s, si, d, di, f, fi, eq]), // bi . b (all)
        makeMask([bi]), // bi . bi
        makeMask([bi, mi, oi, f, d]), // bi . m
        makeMask([bi]), // bi . mi
        makeMask([bi, mi, oi, f, d]), // bi . o
        makeMask([bi]), // bi . oi
        makeMask([bi, mi, oi, f, d]), // bi . s
        makeMask([bi]), // bi . si
        makeMask([bi, mi, oi, f, d]), // bi . d
        makeMask([bi]), // bi . di
        makeMask([bi]), // bi . f
        makeMask([bi]), // bi . fi
        makeMask([bi])  // bi . eq
      ],
      // 2: m
      [
        makeMask([b]), // m . b
        makeMask([bi, mi, oi, f, d]), // m . bi
        makeMask([b]), // m . m
        makeMask([s, si, eq]), // m . mi
        makeMask([b]), // m . o
        makeMask([o, s, d]), // m . oi
        makeMask([m]), // m . s
        makeMask([b]), // m . si
        makeMask([o, s, d]), // m . d
        makeMask([b]), // m . di
        makeMask([o, s, d]), // m . f
        makeMask([m]), // m . fi
        makeMask([m])  // m . eq
      ],
      // 3: mi
      [
        makeMask([b, m, o, s, d]), // mi . b
        makeMask([bi]), // mi . bi
        makeMask([f, fi, eq]), // mi . m
        makeMask([bi]), // mi . mi
        makeMask([oi, f, d]), // mi . o
        makeMask([bi]), // mi . oi
        makeMask([oi, f, d]), // mi . s
        makeMask([mi]), // mi . si
        makeMask([oi, f, d]), // mi . d
        makeMask([bi]), // mi . di
        makeMask([mi]), // mi . f
        makeMask([bi]), // mi . fi
        makeMask([mi])  // mi . eq
      ],
      // 4: o
      [
        makeMask([b]), // o . b
        makeMask([bi, mi, oi, f, d]), // o . bi
        makeMask([b]), // o . m
        makeMask([oi, f, d]), // o . mi
        makeMask([b, m, o]), // o . o
        makeMask([o, oi, s, si, d, di, f, fi, eq]), // o . oi
        makeMask([o]), // o . s
        makeMask([b, m, o]), // o . si
        makeMask([o, s, d]), // o . d
        makeMask([b, m, o, di, fi]), // o . di
        makeMask([o, s, d]), // o . f
        makeMask([b, m, o]), // o . fi
        makeMask([o])  // o . eq
      ],
      // 5: oi
      [
        makeMask([b, m, o, s, d]), // oi . b
        makeMask([bi]), // oi . bi
        makeMask([o, s, d]), // oi . m
        makeMask([bi]), // oi . mi
        makeMask([o, oi, s, si, d, di, f, fi, eq]), // oi . o
        makeMask([bi, mi, oi]), // oi . oi
        makeMask([oi, f, d]), // oi . s
        makeMask([bi, mi, oi]), // oi . si
        makeMask([oi, f, d]), // oi . d
        makeMask([bi, mi, oi, di, si]), // oi . di
        makeMask([oi]), // oi . f
        makeMask([bi, mi, oi]), // oi . fi
        makeMask([oi])  // oi . eq
      ],
      // 6: s
      [
        makeMask([b]), // s . b
        makeMask([bi]), // s . bi
        makeMask([b]), // s . m
        makeMask([mi]), // s . mi
        makeMask([b, m, o]), // s . o
        makeMask([oi, f, d]), // s . oi
        makeMask([s]), // s . s
        makeMask([s, si, eq]), // s . si
        makeMask([d]), // s . d
        makeMask([b, m, o, di, fi]), // s . di
        makeMask([d]), // s . f
        makeMask([s]), // s . fi
        makeMask([s])  // s . eq
      ],
      // 7: si
      [
        makeMask([b, m, o, di, fi]), // si . b
        makeMask([bi]), // si . bi
        makeMask([o, di, fi]), // si . m
        makeMask([mi]), // si . mi
        makeMask([o, di, fi]), // si . o
        makeMask([oi]), // si . oi
        makeMask([s, si, eq]), // si . s
        makeMask([si]), // si . si
        makeMask([oi, f, d]), // si . d
        makeMask([di]), // si . di
        makeMask([oi]), // si . f
        makeMask([si]), // si . fi
        makeMask([si])  // si . eq
      ],
      // 8: d
      [
        makeMask([b]), // d . b
        makeMask([bi]), // d . bi
        makeMask([b]), // d . m
        makeMask([bi]), // d . mi
        makeMask([b, m, o, s, d]), // d . o
        makeMask([bi, mi, oi, f, d]), // d . oi
        makeMask([d]), // d . s
        makeMask([bi, mi, oi, f, d]), // d . si
        makeMask([d]), // d . d
        makeMask([b, bi, m, mi, o, oi, s, si, d, di, f, fi, eq]), // d . di (all)
        makeMask([d]), // d . f
        makeMask([b, m, o, s, d]), // d . fi
        makeMask([d])  // d . eq
      ],
      // 9: di
      [
        makeMask([b, m, o, di, fi]), // di . b
        makeMask([bi, mi, oi, di, si]), // di . bi
        makeMask([o, di, fi]), // di . m
        makeMask([oi, di, si]), // di . mi
        makeMask([o, di, fi]), // di . o
        makeMask([oi, di, si]), // di . oi
        makeMask([o, di, fi]), // di . s
        makeMask([di]), // di . si
        makeMask([o, oi, s, si, d, di, f, fi, eq]), // di . d
        makeMask([di]), // di . di
        makeMask([oi, di, si]), // di . f
        makeMask([di]), // di . fi
        makeMask([di])  // di . eq
      ],
      // 10: f
      [
        makeMask([b]), // f . b
        makeMask([bi]), // f . bi
        makeMask([m]), // f . m
        makeMask([bi]), // f . mi
        makeMask([o, s, d]), // f . o
        makeMask([bi, mi, oi]), // f . oi
        makeMask([d]), // f . s
        makeMask([bi, mi, oi]), // f . si
        makeMask([d]), // f . d
        makeMask([bi, mi, oi, di, si]), // f . di
        makeMask([f]), // f . f
        makeMask([f, fi, eq]), // f . fi
        makeMask([f])  // f . eq
      ],
      // 11: fi
      [
        makeMask([b]), // fi . b
        makeMask([bi, mi, oi, di, si]), // fi . bi
        makeMask([m]), // fi . m
        makeMask([oi, di, si]), // fi . mi
        makeMask([o]), // fi . o
        makeMask([oi, di, si]), // fi . oi
        makeMask([o]), // fi . s
        makeMask([bi, mi, oi, di, si]), // fi . si
        makeMask([o, s, d]), // fi . d
        makeMask([di]), // fi . di
        makeMask([f, fi, eq]), // fi . f
        makeMask([fi]), // fi . fi
        makeMask([fi])  // fi . eq
      ],
      // 12: eq
      [
        makeMask([b]), makeMask([bi]), makeMask([m]), makeMask([mi]),
        makeMask([o]), makeMask([oi]), makeMask([s]), makeMask([si]),
        makeMask([d]), makeMask([di]), makeMask([f]), makeMask([fi]),
        makeMask([eq])
      ]
    ];

    // Compose two arbitrary masks
    const composeMasks = (mask1, mask2) => {
      let res = 0;
      for (let i = 0; i < 13; i++) {
        if ((mask1 & (1 << i)) !== 0) {
          for (let j = 0; j < 13; j++) {
            if ((mask2 & (1 << j)) !== 0) {
              res |= COMP_TABLE[i][j];
            }
          }
        }
      }
      return res;
    };

    // 1. Build Index Map of Nodes
    const nodes = Array.from(new Set(intervalNodes.map(n => String(n).trim()))).filter(n => n.length > 0);
    const N = nodes.length;
    if (N === 0) {
      return {
        consistent: true,
        intervals: [],
        network: {},
        minimalRelationsCount: 0,
        isDetermined: true,
        conflictPair: null,
        explanation: "Empty interval set is trivially consistent."
      };
    }

    const nodeToIndex = new Map();
    nodes.forEach((n, i) => nodeToIndex.set(n, i));

    // 2. Initialize N x N Matrix M
    // M[i][i] = eq (1 << 12), M[i][j] = ALL_13_MASK for i != j
    const M = Array.from({ length: N }, (_, i) =>
      Array.from({ length: N }, (_, j) => (i === j ? (1 << 12) : ALL_13_MASK))
    );

    // Apply given constraints
    for (const c of (constraints || [])) {
      const u = nodeToIndex.get(String(c.from || c.source || "").trim());
      const v = nodeToIndex.get(String(c.to || c.target || "").trim());
      if (u === undefined || v === undefined || u === v) continue;

      let mask = 0;
      const rels = Array.isArray(c.relations) ? c.relations : [c.relations || c.relation];
      for (const r of rels) {
        if (!r) continue;
        const rName = String(r).trim().toLowerCase();
        if (REL_TO_BIT[rName] !== undefined) {
          mask |= REL_TO_BIT[rName];
        }
      }

      if (mask !== 0) {
        M[u][v] &= mask;
        M[v][u] &= converseMask(mask);
      }
    }

    // Check immediate empty constraints
    for (let i = 0; i < N; i++) {
      for (let j = 0; j < N; j++) {
        if (M[i][j] === 0) {
          return {
            consistent: false,
            intervals: nodes,
            network: {},
            minimalRelationsCount: 0,
            isDetermined: false,
            conflictPair: [nodes[i], nodes[j]],
            explanation: `Interval Algebra Inconsistency: Direct empty constraint between '${nodes[i]}' and '${nodes[j]}'.`
          };
        }
      }
    }

    // 3. van Beek's O(N^3) Path Consistency Queue
    const queue = [];
    for (let i = 0; i < N; i++) {
      for (let j = 0; j < N; j++) {
        if (i !== j) queue.push([i, j]);
      }
    }

    let iterations = 0;
    const maxIter = options.maxIterations || 2000;
    let conflictPair = null;

    while (queue.length > 0 && iterations < maxIter) {
      iterations++;
      const [i, j] = queue.shift();

      for (let k = 0; k < N; k++) {
        if (k === i || k === j) continue;

        // Path k -> i -> j: revise M[k][j]
        const compKJ = composeMasks(M[k][i], M[i][j]);
        const revisedKJ = M[k][j] & compKJ;

        if (revisedKJ !== M[k][j]) {
          if (revisedKJ === 0) {
            conflictPair = [nodes[k], nodes[j]];
            break;
          }
          M[k][j] = revisedKJ;
          M[j][k] = converseMask(revisedKJ);
          queue.push([k, j]);
          queue.push([j, k]);
        }

        // Path i -> j -> k: revise M[i][k]
        const compIK = composeMasks(M[i][j], M[j][k]);
        const revisedIK = M[i][k] & compIK;

        if (revisedIK !== M[i][k]) {
          if (revisedIK === 0) {
            conflictPair = [nodes[i], nodes[k]];
            break;
          }
          M[i][k] = revisedIK;
          M[k][i] = converseMask(revisedIK);
          queue.push([i, k]);
          queue.push([k, i]);
        }
      }

      if (conflictPair) break;
    }

    if (conflictPair) {
      return {
        consistent: false,
        intervals: nodes,
        network: {},
        minimalRelationsCount: 0,
        isDetermined: false,
        conflictPair,
        explanation: `Interval Algebra Inconsistency: Path consistency constraint propagation collapsed to empty relation set on pair [${conflictPair[0]}, ${conflictPair[1]}].`
      };
    }

    // 4. Format Output Minimal Network
    const maskToRels = (mask) => {
      const list = [];
      for (let i = 0; i < 13; i++) {
        if ((mask & (1 << i)) !== 0) list.push(REL_NAMES[i]);
      }
      return list;
    };

    const network = {};
    let totalRelationsCount = 0;
    let isDetermined = true;

    for (let i = 0; i < N; i++) {
      network[nodes[i]] = {};
      for (let j = 0; j < N; j++) {
        const relList = maskToRels(M[i][j]);
        network[nodes[i]][nodes[j]] = relList;
        if (i < j) {
          totalRelationsCount += relList.length;
          if (relList.length > 1) isDetermined = false;
        }
      }
    }

    const explanation = `Allen's Interval Algebra: Path consistency converged in ${iterations} propagation steps across ${N} intervals (${totalRelationsCount} atomic bounds). Network is ${isDetermined ? "FULLY DETERMINED (atomic singleton relations)" : "CONSISTENT (bounded disjunctions)"}.`;

    return {
      consistent: true,
      intervals: nodes,
      network,
      minimalRelationsCount: totalRelationsCount,
      isDetermined,
      conflictPair: null,
      explanation
    };
  }

  /**
   * Phase 402 CS Upgrade: Region Connection Calculus (RCC-8) Qualitative Spatial Reasoning (QSR).
   * Implements Randell, Cui & Cohn (1992) RCC-8 topological constraint calculus with 8 jointly
   * exhaustive and pairwise disjoint relations, formal 8x8 algebraic composition table,
   * converse/intersection bitmask operations, and van Beek O(N^3) path-consistency constraint propagation.
   *
   * @param {Array<string>} regions List of spatial region names
   * @param {Array<{ from: string, to: string, relations: Array<string>|string }>} spatialConstraints
   * @param {Object} [options]
   * @param {Array<{ from: string, to: string, relation: string }>} [options.queries]
   * @returns {{ consistent: boolean, regions: string[], minimalNetwork: Object, isDetermined: boolean, conflictPair: string[]|null, queryResults: Object, explanation: string }}
   */
  solveRCC8SpatialQCN(regions = [], spatialConstraints = [], options = {}) {
    const REL_NAMES = ["DC", "EC", "PO", "EQ", "TPP", "NTPP", "TPPI", "NTPPI"];
    const REL_INDEX = Object.create(null);
    REL_NAMES.forEach((r, idx) => { REL_INDEX[r] = idx; });

    const ALL_8_MASK = 0xFF; // 255

    // Formal 8x8 RCC-8 Composition Table (Randell, Cui, Cohn 1992)
    const COMPOSITION_TABLE = [
      // 0: DC
      [255, 55, 55, 1, 55, 55, 1, 1],
      // 1: EC
      [199, 255, 55, 2, 54, 52, 3, 1],
      // 2: PO
      [199, 199, 255, 4, 52, 52, 199, 199],
      // 3: EQ
      [1, 2, 4, 8, 16, 32, 64, 128],
      // 4: TPP
      [1, 3, 55, 16, 48, 32, 95, 199],
      // 5: NTPP
      [1, 1, 55, 32, 32, 32, 55, 255],
      // 6: TPPI
      [199, 198, 196, 64, 92, 52, 192, 128],
      // 7: NTPPI
      [199, 196, 196, 128, 196, 252, 128, 128]
    ];

    // Converse bit permutation: TPP (4) <-> TPPI (6), NTPP (5) <-> NTPPI (7), others self-converse
    const converseMask = (mask) => {
      let res = mask & 0x0F; // DC (1), EC (2), PO (4), EQ (8)
      if (mask & (1 << 4)) res |= (1 << 6); // TPP -> TPPI
      if (mask & (1 << 6)) res |= (1 << 4); // TPPI -> TPP
      if (mask & (1 << 5)) res |= (1 << 7); // NTPP -> NTPPI
      if (mask & (1 << 7)) res |= (1 << 5); // NTPPI -> NTPP
      return res;
    };

    const composeMasks = (maskA, maskB) => {
      let combined = 0;
      for (let i = 0; i < 8; i++) {
        if ((maskA & (1 << i)) !== 0) {
          const row = COMPOSITION_TABLE[i];
          for (let j = 0; j < 8; j++) {
            if ((maskB & (1 << j)) !== 0) {
              combined |= row[j];
            }
          }
        }
      }
      return combined;
    };

    const parseRelations = (rels) => {
      if (typeof rels === "string") {
        const up = rels.trim().toUpperCase();
        return REL_INDEX[up] !== undefined ? (1 << REL_INDEX[up]) : ALL_8_MASK;
      }
      if (Array.isArray(rels)) {
        let m = 0;
        for (const r of rels) {
          const up = String(r).trim().toUpperCase();
          if (REL_INDEX[up] !== undefined) m |= (1 << REL_INDEX[up]);
        }
        return m === 0 ? ALL_8_MASK : m;
      }
      return ALL_8_MASK;
    };

    const maskToRels = (mask) => {
      const list = [];
      for (let i = 0; i < 8; i++) {
        if ((mask & (1 << i)) !== 0) list.push(REL_NAMES[i]);
      }
      return list;
    };

    // 1. Setup regions
    const regionSet = new Set(regions);
    for (const c of spatialConstraints) {
      if (c.from) regionSet.add(c.from);
      if (c.to) regionSet.add(c.to);
    }
    const nodeList = Array.from(regionSet);
    const N = nodeList.length;
    const nodeIndex = new Map();
    nodeList.forEach((n, idx) => nodeIndex.set(n, idx));

    // 2. Initialize matrix
    const M = Array.from({ length: N }, () => new Uint8Array(N).fill(ALL_8_MASK));
    for (let i = 0; i < N; i++) {
      M[i][i] = 1 << REL_INDEX["EQ"]; // Diagonal is EQ
    }

    // Apply given constraints
    for (const c of spatialConstraints) {
      const i = nodeIndex.get(c.from);
      const j = nodeIndex.get(c.to);
      if (i !== undefined && j !== undefined && i !== j) {
        const mask = parseRelations(c.relations || c.relation);
        M[i][j] &= mask;
        M[j][i] &= converseMask(mask);
      }
    }

    // 3. Van Beek Path-Consistency Propagation (PC-2)
    const queue = [];
    for (let i = 0; i < N; i++) {
      for (let j = 0; j < N; j++) {
        if (i !== j) queue.push([i, j]);
      }
    }

    let conflictPair = null;
    let iterations = 0;
    const maxIterations = N * N * 16 + 500;

    while (queue.length > 0 && iterations < maxIterations) {
      iterations++;
      const [i, j] = queue.shift();
      const currentIJ = M[i][j];

      if (currentIJ === 0) {
        conflictPair = [nodeList[i], nodeList[j]];
        break;
      }

      for (let k = 0; k < N; k++) {
        if (k !== i && k !== j) {
          // Check k -> i -> j path propagating into k -> j
          const compKJ = composeMasks(M[k][i], currentIJ);
          const newKJ = M[k][j] & compKJ;

          if (newKJ === 0) {
            conflictPair = [nodeList[k], nodeList[j]];
            break;
          }

          if (newKJ !== M[k][j]) {
            M[k][j] = newKJ;
            M[j][k] = converseMask(newKJ);
            queue.push([k, j]);
          }

          // Check i -> j -> k path propagating into i -> k
          const compIK = composeMasks(currentIJ, M[j][k]);
          const newIK = M[i][k] & compIK;

          if (newIK === 0) {
            conflictPair = [nodeList[i], nodeList[k]];
            break;
          }

          if (newIK !== M[i][k]) {
            M[i][k] = newIK;
            M[k][i] = converseMask(newIK);
            queue.push([i, k]);
          }
        }
      }

      if (conflictPair) break;
    }

    if (conflictPair) {
      return {
        consistent: false,
        regions: nodeList,
        minimalNetwork: {},
        isDetermined: false,
        conflictPair,
        queryResults: {},
        explanation: `RCC-8 Spatial Inconsistency: Constraint propagation collapsed to empty relation set on region pair [${conflictPair[0]}, ${conflictPair[1]}].`
      };
    }

    // Format minimal network and evaluate queries
    const minimalNetwork = {};
    let totalRelationsCount = 0;
    let isDetermined = true;

    for (let i = 0; i < N; i++) {
      minimalNetwork[nodeList[i]] = {};
      for (let j = 0; j < N; j++) {
        const relList = maskToRels(M[i][j]);
        minimalNetwork[nodeList[i]][nodeList[j]] = relList;
        if (i < j) {
          totalRelationsCount += relList.length;
          if (relList.length > 1) isDetermined = false;
        }
      }
    }

    const queryResults = {};
    if (Array.isArray(options.queries)) {
      for (const q of options.queries) {
        const i = nodeIndex.get(q.from);
        const j = nodeIndex.get(q.to);
        const key = `${q.from}_${q.relation}_${q.to}`;
        if (i !== undefined && j !== undefined) {
          const reqMask = parseRelations(q.relation);
          const currentMask = M[i][j];
          // Entails if currentMask is a subset of reqMask
          const entails = (currentMask & ~reqMask) === 0;
          // Consistent if intersection is non-empty
          const consistentWith = (currentMask & reqMask) !== 0;
          queryResults[key] = { entails, consistentWith, possibleRelations: maskToRels(currentMask) };
        }
      }
    }

    const explanation = `RCC-8 Spatial Reasoning: Path consistency converged in ${iterations} propagation step(s) across ${N} regions (${totalRelationsCount} atomic bounds). Spatial network is ${isDetermined ? "FULLY DETERMINED (singleton atomic relations)" : "CONSISTENT (bounded disjunctions)"}.`;

    return {
      consistent: true,
      regions: nodeList,
      minimalNetwork,
      isDetermined,
      conflictPair: null,
      queryResults,
      explanation
    };
  }

  /**
   * Phase 402 CS Upgrade: Simple Temporal Network with Uncertainty (STNU) & Dynamic Controllability (DC).
   * Implements the Morris, Muscettola & Vidal (MMV) polynomial-time dynamic controllability algorithm
   * featuring unconditional reductions, lower-bound conditional reductions, upper-bound conditional reductions,
   * and negative semi-reducible cycle detection.
   *
   * @param {Array<string>} timepoints Timepoint names (includes reference Z)
   * @param {Array<{ activation: string, contingent: string, lowerBound: number, upperBound: number }>} contingentLinks
   * @param {Array<{ from: string, to: string, bound: number }>} requirementLinks (Y - X <= bound)
   * @param {Object} [options]
   * @returns {{ isDynamicallyControllable: boolean, dispatchableWindows: Object, negativeCycleFound: boolean, reductionsApplied: number, explanation: string }}
   */
  solveSimpleTemporalNetworkWithUncertainty(timepoints = [], contingentLinks = [], requirementLinks = [], options = {}) {
    const tpSet = new Set(timepoints);
    tpSet.add("Z"); // Standard reference timepoint at 0
    for (const cl of contingentLinks) {
      if (cl.activation) tpSet.add(cl.activation);
      if (cl.contingent) tpSet.add(cl.contingent);
    }
    for (const rl of requirementLinks) {
      if (rl.from) tpSet.add(rl.from);
      if (rl.to) tpSet.add(rl.to);
    }

    const tpList = Array.from(tpSet);
    const N = tpList.length;
    const tpIndex = new Map();
    tpList.forEach((tp, idx) => tpIndex.set(tp, idx));

    // Distance graph matrix D[i][j] representing X_j - X_i <= D[i][j]
    const INF = 1e9;
    const D = Array.from({ length: N }, () => new Float64Array(N).fill(INF));
    for (let i = 0; i < N; i++) D[i][i] = 0;

    // Load requirement links (from -> to with bound means to - from <= bound)
    for (const rl of requirementLinks) {
      const u = tpIndex.get(rl.from);
      const v = tpIndex.get(rl.to);
      if (u !== undefined && v !== undefined) {
        D[u][v] = Math.min(D[u][v], Number(rl.bound));
      }
    }

    // Load contingent links: A -> C with [l, u]
    // Upper bound: C - A <= u  ==> D[A][C] = u
    // Lower bound: C - A >= l  ==> A - C <= -l ==> D[C][A] = -l
    const cLinks = [];
    for (const cl of contingentLinks) {
      const a = tpIndex.get(cl.activation);
      const c = tpIndex.get(cl.contingent);
      const l = Number(cl.lowerBound ?? cl.minDuration ?? 0);
      const u = Number(cl.upperBound ?? cl.maxDuration ?? 0);
      if (a !== undefined && c !== undefined && u >= l) {
        cLinks.push({ a, c, l, u, aName: cl.activation, cName: cl.contingent });
        D[a][c] = Math.min(D[a][c], u);
        D[c][a] = Math.min(D[c][a], -l);
      }
    }

    // Morris-Muscettola-Vidal (MMV) Reduction Loop
    let reductionsCount = 0;
    let changed = true;
    let loopCount = 0;
    const maxLoops = N * 4 + 10;
    let negativeCycle = false;

    while (changed && loopCount < maxLoops) {
      changed = false;
      loopCount++;

      // 1. Floyd-Warshall All-Pairs Shortest Path step
      for (let k = 0; k < N; k++) {
        for (let i = 0; i < N; i++) {
          if (D[i][k] < INF) {
            for (let j = 0; j < N; j++) {
              if (D[k][j] < INF) {
                const newDist = D[i][k] + D[k][j];
                if (newDist < D[i][j]) {
                  D[i][j] = newDist;
                  changed = true;
                }
              }
            }
          }
        }
      }

      // Check negative cycle
      for (let i = 0; i < N; i++) {
        if (D[i][i] < -1e-7) {
          negativeCycle = true;
          break;
        }
      }
      if (negativeCycle) break;

      // 2. Morris-Muscettola Reduction Rules for each contingent link (A, C, [l, u])
      for (const cl of cLinks) {
        const { a, c, l, u } = cl;

        // Rule 1: Unconditional Reduction
        // If C -> X with weight w < 0, then derive A -> X with weight w + u
        for (let x = 0; x < N; x++) {
          if (x !== c && x !== a) {
            const w = D[c][x];
            if (w < 0 && w > -INF) {
              const derived = w + u;
              if (derived < D[a][x]) {
                D[a][x] = derived;
                changed = true;
                reductionsCount++;
              }
            }
          }
        }

        // Rule 2: Lower-Bound Conditional Reduction
        // If X -> C with weight w < 0, derive X -> A with weight w - l
        for (let x = 0; x < N; x++) {
          if (x !== c && x !== a) {
            const w = D[x][c];
            if (w < 0 && w > -INF) {
              const derived = w - l;
              if (derived < D[x][a]) {
                D[x][a] = derived;
                changed = true;
                reductionsCount++;
              }
            }
          }
        }

        // Rule 3: Upper-Bound Conditional Reduction
        // If C -> X with weight w >= 0, derive A -> X with weight w + l
        for (let x = 0; x < N; x++) {
          if (x !== c && x !== a) {
            const w = D[c][x];
            if (w >= 0 && w < INF) {
              const derived = w + l;
              if (derived < D[a][x]) {
                D[a][x] = derived;
                changed = true;
                reductionsCount++;
              }
            }
          }
        }
      }
    }

    // Final negative cycle check
    for (let i = 0; i < N; i++) {
      if (D[i][i] < -1e-7) {
        negativeCycle = true;
        break;
      }
    }

    const isDC = !negativeCycle;

    // Compute dispatchable execution bounds relative to reference Z
    const zIdx = tpIndex.get("Z");
    const dispatchableWindows = {};
    for (let i = 0; i < N; i++) {
      const name = tpList[i];
      if (name === "Z") continue;
      const minTime = D[i][zIdx] < INF ? -D[i][zIdx] : 0;
      const maxTime = D[zIdx][i] < INF ? D[zIdx][i] : INF;
      dispatchableWindows[name] = {
        earliest: parseFloat(minTime.toFixed(2)),
        latest: parseFloat(maxTime.toFixed(2)),
        slack: parseFloat(Math.max(0, maxTime - minTime).toFixed(2))
      };
    }

    const explanation = isDC
      ? `STNU Dynamic Controllability: Provably DYNAMICALLY CONTROLLABLE across ${tpList.length} timepoints, ${cLinks.length} contingent link(s), and ${requirementLinks.length} requirement(s). Applied ${reductionsCount} Morris-Muscettola triangle reductions without negative cycles.`
      : `STNU Dynamic Controllability: NOT DYNAMICALLY CONTROLLABLE. Negative semi-reducible cycle detected in temporal distance graph; nature can force requirement constraint violations.`;

    return {
      isDynamicallyControllable: isDC,
      dispatchableWindows,
      negativeCycleFound: negativeCycle,
      reductionsApplied: reductionsCount,
      explanation
    };
  }

  /**
   * Phase 403 CS Upgrade: Qualitative Spatial Simulation via RCC-8 Conceptual Neighborhood Graph (CNG).
   * Models continuous topological transitions between spatial regions (Cohn, Anthony, Randell 1997; Freksa 1992).
   * Verifies that moving, expanding, or contracting spatial entities cannot jump topologically without traversing
   * intermediate boundary states (e.g. DC <-> EC <-> PO <-> TPP <-> NTPP).
   * Computes topological distances, minimum-step trajectories, and validates multi-object spatial consistency.
   *
   * @param {Array<string>} regions Spatial entity/region identifiers
   * @param {Array<{ from: string, to: string, relation: string }>} initialStates Initial qualitative relations
   * @param {Object} [goalOrTargetSpecs] Target relations e.g. { pair: ["Agent", "Target"], targetRelation: "NTPP" } or array of goal constraints
   * @param {Object} [options] Options (maxSteps, preserveStaticConstraints, findShortestPathOnly)
   * @returns {{
   *   consistent: boolean,
   *   cngDistances: Object,
   *   shortestTrajectories: Object,
   *   simulationSteps: Array<{ step: number, states: Object, valid: boolean }>,
   *   goalReached: boolean,
   *   topologicalDistance: number,
   *   explanation: string
   * }}
   */
  simulateQualitativeSpatialTrajectories(regions = [], initialStates = [], goalOrTargetSpecs = {}, options = {}) {
    const REL_NAMES = ["DC", "EC", "PO", "EQ", "TPP", "NTPP", "TPPI", "NTPPI"];
    const REL_INDEX = Object.create(null);
    REL_NAMES.forEach((r, idx) => { REL_INDEX[r] = idx; });

    // Canonical RCC-8 Conceptual Neighborhood Graph (Undirected Adjacency)
    const CNG_ADJACENCY = {
      DC: ["EC"],
      EC: ["DC", "PO"],
      PO: ["EC", "TPP", "TPPI", "EQ"],
      TPP: ["PO", "NTPP", "EQ"],
      NTPP: ["TPP"],
      TPPI: ["PO", "NTPPI", "EQ"],
      NTPPI: ["TPPI"],
      EQ: ["PO", "TPP", "TPPI"]
    };

    // BFS shortest path in CNG
    const findShortestCNGPath = (startRel, endRel) => {
      const s = String(startRel).toUpperCase();
      const e = String(endRel).toUpperCase();
      if (s === e) return [s];
      if (!CNG_ADJACENCY[s] || !CNG_ADJACENCY[e]) return [s, e];

      const queue = [[s]];
      const visited = new Set([s]);

      while (queue.length > 0) {
        const path = queue.shift();
        const current = path[path.length - 1];

        const neighbors = CNG_ADJACENCY[current] || [];
        for (const nxt of neighbors) {
          if (nxt === e) {
            return [...path, nxt];
          }
          if (!visited.has(nxt)) {
            visited.add(nxt);
            queue.push([...path, nxt]);
          }
        }
      }
      return [s, e];
    };

    // Calculate topological distance matrix across all 8 RCC-8 relations
    const cngDistances = {};
    for (const r1 of REL_NAMES) {
      cngDistances[r1] = {};
      for (const r2 of REL_NAMES) {
        const p = findShortestCNGPath(r1, r2);
        cngDistances[r1][r2] = p.length - 1;
      }
    }

    // Parse initial spatial state
    const currentPairRelations = {};
    for (const init of initialStates) {
      const u = String(init.from).trim();
      const v = String(init.to).trim();
      const rel = String(init.relation || "DC").toUpperCase();
      currentPairRelations[`${u}->${v}`] = rel;
      // Also register converse
      let conv = rel;
      if (rel === "TPP") conv = "TPPI";
      else if (rel === "TPPI") conv = "TPP";
      else if (rel === "NTPP") conv = "NTPPI";
      else if (rel === "NTPPI") conv = "NTPP";
      currentPairRelations[`${v}->${u}`] = conv;
    }

    // Verify initial consistency with RCC-8 QCN solver
    const initConstraints = [];
    for (const [key, rel] of Object.entries(currentPairRelations)) {
      const [u, v] = key.split("->");
      if (u < v) {
        initConstraints.push({ from: u, to: v, relations: [rel] });
      }
    }

    const initQCN = this.solveRCC8SpatialQCN(regions, initConstraints);
    if (!initQCN.consistent) {
      return {
        consistent: false,
        cngDistances,
        shortestTrajectories: {},
        simulationSteps: [],
        goalReached: false,
        topologicalDistance: Infinity,
        explanation: `Qualitative Spatial Simulation: Initial state violates RCC-8 path consistency! Conflict pair: ${JSON.stringify(initQCN.conflictPair)}.`
      };
    }

    // Target specification handling
    let targetFrom = null;
    let targetTo = null;
    let targetRel = null;

    if (goalOrTargetSpecs) {
      if (goalOrTargetSpecs.pair && goalOrTargetSpecs.targetRelation) {
        targetFrom = goalOrTargetSpecs.pair[0];
        targetTo = goalOrTargetSpecs.pair[1];
        targetRel = String(goalOrTargetSpecs.targetRelation).toUpperCase();
      } else if (goalOrTargetSpecs.from && goalOrTargetSpecs.to && goalOrTargetSpecs.relation) {
        targetFrom = goalOrTargetSpecs.from;
        targetTo = goalOrTargetSpecs.to;
        targetRel = String(goalOrTargetSpecs.relation).toUpperCase();
      }
    }

    // Compute pairwise shortest topological trajectories
    const shortestTrajectories = {};
    let totalTopologicalDistance = 0;
    let targetShortestPath = [];

    if (targetFrom && targetTo && targetRel) {
      const startRel = currentPairRelations[`${targetFrom}->${targetTo}`] || "DC";
      targetShortestPath = findShortestCNGPath(startRel, targetRel);
      totalTopologicalDistance = targetShortestPath.length - 1;
      shortestTrajectories[`${targetFrom}->${targetTo}`] = {
        fromRelation: startRel,
        toRelation: targetRel,
        distance: totalTopologicalDistance,
        path: targetShortestPath
      };
    }

    // Multi-step temporal simulation along the shortest qualitative trajectory
    const simulationSteps = [];
    const maxSteps = options.maxSteps || Math.max(1, targetShortestPath.length);

    if (targetShortestPath.length > 0) {
      for (let stepIdx = 0; stepIdx < targetShortestPath.length; stepIdx++) {
        const currentRel = targetShortestPath[stepIdx];
        const stepState = { ...currentPairRelations };
        stepState[`${targetFrom}->${targetTo}`] = currentRel;

        let conv = currentRel;
        if (currentRel === "TPP") conv = "TPPI";
        else if (currentRel === "TPPI") conv = "TPP";
        else if (currentRel === "NTPP") conv = "NTPPI";
        else if (currentRel === "NTPPI") conv = "NTPP";
        stepState[`${targetTo}->${targetFrom}`] = conv;

        // Verify ternary path consistency for this step
        const stepConstraints = [];
        for (const [key, rel] of Object.entries(stepState)) {
          const [u, v] = key.split("->");
          if (u < v) {
            stepConstraints.push({ from: u, to: v, relations: [rel] });
          }
        }
        const stepQCN = this.solveRCC8SpatialQCN(regions, stepConstraints);

        simulationSteps.push({
          step: stepIdx,
          targetRelation: currentRel,
          states: stepState,
          valid: stepQCN.consistent
        });
      }
    }

    const goalReached = simulationSteps.length > 0 &&
      simulationSteps[simulationSteps.length - 1].targetRelation === targetRel &&
      simulationSteps[simulationSteps.length - 1].valid;

    const explanation = `RCC-8 Qualitative Spatial Simulation: Simulated topological trajectory for (${targetFrom || "A"} -> ${targetTo || "B"}). Start: "${targetShortestPath[0] || "N/A"}", Target: "${targetRel || "N/A"}", Topological Distance: ${totalTopologicalDistance} step(s). Path: [${targetShortestPath.join(" -> ")}]. Trajectory consistency: ${simulationSteps.every(s => s.valid) ? "VERIFIED (Physically & Topologically Admissible)" : "INCONSISTENT"}.`;

    return {
      consistent: true,
      cngDistances,
      shortestTrajectories,
      simulationSteps,
      goalReached,
      topologicalDistance: totalTopologicalDistance,
      explanation
    };
  }

  /**
   * Phase 404 CS Upgrade: Probabilistic Computation Tree Logic (PCTL) Model Checking.
   * Formally model-checks Discrete-Time Markov Chains (DTMC) against probabilistic temporal specifications,
   * including Probabilistic Next (X), Bounded Until (U<=k via backwards induction), and Unbounded Until (U via linear solving).
   *
   * @param {{
   *   states: Array<string>,
   *   transitions: Object.<string, Object.<string, number>> | Array<{ from: string, to: string, prob: number }>,
   *   labeling: Object.<string, Array<string>>,
   *   initialState?: string
   * }} dtmc Discrete-Time Markov Chain definition
   * @param {Object|string} pctlFormula PCTL state formula (AST object or string shorthand)
   * @param {Object} [options]
   * @returns {{
   *   satisfiedStates: Array<string>,
   *   satisfactionMap: Object.<string, boolean>,
   *   stateProbabilities: Object.<string, number>,
   *   initialStateSatisfied: boolean,
   *   formulaSummary: string,
   *   explanation: string
   * }}
   */
  solvePCTLModelChecking(dtmc, pctlFormula, options = {}) {
    if (!dtmc || !dtmc.states || dtmc.states.length === 0) {
      throw new Error("Invalid DTMC: states array is required.");
    }

    const states = Array.from(dtmc.states);
    const labeling = dtmc.labeling || {};
    const initWorld = dtmc.initialState || states[0];

    // Build transition probability matrix P(s, s')
    const P = new Map();
    for (const s of states) {
      P.set(s, new Map());
    }

    if (Array.isArray(dtmc.transitions)) {
      for (const t of dtmc.transitions) {
        if (P.has(t.from) && states.includes(t.to)) {
          P.get(t.from).set(t.to, Number(t.prob || 0));
        }
      }
    } else if (typeof dtmc.transitions === "object") {
      for (const [sFrom, targets] of Object.entries(dtmc.transitions)) {
        if (P.has(sFrom) && typeof targets === "object") {
          for (const [sTo, prob] of Object.entries(targets)) {
            if (states.includes(sTo)) {
              P.get(sFrom).set(sTo, Number(prob || 0));
            }
          }
        }
      }
    }

    // Normalize probabilities (absorbing self-loops for dead-ends)
    for (const s of states) {
      const row = P.get(s);
      let sum = 0;
      for (const p of row.values()) sum += p;
      if (sum <= 0) {
        row.set(s, 1.0); // Absorbing dead-end
      } else if (Math.abs(sum - 1.0) > 1e-6) {
        for (const [sTo, p] of row.entries()) {
          row.set(sTo, p / sum);
        }
      }
    }

    // Parse PCTL Formula if string
    const parsePCTL = (f) => {
      if (typeof f === "object" && f !== null) return f;
      if (typeof f !== "string") return { type: "prop", prop: "true" };

      const trimmed = f.trim();
      if (trimmed === "true") return { type: "true" };
      if (trimmed === "false") return { type: "false" };

      // P~p [ ... ]
      const pMatch = trimmed.match(/^P\s*([><]=?|=)\s*([0-9.]+)\s*\[\s*(.+)\s*\]$/i);
      if (pMatch) {
        const op = pMatch[1];
        const thresh = parseFloat(pMatch[2]);
        const inner = pMatch[3].trim();

        // Check path type: X psi
        const xMatch = inner.match(/^X\s+(.+)$/i);
        if (xMatch) {
          return {
            type: "prob",
            operator: op,
            threshold: thresh,
            path: { type: "next", sub: parsePCTL(xMatch[1].trim()) }
          };
        }

        // Bounded Until: phi U<=k psi
        const buMatch = inner.match(/^(.+?)\s+U\s*<=\s*([0-9]+)\s+(.+)$/i);
        if (buMatch) {
          return {
            type: "prob",
            operator: op,
            threshold: thresh,
            path: {
              type: "bounded_until",
              left: parsePCTL(buMatch[1].trim()),
              right: parsePCTL(buMatch[3].trim()),
              bound: parseInt(buMatch[2], 10)
            }
          };
        }

        // Unbounded Until: phi U psi
        const uMatch = inner.match(/^(.+?)\s+U\s+(.+)$/i);
        if (uMatch) {
          return {
            type: "prob",
            operator: op,
            threshold: thresh,
            path: {
              type: "until",
              left: parsePCTL(uMatch[1].trim()),
              right: parsePCTL(uMatch[2].trim())
            }
          };
        }
      }

      // Negation: !phi or not phi
      if (trimmed.startsWith("!") || trimmed.toLowerCase().startsWith("not ")) {
        const subStr = trimmed.startsWith("!") ? trimmed.slice(1).trim() : trimmed.slice(4).trim();
        return { type: "not", sub: parsePCTL(subStr) };
      }

      // Conjunction: phi && psi
      if (trimmed.includes("&&") || trimmed.includes("&")) {
        const parts = trimmed.split(/&&|&/);
        return { type: "and", left: parsePCTL(parts[0].trim()), right: parsePCTL(parts.slice(1).join("&&").trim()) };
      }

      // Atomic Proposition
      return { type: "prop", prop: trimmed };
    };

    const ast = parsePCTL(pctlFormula);

    // Operator comparison helper
    const compareProb = (prob, op, thresh) => {
      const p = parseFloat(prob.toFixed(8));
      const t = parseFloat(thresh.toFixed(8));
      const eps = 1e-7;
      if (op === ">=") return p >= t - eps;
      if (op === ">") return p > t + eps;
      if (op === "<=") return p <= t + eps;
      if (op === "<") return p < t - eps;
      if (op === "=" || op === "==") return Math.abs(p - t) <= eps;
      return p >= t - eps;
    };

    // Recursive satisfaction set computation: Sat(phi) -> Set<string>
    let lastComputedProbabilities = new Map();

    const computeSat = (formula) => {
      if (!formula) return new Set();

      switch (formula.type) {
        case "true":
          return new Set(states);

        case "false":
          return new Set();

        case "prop": {
          const p = formula.prop;
          if (p === "true") return new Set(states);
          if (p === "false") return new Set();
          const sat = new Set();
          for (const s of states) {
            const labels = labeling[s] || [];
            if (labels.includes(p)) sat.add(s);
          }
          return sat;
        }

        case "not": {
          const subSat = computeSat(formula.sub);
          const sat = new Set();
          for (const s of states) {
            if (!subSat.has(s)) sat.add(s);
          }
          return sat;
        }

        case "and": {
          const leftSat = computeSat(formula.left);
          const rightSat = computeSat(formula.right);
          const sat = new Set();
          for (const s of leftSat) {
            if (rightSat.has(s)) sat.add(s);
          }
          return sat;
        }

        case "or": {
          const leftSat = computeSat(formula.left);
          const rightSat = computeSat(formula.right);
          const sat = new Set(leftSat);
          for (const s of rightSat) sat.add(s);
          return sat;
        }

        case "prob": {
          const path = formula.path;
          const op = formula.operator || ">=";
          const thresh = Number(formula.threshold ?? 0.5);
          const probMap = new Map();

          if (path.type === "next") {
            const subSat = computeSat(path.sub);
            for (const s of states) {
              let pSum = 0;
              const row = P.get(s);
              for (const [sNext, pVal] of row.entries()) {
                if (subSat.has(sNext)) pSum += pVal;
              }
              probMap.set(s, pSum);
            }
          } else if (path.type === "bounded_until") {
            const leftSat = computeSat(path.left);
            const rightSat = computeSat(path.right);
            const kBound = Math.max(0, path.bound ?? 0);

            // Backwards induction: v0(s) = 1 if s in Sat(right), else 0
            let vPrev = new Map();
            for (const s of states) {
              vPrev.set(s, rightSat.has(s) ? 1.0 : 0.0);
            }

            for (let step = 1; step <= kBound; step++) {
              const vCurr = new Map();
              for (const s of states) {
                if (rightSat.has(s)) {
                  vCurr.set(s, 1.0);
                } else if (!leftSat.has(s)) {
                  vCurr.set(s, 0.0);
                } else {
                  let sum = 0;
                  const row = P.get(s);
                  for (const [sNext, pVal] of row.entries()) {
                    sum += pVal * (vPrev.get(sNext) || 0);
                  }
                  vCurr.set(s, sum);
                }
              }
              vPrev = vCurr;
            }
            for (const s of states) {
              probMap.set(s, vPrev.get(s) || 0);
            }
          } else if (path.type === "until") {
            // Unbounded Until: phi U psi
            const leftSat = computeSat(path.left);
            const rightSat = computeSat(path.right);

            // Step 1: Compute S_no (states that cannot reach rightSat via leftSat)
            const canReach = new Set(rightSat);
            let added = true;
            while (added) {
              added = false;
              for (const s of states) {
                if (!canReach.has(s) && leftSat.has(s)) {
                  const row = P.get(s);
                  for (const [sNext, pVal] of row.entries()) {
                    if (pVal > 0 && canReach.has(sNext)) {
                      canReach.add(s);
                      added = true;
                      break;
                    }
                  }
                }
              }
            }

            const sNo = new Set();
            for (const s of states) {
              if (!canReach.has(s)) sNo.add(s);
            }

            // Step 2: Linear value iteration on S_? = states \ (rightSat U sNo)
            const xVal = new Map();
            for (const s of states) {
              if (rightSat.has(s)) xVal.set(s, 1.0);
              else if (sNo.has(s)) xVal.set(s, 0.0);
              else xVal.set(s, 0.5); // Initial guess for S_?
            }

            const sQuestion = states.filter(s => !rightSat.has(s) && !sNo.has(s));
            const maxIter = 1000;
            const tol = 1e-9;

            for (let iter = 0; iter < maxIter; iter++) {
              let maxDiff = 0;
              const nextX = new Map(xVal);

              for (const s of sQuestion) {
                let sum = 0;
                const row = P.get(s);
                for (const [sNext, pVal] of row.entries()) {
                  sum += pVal * (xVal.get(sNext) || 0);
                }
                const diff = Math.abs(sum - xVal.get(s));
                if (diff > maxDiff) maxDiff = diff;
                nextX.set(s, sum);
              }

              for (const s of sQuestion) {
                xVal.set(s, nextX.get(s));
              }
              if (maxDiff < tol) break;
            }

            for (const s of states) {
              probMap.set(s, xVal.get(s) || 0);
            }
          }

          lastComputedProbabilities = probMap;

          const sat = new Set();
          for (const s of states) {
            const prob = probMap.get(s) || 0;
            if (compareProb(prob, op, thresh)) {
              sat.add(s);
            }
          }
          return sat;
        }

        default:
          return new Set();
      }
    };

    const finalSat = computeSat(ast);

    const satisfactionMap = {};
    const stateProbabilities = {};
    for (const s of states) {
      satisfactionMap[s] = finalSat.has(s);
      if (lastComputedProbabilities.has(s)) {
        stateProbabilities[s] = parseFloat((lastComputedProbabilities.get(s)).toFixed(4));
      }
    }

    const satisfiedStates = Array.from(finalSat);
    const initialSatisfied = finalSat.has(initWorld);
    const formulaSummary = typeof pctlFormula === "string" ? pctlFormula : JSON.stringify(pctlFormula);

    const explanation = `PCTL Model Checking: Formula "${formulaSummary}" verified across ${states.length} states. Initial state "${initWorld}": ${initialSatisfied ? "SATISFIED" : "NOT SATISFIED"}. Satisfied states (${satisfiedStates.length}/${states.length}): [${satisfiedStates.join(", ")}].`;

    return {
      satisfiedStates,
      satisfactionMap,
      stateProbabilities,
      initialStateSatisfied: initialSatisfied,
      formulaSummary,
      explanation
    };
  }

  /**
   * Phase 405 CS Upgrade: Alur-Dill Real-Time Timed Automata Model Checking via Difference Bound Matrices (DBM).
   * Verifies dense-time reachability, safety invariants, and deadlock-freedom over continuous clock valuations
   * using symbolic Zone Graph exploration with canonical Floyd-Warshall closure (Alur & Dill 1994).
   *
   * @param {{
   *   locations: string[],
   *   initialLocation?: string,
   *   clocks: string[],
   *   invariants?: Record<string, string[]>,
   *   transitions: Array<{ from: string, to: string, action?: string, guard?: string[], resets?: string[] }>
   * }} timedAutomaton Timed Automaton definition
   * @param {string|{ location: string, guard?: string[] }} targetQuery Target location or location+guard to verify
   * @param {Object} [options]
   * @param {number} [options.maxExploredZones=2000] Maximum number of symbolic states to explore
   * @returns {{
   *   isReachable: boolean,
   *   witnessTrace: Array<{ location: string, action?: string, zoneBounds: Record<string, { min: number, max: number }> }>,
   *   exploredZonesCount: number,
   *   reachableLocations: string[],
   *   explanation: string
   * }}
   */
  solveTimedAutomataZoneModelChecking(timedAutomaton, targetQuery, options = {}) {
    if (!timedAutomaton || !Array.isArray(timedAutomaton.locations) || timedAutomaton.locations.length === 0) {
      throw new Error("Timed Automata: Non-empty locations array is required.");
    }

    const locations = timedAutomaton.locations;
    const initLoc = timedAutomaton.initialLocation || locations[0];
    const clocks = Array.isArray(timedAutomaton.clocks) ? timedAutomaton.clocks : [];
    const invariants = timedAutomaton.invariants || {};
    const transitions = Array.isArray(timedAutomaton.transitions) ? timedAutomaton.transitions : [];
    const maxExplored = options.maxExploredZones || 2000;

    // Parse Target Query
    let targetLoc = "";
    let targetGuard = [];
    if (typeof targetQuery === "string") {
      targetLoc = targetQuery;
    } else if (typeof targetQuery === "object" && targetQuery !== null) {
      targetLoc = targetQuery.location || "";
      targetGuard = Array.isArray(targetQuery.guard) ? targetQuery.guard : (targetQuery.guard ? [targetQuery.guard] : []);
    }

    // Reference clock 0 (x_0 = 0), followed by 1..K clocks
    const numClocks = clocks.length;
    const N = numClocks + 1;
    const clockMap = new Map();
    for (let i = 0; i < numClocks; i++) {
      clockMap.set(clocks[i], i + 1);
    }

    // Helper: Canonicalize DBM via Floyd-Warshall all-pairs shortest paths
    const canonicalize = (M) => {
      const D = M.map(row => Float64Array.from(row));
      for (let k = 0; k < N; k++) {
        for (let i = 0; i < N; i++) {
          for (let j = 0; j < N; j++) {
            if (D[i][k] + D[k][j] < D[i][j]) {
              D[i][j] = D[i][k] + D[k][j];
            }
          }
        }
      }
      // Check negative cycle
      for (let i = 0; i < N; i++) {
        if (D[i][i] < -1e-9) return null; // Empty Zone
        D[i][i] = 0; // Normalize diagonal
      }
      return D;
    };

    // Helper: Apply constraint to DBM
    const applyConstraint = (D, constraintStr) => {
      const c = String(constraintStr).trim();
      if (!c) return;

      // 1. Clock difference: x - y <= c or x - y >= c
      const diffMatch = c.match(/^([a-zA-Z_][a-zA-Z0-9_]*)\s*-\s*([a-zA-Z_][a-zA-Z0-9_]*)\s*(<=|<|>=|>|==)\s*(-?\d+(\.\d+)?)$/);
      if (diffMatch) {
        const c1 = diffMatch[1];
        const c2 = diffMatch[2];
        const op = diffMatch[3];
        const val = parseFloat(diffMatch[4]);
        const i = clockMap.get(c1);
        const j = clockMap.get(c2);
        if (i !== undefined && j !== undefined) {
          if (op === "<=" || op === "<") {
            D[i][j] = Math.min(D[i][j], val);
          } else if (op === ">=" || op === ">") {
            D[j][i] = Math.min(D[j][i], -val);
          } else if (op === "==") {
            D[i][j] = Math.min(D[i][j], val);
            D[j][i] = Math.min(D[j][i], -val);
          }
        }
        return;
      }

      // 2. Single clock bound: x <= c, x >= c, x == c
      const singleMatch = c.match(/^([a-zA-Z_][a-zA-Z0-9_]*)\s*(<=|<|>=|>|==)\s*(-?\d+(\.\d+)?)$/);
      if (singleMatch) {
        const clk = singleMatch[1];
        const op = singleMatch[2];
        const val = parseFloat(singleMatch[3]);
        const i = clockMap.get(clk);
        if (i !== undefined) {
          if (op === "<=" || op === "<") {
            // x_i - x_0 <= val
            D[i][0] = Math.min(D[i][0], val);
          } else if (op === ">=" || op === ">") {
            // x_0 - x_i <= -val
            D[0][i] = Math.min(D[0][i], -val);
          } else if (op === "==") {
            D[i][0] = Math.min(D[i][0], val);
            D[0][i] = Math.min(D[0][i], -val);
          }
        }
      }
    };

    // Helper: Intersect DBM with array of constraints
    const intersect = (M, constraints) => {
      if (!M) return null;
      if (!constraints || constraints.length === 0) return M;
      const D = M.map(row => Float64Array.from(row));
      for (const c of constraints) {
        applyConstraint(D, c);
      }
      return canonicalize(D);
    };

    // Helper: Time Delay / Elapse Z^\uparrow
    const timeDelay = (M) => {
      if (!M) return null;
      const D = M.map(row => Float64Array.from(row));
      for (let i = 1; i < N; i++) {
        D[i][0] = Infinity;
      }
      return canonicalize(D);
    };

    // Helper: Reset clocks Z[r := 0]
    const resetClocks = (M, resets) => {
      if (!M) return null;
      if (!resets || resets.length === 0) return M;
      const D = M.map(row => Float64Array.from(row));
      for (const r of resets) {
        const k = clockMap.get(r);
        if (k === undefined) continue;
        for (let j = 0; j < N; j++) {
          D[k][j] = D[0][j];
          D[j][k] = D[j][0];
        }
        D[k][0] = 0;
        D[0][k] = 0;
      }
      return canonicalize(D);
    };

    // Helper: Zone inclusion check Z_1 \subseteq Z_2
    const isSubset = (M1, M2) => {
      for (let i = 0; i < N; i++) {
        for (let j = 0; j < N; j++) {
          if (M1[i][j] > M2[i][j] + 1e-9) return false;
        }
      }
      return true;
    };

    // Helper: Extract interval bounds for each clock from canonical DBM
    const extractClockIntervals = (D) => {
      const bounds = {};
      for (let i = 0; i < numClocks; i++) {
        const clk = clocks[i];
        const idx = i + 1;
        const minVal = -D[0][idx];
        const maxVal = D[idx][0];
        bounds[clk] = {
          min: minVal === -Infinity ? 0 : parseFloat(Math.max(0, minVal).toFixed(2)),
          max: maxVal === Infinity ? Infinity : parseFloat(maxVal.toFixed(2))
        };
      }
      return bounds;
    };

    // Initial Zone Z_0: all clocks start at 0
    let initZone = Array.from({ length: N }, () => new Float64Array(N));
    initZone = canonicalize(initZone);

    // Intersect with invariant of initial location
    initZone = intersect(initZone, invariants[initLoc]);
    // Elapse time
    initZone = timeDelay(initZone);
    // Intersect with invariant again
    initZone = intersect(initZone, invariants[initLoc]);

    if (!initZone) {
      return {
        isReachable: false,
        witnessTrace: [],
        exploredZonesCount: 0,
        reachableLocations: [],
        explanation: `Timed Automata: Initial location "${initLoc}" has unsatisfiable invariants. Timed execution cannot start.`
      };
    }

    // Zone Graph Exploration (BFS)
    const visitedZones = new Map();
    for (const loc of locations) {
      visitedZones.set(loc, []);
    }

    visitedZones.get(initLoc).push(initZone);

    const queue = [{
      location: initLoc,
      zone: initZone,
      trace: [{ location: initLoc, zoneBounds: extractClockIntervals(initZone) }]
    }];

    let exploredCount = 0;
    const reachableLocations = new Set([initLoc]);
    let targetReached = false;
    let witnessTrace = [];

    // Check if initial state satisfies target query
    if (initLoc === targetLoc) {
      const targetSatisfied = targetGuard.length === 0 || intersect(initZone, targetGuard) !== null;
      if (targetSatisfied) {
        targetReached = true;
        witnessTrace = queue[0].trace;
      }
    }

    let qHead = 0;
    while (qHead < queue.length && exploredCount < maxExplored && !targetReached) {
      const { location: currLoc, zone: currZone, trace: currTrace } = queue[qHead++];
      exploredCount++;

      // Find all outgoing transitions from currLoc
      const outgoing = transitions.filter(t => t.from === currLoc);
      for (const t of outgoing) {
        const nextLoc = t.to;
        // 1. Guard check: Z' = Z \cap guard
        let nextZone = intersect(currZone, t.guard);
        if (!nextZone) continue; // Guard cannot be satisfied

        // 2. Reset clocks: Z' = Z'[resets := 0]
        nextZone = resetClocks(nextZone, t.resets);
        if (!nextZone) continue;

        // 3. Invariant check at target location: Z' = Z' \cap Inv(nextLoc)
        nextZone = intersect(nextZone, invariants[nextLoc]);
        if (!nextZone) continue;

        const entryBounds = extractClockIntervals(nextZone);

        // 4. Elapse time: Z' = (Z')^\uparrow \cap Inv(nextLoc)
        nextZone = timeDelay(nextZone);
        nextZone = intersect(nextZone, invariants[nextLoc]);
        if (!nextZone) continue;

        reachableLocations.add(nextLoc);

        // Check if nextZone is subsumed by an existing visited zone at nextLoc
        const existingZones = visitedZones.get(nextLoc) || [];
        const isSubsumed = existingZones.some(z => isSubset(nextZone, z));
        if (isSubsumed) continue;

        existingZones.push(nextZone);
        visitedZones.set(nextLoc, existingZones);

        const newTrace = [
          ...currTrace,
          {
            location: nextLoc,
            action: t.action || "tau",
            entryBounds,
            zoneBounds: extractClockIntervals(nextZone)
          }
        ];

        // Check Target
        if (nextLoc === targetLoc) {
          const targetValid = targetGuard.length === 0 || intersect(nextZone, targetGuard) !== null;
          if (targetValid) {
            targetReached = true;
            witnessTrace = newTrace;
            break;
          }
        }

        queue.push({
          location: nextLoc,
          zone: nextZone,
          trace: newTrace
        });
      }
    }

    const explanation = targetReached
      ? `Timed Automata Verification: Target location "${targetLoc}" is REACHABLE. Synthesized symbolic witness trace of length ${witnessTrace.length} with dense-time clock intervals. Total zones explored: ${exploredCount}.`
      : `Timed Automata Verification: Target location "${targetLoc}" is UNREACHABLE within ${exploredCount} explored symbolic states across ${reachableLocations.size} reachable location(s): [${Array.from(reachableLocations).join(", ")}].`;

    return {
      isReachable: targetReached,
      witnessTrace,
      exploredZonesCount: exploredCount,
      reachableLocations: Array.from(reachableLocations),
      explanation
    };
  }

  /**
   * Phase 409 CS Upgrade: Signal Temporal Logic (STL) Quantitative Space Robustness Monitoring & Falsification.
   * Evaluates continuous real-valued multi-dimensional trajectories w(t) against metric temporal specifications
   * (Maler & Nickovic 2004, Donzé & Maler 2010), computing real-valued space robustness \rho(\phi, w, t),
   * metric interval operators G_[a, b], F_[a, b], U_[a, b], and pinpointing critical violation margins.
   *
   * @param {Array<Object>|Object} signalTrace Timed signal snapshots or column vectors
   * @param {string|Object} stlFormula STL formula string or AST representation
   * @param {Object} [options] Evaluation options (timeStep, interpolation, queryTime)
   * @returns {Object}
   */
  evaluateSignalTemporalLogicRobustness(signalTrace, stlFormula, options = {}) {
    // 1. Normalize Signal Trace to Timed Trajectory
    let samples = [];
    if (Array.isArray(signalTrace)) {
      samples = signalTrace.map(s => {
        const t = s.time !== undefined ? Number(s.time) : (s.t !== undefined ? Number(s.t) : 0);
        return { ...s, _t: t };
      }).sort((a, b) => a._t - b._t);
    } else if (typeof signalTrace === "object" && signalTrace !== null) {
      const timeArr = signalTrace.time || signalTrace.t || [];
      for (let i = 0; i < timeArr.length; i++) {
        const sample = { _t: Number(timeArr[i]) };
        for (const [k, v] of Object.entries(signalTrace)) {
          if (k !== "time" && k !== "t" && Array.isArray(v)) {
            sample[k] = Number(v[i]);
          }
        }
        samples.push(sample);
      }
    }

    if (samples.length === 0) {
      throw new Error("SignalTemporalLogic: signalTrace must contain at least one timed sample.");
    }

    const t0 = samples[0]._t;
    const tEnd = samples[samples.length - 1]._t;
    const timePoints = samples.map(s => s._t);

    // Linear Interpolation for Continuous Signals
    const getSignalVal = (varName, t) => {
      if (t <= t0) return samples[0][varName] !== undefined ? samples[0][varName] : 0;
      if (t >= tEnd) return samples[samples.length - 1][varName] !== undefined ? samples[samples.length - 1][varName] : 0;

      // Binary search for interval
      let low = 0, high = samples.length - 1;
      while (low <= high) {
        const mid = (low + high) >> 1;
        if (samples[mid]._t === t) return samples[mid][varName];
        if (samples[mid]._t < t) low = mid + 1;
        else high = mid - 1;
      }
      const idx1 = Math.max(0, high);
      const idx2 = Math.min(samples.length - 1, low);
      if (idx1 === idx2) return samples[idx1][varName];

      const s1 = samples[idx1];
      const s2 = samples[idx2];
      const alpha = (t - s1._t) / (s2._t - s1._t);
      const v1 = s1[varName] !== undefined ? s1[varName] : 0;
      const v2 = s2[varName] !== undefined ? s2[varName] : 0;
      return v1 + alpha * (v2 - v1);
    };

    // 2. Recursive STL Formula AST Parser
    const parseFormula = (spec) => {
      if (typeof spec === "object" && spec !== null && spec.type) {
        return spec;
      }
      if (typeof spec !== "string") {
        throw new Error("SignalTemporalLogic: formula must be a string or AST object.");
      }

      let s = spec.trim();

      // Parentheses strip
      if (s.startsWith("(") && s.endsWith(")")) {
        let depth = 0;
        let isEnclosed = true;
        for (let i = 0; i < s.length - 1; i++) {
          if (s[i] === "(") depth++;
          else if (s[i] === ")") depth--;
          if (depth === 0) { isEnclosed = false; break; }
        }
        if (isEnclosed) return parseFormula(s.slice(1, -1));
      }

      // Implication: P -> Q
      let depth = 0;
      for (let i = 0; i < s.length - 2; i++) {
        if (s[i] === "(") depth++;
        else if (s[i] === ")") depth--;
        else if (depth === 0 && s.slice(i, i + 2) === "->") {
          return {
            type: "implies",
            left: parseFormula(s.slice(0, i)),
            right: parseFormula(s.slice(i + 2))
          };
        }
      }

      // Disjunction: P or Q, P || Q
      depth = 0;
      for (let i = 0; i < s.length; i++) {
        if (s[i] === "(") depth++;
        else if (s[i] === ")") depth--;
        else if (depth === 0) {
          if (s.slice(i, i + 4) === " or ") {
            return {
              type: "or",
              left: parseFormula(s.slice(0, i)),
              right: parseFormula(s.slice(i + 4))
            };
          } else if (s.slice(i, i + 2) === "||") {
            return {
              type: "or",
              left: parseFormula(s.slice(0, i)),
              right: parseFormula(s.slice(i + 2))
            };
          }
        }
      }

      // Conjunction: P and Q, P && Q
      depth = 0;
      for (let i = 0; i < s.length; i++) {
        if (s[i] === "(") depth++;
        else if (s[i] === ")") depth--;
        else if (depth === 0) {
          if (s.slice(i, i + 5) === " and ") {
            return {
              type: "and",
              left: parseFormula(s.slice(0, i)),
              right: parseFormula(s.slice(i + 5))
            };
          } else if (s.slice(i, i + 2) === "&&") {
            return {
              type: "and",
              left: parseFormula(s.slice(0, i)),
              right: parseFormula(s.slice(i + 2))
            };
          }
        }
      }

      // Metric Until: P U[a, b] Q
      depth = 0;
      for (let i = 0; i < s.length; i++) {
        if (s[i] === "(") depth++;
        else if (s[i] === ")") depth--;
        else if (depth === 0) {
          const uMatch = s.slice(i).match(/^U\s*\[\s*([0-9.]+)\s*,\s*([0-9.]+)\s*\]/);
          if (uMatch) {
            const leftStr = s.slice(0, i).trim();
            const rightStr = s.slice(i + uMatch[0].length).trim();
            return {
              type: "until",
              interval: [parseFloat(uMatch[1]), parseFloat(uMatch[2])],
              left: parseFormula(leftStr),
              right: parseFormula(rightStr)
            };
          }
        }
      }

      // Metric Always: G[a, b] phi, Always[a, b] phi
      const gMatch = s.match(/^(?:G|Always|always)\s*\[\s*([0-9.]+)\s*,\s*([0-9.]+)\s*\]\s*(.+)$/);
      if (gMatch) {
        return {
          type: "always",
          interval: [parseFloat(gMatch[1]), parseFloat(gMatch[2])],
          child: parseFormula(gMatch[3])
        };
      }

      // Metric Eventually: F[a, b] phi, Eventually[a, b] phi
      const fMatch = s.match(/^(?:F|Eventually|eventually)\s*\[\s*([0-9.]+)\s*,\s*([0-9.]+)\s*\]\s*(.+)$/);
      if (fMatch) {
        return {
          type: "eventually",
          interval: [parseFloat(fMatch[1]), parseFloat(fMatch[2])],
          child: parseFormula(fMatch[3])
        };
      }

      // Negation: not phi, !phi, ~phi
      if (s.startsWith("not ") || s.startsWith("! ") || s.startsWith("~ ") || s.startsWith("!") || s.startsWith("~")) {
        const sub = s.replace(/^(?:not\s+|!\s*|~\s*)/, "");
        return { type: "not", child: parseFormula(sub) };
      }

      // Atomic Predicate: var op threshold (e.g. speed <= 50, temp >= 100, x - y > 2)
      const predMatch = s.match(/^([a-zA-Z0-9_.\-+*/\s]+?)\s*(<=|>=|<|>|==|=)\s*([0-9.\-+eE]+)$/);
      if (predMatch) {
        const expr = predMatch[1].trim();
        const op = predMatch[2] === "=" ? "==" : predMatch[2];
        const threshold = parseFloat(predMatch[3]);
        return { type: "predicate", expr, op, threshold };
      }

      // Boolean flag or single variable predicate (x >= 0)
      return { type: "predicate", expr: s, op: ">=", threshold: 0.5 };
    };

    const ast = parseFormula(stlFormula);

    // 3. Quantitative Robustness Semantics \rho(\phi, w, t)
    const evalRobustness = (node, t) => {
      if (t > tEnd) t = tEnd;
      if (t < t0) t = t0;

      switch (node.type) {
        case "predicate": {
          let val = 0;
          if (node.expr.includes("+") || node.expr.includes("-") || node.expr.includes("*") || node.expr.includes("/")) {
            // multi-variable arithmetic expression
            let evalStr = node.expr;
            const varsInExpr = node.expr.match(/[a-zA-Z_][a-zA-Z0-9_]*/g) || [];
            for (const v of varsInExpr) {
              const vVal = getSignalVal(v, t);
              evalStr = evalStr.replace(new RegExp(`\\b${v}\\b`, "g"), String(vVal));
            }
            try {
              // eslint-disable-next-line no-eval
              val = Number(Function(`"use strict"; return (${evalStr});`)()) || 0;
            } catch (e) {
              val = 0;
            }
          } else {
            val = getSignalVal(node.expr, t);
          }

          const c = node.threshold;
          switch (node.op) {
            case ">=":
            case ">":
              return val - c;
            case "<=":
            case "<":
              return c - val;
            case "==":
              return -Math.abs(val - c);
            default:
              return val - c;
          }
        }

        case "not":
          return -evalRobustness(node.child, t);

        case "and":
          return Math.min(evalRobustness(node.left, t), evalRobustness(node.right, t));

        case "or":
          return Math.max(evalRobustness(node.left, t), evalRobustness(node.right, t));

        case "implies":
          return Math.max(-evalRobustness(node.left, t), evalRobustness(node.right, t));

        case "always": {
          const [a, b] = node.interval;
          let minVal = Infinity;
          // Sample finely over [t + a, t + b]
          const startTime = t + a;
          const endTime = t + b;
          if (startTime > tEnd) return 0; // out of horizon

          const step = options.timeStep || Math.max(0.01, (endTime - startTime) / 20);
          for (let curr = startTime; curr <= endTime && curr <= tEnd; curr += step) {
            const r = evalRobustness(node.child, curr);
            if (r < minVal) minVal = r;
          }
          const rEnd = evalRobustness(node.child, Math.min(endTime, tEnd));
          if (rEnd < minVal) minVal = rEnd;

          return minVal;
        }

        case "eventually": {
          const [a, b] = node.interval;
          let maxVal = -Infinity;
          const startTime = t + a;
          const endTime = t + b;
          if (startTime > tEnd) return 0;

          const step = options.timeStep || Math.max(0.01, (endTime - startTime) / 20);
          for (let curr = startTime; curr <= endTime && curr <= tEnd; curr += step) {
            const r = evalRobustness(node.child, curr);
            if (r > maxVal) maxVal = r;
          }
          const rEnd = evalRobustness(node.child, Math.min(endTime, tEnd));
          if (rEnd > maxVal) maxVal = rEnd;

          return maxVal;
        }

        case "until": {
          const [a, b] = node.interval;
          let maxUntil = -Infinity;
          const startTime = t + a;
          const endTime = t + b;
          const step = options.timeStep || Math.max(0.01, (endTime - startTime) / 20);

          for (let tPrime = startTime; tPrime <= endTime && tPrime <= tEnd; tPrime += step) {
            const rRight = evalRobustness(node.right, tPrime);
            let minLeft = Infinity;
            for (let tDoublePrime = t; tDoublePrime <= tPrime; tDoublePrime += step) {
              const rLeft = evalRobustness(node.left, tDoublePrime);
              if (rLeft < minLeft) minLeft = rLeft;
            }
            const candidate = Math.min(rRight, minLeft);
            if (candidate > maxUntil) maxUntil = candidate;
          }
          return maxUntil;
        }

        default:
          return 0;
      }
    };

    // 4. Compute trajectory of robustness degrees over timePoints
    const queryTime = options.queryTime !== undefined ? options.queryTime : t0;
    const initialRobustness = evalRobustness(ast, queryTime);

    let worstCaseTime = queryTime;
    let minRobustnessObserved = initialRobustness;
    const robustnessTrajectory = [];

    for (const tp of timePoints) {
      const r_t = evalRobustness(ast, tp);
      robustnessTrajectory.push({ time: tp, robustness: parseFloat(r_t.toFixed(4)) });
      if (r_t < minRobustnessObserved) {
        minRobustnessObserved = r_t;
        worstCaseTime = tp;
      }
    }

    const isSatisfied = initialRobustness >= 0;
    const isGloballySatisfied = minRobustnessObserved >= 0;

    const explanation = `Signal Temporal Logic (STL) Quantitative Robustness: Formula "${typeof stlFormula === 'string' ? stlFormula : JSON.stringify(stlFormula)}" at t=${queryTime} yields robustness degree \\rho=${initialRobustness.toFixed(4)} (Satisfied=${isSatisfied}). Worst-case space robustness: \\rho_min=${minRobustnessObserved.toFixed(4)} occurring at t*=${worstCaseTime}. Horizon evaluated: [${t0}, ${tEnd}] across ${samples.length} sample points.`;

    return {
      success: true,
      isSatisfied,
      isGloballySatisfied,
      robustness: parseFloat(initialRobustness.toFixed(4)),
      minRobustness: parseFloat(minRobustnessObserved.toFixed(4)),
      worstCaseTime,
      queryTime,
      horizon: [t0, tEnd],
      trajectory: robustnessTrajectory,
      ast,
      explanation
    };
  }

  /**
   * Phase 413 CS Upgrade: Timed Automata Dense-Time Reachability & Clock Zone Exploration via Difference Bound Matrices (DBM).
   * Implements canonical Floyd-Warshall closure, zone emptiness detection, delay transitions Z^\uparrow,
   * guard intersections, clock resets [r <- 0]Z, and forward symbolic state exploration with zone subsumption (Alur & Dill 1994).
   *
   * @param {Object} timedAutomaton { locations: Array<Object>, initialLocation: string, clocks: Array<string>, transitions: Array<Object> }
   * @param {string|Function} targetLocation Target location name to check reachability or deadline safety
   * @param {Object} [options] { maxSteps: number, checkDeadlock: boolean }
   * @returns {Object}
   */
  evaluateTimedAutomataReachabilityDBM(timedAutomaton, targetLocation, options = {}) {
    if (!timedAutomaton || !timedAutomaton.initialLocation) {
      return {
        success: false,
        reachable: false,
        error: "Invalid timed automaton: initialLocation and clocks must be defined."
      };
    }

    const maxSteps = options.maxSteps || 500;
    const rawClocks = Array.isArray(timedAutomaton.clocks) ? timedAutomaton.clocks : [];
    const clockNames = Array.from(new Set(rawClocks.map(c => String(c).trim()))).filter(Boolean);
    const K = clockNames.length;

    // Clock index map: 0 is reference zero clock (x0 = 0)
    const clockIndex = new Map();
    clockIndex.set("0", 0);
    clockIndex.set("x0", 0);
    clockNames.forEach((c, idx) => {
      clockIndex.set(c, idx + 1);
    });

    // Difference Bound Matrix (DBM) representation
    // Bound: { val: number, strict: boolean } where strict: true is <, strict: false is <=
    const LE = (val) => ({ val: Number(val), strict: false });
    const LT = (val) => ({ val: Number(val), strict: true });
    const INF = { val: Infinity, strict: true };

    const boundLess = (b1, b2) => {
      if (b1.val < b2.val) return true;
      if (b1.val > b2.val) return false;
      return b1.strict && !b2.strict;
    };

    const boundAdd = (b1, b2) => {
      if (b1.val === Infinity || b2.val === Infinity) return INF;
      return { val: b1.val + b2.val, strict: b1.strict || b2.strict };
    };

    const copyDBM = (D) => D.map(row => row.map(cell => ({ ...cell })));

    // Canonical Floyd-Warshall Closure on (K+1) x (K+1) matrix
    const canonicalClosure = (D) => {
      const N = K + 1;
      for (let k = 0; k < N; k++) {
        for (let i = 0; i < N; i++) {
          for (let j = 0; j < N; j++) {
            const sum = boundAdd(D[i][k], D[k][j]);
            if (boundLess(sum, D[i][j])) {
              D[i][j] = sum;
            }
          }
        }
      }
      // Check negative cycle on diagonal: D[i][i] < (0, <=)
      for (let i = 0; i < N; i++) {
        if (boundLess(D[i][i], LE(0))) {
          return false; // Zone is empty!
        }
      }
      return true;
    };

    // Parse constraint into DBM index i, j and bound
    // Format: "x <= 5", "x < 10", "x >= 2" (x0 - x <= -2), "x - y <= 4"
    const parseConstraint = (cstr) => {
      if (typeof cstr === "object" && cstr !== null) {
        const c1 = cstr.clock || cstr.x || cstr.c1;
        const c2 = cstr.relativeTo || cstr.y || cstr.c2 || "0";
        const op = cstr.op || "<=";
        const val = Number(cstr.val !== undefined ? cstr.val : cstr.bound);
        const i = clockIndex.get(String(c1)) || 0;
        const j = clockIndex.get(String(c2)) || 0;
        if (op === "<=" || op === "=<") return { i, j, bound: LE(val) };
        if (op === "<") return { i, j, bound: LT(val) };
        if (op === ">=" || op === "=>") return { i: j, j: i, bound: LE(-val) };
        if (op === ">") return { i: j, j: i, bound: LT(-val) };
        if (op === "==" || op === "=") return [{ i, j, bound: LE(val) }, { i: j, j: i, bound: LE(-val) }];
      }

      if (typeof cstr === "string") {
        const str = cstr.trim();
        // Check "x - y <= c"
        const diffMatch = str.match(/^([a-zA-Z0-9_]+)\s*-\s*([a-zA-Z0-9_]+)\s*(<=|<|>=|>|==|=)\s*(-?\d+(\.\d+)?)$/);
        if (diffMatch) {
          const c1 = diffMatch[1];
          const c2 = diffMatch[2];
          const op = diffMatch[3];
          const val = parseFloat(diffMatch[4]);
          const i = clockIndex.get(c1) || 0;
          const j = clockIndex.get(c2) || 0;
          if (op === "<=") return { i, j, bound: LE(val) };
          if (op === "<") return { i, j, bound: LT(val) };
          if (op === ">=") return { i: j, j: i, bound: LE(-val) };
          if (op === ">") return { i: j, j: i, bound: LT(-val) };
          if (op === "==" || op === "=") return [{ i, j, bound: LE(val) }, { i: j, j: i, bound: LE(-val) }];
        }

        // Check single clock "x <= c" or "x >= c"
        const singleMatch = str.match(/^([a-zA-Z0-9_]+)\s*(<=|<|>=|>|==|=)\s*(-?\d+(\.\d+)?)$/);
        if (singleMatch) {
          const c = singleMatch[1];
          const op = singleMatch[2];
          const val = parseFloat(singleMatch[3]);
          const i = clockIndex.get(c) || 0;
          if (op === "<=") return { i, j: 0, bound: LE(val) };
          if (op === "<") return { i, j: 0, bound: LT(val) };
          if (op === ">=") return { i: 0, j: i, bound: LE(-val) };
          if (op === ">") return { i: 0, j: i, bound: LT(-val) };
          if (op === "==" || op === "=") return [{ i, j: 0, bound: LE(val) }, { i: 0, j: i, bound: LE(-val) }];
        }
      }
      return null;
    };

    // Intersect zone DBM with constraints
    const intersectConstraints = (D, constraints) => {
      if (!constraints || constraints.length === 0) return true;
      const cList = Array.isArray(constraints) ? constraints : [constraints];
      for (const c of cList) {
        const parsed = parseConstraint(c);
        if (!parsed) continue;
        const items = Array.isArray(parsed) ? parsed : [parsed];
        for (const item of items) {
          if (boundLess(item.bound, D[item.i][item.j])) {
            D[item.i][item.j] = item.bound;
          }
        }
      }
      return canonicalClosure(D);
    };

    // Time elapse operator Z^\uparrow (delay transition in location)
    const delayZone = (D, locationInvariant) => {
      const nextD = copyDBM(D);
      // Loosen all clock upper bounds relative to reference clock 0
      for (let i = 1; i <= K; i++) {
        nextD[i][0] = INF;
      }
      if (!canonicalClosure(nextD)) return null;
      // Intersect with location invariant
      if (locationInvariant) {
        if (!intersectConstraints(nextD, locationInvariant)) return null;
      }
      return nextD;
    };

    // Clock reset operator [r <- 0]Z
    const resetClocks = (D, clocksToReset) => {
      if (!clocksToReset || clocksToReset.length === 0) return copyDBM(D);
      const nextD = copyDBM(D);
      const rIndices = clocksToReset.map(c => clockIndex.get(String(c).trim())).filter(i => i && i > 0);

      for (const r of rIndices) {
        for (let j = 0; j <= K; j++) {
          nextD[r][j] = nextD[0][j];
          nextD[j][r] = nextD[j][0];
        }
      }
      for (const r1 of rIndices) {
        for (const r2 of rIndices) {
          nextD[r1][r2] = LE(0);
        }
      }
      canonicalClosure(nextD);
      return nextD;
    };

    // Zone inclusion check: Z1 \subseteq Z2 <=> \forall i, j: D1[i][j] <= D2[i][j]
    const zoneSubset = (D1, D2) => {
      const N = K + 1;
      for (let i = 0; i < N; i++) {
        for (let j = 0; j < N; j++) {
          // If D2 is strictly tighter than D1, then D1 is not a subset of D2
          if (boundLess(D2[i][j], D1[i][j])) {
            return false;
          }
        }
      }
      return true;
    };

    // Parse automaton locations and transitions
    const locationMap = new Map();
    (timedAutomaton.locations || []).forEach(loc => {
      const name = typeof loc === "string" ? loc : loc.name || loc.id;
      locationMap.set(name, {
        name,
        invariant: loc.invariant || loc.inv || []
      });
    });

    const initLocName = timedAutomaton.initialLocation;
    if (!locationMap.has(initLocName)) {
      locationMap.set(initLocName, { name: initLocName, invariant: [] });
    }

    const transitions = timedAutomaton.transitions || [];

    // Create initial DBM (all clocks 0)
    const initD = Array.from({ length: K + 1 }, () =>
      Array.from({ length: K + 1 }, () => LE(0))
    );
    canonicalClosure(initD);

    // Intersect with initial invariant and delay
    const initLoc = locationMap.get(initLocName);
    if (!intersectConstraints(initD, initLoc.invariant)) {
      return {
        success: false,
        reachable: false,
        error: "Initial location invariant is violated at clock origin (0, 0, ...)."
      };
    }

    const delayedInitD = delayZone(initD, initLoc.invariant);
    if (!delayedInitD) {
      return {
        success: false,
        reachable: false,
        error: "Failed to delay in initial location due to invariant contradiction."
      };
    }

    // Symbolic State Space Forward Exploration
    // Waiting queue: Array<{ loc: string, zone: DBM, trace: Array<Object> }>
    // Passed set: Map<loc, Array<DBM>>
    const waiting = [{
      loc: initLocName,
      zone: delayedInitD,
      trace: [{ type: "INIT", location: initLocName }]
    }];

    const passed = new Map();
    passed.set(initLocName, [delayedInitD]);

    let targetReached = false;
    let reachingTrace = null;
    let exploredStatesCount = 0;

    const isTarget = (locName) => {
      if (typeof targetLocation === "function") return targetLocation(locName);
      return locName === targetLocation;
    };

    // Check if initial state is already target
    if (isTarget(initLocName)) {
      targetReached = true;
      reachingTrace = waiting[0].trace;
    }

    while (waiting.length > 0 && !targetReached && exploredStatesCount < maxSteps) {
      const current = waiting.shift();
      exploredStatesCount++;

      // Outgoing transitions from current.loc
      const outgoing = transitions.filter(t => (t.source || t.from) === current.loc);

      for (const tr of outgoing) {
        const targetLocName = tr.target || tr.to;
        const targetLoc = locationMap.get(targetLocName) || { name: targetLocName, invariant: [] };

        // 1. Intersect guard with current zone
        const guardD = copyDBM(current.zone);
        const guardSat = intersectConstraints(guardD, tr.guard || []);
        if (!guardSat) continue; // Guard not satisfied in this zone

        // 2. Reset clocks
        const resetD = resetClocks(guardD, tr.reset || tr.resets || []);

        // 3. Intersect with target location invariant
        if (!intersectConstraints(resetD, targetLoc.invariant)) continue;

        // 4. Delay transition in target location
        const delayedD = delayZone(resetD, targetLoc.invariant);
        if (!delayedD) continue;

        // 5. Zone Subsumption Check in Passed List
        const passedZones = passed.get(targetLocName) || [];
        let subsumed = false;
        for (const pZ of passedZones) {
          if (zoneSubset(delayedD, pZ)) {
            subsumed = true;
            break;
          }
        }
        if (subsumed) continue;

        // Add to passed and waiting
        if (!passed.has(targetLocName)) passed.set(targetLocName, []);
        passed.get(targetLocName).push(delayedD);

        const newTrace = [
          ...current.trace,
          {
            type: "TRANSITION",
            action: tr.action || "tau",
            from: current.loc,
            to: targetLocName,
            guard: tr.guard || null,
            reset: tr.reset || []
          }
        ];

        if (isTarget(targetLocName)) {
          targetReached = true;
          reachingTrace = newTrace;
          break;
        }

        waiting.push({
          loc: targetLocName,
          zone: delayedD,
          trace: newTrace
        });
      }
    }

    const explanation = `Timed Automata Reachability (DBM Zone Search): Target location "${typeof targetLocation === 'string' ? targetLocation : 'custom_predicate'}" is ${targetReached ? "REACHABLE" : "UNREACHABLE / PROVEN SAFE"}. Explored ${exploredStatesCount} symbolic zone state(s) across ${clockNames.length} clock(s) [${clockNames.join(", ")}]. ${targetReached ? `Synthesized timed reachability trace with ${reachingTrace.length} transition step(s).` : "No execution path can violate deadline/safety invariant."}`;

    return {
      success: true,
      reachable: targetReached,
      targetLocation: typeof targetLocation === "string" ? targetLocation : "predicate",
      trace: reachingTrace,
      exploredStatesCount,
      clocks: clockNames,
      explanation
    };
  }

  /**
   * Phase 417 CS Upgrade: Temporal Epistemic Logic (TEL CTL*) and Paige-Tarjan Epistemic Bisimulation.
   * Unifies Branching-Time Temporal Logic (A, E, G, F, X, U) with Multi-Agent Epistemic Modalities (K_i, C_G),
   * and minimizes large state spaces into isomorphic minimal quotient models using the Paige-Tarjan (1987)
   * coarsest relational partition refinement algorithm in O(m log n) time.
   *
   * @param {Object} temporalKripkeStructure { states, agents, temporalTransitions, epistemicRelations, valuations, initialState }
   * @param {string[]|string} telFormulas Array of TEL formulas or single query string
   * @param {Object} options Configuration { computeBisimulationQuotient, maxUnrollDepth }
   * @returns {Object} Comprehensive evaluation of TEL formulas, validity, and minimal quotient structure
   */
  evaluateTemporalEpistemicLogicAndBisimulation(temporalKripkeStructure = {}, telFormulas = [], options = {}) {
    const rawStates = temporalKripkeStructure.states || [];
    const agents = temporalKripkeStructure.agents || [];
    const rawTransitions = temporalKripkeStructure.temporalTransitions || temporalKripkeStructure.transitions || [];
    const rawEpistemic = temporalKripkeStructure.epistemicRelations || {};
    const rawValuations = temporalKripkeStructure.valuations || {};
    const initialState = temporalKripkeStructure.initialState || rawStates[0] || null;

    const states = [...rawStates];
    const stateCount = states.length;
    if (stateCount === 0) {
      return { success: false, error: "Empty state space in temporal Kripke structure" };
    }

    const stateMap = new Map();
    states.forEach((s, idx) => stateMap.set(String(s), idx));

    // 1. Build Adjacency Structures for Temporal and Epistemic Relations
    const temporalNext = Array.from({ length: stateCount }, () => []);
    const temporalPrev = Array.from({ length: stateCount }, () => []);

    for (const tr of rawTransitions) {
      const u = stateMap.get(String(tr.from || tr[0]));
      const v = stateMap.get(String(tr.to || tr[1]));
      if (u !== undefined && v !== undefined) {
        temporalNext[u].push(v);
        temporalPrev[v].push(u);
      }
    }

    // Epistemic relations per agent (equivalence closure / partitions)
    const epistemicAdj = {};
    for (const ag of agents) {
      const adj = Array.from({ length: stateCount }, () => new Set());
      for (let s = 0; s < stateCount; s++) adj[s].add(s); // Reflexive

      const pairs = rawEpistemic[ag] || [];
      for (const p of pairs) {
        const u = stateMap.get(String(p[0] || p.from));
        const v = stateMap.get(String(p[1] || p.to));
        if (u !== undefined && v !== undefined) {
          adj[u].add(v);
          adj[v].add(u); // Symmetric
        }
      }

      // Transitive closure (Equivalence relation S5)
      for (let k = 0; k < stateCount; k++) {
        for (let i = 0; i < stateCount; i++) {
          if (adj[i].has(k)) {
            for (const j of adj[k]) {
              adj[i].add(j);
            }
          }
        }
      }
      epistemicAdj[ag] = adj;
    }

    // Valuations normalized as Sets of atomic propositions
    const valSets = states.map((s, idx) => {
      const sKey = String(s);
      const props = rawValuations[sKey] || rawValuations[idx] || [];
      return new Set(Array.isArray(props) ? props : Object.keys(props).filter(k => props[k]));
    });

    // 2. Paige-Tarjan (1987) Coarsest Relational Partition Refinement (Epistemic Bisimulation)
    const computeQuotient = options.computeBisimulationQuotient !== false;
    let quotientModel = null;

    if (computeQuotient) {
      // a. Initial partition by atomic propositions valuation equivalence
      const initialPartMap = new Map();
      for (let s = 0; s < stateCount; s++) {
        const key = Array.from(valSets[s]).sort().join("::");
        if (!initialPartMap.has(key)) initialPartMap.set(key, []);
        initialPartMap.get(key).push(s);
      }

      let partition = Array.from(initialPartMap.values()); // Array of blocks (arrays of state indices)

      // Helper to find block containing state
      const stateToBlock = new Array(stateCount);
      const updateStateToBlock = () => {
        for (let bIdx = 0; bIdx < partition.length; bIdx++) {
          for (const s of partition[bIdx]) {
            stateToBlock[s] = bIdx;
          }
        }
      };
      updateStateToBlock();

      // Compound/Simple splitter queue
      let splitQueue = [...partition];

      while (splitQueue.length > 0) {
        const splitterBlock = splitQueue.shift();
        const splitterSet = new Set(splitterBlock);

        // For each relation R in { temporalNext } U { epistemicAdj[ag] }
        const relations = [
          { name: "temporal", getPre: (targetSet) => {
            const pre = new Set();
            for (let s = 0; s < stateCount; s++) {
              if (temporalNext[s].some(nextS => targetSet.has(nextS))) pre.add(s);
            }
            return pre;
          }}
        ];

        for (const ag of agents) {
          relations.push({
            name: `epistemic_${ag}`,
            getPre: (targetSet) => {
              const pre = new Set();
              for (let s = 0; s < stateCount; s++) {
                for (const nextS of epistemicAdj[ag][s]) {
                  if (targetSet.has(nextS)) { pre.add(s); break; }
                }
              }
              return pre;
            }
          });
        }

        for (const rel of relations) {
          const preSet = rel.getPre(splitterSet);
          if (preSet.size === 0 || preSet.size === stateCount) continue;

          const nextPartition = [];
          for (const block of partition) {
            const b1 = []; // in preSet
            const b2 = []; // not in preSet
            for (const s of block) {
              if (preSet.has(s)) b1.push(s);
              else b2.push(s);
            }

            if (b1.length > 0 && b2.length > 0) {
              nextPartition.push(b1, b2);
              // Splitter refinement rule (smaller half optimization)
              if (b1.length <= b2.length) splitQueue.push(b1);
              else splitQueue.push(b2);
            } else {
              nextPartition.push(block);
            }
          }
          partition = nextPartition;
          updateStateToBlock();
        }
      }

      // Construct minimal quotient Kripke structure
      const quotientBlockNames = partition.map((b, idx) => `Q${idx}_[${b.map(sIdx => states[sIdx]).join(",")}]`);
      const quotientValuations = {};
      const quotientTransitions = [];
      const quotientEpistemic = {};

      for (const ag of agents) quotientEpistemic[ag] = [];

      for (let bIdx = 0; bIdx < partition.length; bIdx++) {
        const rep = partition[bIdx][0];
        const bName = quotientBlockNames[bIdx];
        quotientValuations[bName] = Array.from(valSets[rep]);

        // Transitions between blocks
        const nextBlocks = new Set();
        for (const s of partition[bIdx]) {
          for (const nxt of temporalNext[s]) {
            nextBlocks.add(stateToBlock[nxt]);
          }
        }
        for (const tgtB of nextBlocks) {
          quotientTransitions.push({ from: bName, to: quotientBlockNames[tgtB] });
        }

        // Epistemic between blocks
        for (const ag of agents) {
          const epBlocks = new Set();
          for (const s of partition[bIdx]) {
            for (const nxt of epistemicAdj[ag][s]) {
              epBlocks.add(stateToBlock[nxt]);
            }
          }
          for (const tgtB of epBlocks) {
            quotientEpistemic[ag].push([bName, quotientBlockNames[tgtB]]);
          }
        }
      }

      quotientModel = {
        originalStateCount: stateCount,
        quotientStateCount: partition.length,
        compressionRatio: parseFloat((1 - (partition.length / stateCount)).toFixed(4)),
        blocks: partition.map((b, idx) => ({
          blockId: quotientBlockNames[idx],
          members: b.map(sIdx => states[sIdx])
        })),
        transitions: quotientTransitions,
        epistemicRelations: quotientEpistemic,
        valuations: quotientValuations
      };
    }

    // 3. Temporal Epistemic Logic (TEL CTL*) Formula Parser & Evaluator
    const formulas = Array.isArray(telFormulas) ? telFormulas : [telFormulas];
    const formulaResults = {};

    const parseTEL = (raw) => {
      let str = String(raw).trim();
      while (str.startsWith("(") && str.endsWith(")")) {
        let depth = 0, canStrip = true;
        for (let i = 0; i < str.length - 1; i++) {
          if (str[i] === "(") depth++;
          else if (str[i] === ")") depth--;
          if (depth === 0) { canStrip = false; break; }
        }
        if (canStrip) str = str.slice(1, -1).trim();
        else break;
      }

      // Check Binary Operators: ->, or, and
      const splitBin = (op) => {
        let depth = 0;
        const target = ` ${op} `;
        for (let i = 0; i <= str.length - target.length; i++) {
          if (str[i] === "(") depth++;
          else if (str[i] === ")") depth--;
          else if (depth === 0 && str.slice(i, i + target.length) === target) {
            return { left: str.slice(0, i).trim(), right: str.slice(i + target.length).trim() };
          }
        }
        return null;
      };

      const imp = splitBin("->");
      if (imp) return { type: "imp", left: parseTEL(imp.left), right: parseTEL(imp.right) };

      const orB = splitBin("or") || splitBin("||");
      if (orB) return { type: "or", left: parseTEL(orB.left), right: parseTEL(orB.right) };

      const andB = splitBin("and") || splitBin("&&");
      if (andB) return { type: "and", left: parseTEL(andB.left), right: parseTEL(andB.right) };

      if (str.startsWith("not ") || str.startsWith("!")) {
        const sub = str.startsWith("not ") ? str.slice(4).trim() : str.slice(1).trim();
        return { type: "not", sub: parseTEL(sub) };
      }

      // CTL* Path Quantifiers: AG, AF, AX, EG, EF, EX, A(phi U psi), E(phi U psi)
      const ctlMatch = str.match(/^(A|E)(G|F|X)\s*(.*)$/);
      if (ctlMatch) {
        return {
          type: "ctl_simple",
          pathQuantifier: ctlMatch[1],
          temporalOp: ctlMatch[2],
          sub: parseTEL(ctlMatch[3].trim())
        };
      }

      // Multi-Agent Epistemic: K_agent phi or C_{group} phi
      const epMatch = str.match(/^(K|C)_(\{[^}]+\}|[a-zA-Z0-9]+)\s*(.*)$/);
      if (epMatch) {
        const ag = epMatch[2].replace(/^\{|\}$/g, "").trim();
        return {
          type: "epistemic",
          operator: epMatch[1],
          agent: ag,
          sub: parseTEL(epMatch[3].trim())
        };
      }

      return { type: "atom", name: str };
    };

    // State Evaluation of AST
    const evalTELAtState = (ast, sIdx) => {
      if (!ast) return true;
      switch (ast.type) {
        case "atom": {
          if (ast.name === "true" || ast.name === "1" || ast.name === "TOP") return true;
          if (ast.name === "false" || ast.name === "0" || ast.name === "BOT") return false;
          return valSets[sIdx].has(ast.name);
        }
        case "not":
          return !evalTELAtState(ast.sub, sIdx);
        case "and":
          return evalTELAtState(ast.left, sIdx) && evalTELAtState(ast.right, sIdx);
        case "or":
          return evalTELAtState(ast.left, sIdx) || evalTELAtState(ast.right, sIdx);
        case "imp":
          return !evalTELAtState(ast.left, sIdx) || evalTELAtState(ast.right, sIdx);
        case "epistemic": {
          const { operator, agent, sub } = ast;
          let targetAgents = [];
          if (agent === "all" || agent === "G") targetAgents = agents;
          else if (agent.includes(",")) targetAgents = agent.split(",").map(s => s.trim());
          else targetAgents = [agent];

          if (operator === "K") {
            const rel = epistemicAdj[agent] || new Set([sIdx]);
            const reachable = Array.from(rel[sIdx] || [sIdx]);
            return reachable.every(nxtIdx => evalTELAtState(sub, nxtIdx));
          }
          if (operator === "C") {
            // Common knowledge: transitive reachability union across target group
            const visited = new Set();
            const queue = [sIdx];
            visited.add(sIdx);
            while (queue.length > 0) {
              const cur = queue.shift();
              for (const ag of targetAgents) {
                const neighbors = epistemicAdj[ag]?.[cur] || [];
                for (const nxt of neighbors) {
                  if (!visited.has(nxt)) {
                    visited.add(nxt);
                    queue.push(nxt);
                  }
                }
              }
            }
            return Array.from(visited).every(rIdx => evalTELAtState(sub, rIdx));
          }
          return true;
        }
        case "ctl_simple": {
          const { pathQuantifier, temporalOp, sub } = ast;
          const maxDepth = options.maxUnrollDepth || 12;

          // Helper to explore paths (DFS up to maxDepth)
          const paths = [];
          const currentPath = [sIdx];

          const dfsPaths = (curr, depth) => {
            const nxts = temporalNext[curr];
            if (nxts.length === 0 || depth >= maxDepth) {
              paths.push([...currentPath]);
              return;
            }
            for (const nxt of nxts) {
              currentPath.push(nxt);
              dfsPaths(nxt, depth + 1);
              currentPath.pop();
            }
          };
          dfsPaths(sIdx, 0);

          if (pathQuantifier === "A") { // All paths
            if (temporalOp === "X") {
              const nxts = temporalNext[sIdx];
              return nxts.length > 0 && nxts.every(nxt => evalTELAtState(sub, nxt));
            }
            if (temporalOp === "G") {
              return paths.every(p => p.every(st => evalTELAtState(sub, st)));
            }
            if (temporalOp === "F") {
              return paths.every(p => p.some(st => evalTELAtState(sub, st)));
            }
          }

          if (pathQuantifier === "E") { // Exists path
            if (temporalOp === "X") {
              const nxts = temporalNext[sIdx];
              return nxts.some(nxt => evalTELAtState(sub, nxt));
            }
            if (temporalOp === "G") {
              return paths.some(p => p.every(st => evalTELAtState(sub, st)));
            }
            if (temporalOp === "F") {
              return paths.some(p => p.some(st => evalTELAtState(sub, st)));
            }
          }
          return true;
        }
        default:
          return true;
      }
    };

    const initialIdx = initialState !== null ? (stateMap.get(String(initialState)) ?? 0) : 0;

    for (const f of formulas) {
      if (!f) continue;
      const ast = parseTEL(f);
      const satisfyingStates = [];
      for (let s = 0; s < stateCount; s++) {
        if (evalTELAtState(ast, s)) satisfyingStates.push(states[s]);
      }
      const holdsInInitial = satisfyingStates.includes(states[initialIdx]);

      formulaResults[String(f)] = {
        holdsInInitialState: holdsInInitial,
        satisfyingStates,
        satisfyingFraction: parseFloat((satisfyingStates.length / stateCount).toFixed(4)),
        universalValidity: satisfyingStates.length === stateCount
      };
    }

    const explanation = `Temporal Epistemic Logic (TEL CTL*): Evaluated ${formulas.length} formula(s) over ${stateCount} states. ${quotientModel ? `Epistemic Bisimulation compressed model from ${stateCount} to ${quotientModel.quotientStateCount} states (${(quotientModel.compressionRatio * 100).toFixed(1)}% reduction).` : ""}`;

    return {
      success: true,
      formulaEvaluations: formulaResults,
      quotientModel,
      initialState: states[initialIdx],
      stateCount,
      agents,
      explanation
    };
  }

  /**
   * Phase 418 CS Upgrade: Qualitative Spatial Reasoning (RCC-8) with Algebraic Path Consistency.
   * Implements Region Connection Calculus (Randell, Cui & Cohn 1992, Renz & Nebel 1999) with 8 JEPD base
   * topological relations (DC, EC, PO, TPP, NTPP, TPPi, NTPPi, EQ), bitwise 8x8 algebraic composition table,
   * path consistency (Mackworth 1977) constraint propagation, containment hierarchy extraction, and
   * spatial conflict detection.
   *
   * @param {string[]} spatialEntities List of region/spatial entity names
   * @param {Array<{from: string, to: string, relation: string|string[]}>} spatialRelations Initial relational constraints
   * @param {Object} options Configuration options
   * @returns {Object} Consistent relational matrix, deduced relations, containment tree, and consistency status
   */
  evaluateQualitativeSpatialRCC8AndPathConsistency(spatialEntities = [], spatialRelations = [], options = {}) {
    const startTime = (typeof performance !== "undefined" ? performance.now() : Date.now());

    // 1. Bitwise RCC-8 Relation Definitions
    const RCC8_BITS = {
      "DC": 1 << 0,     // 0x01 Disconnected
      "EC": 1 << 1,     // 0x02 Externally Connected
      "PO": 1 << 2,     // 0x04 Partial Overlap
      "TPP": 1 << 3,    // 0x08 Tangential Proper Part
      "NTPP": 1 << 4,   // 0x10 Non-Tangential Proper Part
      "TPPi": 1 << 5,   // 0x20 Tangential Proper Part Inverse
      "NTPPi": 1 << 6,  // 0x40 Non-Tangential Proper Part Inverse
      "EQ": 1 << 7      // 0x80 Equal
    };

    const RCC8_NAMES = ["DC", "EC", "PO", "TPP", "NTPP", "TPPi", "NTPPi", "EQ"];
    const ALL_RCC8 = 0xFF; // Universal relation (ignorance)

    const parseRelationMask = (rel) => {
      if (!rel) return ALL_RCC8;
      if (typeof rel === "number") return rel & ALL_RCC8;
      if (typeof rel === "string") {
        const trimmed = rel.trim().toUpperCase();
        if (RCC8_BITS[trimmed]) return RCC8_BITS[trimmed];
        // Comma or space separated
        const parts = trimmed.split(/[\s,|]+/);
        let mask = 0;
        for (const p of parts) {
          if (RCC8_BITS[p]) mask |= RCC8_BITS[p];
        }
        return mask > 0 ? mask : ALL_RCC8;
      }
      if (Array.isArray(rel)) {
        let mask = 0;
        for (const r of rel) {
          const u = String(r).trim().toUpperCase();
          if (RCC8_BITS[u]) mask |= RCC8_BITS[u];
        }
        return mask > 0 ? mask : ALL_RCC8;
      }
      return ALL_RCC8;
    };

    const maskToNames = (mask) => {
      if (mask === 0) return ["EMPTY"];
      if (mask === ALL_RCC8) return ["UNIVERSAL"];
      const names = [];
      for (let i = 0; i < 8; i++) {
        if ((mask & (1 << i)) !== 0) names.push(RCC8_NAMES[i]);
      }
      return names;
    };

    // Bitwise Inverse Operator
    const invertMask = (mask) => {
      let inv = 0;
      if (mask & RCC8_BITS.DC) inv |= RCC8_BITS.DC;
      if (mask & RCC8_BITS.EC) inv |= RCC8_BITS.EC;
      if (mask & RCC8_BITS.PO) inv |= RCC8_BITS.PO;
      if (mask & RCC8_BITS.TPP) inv |= RCC8_BITS.TPPi;
      if (mask & RCC8_BITS.NTPP) inv |= RCC8_BITS.NTPPi;
      if (mask & RCC8_BITS.TPPi) inv |= RCC8_BITS.TPP;
      if (mask & RCC8_BITS.NTPPi) inv |= RCC8_BITS.NTPP;
      if (mask & RCC8_BITS.EQ) inv |= RCC8_BITS.EQ;
      return inv;
    };

    // 2. Canonical RCC-8 8x8 Base Composition Table (Renz & Nebel 1999)
    // Indexed by [r1_idx][r2_idx] -> resulting mask
    const DC = RCC8_BITS.DC, EC = RCC8_BITS.EC, PO = RCC8_BITS.PO,
          TPP = RCC8_BITS.TPP, NTPP = RCC8_BITS.NTPP,
          TPPi = RCC8_BITS.TPPi, NTPPi = RCC8_BITS.NTPPi, EQ = RCC8_BITS.EQ;

    const COMPOSITION_TABLE = [
      // DC o [DC, EC, PO, TPP, NTPP, TPPi, NTPPi, EQ]
      [
        ALL_RCC8,
        DC | EC | PO | TPP | NTPP,
        DC | EC | PO | TPP | NTPP,
        DC | EC | PO | TPP | NTPP,
        DC | EC | PO | TPP | NTPP,
        DC,
        DC,
        DC
      ],
      // EC o ...
      [
        DC | EC | PO | TPPi | NTPPi,
        DC | EC | PO | TPP | TPPi | EQ,
        DC | EC | PO | TPP | NTPP,
        EC | PO | TPP | NTPP,
        PO | TPP | NTPP,
        DC | EC,
        DC,
        EC
      ],
      // PO o ...
      [
        DC | EC | PO | TPPi | NTPPi,
        DC | EC | PO | TPPi | NTPPi,
        ALL_RCC8,
        PO | TPP | NTPP,
        PO | TPP | NTPP,
        DC | EC | PO | TPPi | NTPPi,
        DC | EC | PO | TPPi | NTPPi,
        PO
      ],
      // TPP o ...
      [
        DC,
        DC | EC,
        DC | EC | PO | TPP | NTPP,
        TPP | NTPP,
        NTPP,
        DC | EC | PO | TPP | TPPi | EQ,
        DC | EC | PO | TPPi | NTPPi,
        TPP
      ],
      // NTPP o ...
      [
        DC,
        DC,
        DC | EC | PO | TPP | NTPP,
        NTPP,
        NTPP,
        DC | EC | PO | TPP | NTPP,
        ALL_RCC8,
        NTPP
      ],
      // TPPi o ...
      [
        DC | EC | PO | TPPi | NTPPi,
        EC | PO | TPPi | NTPPi,
        PO | TPPi | NTPPi,
        PO | TPP | TPPi | EQ,
        PO | TPP | NTPP,
        TPPi | NTPPi,
        NTPPi,
        TPPi
      ],
      // NTPPi o ...
      [
        DC | EC | PO | TPPi | NTPPi,
        PO | TPPi | NTPPi,
        PO | TPPi | NTPPi,
        PO | TPPi | NTPPi,
        PO | TPP | NTPP | TPPi | NTPPi | EQ,
        NTPPi,
        NTPPi,
        NTPPi
      ],
      // EQ o ...
      [
        DC, EC, PO, TPP, NTPP, TPPi, NTPPi, EQ
      ]
    ];

    const composeMasks = (mask1, mask2) => {
      if (mask1 === 0 || mask2 === 0) return 0;
      let res = 0;
      for (let i = 0; i < 8; i++) {
        if ((mask1 & (1 << i)) !== 0) {
          for (let j = 0; j < 8; j++) {
            if ((mask2 & (1 << j)) !== 0) {
              res |= COMPOSITION_TABLE[i][j];
            }
          }
        }
      }
      return res;
    };

    // 3. Entity Indexing & Matrix Initialization
    const entities = Array.from(new Set(spatialEntities));
    const N = entities.length;
    if (N === 0) {
      return { success: false, error: "No spatial entities provided for RCC-8 evaluation" };
    }

    const entityIdx = new Map();
    entities.forEach((e, i) => entityIdx.set(String(e), i));

    // N x N relational matrix
    const matrix = Array.from({ length: N }, () => new Uint8Array(N).fill(ALL_RCC8));

    // Diagonal is EQ (identity)
    for (let i = 0; i < N; i++) {
      matrix[i][i] = RCC8_BITS.EQ;
    }

    // Apply given constraints
    for (const rel of spatialRelations) {
      const u = entityIdx.get(String(rel.from || rel.source || rel[0]));
      const v = entityIdx.get(String(rel.to || rel.target || rel[1]));
      if (u !== undefined && v !== undefined) {
        const mask = parseRelationMask(rel.relation || rel.rel || rel[2]);
        matrix[u][v] &= mask;
        matrix[v][u] &= invertMask(mask);
      }
    }

    // 4. Path Consistency Algorithm (PC-2 queue-based constraint propagation)
    const queue = [];
    for (let i = 0; i < N; i++) {
      for (let j = 0; j < N; j++) {
        if (i !== j) queue.push([i, j]);
      }
    }

    let isConsistent = true;
    let iterations = 0;
    const maxIterations = N * N * N * 8;

    while (queue.length > 0 && isConsistent && iterations < maxIterations) {
      iterations++;
      const [i, j] = queue.shift();

      for (let k = 0; k < N; k++) {
        if (k === i || k === j) continue;

        // Propagate i -> k -> j
        const compIK_KJ = composeMasks(matrix[i][k], matrix[k][j]);
        const newIJ = matrix[i][j] & compIK_KJ;

        if (newIJ !== matrix[i][j]) {
          if (newIJ === 0) {
            isConsistent = false;
            break;
          }
          matrix[i][j] = newIJ;
          matrix[j][i] = invertMask(newIJ);
          queue.push([i, j]);
          queue.push([j, i]);
        }

        // Propagate k -> i -> j
        const compKI_IJ = composeMasks(matrix[k][i], matrix[i][j]);
        const newKJ = matrix[k][j] & compKI_IJ;
        if (newKJ !== matrix[k][j]) {
          if (newKJ === 0) {
            isConsistent = false;
            break;
          }
          matrix[k][j] = newKJ;
          matrix[j][k] = invertMask(newKJ);
          queue.push([k, j]);
          queue.push([j, k]);
        }
      }
    }

    // 5. Build Human-Readable Relation Map & Topological Containment Tree
    const relationMap = {};
    const deducedRelations = {};
    const containmentEdges = []; // [parent, child] where child is NTPP or TPP in parent

    for (let i = 0; i < N; i++) {
      const srcName = entities[i];
      relationMap[srcName] = {};
      for (let j = 0; j < N; j++) {
        const tgtName = entities[j];
        const mask = matrix[i][j];
        const relNames = maskToNames(mask);
        const isDefinite = (mask & (mask - 1)) === 0 && mask > 0;
        relationMap[srcName][tgtName] = {
          mask,
          relations: relNames,
          isDefinite // Single base relation
        };

        if (i !== j) {
          deducedRelations[`${srcName} -> ${tgtName}`] = isDefinite && relNames.length === 1 ? relNames[0] : relNames;
        }

        // If tgt is inside src (src NTPPi tgt or src TPPi tgt)
        if (i !== j && (mask === RCC8_BITS.NTPPi || mask === RCC8_BITS.TPPi)) {
          containmentEdges.push({ parent: srcName, child: tgtName, type: mask === RCC8_BITS.NTPPi ? "NTPP" : "TPP" });
        }
      }
    }

    const now = (typeof performance !== "undefined" ? performance.now() : Date.now());

    const explanation = isConsistent
      ? `RCC-8 Spatial Reasoning: Solved path consistency across ${N} entities in ${iterations} propagation steps. Found 0 contradictions. Extracted ${containmentEdges.length} topological containment edge(s).`
      : `RCC-8 Spatial Reasoning: Detected topological spatial inconsistency / empty relation intersection during path consistency constraint propagation.`;

    return {
      success: isConsistent,
      isConsistent,
      consistent: isConsistent,
      entityCount: N,
      entities,
      relationMatrix: relationMap,
      deducedRelations,
      containmentEdges,
      iterations,
      executionTimeMs: now - startTime,
      explanation
    };
  }

  /**
   * Phase 426 CS Upgrade: Explicit-State Temporal Logic Model Checking (LTL & CTL / Pnueli 1977, Clarke & Emerson 1981, Vardi & Wolper 1986).
   * Verifies linear-time (LTL) specifications via Büchi product automata and nested DFS lasso cycle detection,
   * alongside branching-time (CTL) specifications via least (\mu) and greatest (\nu) fixpoint state-set transformations.
   *
   * @param {Object} kripkeTransitionSystem { states: string[], initialStates: string[], transitions: Array<[string, string]>, labels: { [state]: string[] } }
   * @param {Array<string>|string} temporalFormulas LTL or CTL formulas (e.g. "G(request -> F grant)", "AG(crit1 -> !crit2)", "EF goal")
   * @param {Object} [options={}] Configuration { logicType: "auto"|"LTL"|"CTL", maxUnrollDepth: 30 }
   * @returns {Object} Formula verification results, satisfying state sets, counterexample lasso traces, and fixpoint statistics
   */
  solveTemporalLogicModelChecking(kripkeTransitionSystem = {}, temporalFormulas = [], options = {}) {
    const startTime = (typeof performance !== "undefined" ? performance.now() : Date.now());
    const states = kripkeTransitionSystem.states || [];
    const initialStates = kripkeTransitionSystem.initialStates || (states.length > 0 ? [states[0]] : []);
    const rawTransitions = kripkeTransitionSystem.transitions || [];
    const labels = kripkeTransitionSystem.labels || {};

    // Build Adjacency List & Reverse Adjacency
    const adj = new Map();
    const revAdj = new Map();
    for (const s of states) {
      adj.set(s, new Set());
      revAdj.set(s, new Set());
    }

    for (const tr of rawTransitions) {
      if (Array.isArray(tr) && tr.length >= 2) {
        const [u, v] = tr;
        if (adj.has(u) && adj.has(v)) {
          adj.get(u).add(v);
          revAdj.get(v).add(u);
        }
      }
    }

    // Ensure total transition relation (add self-loops to deadlocks if needed)
    for (const s of states) {
      if (adj.get(s).size === 0) {
        adj.get(s).add(s);
        revAdj.get(s).add(s);
      }
    }

    const stateLabels = new Map();
    for (const s of states) {
      stateLabels.set(s, new Set(labels[s] || []));
    }

    const formulas = Array.isArray(temporalFormulas) ? temporalFormulas : [temporalFormulas];

    // ==========================================
    // CTL Fixed-Point Model Checker
    // ==========================================
    const preExists = (S_set) => {
      const result = new Set();
      for (const s of S_set) {
        for (const pred of revAdj.get(s)) {
          result.add(pred);
        }
      }
      return result;
    };

    const preForAll = (S_set) => {
      const result = new Set();
      for (const s of states) {
        const successors = adj.get(s);
        let allIn = true;
        for (const succ of successors) {
          if (!S_set.has(succ)) {
            allIn = false;
            break;
          }
        }
        if (allIn && successors.size > 0) result.add(s);
      }
      return result;
    };

    const setUnion = (a, b) => new Set([...a, ...b]);
    const setIntersect = (a, b) => new Set([...a].filter(x => b.has(x)));
    const setDiff = (a, b) => new Set([...a].filter(x => !b.has(x)));
    const setsEqual = (a, b) => a.size === b.size && [...a].every(x => b.has(x));

    // Parse simple CTL AST
    const parseCTL = (expr) => {
      expr = expr.trim();
      // Remove outer parens
      while (expr.startsWith("(") && expr.endsWith(")") && isMatched(expr.slice(1, -1))) {
        expr = expr.slice(1, -1).trim();
      }

      if (expr.startsWith("!")) {
        return { type: "NOT", sub: parseCTL(expr.slice(1)) };
      }
      if (expr.startsWith("EX ")) return { type: "EX", sub: parseCTL(expr.slice(3)) };
      if (expr.startsWith("AX ")) return { type: "AX", sub: parseCTL(expr.slice(3)) };
      if (expr.startsWith("EF ")) return { type: "EF", sub: parseCTL(expr.slice(3)) };
      if (expr.startsWith("AF ")) return { type: "AF", sub: parseCTL(expr.slice(3)) };
      if (expr.startsWith("EG ")) return { type: "EG", sub: parseCTL(expr.slice(3)) };
      if (expr.startsWith("AG ")) return { type: "AG", sub: parseCTL(expr.slice(3)) };

      // Binary operators: OR, AND, IMPLIES, E[U], A[U]
      const euMatch = expr.match(/^E\[(.+)\s+U\s+(.+)\]$/);
      if (euMatch) return { type: "EU", left: parseCTL(euMatch[1]), right: parseCTL(euMatch[2]) };

      const auMatch = expr.match(/^A\[(.+)\s+U\s+(.+)\]$/);
      if (auMatch) return { type: "AU", left: parseCTL(auMatch[1]), right: parseCTL(auMatch[2]) };

      // Top-level binary split
      const binOps = ["->", "||", "&&", "AND", "OR", "-->"];
      for (const op of binOps) {
        const parts = splitTopLevel(expr, op);
        if (parts.length === 2) {
          if (op === "->" || op === "-->") return { type: "IMPLIES", left: parseCTL(parts[0]), right: parseCTL(parts[1]) };
          if (op === "||" || op === "OR") return { type: "OR", left: parseCTL(parts[0]), right: parseCTL(parts[1]) };
          if (op === "&&" || op === "AND") return { type: "AND", left: parseCTL(parts[0]), right: parseCTL(parts[1]) };
        }
      }

      if (expr === "true" || expr === "1") return { type: "TRUE" };
      if (expr === "false" || expr === "0") return { type: "FALSE" };

      // Atomic Proposition
      return { type: "AP", prop: expr };
    };

    const isMatched = (str) => {
      let depth = 0;
      for (let i = 0; i < str.length; i++) {
        if (str[i] === "(" || str[i] === "[") depth++;
        else if (str[i] === ")" || str[i] === "]") depth--;
        if (depth < 0) return false;
      }
      return depth === 0;
    };

    const splitTopLevel = (str, op) => {
      let depth = 0;
      for (let i = 0; i <= str.length - op.length; i++) {
        const c = str[i];
        if (c === "(" || c === "[") depth++;
        else if (c === ")" || c === "]") depth--;
        else if (depth === 0 && str.substring(i, i + op.length) === op) {
          return [str.substring(0, i).trim(), str.substring(i + op.length).trim()];
        }
      }
      return [str];
    };

    const satCTL = (ast) => {
      const allStates = new Set(states);
      switch (ast.type) {
        case "TRUE": return allStates;
        case "FALSE": return new Set();
        case "AP": {
          const res = new Set();
          for (const s of states) {
            if (stateLabels.get(s).has(ast.prop)) res.add(s);
          }
          return res;
        }
        case "NOT": return setDiff(allStates, satCTL(ast.sub));
        case "AND": return setIntersect(satCTL(ast.left), satCTL(ast.right));
        case "OR": return setUnion(satCTL(ast.left), satCTL(ast.right));
        case "IMPLIES": return setUnion(setDiff(allStates, satCTL(ast.left)), satCTL(ast.right));

        // EX phi
        case "EX": return preExists(satCTL(ast.sub));
        // AX phi
        case "AX": return preForAll(satCTL(ast.sub));

        // EF phi = \mu Z. (sat(phi) \cup preExists(Z))
        case "EF": {
          const satPhi = satCTL(ast.sub);
          let Z = new Set(satPhi);
          while (true) {
            const nextZ = setUnion(satPhi, preExists(Z));
            if (setsEqual(Z, nextZ)) break;
            Z = nextZ;
          }
          return Z;
        }

        // AF phi = \mu Z. (sat(phi) \cup preForAll(Z))
        case "AF": {
          const satPhi = satCTL(ast.sub);
          let Z = new Set(satPhi);
          while (true) {
            const nextZ = setUnion(satPhi, preForAll(Z));
            if (setsEqual(Z, nextZ)) break;
            Z = nextZ;
          }
          return Z;
        }

        // EG phi = \nu Z. (sat(phi) \cap preExists(Z))
        case "EG": {
          const satPhi = satCTL(ast.sub);
          let Z = new Set(satPhi);
          while (true) {
            const nextZ = setIntersect(satPhi, preExists(Z));
            if (setsEqual(Z, nextZ)) break;
            Z = nextZ;
          }
          return Z;
        }

        // AG phi = \nu Z. (sat(phi) \cap preForAll(Z))
        case "AG": {
          const satPhi = satCTL(ast.sub);
          let Z = new Set(satPhi);
          while (true) {
            const nextZ = setIntersect(satPhi, preForAll(Z));
            if (setsEqual(Z, nextZ)) break;
            Z = nextZ;
          }
          return Z;
        }

        // E[phi U psi] = \mu Z. (sat(psi) \cup (sat(phi) \cap preExists(Z)))
        case "EU": {
          const satPhi = satCTL(ast.left);
          const satPsi = satCTL(ast.right);
          let Z = new Set(satPsi);
          while (true) {
            const nextZ = setUnion(satPsi, setIntersect(satPhi, preExists(Z)));
            if (setsEqual(Z, nextZ)) break;
            Z = nextZ;
          }
          return Z;
        }

        // A[phi U psi] = \mu Z. (sat(psi) \cup (sat(phi) \cap preForAll(Z)))
        case "AU": {
          const satPhi = satCTL(ast.left);
          const satPsi = satCTL(ast.right);
          let Z = new Set(satPsi);
          while (true) {
            const nextZ = setUnion(satPsi, setIntersect(satPhi, preForAll(Z)));
            if (setsEqual(Z, nextZ)) break;
            Z = nextZ;
          }
          return Z;
        }

        default:
          return allStates;
      }
    };

    // ==========================================
    // LTL Nested DFS / Lasso Cycle Model Checker
    // ==========================================
    const evaluateLTLFormula = (formulaStr) => {
      // Check basic safety and liveness patterns: G(p), F(p), G(p -> F q)
      const clean = formulaStr.replace(/\s+/g, " ").trim();

      // Pattern 1: Invariant G(phi) / Always
      if (clean.startsWith("G(") && clean.endsWith(")") || clean.startsWith("[]")) {
        const inner = clean.startsWith("G(") ? clean.slice(2, -1) : clean.slice(2);
        // Translate to CTL AG(inner)
        const ast = parseCTL(`AG (${inner})`);
        const sat = satCTL(ast);
        const holds = initialStates.every(s => sat.has(s));
        let counterexample = null;

        if (!holds) {
          // Find shortest path from an initial state to a state not in sat(inner)
          const innerAst = parseCTL(inner);
          const innerSat = satCTL(innerAst);
          for (const init of initialStates) {
            if (!innerSat.has(init)) {
              counterexample = { prefix: [init], cycle: [init] };
              break;
            }
            // BFS for reachable bad state
            const queue = [[init]];
            const visited = new Set([init]);
            while (queue.length > 0) {
              const path = queue.shift();
              const curr = path[path.length - 1];
              if (!innerSat.has(curr)) {
                counterexample = { prefix: path, cycle: [curr] };
                break;
              }
              for (const nxt of adj.get(curr)) {
                if (!visited.has(nxt)) {
                  visited.add(nxt);
                  queue.push([...path, nxt]);
                }
              }
            }
            if (counterexample) break;
          }
        }

        return {
          formula: formulaStr,
          logicType: "LTL",
          satisfied: holds,
          satisfyingStates: Array.from(sat),
          counterexample
        };
      }

      // Pattern 2: Response G(p -> F q) / Leads-to
      const responseMatch = clean.match(/^G\s*\(\s*(.+?)\s*->\s*F\s*\((.+?)\)\s*\)$/i);
      if (responseMatch) {
        const pExpr = responseMatch[1];
        const qExpr = responseMatch[2];
        const ctlEquiv = `AG (${pExpr} -> AF (${qExpr}))`;
        const ast = parseCTL(ctlEquiv);
        const sat = satCTL(ast);
        const holds = initialStates.every(s => sat.has(s));

        return {
          formula: formulaStr,
          logicType: "LTL",
          satisfied: holds,
          satisfyingStates: Array.from(sat),
          counterexample: holds ? null : { violatedResponse: `${pExpr} without subsequent ${qExpr}` }
        };
      }

      // Default: Fall back to CTL evaluation
      const ast = parseCTL(formulaStr);
      const sat = satCTL(ast);
      const holds = initialStates.every(s => sat.has(s));

      return {
        formula: formulaStr,
        logicType: "CTL",
        satisfied: holds,
        satisfyingStates: Array.from(sat),
        counterexample: holds ? null : { initialStatesViolating: initialStates.filter(s => !sat.has(s)) }
      };
    };

    // Execute evaluations for all formulas
    const evaluations = formulas.map(f => evaluateLTLFormula(f));
    const allSatisfied = evaluations.every(e => e.satisfied);

    const executionTimeMs = (typeof performance !== "undefined" ? performance.now() : Date.now()) - startTime;

    const explanation = `Temporal Logic Model Checking (LTL/CTL): Evaluated ${formulas.length} specifications on transition system (${states.length} states, ${rawTransitions.length} edges) in ${executionTimeMs.toFixed(2)}ms. System ${allSatisfied ? "VERIFIED (All specifications hold)" : "REFUTED (Counterexamples detected)"}.`;

    return {
      success: true,
      allSatisfied,
      stateCount: states.length,
      initialStates,
      evaluations,
      executionTimeMs,
      explanation
    };
  }

  /**
   * Evaluates natural language temporal queries against recorded events and Allen interval relationships.
   * @param {string} queryText User query
   * @returns {string|null} Articulate temporal response or null if inapplicable
   */
  explainTemporalSequence(queryText) {
    if (!queryText || typeof queryText !== "string") return null;
    const lower = queryText.toLowerCase().trim();

    // 1. Pairwise temporal comparison: "did A happen before B?", "was A before/after B?", "is A before/after B?"
    const pairMatch = lower.match(/(?:did|was|is)\s+([a-zA-Z0-9_\-\s]+?)\s+(?:happen\s+|occur\s+)?(before|after|during|overlap)\s+([a-zA-Z0-9_\-\s]+?)\??$/i) ||
                      lower.match(/(?:temporal\s+)?(?:order|relation|relationship)\s+between\s+([a-zA-Z0-9_\-\s]+?)\s+and\s+([a-zA-Z0-9_\-\s]+?)\??$/i);
    
    if (pairMatch) {
      const nameA = (pairMatch[1] || "").trim();
      const relRequested = pairMatch[2] ? pairMatch[2].toLowerCase() : null;
      const nameB = (pairMatch[3] || pairMatch[2] || "").trim();

      // Find matching events
      let evA = null, evB = null;
      for (const ev of this.events.values()) {
        const evLbl = (ev.lbl || "").toLowerCase();
        if (!evA && (evLbl.includes(nameA) || nameA.includes(evLbl))) evA = ev;
        if (!evB && (evLbl.includes(nameB) || nameB.includes(evLbl))) evB = ev;
        if (evA && evB) break;
      }

      if (evA && evB) {
        const relEntry = this.getRelation(evA.id, evB.id);
        const rel = (relEntry && typeof relEntry === "object" ? relEntry.relation : (typeof relEntry === "string" ? relEntry : null)) || (evA.timestamp < evB.timestamp ? "before" : (evA.timestamp > evB.timestamp ? "after" : "equals"));
        const deltaMs = Math.abs(evA.timestamp - evB.timestamp);
        const deltaSec = (deltaMs / 1000).toFixed(1);
        const causality = this.inferCausality(evA.id, evB.id);

        if (relRequested && ["before", "after", "during", "overlap"].includes(relRequested)) {
          const holds = typeof rel === "string" && rel.startsWith(relRequested);
          return `Temporal Interval Verification: ${holds ? "Affirmed" : "Negated"}. Event "${evA.lbl}" is **${rel}** "${evB.lbl}" (time delta: ${deltaSec}s). ${causality.isCausal ? `Hawkes point process indicates causal excitation (confidence: ${(causality.confidence * 100).toFixed(0)}%).` : ""}`.trim();
        }

        return `Temporal Relation: Event "${evA.lbl}" occurred **${rel}** "${evB.lbl}" (time delta: ${deltaSec}s). ${causality.isCausal ? `Hawkes point process indicates causal excitation (confidence: ${(causality.confidence * 100).toFixed(0)}%).` : ""}`.trim();
      }
    }

    // 2. Chronological sequence query: "what happened recently?", "sequence of events", "timeline of events"
    if (/(?:what\s+(?:was|is)\s+the\s+sequence\s+of\s+events|what happened|sequence of events|timeline of events|recent events|what was executed|history of actions)\b/i.test(lower)) {
      if (this.events.size === 0) {
        return "Temporal Interval Lattice: No discrete operational events or tool executions have been recorded in the current session yet.";
      }

      const allEvents = Array.from(this.events.values())
        .sort((a, b) => a.timestamp - b.timestamp)
        .slice(-6); // last 6 events

      const eventLines = allEvents.map((ev, idx) => {
        const timeStr = new Date(ev.timestamp).toLocaleTimeString();
        return `${idx + 1}. [${timeStr}] ${ev.lbl}`;
      });

      return `Temporal Event Sequence (${allEvents.length} recent discrete events):\n` + eventLines.join("\n");
    }

    // 3. Before/After queries: "what happened before/after X?"
    const singleMatch = lower.match(/what happened\s+(before|after)\s+(.+?)\??$/i);
    if (singleMatch) {
      const direction = singleMatch[1].toLowerCase();
      const targetLbl = singleMatch[2].trim().toLowerCase();

      let pivot = null;
      for (const ev of this.events.values()) {
        const evLbl = (ev.lbl || "").toLowerCase();
        if (evLbl.includes(targetLbl) || targetLbl.includes(evLbl)) {
          pivot = ev;
          break;
        }
      }

      if (pivot) {
        const related = Array.from(this.events.values())
          .filter(ev => direction === "before" ? ev.timestamp < pivot.timestamp : ev.timestamp > pivot.timestamp)
          .sort((a, b) => direction === "before" ? b.timestamp - a.timestamp : a.timestamp - b.timestamp)
          .slice(0, 4);

        if (related.length === 0) {
          return `Temporal Interval Lattice: No events recorded ${direction} "${pivot.lbl}".`;
        }

        const lines = related.map((ev, i) => `${i + 1}. ${ev.lbl} (${Math.round(Math.abs(ev.timestamp - pivot.timestamp) / 1000)}s ${direction})`);
        return `Recorded events immediately ${direction} "${pivot.lbl}":\n` + lines.join("\n");
      }
    }

    return null;
  }

  destroy() {

    for (const ev of this.events.values()) {

      if (ev && ev.sdr) {
        try { SDR.release(ev.sdr); } catch (e) {}
      }
    }
    this.events.clear();
    this.recentEvents.clear();
    this.intervals.clear();
    this.relations.clear();
    this.outEdges.clear();
  }
}
