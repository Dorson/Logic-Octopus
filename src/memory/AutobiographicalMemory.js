import { SDR, HierarchicalLSHIndex } from "../core/structs.js";
import { BitwiseHRR } from "./BitwiseHRR.js";
import { Bitwise } from "../utils.js";
import { bus } from "../bus.js";
import { DB } from "./DB.js";

/**
 * AutobiographicalMemory
 * Persistent store for high-value episodic structural states to establish a continuous identity.
 */
export class AutobiographicalMemory {
  constructor() {
    this.episodes = [];
    this.lsh = new HierarchicalLSHIndex();
    this.timeHash = SDR.simHash("time_start");
  }

  /**
   * Consolidates high-value structural states from WorkingMemory into the persistent store.
   */
  consolidateFromWorkingMemory(workingMemory) {
    if (!workingMemory || !workingMemory.sdm) return;
    
    let consolidatedCount = 0;
    const threshold = 0.8; 
    
    if (workingMemory.contextSDR && workingMemory.contextSDR.popcount() > 10) {
      const entropy = Bitwise.bitwiseEntropy(workingMemory.contextSDR.b);
      
      if (entropy > threshold) {
         const episodeSDR = workingMemory.contextSDR.clone();
         
         // Holographically bind the episode to its temporal context
         this.timeHash.blendMut(SDR.simHash("time_" + Date.now()), 0.1);
         const boundEpisode = BitwiseHRR.bind(episodeSDR, this.timeHash);
         SDR.release(episodeSDR);
         
         const hash = boundEpisode.hash();
         
         this.episodes.push({
           timestamp: Date.now(),
           hash: hash,
           entropy: entropy,
           sdr: boundEpisode
         });
         
         // Insert into LSH for ultra-fast associative retrieval
         this.lsh.insert(hash, boundEpisode);
         
         consolidatedCount++;
         
         bus.emit("SYS_LOG", {
           type: "MEMORY",
           msg: `Deep Episodic Consolidation: Saved high-value structural state (Entropy: ${entropy.toFixed(2)}) to LSH.`
         });
         
         workingMemory.contextSDR.sparsify(20);
      }
    }
    return consolidatedCount;
  }
  
  /**
   * Recalls an episode based on semantic similarity.
   */

  /**
   * Prunes the episodic memory to prevent unbound growth, favoring high entropy/salience episodes.
   */
  prune(limit = 10000) {
    if (this.episodes.length <= limit) return;
    
    // Sort by entropy (salience) descending
    this.episodes.sort((a, b) => b.entropy - a.entropy);
    
    const pruned = this.episodes.slice(limit);
    for (const ep of pruned) {
      if (ep.sdr) SDR.release(ep.sdr);
    }

    this.episodes = this.episodes.slice(0, limit);
    // Sort back by timestamp
    this.episodes.sort((a, b) => ((a?.timestamp) || 0) - ((b?.timestamp) || 0));
  }

  /**
   * Recalls episodes based on semantic similarity and holographic resonance.
   * Returns ranked episodes with reconstructed original SDRs and similarity metrics.
   */
  recall(querySDR, maxResults = 5) {
    if (!querySDR) return [];
    // Holographic resonance: Query projected into active temporal phase
    const boundQuery = BitwiseHRR.bind(querySDR, this.timeHash);
    
    // Dynamic search depth based on temporal phase dispersion
    const timeDispersion = this.timeHash.popcount();
    const searchDepth = timeDispersion < 120 ? 10 : 4;
    
    const candidateHashes = this.lsh.query(boundQuery, searchDepth);
    SDR.release(boundQuery);

    if (!candidateHashes || candidateHashes.length === 0) return [];

    const results = [];
    const hashSet = new Set(candidateHashes);

    for (const ep of this.episodes) {
      if (hashSet.has(ep.hash) && ep.sdr) {
        // Holographically unbind timeHash to recover raw semantic representation
        const unboundSDR = BitwiseHRR.unbindRight(ep.sdr, this.timeHash);
        const similarity = unboundSDR.cosine(querySDR);
        
        results.push({
          timestamp: ep.timestamp,
          hash: ep.hash,
          entropy: ep.entropy,
          similarity: similarity,
          sdr: unboundSDR
        });
      }
    }

    // Sort by similarity descending
    results.sort((a, b) => b.similarity - a.similarity);

    // Keep top results and release excess SDRs
    const topResults = results.slice(0, maxResults);
    for (let i = maxResults; i < results.length; i++) {
      if (results[i].sdr) SDR.release(results[i].sdr);
    }

    return topResults;
  }
  
  /**
   * Introspective Identity Scan: Periodically evaluates the variance of stored autobiographical
   * episodes to measure identity stability vs. identity drift.
   */
  evaluateIdentityDrift() {
      if (this.episodes.length < 100) return 0; // Not enough history
      
      // Calculate variance in the temporal hashes over the last N episodes
      let drift = 0;
      const recent = this.episodes.slice(-50);
      let avgEntropy = 0;
      
      for(const ep of recent) {
          avgEntropy += ep.entropy;
      }
      avgEntropy /= recent.length;
      
      for(const ep of recent) {
          drift += Math.pow(ep.entropy - avgEntropy, 2);
      }
      
      drift = Math.sqrt(drift / recent.length);
      
      if (drift > 0.5) {
          bus.emit("SYS_LOG", {
              type: "MEMORY",
              msg: `High Identity Drift detected (${drift.toFixed(2)}). Episodic memory is fracturing across divergent semantic contexts.`
          });
      }
      return drift;
  }

}

export const autobiographicalMemory = new AutobiographicalMemory();
