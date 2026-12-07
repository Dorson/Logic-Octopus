import { SDR } from "../core/structs.js";
import { bus } from "../bus.js";
import { BelnapState } from "../intel/BitwiseFuzzyLogicGate.js";
import { bitwiseGrammarClassifier } from "./BitwiseGrammarClassifier.js";
import { semanticTensorPathEngine, SemanticTensorPathEngine } from "./SemanticTensorPathEngine.js";
import { dialecticAntiHallucinationEngine } from "./DialecticAntiHallucinationEngine.js";
import { ThoughtLogger } from "./ThoughtLogger.js";

/**
 * SwarmGossipDebateEngine
 * 
 * Implements Phase 647 of the Cognitive Architecture Roadmap:
 * Decentralized Swarm Natural Language Gossip Tensor Debate.
 * 
 * Mandates & Architecture (AGENTS.md):
 * 1. Swarm Gossip in Natural Language:
 *    Thought propositions exchanged across peers MUST remain in articulated natural language.
 * 2. Full Epistemic Autonomy & Zero Peer-Review Dependency:
 *    The digital entity MUST NOT synchronously block, stall, halt, or depend on peer reviews.
 *    All peer debates and swarm consensus operate strictly as non-blocking background telemetry.
 * 3. Byzantine Fault Tolerant (BFT) Semantic Debate:
 *    Filters Byzantine adversarial claims, semantic contradictions, and physical invariant violations
 *    using the Belnap 4-valued bilattice gate.
 */
export class SwarmGossipDebateEngine {
  constructor(agent = null) {
    this.agent = agent;
    this.incomingQueue = [];
    this.quarantinedPackets = [];
    this.acceptedPackets = [];
    this.maxQueue = 64;
    this.totalGossipsSent = 0;
    this.totalGossipsReceived = 0;
    this.totalByzantineRejected = 0;
    this.isProcessingQueue = false;
  }

  /**
   * Synthesizes a natural language gossip payload with VSA semantic tensor signature.
   * @param {string} sentence Natural language thought statement
   * @param {object} [metadata]
   * @returns {{ text: string, roles: object, tensorHash: number, peerId: string, timestamp: number }}
   */
  createGossipPayload(sentence, metadata = {}) {
    this.totalGossipsSent++;
    const text = typeof sentence === "string" ? sentence.trim() : "";
    const parsed = bitwiseGrammarClassifier.classifySentence(text);

    const sSDR = SDR.simHash(parsed.subject || "");
    const vSDR = SDR.simHash(parsed.verb || "");
    const oSDR = SDR.simHash(parsed.object || "");
    const tensor = SemanticTensorPathEngine.bindTriple(sSDR, vSDR, oSDR);

    const tensorHash = tensor.b[0] ^ tensor.b[1] ^ tensor.b[2];

    SDR.release(sSDR);
    SDR.release(vSDR);
    SDR.release(oSDR);
    SDR.release(tensor);

    const peerId = this.agent?.swarm?.peerId || metadata.peerId || "local_entity";

    return {
      text,
      roles: {
        subject: parsed.subject,
        verb: parsed.verb,
        object: parsed.object,
        locator: parsed.locator || null
      },
      tensorHash,
      peerId,
      timestamp: Date.now()
    };
  }

  /**
   * Asynchronous, non-blocking ingestion of peer gossip.
   * Enqueues the packet immediately with 0ms stall to caller.
   * @param {object} packet Incoming gossip packet
   */
  ingestGossipAsync(packet) {
    if (!packet || !packet.text) return;
    this.totalGossipsReceived++;

    this.incomingQueue.push(packet);
    if (this.incomingQueue.length > this.maxQueue) {
      this.incomingQueue.shift();
    }

    bus.emit("SWARM_GOSSIP_ENQUEUED", {
      peerId: packet.peerId,
      text: packet.text,
      queueLength: this.incomingQueue.length
    });

    // Trigger non-blocking asynchronous processing
    if (!this.isProcessingQueue) {
      queueMicrotask(() => this._processQueueBackground());
    }
  }

  /**
   * Background processor for enqueued peer gossip.
   * Runs asynchronously without blocking agent actions or thought cycles.
   * @private
   */
  async _processQueueBackground() {
    if (this.isProcessingQueue) return;
    this.isProcessingQueue = true;

    try {
      while (this.incomingQueue.length > 0) {
        const packet = this.incomingQueue.shift();
        if (packet) {
          this.evaluateAndDebateGossip(packet);
        }
      }
    } finally {
      this.isProcessingQueue = false;
    }
  }

  /**
   * Evaluates incoming gossip packet through Belnap 4-valued gate and BFT consensus.
   * @param {object} packet
   * @returns {{ verdict: "ACCEPT" | "REJECT", belnapState: string, quarantined: boolean, latencyMs: number }}
   */
  evaluateAndDebateGossip(packet) {
    const t0 = performance.now();
    const evalRes = dialecticAntiHallucinationEngine.evaluateProposition(packet.text);
    const belnapState = evalRes.state;

    // Check invariant violations and Belnap state
    const isPoisonOrContradiction = evalRes.violatesInvariant !== null ||
      belnapState === BelnapState.BOTH ||
      belnapState === BelnapState.FALSE;

    const verdict = isPoisonOrContradiction ? "REJECT" : "ACCEPT";
    const quarantined = verdict === "REJECT";
    const latencyMs = performance.now() - t0;

    const report = {
      peerId: packet.peerId,
      text: packet.text,
      belnapState,
      posEvidence: evalRes.posEvidence,
      negEvidence: evalRes.negEvidence,
      violatesInvariant: evalRes.violatesInvariant,
      verdict,
      quarantined,
      latencyMs: Number(latencyMs.toFixed(3)),
      timestamp: Date.now()
    };

    if (quarantined) {
      this.totalByzantineRejected++;
      this.quarantinedPackets.push(report);
      if (this.quarantinedPackets.length > 32) {
        this.quarantinedPackets.shift();
      }

      bus.emit("SWARM_BYZANTINE_POISON_QUARANTINED", report);
      ThoughtLogger.log(
        "SWARM_BFT",
        `[Byzantine Poison Quarantined] Peer [${packet.peerId}]: "${packet.text}" (Belnap: [${belnapState}], Invariant: ${evalRes.violatesInvariant || "none"})`,
        "matrix"
      );
    } else {
      this.acceptedPackets.push(report);
      if (this.acceptedPackets.length > 32) {
        this.acceptedPackets.shift();
      }

      bus.emit("SWARM_GOSSIP_CONSENSUS_ACCEPTED", report);

      // Soft asynchronous ingestion into agent graph if available
      if (this.agent && typeof this.agent.ingest === "function") {
        try {
          // Low-weight background integration
          this.agent.ingest(packet.text, 0.45);
        } catch (e) {}
      }
    }

    return report;
  }
}

export const swarmGossipDebateEngine = new SwarmGossipDebateEngine();
