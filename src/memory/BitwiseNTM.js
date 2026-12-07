import { SDR } from "../structs.js";
import { Sys, RNG, Bitwise } from "../utils.js";

/**
 * Bitwise Neural Turing Machine (NTM).
 * Provides a read/write memory matrix with content-based addressing.
 * ROI: Allows the agent to store and retrieve intermediate variables during multi-step reasoning.
 */
export class BitwiseNTM {
  constructor(memorySize = 256) {
    this.memorySize = memorySize;
    // Memory matrix: an array of SDRs
    this.memory = Array.from({ length: memorySize }, () => SDR.acquire());
    // Usage tracking for Least Recently Used (LRU) allocation
    this.usage = new Float32Array(memorySize);
    
    // Differentiable Neural Computer (DNC) Temporal Linkage Matrix
    // linkMatrix[i][j] represents the transition probability from slot j to slot i
    this.linkMatrix = new Float32Array(memorySize * memorySize);
    // Precedence vector represents the degree to which slot i was the last written slot
    this.precedence = new Float32Array(memorySize);
    this._weights = new Float32Array(memorySize);
  }

  /**
   * Updates the temporal linkage matrix (DNC style)
   * Tracks the sequential order of memory writes for sequence retrieval.
   */
  _updateLinks(writeWeights) {
      const L = this.linkMatrix;
      const P = this.precedence;
      const w = writeWeights;
      const N = this.memorySize;
      
      // Update links
      for (let i = 0; i < N; i++) {
          for (let j = 0; j < N; j++) {
             const idx = i * N + j;
             // L[i,j] = (1 - w[i] - w[j]) * L[i,j] + w[i] * P[j]
             // We do not link a slot to itself (i !== j)
             if (i !== j) {
                 L[idx] = (1.0 - w[i] - w[j]) * L[idx] + w[i] * P[j];
             } else {
                 L[idx] = 0;
             }
          }
      }
      
      // Update precedence
      let wSum = 0;
      for (let i = 0; i < N; i++) wSum += w[i];
      for (let i = 0; i < N; i++) {
          P[i] = (1.0 - wSum) * P[i] + w[i];
      }
  }

  /**
   * Generates a forward directional temporal read weight vector based on linkage
   */
  forwardAddress(readWeights) {
      const fwd = new Float32Array(this.memorySize);
      const L = this.linkMatrix;
      const N = this.memorySize;
      for (let i = 0; i < N; i++) {
          let sum = 0;
          for (let j = 0; j < N; j++) {
              sum += L[i * N + j] * readWeights[j];
          }
          fwd[i] = sum;
      }
      return fwd;
  }
  
  /**
   * Content-based addressing: generates a weight distribution over memory slots

   * based on cosine similarity to the query SDR.
   */
  address(querySdr, beta = 1.0) {
    const weights = this._weights ? this._weights : new Float32Array(this.memorySize);
    let sum = 0;
    
    for (let i = 0; i < this.memorySize; i++) {
      // SWAR 256-bit Overlap (intersection) between query and memory slot
      const overlap = Bitwise.popcount256And(querySdr.b, 0, this.memory[i].b, 0);
      
      // Softmax with temperature (beta)
      const w = Math.exp((overlap / 32) * beta); // normalize overlap slightly
      weights[i] = w;
      sum += w;
    }
    
    // Normalize
    if (sum > 0) {
      for (let i = 0; i < this.memorySize; i++) {
        weights[i] /= sum;
      }
    }
    return weights;
  }

  /**
   * Reads from memory using a query.
   */
  read(querySdr) {
    const readWeights = this.address(querySdr, 4.0); // High beta for sharper focus
    
    // Superpose the memory based on read weights (Stochastic approximation)
    const out = SDR.acquire();
    for (let i = 0; i < this.memorySize; i++) {
      const w = readWeights[i];
      if (w > 0.05) { // Threshold to prevent dense noise
         const temp = SDR.acquire();
         // Bitwise sampling based on weight
         for(let j=0; j<8; j++) {
            temp.b[j] = Sys.bitwiseSample(RNG.next() * 0xffffffff, w);
         }
         Bitwise.and(this.memory[i].b, temp.b, temp.b);
         Bitwise.or(out.b, temp.b, out.b);
         SDR.release(temp);
         
         this.usage[i] += 1; // Mark as recently used
      }
    }
    
    // Decay usage
    for (let i = 0; i < this.memorySize; i++) {
       this.usage[i] *= 0.99;
    }
    
    out.sparsify(25); // Maintain sparsity
    return out;
  }

  /**
   * Writes to memory using an erase vector and add vector.
   * Simplification: Directly blends into the most similar slot or the least used slot.
   */
  write(querySdr, contentSdr) {
    const writeWeights = this.address(querySdr, 5.0); // Very sharp focus for writing
    let maxW = 0;
    let maxIdx = 0;
    
    for (let i = 0; i < this.memorySize; i++) {
      if (writeWeights[i] > maxW) {
        maxW = writeWeights[i];
        maxIdx = i;
      }
    }
    
    const actualWriteWeights = new Float32Array(this.memorySize);
    if (maxW > 0.3) {
      // Blend into existing highly similar memory slot
      this.memory[maxIdx].blendMut(contentSdr, 0.5);
      this.usage[maxIdx] += 1;
      actualWriteWeights[maxIdx] = 1.0;
    } else {
      // Find least recently used slot to allocate new memory
      let minU = Infinity;
      let minIdx = 0;
      for (let i = 0; i < this.memorySize; i++) {
        if (this.usage[i] < minU) {
          minU = this.usage[i];
          minIdx = i;
        }
      }
      this.memory[minIdx].copyFrom(contentSdr);
      this.usage[minIdx] = 1;
      actualWriteWeights[minIdx] = 1.0;
    }
    
    // Update DNC Temporal Linkages
    this._updateLinks(actualWriteWeights);
  }

  /**
   * Resets all memory slots, usage counters, and temporal linkages.
   */
  clear() {
    for (let i = 0; i < this.memorySize; i++) {
      if (this.memory[i]) {
        this.memory[i].b.fill(0);
        this.memory[i].i.fill(0);
      }
    }
    this.usage.fill(0);
    this.linkMatrix.fill(0);
    this.precedence.fill(0);
    if (this._weights) this._weights.fill(0);
  }

  destroy() {
    this.clear();
    for (let i = 0; i < this.memory.length; i++) {
      if (this.memory[i]) SDR.release(this.memory[i]);
    }
    this.memory = [];
    this.usage = null;
    this.linkMatrix = null;
    this.precedence = null;
  }
}
