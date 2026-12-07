import { SDR } from "../structs.js";
import { Sys, Bitwise } from "../utils.js";
import { BitIntel } from "../BitIntel.js";
import { bus } from "../bus.js";
export function registerSwarmTools(forge) {
  forge._nat(
    "hive_mind_resonance",
    async (args) => {
      let concept = args.trim().toLowerCase();
      if (!forge.agent?.swarm) return "Swarm mesh offline.";
      if (!forge.agent.swarm.hasActivePeers()) return "Swarm mesh offline or no active peers connected.";
      const sdr = await forge.agent.swarm.getHiveConsensus(concept);
      if (!sdr) return `No swarm resonance for [${concept}].`;
      const neighbors = BitIntel.findNeighbors(
        sdr,
        forge.agent.graph.nodes,
        3,
      );
      const result = neighbors.map((n) => n.lbl).join(", ") || "Void";
      return `Swarm Resonance [${concept}]: ${result}`;
    },
    "Queries the swarm for a concept and returns the consensus result.",
    [{ name: "concept", type: "string", desc: "The concept to query" }],
    null,
    null,
    "SWARM",
  );

  forge._nat(
    "bit_swarm_delta",
    async (args) => {
      let concept = args.trim().toLowerCase();
      if (!forge.agent?.swarm) return "Swarm mesh offline.";
      if (!forge.agent.swarm.hasActivePeers()) return "Swarm mesh offline or no active peers connected.";
      let res = await forge.agent.swarm.query(concept);
      if (!res) return `[${concept}] is unknown to the swarm.`;

      let localNode = forge.agent.graph.nodes.get(Sys.hash(concept));
      if (!localNode)
        return `Swarm knows [${concept}]: ${res}. (Local node is ignorant)`;

      return `Swarm Delta for [${concept}]: Swarm says "${res}". Local node has ${localNode.act.toFixed(2)} activation.`;
    },
    "Calculates the delta between local knowledge and swarm consensus for a concept.",
    [
      {
        name: "concept",
        type: "string",
        desc: "The concept to calculate delta for",
      },
    ],
    null,
    null,
    "SWARM",
  );

  forge._nat(
    "swarm_brainstorm",
    async (args) => {
      const topic = args.trim();
      if (!topic) return "Error: Must provide a topic for brainstorming.";
      if (!forge.agent?.swarm) return "Swarm mesh offline.";
      if (!forge.agent.swarm.hasActivePeers()) return "Swarm mesh offline or no active peers connected.";

      bus.emit("SYS_LOG", {
        type: "SWM",
        msg: `Swarm: Initiating hive brainstorm on [${topic}]...`,
      });

      // Use getHiveConsensus to gather ideas from the swarm
      const consensusSDR = await forge.agent.swarm.getHiveConsensus(topic);

      if (!consensusSDR)
        return `Swarm Brainstorm [${topic}]: No consensus reached. The hive is silent.`;

      // Find related concepts to the consensus SDR
      const neighbors = BitIntel.findNeighbors(
        consensusSDR,
        forge.agent.graph.nodes,
        10,
      );
      const ideas = neighbors
        .map((n) => n.lbl)
        .filter((l) => l.toLowerCase() !== topic.toLowerCase());

      if (ideas.length === 0)
        return `Swarm Brainstorm [${topic}]: Consensus reached, but no novel ideas emerged.`;

      return `Swarm Hive Consensus on [${topic}]:\n- ${ideas.join("\n- ")}`;
    },
    "Initiates a hive-mind brainstorming session on a given topic, returning a consensus of related ideas.",
    [{ name: "topic", type: "string", desc: "The topic to brainstorm about" }],
    null,
    null,
    "SWARM",
  );
  forge._nat(
    "bit_swarm_validate",
    async (args) => {
      let fact = args.trim().toLowerCase();
      if (!forge.agent?.swarm) return "Swarm mesh offline.";
      if (!forge.agent.swarm.hasActivePeers()) return "Swarm mesh offline or no active peers connected.";
      bus.emit("SYS_LOG", {
        type: "SWM",
        msg: `Swarm: Validating fact [${fact}] with hive consensus...`,
      });
      const sdr = await forge.agent.swarm.getHiveConsensus(fact);
      if (!sdr)
        return `Fact [${fact}] could not be validated by the swarm (No consensus).`;

      // If consensus is reached, check if the consensus SDR matches the fact's SDR
      const factSDR = SDR.simHash(fact);
      const sim = sdr.hybridSimilarity(factSDR);
      SDR.release(factSDR);
      if (sim > 0.7) {
        return `Swarm Consensus: Fact [${fact}] is VALIDATED (Similarity: ${(sim * 100).toFixed(1)}%).`;
      } else {
        return `Swarm Consensus: Fact [${fact}] is CONTRADICTED or AMBIGUOUS (Similarity: ${(sim * 100).toFixed(1)}%).`;
      }
    },
    "Validates a fact with the swarm using hive consensus.",
    [{ name: "fact", type: "string", desc: "The fact to validate" }],
    null,
    null,
    "SWARM",
  );
}
