import { ToolForge } from "../ToolForge.js";
import { SDR } from "../structs.js";
import { BitIntel } from "../BitIntel.js";
import { Sys, Bitwise } from "../utils.js";
import { NaturalLanguageSynthesizer } from "../cognition/NaturalLanguageSynthesizer.js";

export class ReasoningContext {
  constructor(reasoningEngine) {
    this.reasoningEngine = reasoningEngine;
    this.agent = reasoningEngine.agent;
  }

  async _local(txt, context) {
    return new Promise((resolve) => {
      BitIntel.batcher.push(async () => {
        const sentences = Sys.splitSentences(txt);
        let finalResponses = [];
        let sentenceContextSdr = SDR.acquire(); // Temporary context across sentences

        for (let sentence of sentences) {
          let words = Sys.tokenize(sentence.toLowerCase());
          if (words.length > 128) words = words.slice(0, 128); // Prevents catastrophic thread freeze on massive inputs
          if (words.length === 0) continue;

          const querySdr = this._parseInputSDR(sentence, words);

          // Mix in previous sentence context
          // Fix: Simple OR leads to rapid saturation and semantic collapse (meaningless work).
          // We use Bitwise Quantum Superposition coupled with Quantum Collapse (KWTA) 
          // to maintain constant sparsity while merging contexts in a synergistic superposition state.
          if (sentenceContextSdr.popcount() > 0) {
            // Replaced flawed bitwiseQuantumSuperposition (which randomly drops shared bits)
            // with rigorous SDR.superposeSparsify to properly favor overlapping semantic features.
            const mixedSdr = SDR.superposeSparsify([querySdr, sentenceContextSdr], 24);
            querySdr.b.set(mixedSdr.b);
            SDR.release(mixedSdr);
          }

          // Bitwise Coherent Thinking Chains: Synthesize Truth by eliminating known spurious contexts
          if (
            this.agent &&
            this.agent.reasoning &&
            this.agent.reasoning.logicEngine
          ) {
            if (ToolForge) {
              this.agent.reasoning.logicEngine.synthesizeTruthFromFailure(
                querySdr,
                "REASONING_QUERY",
                ToolForge.errorHistory || [],
                ToolForge.successHistory || [],
              );
            }
          }

          this._setAttentionGate(querySdr);

          const rawCands =
            this.reasoningEngine.responseGenerator._findCandidates(
              querySdr,
              words,
            );

          if (rawCands.length === 0) {
            const noCandRes =
              await this.reasoningEngine.responseGenerator._handleNoCandidates(
                sentence,
                words,
              );
            if (noCandRes) finalResponses.push(noCandRes.text);
            continue;
          }

          const sorted =
            this.reasoningEngine.responseGenerator._scoreCandidates(rawCands);

          if (sorted.length === 0) {
            BitIntel.attention.clearGate();
            continue;
          }

          const response =
            await this.reasoningEngine.responseGenerator._generateResponse(
              sorted[0],
              sorted,
              { queryText: sentence, queryWords: words },
            );
          finalResponses.push(response.text);

          // Update temporary context for next sentence
          let topNode =
            this.agent.graph.nodes.get(sorted[0].id) ||
            this.agent.hierarchical.nodes.get(sorted[0].id) ||
            this.agent.workingMemory.nodes.get(sorted[0].id);
          if (topNode) {
            const oldContext = sentenceContextSdr;
            const permuted = sentenceContextSdr.permute();
            sentenceContextSdr = permuted.bind(topNode.sdr);
            SDR.release(permuted);
            SDR.release(oldContext);
          }
          SDR.release(querySdr);
        }

        SDR.release(sentenceContextSdr);
        BitIntel.attention.clearGate();

        if (finalResponses.length === 0) {
          return resolve({ text: NaturalLanguageSynthesizer.synthesizeEpistemicFallback(txt), src: "NATIVE" });
        }

        resolve({ text: finalResponses.join(" "), src: "NATIVE" });
      });
    });
  }

  _parseInputSDR(txt, words) {
    const wordSDRs = [];
    const elementsToSuperpose = [];

    for (const word of words) {
      if (Sys.stopWords && Sys.stopWords.has(word)) continue;
      const wordSdr = SDR.simHash(word);
      wordSDRs.push(wordSdr);
      elementsToSuperpose.push(wordSdr);
    }

    // Capture semantic nuances by binding adjacent words (bigrams)
    for (let i = 0; i < wordSDRs.length - 1; i++) {
      const bigramSdr = wordSDRs[i + 1].permute();
      bigramSdr.bindMut(wordSDRs[i]);
      elementsToSuperpose.push(bigramSdr);
    }

    let querySdr;
    if (elementsToSuperpose.length > 0) {
      querySdr = SDR.superposeSparsify(elementsToSuperpose, 24);
    } else {
      querySdr = SDR.acquire();
    }

    // Release temporary bigrams
    for (let i = wordSDRs.length; i < elementsToSuperpose.length; i++) {
      SDR.release(elementsToSuperpose[i]);
    }
    for (const sdr of wordSDRs) {
      SDR.release(sdr);
    }

    if (querySdr.popcount() === 0) {
      const fallbackSdr = SDR.simHash(txt);
      querySdr.b.set(fallbackSdr.b);
      SDR.release(fallbackSdr);
    }
    return querySdr;
  }

  _setAttentionGate(querySdr) {
    BitIntel.attention.setFocus(querySdr); // Dynamic attention focus
    SDR.withTemp((gate) => {
      gate.b.set(querySdr.b);
      const p1 = querySdr.permute();
      const p2 = p1.permute();
      gate.orMut(p1).orMut(p2);
      BitIntel.attention.setGate(gate);
      SDR.release(p1);
      SDR.release(p2);
    });
  }
}
