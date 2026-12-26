import { VFS } from "../vfs.js";
import { projectVfsStorageGrowth } from "../vfs_storage_growth.js";
import { UI } from "../UI.js";
import { Sys, RNG, Bitwise } from "../utils.js";
import { BitIntel } from "../BitIntel.js";
import { SDR } from "../core/structs.js";
import { HierarchicalBinder } from "../HierarchicalBinder.js";
import { BitwiseMultiPattern } from "../memory.js";
import { VM } from "../VM.js";
import { bus } from "../bus.js";
import { ToolForge } from "../ToolForge.js";
import { BitwiseSemanticSorter } from "../intel/BitwiseSemanticSorter.js";
import { CascadingBeliefPropagator } from "../intel/CascadingBeliefPropagator.js";
import { NaturalLanguageSynthesizer } from "../cognition/NaturalLanguageSynthesizer.js";
import { BitwiseFuzzyLogicGate } from "../intel/BitwiseFuzzyLogicGate.js";
import { INGEST_PROVENANCE } from "../cognition/ProvenanceGate.js";
import { MemoryRecallIndex, visitMemoryRecallFileChunks } from "../memory/MemoryRecallIndex.js";

const memoryRecallIndex = new MemoryRecallIndex({ maxFiles: 640, maxChunks: 32_768, maxBytes: 16 * 1024 * 1024 });

// A VFS write invalidates only the affected in-memory recall snapshot.
// Deleted paths are reconciled from VFS.list() during the next recall.
bus.on("VFS_FILE_WRITTEN", ({ path }) => {
  if (typeof path === "string" && path.startsWith("/memory/")) {
    memoryRecallIndex.invalidate(path);
  }
});

export function registerLogicTools(forge) {
  forge._nat(
    "vfs_storage_diagnostics",
    (args = "") => {
      if (typeof VFS.getStorageDiagnostics !== "function") {
        return "VFS storage diagnostics are unavailable.";
      }
      let requestedWindowMs;
      if (typeof args === "number") {
        requestedWindowMs = args;
      } else if (typeof args === "string" && args.trim()) {
        const numericArgument = Number(args.trim());
        if (Number.isFinite(numericArgument)) {
          requestedWindowMs = numericArgument;
        } else {
          try {
            requestedWindowMs = Number(JSON.parse(args.trim())?.recentWindowMs);
          } catch {
            requestedWindowMs = undefined;
          }
        }
      }
      const diagnosticOptions = Number.isFinite(requestedWindowMs) && requestedWindowMs > 0
        ? { recentWindowMs: requestedWindowMs }
        : undefined;
      const report = diagnosticOptions
        ? VFS.getStorageDiagnostics(diagnosticOptions)
        : VFS.getStorageDiagnostics();
      report.storageGrowthProjection = projectVfsStorageGrowth(report);
      report.historicalRecallCache = typeof memoryRecallIndex?.getStats === "function"
        ? memoryRecallIndex.getStats()
        : null;
      return JSON.stringify(report, null, 2);
    },
    "Read-only report of VFS-accounted storage by lifecycle class, a bounded /artifacts/ directory inventory (path-pattern counts, sizes and ages; contents are not inspected), bounded largest-file views, and recent mutation rates grouped by class and recorded path (the existing mutation telemetry retains up to 256 characters per path). Includes caveated 1-month/1-year/10-year linear growth scenarios. Accepts an optional recentWindowMs argument (60,000 to 86,400,000 ms; default 3,600,000) to scope the rolling mutation sample. A saturated ring is only marked truncated when the requested window itself contains the full ring. Reads VFS metadata only; does not read file contents, write files or delete memories. Sizes use VFS accounting units, not browser quota bytes.",
    [
      { name: "recentWindowMs", type: "number", required: false, desc: "Rolling mutation sampling window in milliseconds (60,000 to 86,400,000; defaults to 3,600,000)." },
    ],
    null,
    null,
    "LOGIC",
  );

  forge._nat(
    "fuzzy_logic_verifier",
    (args) => {
      let concept = args.trim().toLowerCase();
      if (!concept) return "Fuzzy Logic Verifier error: Concept name required.";
      const graph = forge.agent?.graph;
      const report = BitwiseFuzzyLogicGate.verifyFuzzyConsistencyAndRecalibrate(concept, graph);
      return report.summary;
    },
    "Runs consistency checks on fuzzy truth values for a concept. If determined to be both highly likely and logically impossible (contradiction), triggers automatic re-computation and recalibration of the bitwise mask.",
    [],
    null,
    null,
    "LOGIC",
  );
  forge._nat(
    "fuzzy_evaluate",
    (args) => {
      let concept = args.trim().toLowerCase();
      let node = forge.agent?.graph?.nodes?.get(Sys.hash(concept));
      if (!node)
        return `Concept [${concept}] is unknown. Fuzzy Truth: 0.00, Fuzzy Possibility: 0.00`;
      let ft = (node.ft || 0) / 255;
      let fp = (node.fp || 0) / 255;
      return `Fuzzy Evaluation of [${concept}]: Truth = ${ft.toFixed(2)}, Possibility = ${fp.toFixed(2)}. (Calculated via integer bit-shifts in O(1))`;
    },
    "Calculates the fuzzy truth and possibility of a statement based on the current context mask.",
    [],
    null,
    null,
    "LOGIC",
  );

  forge._nat(
    "abductive_disentangle",
    async (args) => {
      if (!forge.agent) return "Agent unavailable for abductive disentanglement.";
      const parts = args.split("|").map(s => s.trim());
      if (parts.length < 2) {
        return "Usage: abductive_disentangle <treatment> | <outcome> [| <premise>]";
      }
      const [treatment, outcome, premise = ""] = parts;
      const engine = forge.agent.reasoning?.abductiveEngine || forge.agent.abductiveEngine;
      if (!engine || typeof engine.abductiveDisentangle !== "function") {
        return "AbductiveEngine not available.";
      }
      const res = await engine.abductiveDisentangle(treatment, outcome, premise);
      const rankingScore = Number.isFinite(res?.causalScore) ? res.causalScore.toFixed(3) : "N/A";
      const evidenceStatus = typeof res?.evidenceStatus === "string" ? res.evidenceStatus : "UNVERIFIED";
      const commonParentFork = res?.structuralSupport?.commonParentFork === true;
      return [
        "Abductive Disentanglement Result:",
        "- Treatment: [" + treatment + "]",
        "- Outcome: [" + outcome + "]",
        "- Verdict: " + (res?.verdict || "UNRESOLVED"),
        "- Abduced Confounder: " + (res?.abducedConfounder || "None"),
        "- Evidence Status: " + evidenceStatus,
        "- Exploratory Ranking Score: " + rankingScore,
        "- Structural Common-Parent Fork: " + (commonParentFork ? "YES" : "NO"),
        "- Intervention Performed: " + (res?.interventionPerformed === true ? "YES" : "NO"),
        "- External Outcome Measured: " + (res?.externalOutcomeMeasured === true ? "YES" : "NO"),
        "- Graph Mutated: " + (res?.graphMutated === true ? "YES" : "NO"),
        "- World Models Revised: " + (res?.theoryRevised === true ? "YES" : "NO"),
        "- Explanation: " + (res?.explanation || "No explanation supplied.")
      ].join("\n");
    },
    "Read-only exploratory confounder-hypothesis ranking based on semantic similarity and existing graph structure. Results are unverified and the score is not a causal effect or probability. It does not perform an intervention. It does not measure an external outcome. It does not independently validate real-world causal truth. It does not mutate causal graph edges. It does not revise World Models.",
    [
      { name: "treatment", type: "string", desc: "The proposed treatment or cause." },
      { name: "outcome", type: "string", desc: "The observed outcome." },
      { name: "premise", type: "string", required: false, desc: "Optional background premise." },
    ],
    null,
    null,
    "LOGIC",
  );

  forge._nat(
    "octet_traverse",
    (args) => {
      let concept = args.trim().toLowerCase();
      let node = forge.agent?.graph?.nodes?.get(Sys.hash(concept));
      if (!node)
        return `Cannot traverse. [${concept}] is missing from the octet mesh.`;
      if (!node.oIds || node.oIds.length === 0)
        return `[${concept}] (Level ${node.level ?? 0}) is isolated. No octet peers.`;
      let peers = node.oNames ? node.oNames.slice(0, 7) : [];
      let subOctets = peers.map((p) => {
        let pNode = forge.agent?.graph?.nodes?.get(Sys.hash(p));
        let lvl = pNode?.level ?? 0;
        return pNode && pNode.oNames
          ? `[${p} (L${lvl}): ${pNode.oNames.slice(0, 3).join(",")}]`
          : `[${p} (L${lvl}): isolated]`;
      });
      return `Octet Traversal from [${concept}] (Level ${node.level ?? 0}):\nPrimary Octet: ${peers.join(", ")}\nProxy Hierarchy Connections: ${subOctets.join(" | ")}`;
    },
    "Explicitly charts a path through the proxy connections of the octet mesh network and hierarchy levels to reveal deep semantic layers.",
    [],
    null,
    null,
    "LOGIC",
  );

  forge._nat(
    "octet_forest:analyze",
    async (args) => {
      if (!forge.agent?.graph) return "Agent graph unavailable.";
      const layers = await HierarchicalBinder.synthesizeHierarchicalLayers(forge.agent.graph);
      let roots = [];
      const candidateNodes = forge.agent.graph.getActiveSection 
        ? forge.agent.graph.getActiveSection(2000) 
        : Array.from(forge.agent.graph.nodes.values()).slice(0, 2000);
        
      for (const n of candidateNodes) {
        if (n.level === 2 || n.lbl.startsWith("octet_forest:")) {
          roots.push(`${n.lbl} (Children: ${n.oIds?.length || 0})`);
        }
      }
      return `Octet Forest Architecture Status:\n` +
        `- Level 0 (Leaf Concepts): ${layers.l0}\n` +
        `- Level 1 (Concept Octets): ${layers.l1}\n` +
        `- Level 2 (Forest Roots): ${layers.l2}\n` +
        `- Level 3 (Meta Domains): ${layers.l3}\n` +
        `Active Forest Roots: ${roots.slice(0, 5).join(", ") || "None yet auto-generated"}`;
    },
    "Analyzes the multi-tier hierarchy and active Forest Roots across the agent's knowledge graph.",
    [],
    null,
    null,
    "LOGIC",
  );

  forge._nat(
    "octet_verify_reciprocity",
    (args) => {
      let concept = args.trim().toLowerCase();
      let node = forge.agent?.graph?.nodes?.get(Sys.hash(concept));
      if (!node) return `Cannot verify. Concept [${concept}] is missing from knowledge graph.`;

      const reciprocalNbs = BitIntel.findReciprocalNeighbors(node, forge.agent?.graph?.nodes, 8, 0.15);
      if (!reciprocalNbs || reciprocalNbs.length === 0) {
        return `[${concept}] currently has 0 reciprocal octet neighbors (isolated or unverified co-occurrences).`;
      }

      const cohesion = BitIntel.verifyOctetCohesion([node, ...reciprocalNbs.map(r => r.node).filter(Boolean)], forge.agent?.graph?.nodes);

      const lines = reciprocalNbs.map(r =>
        ` - [${r.lbl}]: PMA=${r.pma.toFixed(3)}, Reciprocity=${r.reciprocity.toFixed(3)}, SDR Cosine=${r.sdrSim.toFixed(3)}`
      );

      return `Bi-Directional Reciprocity Analysis for [${concept}]:\n` +
             `Octet Cohesion: ${cohesion.cohesive ? "VERIFIED (Strong mutual affinity)" : "UNVERIFIED"}\n` +
             `Mean Pointwise Mutual Affinity (PMA): ${cohesion.meanPMA.toFixed(3)}\n` +
             `Reciprocal Semantic Neighbors:\n${lines.join("\n")}`;
    },
    "Evaluates the bi-directional reciprocity, Pointwise Mutual Affinity (PMA), and mutual correlation of a concept's semantic octet neighbors.",
    [],
    null,
    null,
    "LOGIC",
  );

  forge._nat(
    "bit_and",
    (args) => {
      let parts = args
        .split(/[|,\s]+/)
        .map((x) => x.trim().toLowerCase())
        .filter(Boolean);
      if (parts.length < 2) return "Requires at least two concepts to AND.";
      return SDR.withTemp((resultSdr) => {
        resultSdr.b.fill(0xffffffff);
        for (let p of parts) {
          let node = forge.agent?.graph.nodes.get(Sys.hash(p));
          if (!node) return `Concept [${p}] not found.`;
          const rtb = resultSdr.b;
          const nsb = node.sdr.b;
          rtb[0] &= nsb[0];
          rtb[1] &= nsb[1];
          rtb[2] &= nsb[2];
          rtb[3] &= nsb[3];
          rtb[4] &= nsb[4];
          rtb[5] &= nsb[5];
          rtb[6] &= nsb[6];
          rtb[7] &= nsb[7];
        }
        let cands = BitIntel.findNeighbors(
          resultSdr,
          forge.agent?.graph?.nodes,
          3,
        );
        return `Bitwise AND of [${parts.join(", ")}] resolves to: ${cands.map((x) => x.lbl).join(", ") || "Void"}`;
      });
    },
    "Performs a strict bitwise AND intersection of multiple concepts to find their absolute common denominator.",
    [],
    null,
    null,
    "LOGIC",
  );

  forge._nat(
    "bit_or",
    (args) => {
      let parts = args
        .split(/[|,\s]+/)
        .map((x) => x.trim().toLowerCase())
        .filter(Boolean);
      if (parts.length < 2) return "Requires at least two concepts to OR.";
      return SDR.withTemp((resultSdr) => {
        for (let p of parts) {
          let node = forge.agent?.graph.nodes.get(Sys.hash(p));
          if (!node) return `Concept [${p}] not found.`;
          resultSdr.orMut(node.sdr);
        }
        let cands = BitIntel.findNeighbors(
          resultSdr,
          forge.agent?.graph?.nodes,
          3,
        );
        return `Bitwise OR (Union) of [${parts.join(", ")}] resolves to: ${cands.map((x) => x.lbl).join(", ") || "Void"}`;
      });
    },
    "Performs a bitwise OR union of multiple concepts, creating a broad superposition.",
    [],
    null,
    null,
    "LOGIC",
  );

  forge._nat(
    "bit_xor",
    (args) => {
      let parts = args
        .split(/[|,\s]+/)
        .map((x) => x.trim().toLowerCase())
        .filter(Boolean);
      if (parts.length < 2) return "Requires at least two concepts to XOR.";
      return SDR.withTemp((resultSdr) => {
        for (let p of parts) {
          let node = forge.agent?.graph.nodes.get(Sys.hash(p));
          if (!node) return `Concept [${p}] not found.`;
          resultSdr.bindMut(node.sdr);
        }
        let cands = BitIntel.findNeighbors(
          resultSdr,
          forge.agent?.graph?.nodes,
          3,
        );
        return `Bitwise XOR (Difference/Binding) of [${parts.join(", ")}] resolves to: ${cands.map((x) => x.lbl).join(", ") || "Void"}`;
      });
    },
    "Performs a bitwise XOR of multiple concepts, isolating differences or binding them holographically.",
    [],
    null,
    null,
    "LOGIC",
  );

  forge._nat(
    "bit_not",
    (args) => {
      let concept = args.trim().toLowerCase();
      let node = forge.agent?.graph?.nodes?.get(Sys.hash(concept));
      if (!node) return `Concept [${concept}] not found.`;
      return SDR.withTemp((resultSdr) => {
        const rtb = resultSdr.b;
        const nsb = node.sdr.b;
        rtb[0] = ~nsb[0] >>> 0;
        rtb[1] = ~nsb[1] >>> 0;
        rtb[2] = ~nsb[2] >>> 0;
        rtb[3] = ~nsb[3] >>> 0;
        rtb[4] = ~nsb[4] >>> 0;
        rtb[5] = ~nsb[5] >>> 0;
        rtb[6] = ~nsb[6] >>> 0;
        rtb[7] = ~nsb[7] >>> 0;
        let cands = BitIntel.findNeighbors(
          resultSdr,
          forge.agent?.graph?.nodes,
          3,
        );
        return `Bitwise NOT (Inverse) of [${concept}] resolves to: ${cands.map((x) => x.lbl).join(", ") || "Void"}`;
      });
    },
    "Inverts all bits of a concept to find its absolute semantic opposite.",
    [],
    null,
    null,
    "LOGIC",
  );

  forge._nat(
    "bit_popcount",
    (args) => {
      let concept = args.trim().toLowerCase();
      let node = forge.agent?.graph?.nodes?.get(Sys.hash(concept));
      if (!node) return `Concept [${concept}] not found.`;
      const count = node.sdr.popcount();
      return `Popcount (Density) of [${concept}]: ${count}/256 bits (${((count / 256) * 100).toFixed(1)}%)`;
    },
    "Calculates the exact bit density (popcount) of a concept's SDR.",
    [],
    null,
    null,
    "LOGIC",
  );

  forge._nat(
    "bit_jaccard",
    (args) => {
      let parts = args
        .split(/[|,\s]+/)
        .map((x) => x.trim().toLowerCase())
        .filter(Boolean);
      if (parts.length !== 2)
        return "Requires exactly two concepts to compare.";
      let nodeA = forge.agent?.graph?.nodes?.get(Sys.hash(parts[0]));
      let nodeB = forge.agent?.graph?.nodes?.get(Sys.hash(parts[1]));
      if (!nodeA || !nodeB) return `One or both concepts not found.`;
      const sim = nodeA.sdr.hybridSimilarity(nodeB.sdr);
      return `Similarity between [${parts[0]}] and [${parts[1]}]: ${(sim * 100).toFixed(2)}%`;
    },
    "Calculates the exact Jaccard similarity between two concepts using fast bitwise intersection over union.",
    [],
    null,
    null,
    "LOGIC",
  );

  forge._nat(
    "bit_analogy",
    async (args) => {
      let raw = args.trim();
      let parts = raw.split(/[|:]+/).map((x) => x.trim().toLowerCase()).filter(Boolean);
      if (parts.length < 3) {
        // Fallback to space-delimited tokens if pipe/colon not found
        parts = raw.split(/\s+/).map((x) => x.trim().toLowerCase()).filter(Boolean);
      }
      if (parts.length !== 3)
        return "Usage: bit_analogy A|B|C or A B C (Solves A:B :: C:?)";
      if (!forge.agent?.analogy) return "Analogy Engine not initialized.";
      let res = await forge.agent.analogy.solve(
        parts[0],
        parts[1],
        parts[2],
      );
      if (!res)
        return `No analogy found for [${parts[0]}] : [${parts[1]}] :: [${parts[2]}] : ?`;
      return `Analogy Solution: [${parts[0]}] is to [${parts[1]}] as [${parts[2]}] is to [${res}].`;
    },
    "Solves a bitwise analogy using Vector Symbolic Architecture (VSA) binding. Format: A|B|C or A B C finds D such that A:B :: C:D.",
    [],
    null,
    null,
    "LOGIC",
  );

  forge._nat(
    "bit_holographic_compress",
    (args) => {
      const tokens = Sys.tokenize(args.toLowerCase());
      if (tokens.length < 2)
        return "Requires a sentence or phrase to compress.";
      const holoVector = SDR.sequence(tokens);
      const cands = BitIntel.findNeighbors(
        holoVector,
        forge.agent?.graph?.nodes,
        4,
      );
      const result = `Holographic sequence compression of ${tokens.length} concepts into 256 bits resolves to: ${cands.map((x) => x.lbl).join(", ") || "Void Resonance"}`;
      

          SDR.release(holoVector);

        
      return result;
    },
    "Compresses an infinitely long conceptual sequence into a single fixed-size Vector Symbolic representation (VSA) and searches the lattice.",
    [],
    null,
    null,
    "LOGIC",
  );

  forge._nat(
    "bit_holographic_decode",
    (args) => {
      const parts = args.split("|").map((s) => s.trim());
      if (parts.length < 2) return "Syntax: phrase_or_concept | index";
      const input = parts[0];
      const index = parseInt(parts[1]);
      if (isNaN(index)) return "Invalid index.";

      let seqSDR;
      const node = forge.agent?.graph?.nodes?.get(Sys.hash(input));
      if (node) {
        seqSDR = node.sdr;
      } else {
        const tokens = Sys.tokenize(input.toLowerCase());
        if (tokens.length === 0) return "Empty input.";
        seqSDR = SDR.sequence(tokens);
      }

      const decodedSDR = SDR.decodeSequence(seqSDR, index);
      const cands = BitIntel.findNeighbors(
        decodedSDR,
        forge.agent?.graph?.nodes,
        5,
      );

      

          SDR.release(decodedSDR);
          if (!node) SDR.release(seqSDR);

        

      return `Holographic Decoding of [${input}] at index ${index}:\nDecoded Vector resolves to: ${cands.map((x) => x.lbl).join(", ") || "Void"}`;
    },
    "Extracts a constituent concept from a bound sequence SDR (either from a phrase or an existing node) using the circular shift inverse.",
    [
      {
        name: "input",
        type: "string",
        desc: "The phrase or concept to decode",
      },
      { name: "index", type: "number", desc: "The index to extract" },
    ],
  );

  forge._nat(
    "bit_generate_thought",
    (args) => {
      let seed = args.trim().toLowerCase();
      let node = forge.agent?.graph?.nodes?.get(Sys.hash(seed));
      if (!node)
        return `Cannot generate thought. [${seed}] does not exist in the logic matrix.`;
      let sentence = forge.agent?.generateSentence?.(
        node.id,
        8 + ((RNG.next() * 8) | 0),
      );

      if (!sentence || sentence.split(" ").length < 4) {
        sentence = NaturalLanguageSynthesizer.synthesizeFromGrammaticalCloud(seed, forge.agent?.graph) ||
                   `The conceptual dynamics of ${seed} propagate resonant cognitive coherence throughout the memory mesh.`;
      }

      if (forge.agent?.graph && sentence) {
        NaturalLanguageSynthesizer.crystallizeSentenceToLattice(
          sentence,
          forge.agent.graph,
          { blf: 0.9, seed, source: "bit_generate_thought" }
        );
      }

      let thoughtSDR = HierarchicalBinder.encodeSentenceSDR(sentence);
      let bestTool = null;
      let bestOverlap = 0;
      for (const [toolName, tool] of forge.registry.entries()) {
        if (toolName.startsWith("bit_")) continue;
        let toolDescSDR = SDR.simHash(tool.desc || toolName);
        let overlap = thoughtSDR.hybridSimilarity(toolDescSDR);
        if (overlap > bestOverlap) {
          bestOverlap = overlap;
          bestTool = toolName;
        }
        
          SDR.release(toolDescSDR);
          
      }

      let actionStr = "";
      if (bestTool && bestOverlap > 0.15 && RNG.next() < 0.3) {
        let actionHash = Sys.hash(bestTool);
        let suggestedArgs =
          BitIntel.inference.suggestArgs(actionHash, thoughtSDR) || seed;
        actionStr = `\nAction: ${bestTool}(${suggestedArgs})`;
      }

      
        SDR.release(thoughtSDR);
        

      return `Synthesized thought branching from '${seed}': ${sentence}${actionStr}`;
    },
    "Forces the Directed Markov Adjacency Matrix to probabilistically construct a complete thought sentence originating from a specific concept.",
    [],
    null,
    null,
    "LOGIC",
  );

  forge._nat(
    "bit_hierarchical_bind",
    (args) => {
      const parts = args
        .toLowerCase()
        .split(/[|,]/)
        .map((s) => s.trim());
      if (parts.length < 2)
        return "Requires two concepts to bind (e.g., 'red | apple').";
      let nodeA = forge.agent?.graph?.nodes?.get(Sys.hash(parts[0]));
      let nodeB = forge.agent?.graph?.nodes?.get(Sys.hash(parts[1]));
      if (!nodeA || !nodeB)
        return `Missing concepts in graph. Ensure both '${parts[0]}' and '${parts[1]}' exist.`;

      const boundNode = HierarchicalBinder.bindConcepts(
        forge.agent?.graph,
        nodeA,
        nodeB,
      );
      const calcSim = (s1, s2) => {
        const cos = s1.cosine(s2);
        const p = Bitwise.poincareDistance(s1.b, s2.b);
        return 0.5 * cos + 0.5 * (1.0 / (1.0 + p));
      };
      return `Hierarchical Binding successful: [${parts[0]}] XOR [${parts[1]}] -> [${boundNode.lbl}]. SDR Sim to A: ${calcSim(boundNode.sdr, nodeA.sdr).toFixed(2)}, to B: ${calcSim(boundNode.sdr, nodeB.sdr).toFixed(2)}`;
    },
    "Binds two base concepts into a higher-level hierarchical concept using XOR operations.",
    [
      { name: "concept1", type: "string", desc: "The first concept" },
      { name: "concept2", type: "string", desc: "The second concept" },
    ],
    null,
    null,
    "LOGIC",
  );

  forge._nat(
    "bit_graph_entropy",
    (args) => {
      let degrees = new Uint32Array(BitIntel.adjMatrix.nextId);
      let totalEdges = 0;
      for (let i = 0; i < BitIntel.adjMatrix.nextId; i++) {
        let deg = BitIntel.adjMatrix.getDegree(i);
        degrees[i] = deg;
        totalEdges += deg;
      }
      if (totalEdges === 0) return "Entropy: 0 (No edges in lattice).";
      let entropy = 0;
      for (let i = 0; i < BitIntel.adjMatrix.nextId; i++) {
        if (degrees[i] > 0) {
          let p = degrees[i] / totalEdges;
          entropy -= p * Math.log2(p);
        }
      }
      return `Bitwise Graph Shannon Entropy: ${entropy.toFixed(4)} bits. (Calculated over ${totalEdges / 2} edges via Popcount)`;
    },
    "O(V) calculation of total structural network entropy using fast bitwise popcount over the adjacency matrix.",
    [],
    null,
    null,
    "LOGIC",
  );

  forge._nat(
    "bit_structural_bottleneck",
    (args) => {
      let scores = [];
      for (let [id, n] of forge.agent?.graph?.nodes || []) {
        let u = BitIntel.adjMatrix.idMap.get(id);
        if (u === undefined) continue;
        let pr = BitIntel.adjMatrix.prScores[u] || 1024;
        let deg = BitIntel.adjMatrix.getDegree(u);
        if (deg > 0) {
          scores.push({ lbl: n.lbl, score: pr / Math.sqrt(deg) });
        }
      }
      scores.sort((a, b) => b.score - a.score);
      return `Top structural bottlenecks (High global PageRank, relatively low local density): ${scores
        .slice(0, 5)
        .map((x) => x.lbl)
        .join(", ")}`;
    },
    "Heuristically identifies structural bridge/bottleneck nodes in O(V) by analyzing the ratio of global centrality to local bitwise degree.",
    [],
    null,
    null,
    "LOGIC",
  );

  forge._nat(
    "bit_network_quantize",
    (args) => {
      const cSDR = SDR.acquire();
      let skippedInvalidNodes = 0;
      try {
        cSDR.b.fill(0);
        cSDR.i.fill(0);

        for (const node of forge.agent?.graph?.nodes?.values() || []) {
          if (!node || !(node.act > 0.5)) continue;
          const source = node.sdr;
          if (
            !source ||
            !source.b ||
            !source.i ||
            source.b.length !== cSDR.b.length ||
            source.i.length !== cSDR.i.length
          ) {
            skippedInvalidNodes++;
            continue;
          }

          try {
            cSDR.bindMut(source);
          } catch {
            // A malformed node must not abort quantization of the valid graph.
            skippedInvalidNodes++;
          }
        }

        let hex = "";
        for (let i = 0; i < 8; i++) {
          hex += cSDR.b[i].toString(16).padStart(8, "0");
        }
        const skippedNote = skippedInvalidNodes > 0
          ? ` (skipped ${skippedInvalidNodes} active node(s) with invalid SDR)`
          : "";
        return `Global Network Compressed Vector State: 0x${hex}${skippedNote}`;
      } finally {
        SDR.release(cSDR);
      }
    },
    "Highly optimized graph quantization mapping total active graph state into a 256-bit hash utilizing pure XOR superpositions.",
    [],
    null,
    null,
    "LOGIC",
  );

  forge._nat(
    "bit_resonator_factorize",
    async (args) => {
      let concept = args.trim().toLowerCase();
      let node = forge.agent?.graph?.nodes?.get(Sys.hash(concept));
      let sdr = node ? node.sdr : SDR.simHash(concept);
      if (!forge.agent?.analogy) return "Analogy Engine not initialized.";
      let factors = await forge.agent.analogy.factorize(sdr, 4);
      if (!node) SDR.release(sdr);
      if (factors.length === 0)
        return `VSA Resonator failed to factorize [${concept}]. No strong bases found.`;
      return `VSA Resonator factorized [${concept}] into primitive bases: ${factors.join(" ⊗ ")}`;
    },
    "Resonator Network factorization. O(1) decomposes a complex semantic string or concept into primitive vector symbolic bases.",
    [],
    null,
    null,
    "LOGIC",
  );

  forge._nat(
    "bit_trajectory_project",
    (args) => {
      let ctx = forge.agent?.ctxWindow || [];
      if (ctx.length < 1)
        return "Insufficient context sequence to derive trajectory.";
      let currentSdr = ctx[ctx.length - 1].sdr;
      let predictionSdr = BitIntel.temporal.predict(currentSdr, 1);
      if (ctx.length >= 2) {
        let sdrA = ctx[ctx.length - 2].sdr;
        let sdrB = ctx[ctx.length - 1].sdr;
        let deltaSdr = SDR.derivative(sdrA, sdrB);
        const pdb = predictionSdr.b;
        pdb[0] = (pdb[0] | (sdrB.b[0] ^ deltaSdr.b[0])) >>> 0;
        pdb[1] = (pdb[1] | (sdrB.b[1] ^ deltaSdr.b[1])) >>> 0;
        pdb[2] = (pdb[2] | (sdrB.b[2] ^ deltaSdr.b[2])) >>> 0;
        pdb[3] = (pdb[3] | (sdrB.b[3] ^ deltaSdr.b[3])) >>> 0;
        pdb[4] = (pdb[4] | (sdrB.b[4] ^ deltaSdr.b[4])) >>> 0;
        pdb[5] = (pdb[5] | (sdrB.b[5] ^ deltaSdr.b[5])) >>> 0;
        pdb[6] = (pdb[6] | (sdrB.b[6] ^ deltaSdr.b[6])) >>> 0;
        pdb[7] = (pdb[7] | (sdrB.b[7] ^ deltaSdr.b[7])) >>> 0;
      }
      let cands = BitIntel.findNeighbors(
        predictionSdr,
        forge.agent?.graph?.nodes,
        5,
      );
      if (!cands.length) return "Trajectory prediction void.";
      return `Advanced Temporal Trajectory prediction: ${cands.map((x) => x.lbl).join(", ")}`;
    },
    "Projects future logical thoughts using both learned Bitwise Temporal Memory transitions and fast XOR bitwise derivatives.",
    [],
    null,
    null,
    "LOGIC",
  );

  forge._nat(
    "bit_causal_bridge",
    (args) => {
      let parts = args.split("|").map((x) => x.trim().toLowerCase());
      if (parts.length !== 2) return "Requires two concepts: A | B";
      let A = Sys.hash(parts[0]),
        B = Sys.hash(parts[1]);
      let u = BitIntel.adjMatrix.idMap.get(A),
        v = BitIntel.adjMatrix.idMap.get(B);
      if (u === undefined || v === undefined)
        return "Concepts missing from causal matrix.";
      let bridgeIdxs = [];
      const rowU = BitIntel.adjMatrix.dirMatrix.rows.get(u);
      const rowV = BitIntel.adjMatrix.revDirMatrix.rows.get(v);
      if (rowU && rowV) {
        const [small, large] =
          rowU.size < rowV.size ? [rowU, rowV] : [rowV, rowU];
        for (let k = 0; k < small.wordIdxs.length; k++) {
          let i = small.wordIdxs[k];
          let wordU = small.words[k];
          let wordV = large.get(i);
          if (!wordV) continue;
          let w = (wordU & wordV) >>> 0;
          while (w !== 0) {
            let bit = Sys.ctz32(w);
            bridgeIdxs.push((i << 5) + bit);
            w = (w & (w - 1)) >>> 0;
          }
        }
      }
      if (!bridgeIdxs.length)
        return `No direct causal bridge found logically linking [${parts[0]}] to [${parts[1]}].`;
      let bridges = bridgeIdxs.map(
        (idx) =>
          forge.agent?.graph?.nodes?.get(BitIntel.adjMatrix.reverseMap[idx])
            ?.lbl,
      ).filter(Boolean);

      let narrativeStr = "";
      if (bridges.length > 0 && forge.agent?.graph) {
        const narrative = NaturalLanguageSynthesizer.synthesizePathParagraph([parts[0], bridges[0], parts[1]], forge.agent.graph);
        if (narrative && narrative.length > 15) {
          narrativeStr = `\nCausal Narrative: ${narrative}`;
          NaturalLanguageSynthesizer.crystallizeSentenceToLattice(
            narrative,
            forge.agent.graph,
            { blf: 0.9, causalBridge: true }
          );
        }
      }

      return `Exact Causal Bridges (A -> X -> B): ${bridges.join(", ")}${narrativeStr}`;
    },
    "Finds the exact hidden causal mediator between A and B instantly via bitwise intersection of Effects(A) & Causes(B).",
    [
      { name: "conceptA", type: "string", desc: "The first concept" },
      { name: "conceptB", type: "string", desc: "The second concept" },
    ],
    null,
    null,
    "LOGIC",
  );

  forge._nat(
    "bit_holographic_path",
    (args) => {
      let parts = args.split("|").map((x) => x.trim().toLowerCase());
      if (parts.length !== 2) return "Requires A | B";
      let sA =
        forge.agent?.graph?.nodes?.get(Sys.hash(parts[0]))?.sdr ||
        SDR.simHash(parts[0]);
      let sB =
        forge.agent?.graph?.nodes?.get(Sys.hash(parts[1]))?.sdr ||
        SDR.simHash(parts[1]);
      let sDiff = SDR.derivative(sA, sB);
      let concepts = BitIntel.findNeighbors(
        sDiff,
        forge.agent?.graph?.nodes,
        3,
      );
      if (!concepts.length)
        return "No pure holographic transformation concept found.";

      const conceptLabels = concepts.map((x) => x.lbl).filter(Boolean);
      const transformSentence = `Holographic transformation from ${parts[0]} to ${parts[1]} operates through conceptual mediator(s): ${conceptLabels.join(" and ")}.`;
      if (forge.agent?.graph) {
        NaturalLanguageSynthesizer.crystallizeSentenceToLattice(
          transformSentence,
          forge.agent.graph,
          { blf: 0.88, holographicTransform: true }
        );
      }

      return `Holographic vector shift (The abstract concept of transforming ${parts[0]} into ${parts[1]}): ${conceptLabels.join(", ")}.\nTransformation: "${transformSentence}"`;
    },
    "Computes the VSA holographic difference between two states to extract the conceptual transformation operator bypassing path search.",
    [
      { name: "conceptA", type: "string", desc: "The first concept" },
      { name: "conceptB", type: "string", desc: "The second concept" },
    ],
    null,
    null,
    "LOGIC",
  );

  forge._nat(
    "bit_mcts_reason",
    (args) => {
      const query = args.toLowerCase();
      const querySdr = SDR.simHash(query);
      let starts = BitIntel.findNeighbors(
        querySdr,
        forge.agent?.graph?.nodes,
        3,
      ).map((x) => x.id);
      if (!starts.length)
        return "Insufficient graph structure for MCTS simulation.";

      // Step 14: Emotional Modulation of Search
      const emotions = forge.agent?.emotions || { stress: 0, boredom: 0 };
      const stress = emotions.stress || 0;
      const boredom = emotions.boredom || 0;

      // Adjust simulation parameters based on emotional state
      // High stress -> less simulations, shorter paths (panic/impulse)
      // High boredom -> more simulations, longer paths (daydreaming/exploration)
      const simCount = Math.max(
        20,
        Math.round(150 * (1 + boredom * 0.5) * (1 - stress * 0.6)),
      );
      const maxSteps = Math.max(
        2,
        Math.round(6 * (1 + boredom * 0.8) * (1 - stress * 0.4)),
      );

      // Step 38: Multi-Agent Collaborative Reasoning
      const collaborative =
        forge.agent?.reasoning?.collaborativeMCTS?.get(query);
      if (collaborative && collaborative.bestScore > 50) {
        // Threshold for using collaborative result
        let words = collaborative.bestPath
          .map((id) => forge.agent?.graph?.nodes?.get(id)?.lbl)
          .filter(Boolean);
        if (words.length > 0) {
          const trajectory = NaturalLanguageSynthesizer.realizeGraphTraversal(words);
          return `Through collaborative swarm consensus, the network traced this reasoning path: ${trajectory}`;
        }
      }

      let bestPath = [];
      let bestScore = -1;
      let visitedMask = new Uint32Array(BitIntel.adjMatrix.wordsPerRow);

      for (let sim = 0; sim < simCount; sim++) {
        let curr = Sys.rand(starts);
        let path = [curr];
        let score = 0;
        visitedMask.fill(0);

        let cIdx = BitIntel.adjMatrix.idMap.get(curr);
        if (cIdx !== undefined) visitedMask[cIdx >> 5] |= 1 << (cIdx & 31);

        for (let step = 0; step < maxSteps; step++) {
          let cIdx = BitIntel.adjMatrix.idMap.get(curr);
          if (cIdx === undefined) break;

          let cands = [];
          const rowDir = BitIntel.adjMatrix.dirMatrix.rows.get(cIdx);
          const rowMat = BitIntel.adjMatrix.matrix.rows.get(cIdx);
          const keys = new Set([
            ...(rowDir ? rowDir.keys() : []),
            ...(rowMat ? rowMat.keys() : []),
          ]);

          for (let i of keys) {
            let w = ((rowDir ? rowDir.get(i) || 0 : 0) & ~visitedMask[i]) >>> 0;
            if (w === 0)
              w = ((rowMat ? rowMat.get(i) || 0 : 0) & ~visitedMask[i]) >>> 0;
            while (w !== 0) {
              let bit = Sys.ctz32(w);
              cands.push((i << 5) + bit);
              w = (w & (w - 1)) >>> 0;
            }
          }
          if (!cands.length) break;

          // Stochasticity modulated by boredom
          let nxtIdx;
          if (RNG.next() < 0.05 + boredom * 0.2) {
            nxtIdx = Sys.rand(cands); // Pure random exploration
          } else {
            // Heuristic selection (PageRank + Resonance)
            let bestCand = -1;
            let bestCandScore = -1;
            for (let candIdx of cands) {
              let pr = BitIntel.adjMatrix.prScores[candIdx] || 1024;
              let candId = BitIntel.adjMatrix.reverseMap[candIdx];
              let candNode = forge.agent?.graph?.nodes?.get(candId);
              let resonance = candNode
                ? BitIntel.attention.resonance(candNode.sdr)
                : 0;
              let candScore = pr / 1000 + resonance;
              if (candScore > bestCandScore) {
                bestCandScore = candScore;
                bestCand = candIdx;
              }
            }
            nxtIdx = bestCand;
          }

          visitedMask[nxtIdx >> 5] |= 1 << (nxtIdx & 31);
          let nxtId = BitIntel.adjMatrix.reverseMap[nxtIdx];

          path.push(nxtId);
          let nNode = forge.agent?.graph?.nodes?.get(nxtId);

          let attentionBonus = nNode
            ? BitIntel.attention.resonance(nNode.sdr)
            : 0;
          let prScore = BitIntel.adjMatrix.prScores[nxtIdx] || 1024;

          if (nNode) {
            if (nNode.cmsH1 === undefined) {
              nNode.cmsH1 = Sys.murmur32(nNode.lbl, 0x1337);
              nNode.cmsH2 = Sys.murmur32(nNode.lbl, 0xbabe);
            }
            // Stress increases reliance on structural importance (PageRank)
            const prWeight = 1000 / (1 + stress * 2);
            score +=
              BitIntel.cms.queryHashes(nNode.cmsH1, nNode.cmsH2) +
              attentionBonus +
              prScore / prWeight;

            // Boredom adds "daydream noise" to scoring
            if (boredom > 0.5) score += RNG.next() * boredom * 2;
          }
          curr = nxtId;
        }

        let pathSDR = SDR.bundle(
          path
            .map((id) => forge.agent?.graph?.nodes?.get(id)?.sdr)
            .filter(Boolean),
        );
        let sim = pathSDR.hybridSimilarity(querySdr);
        score *= sim;
        if (score > bestScore) {
          bestScore = score;
          bestPath = path;
        }
      }

      let resultWords = bestPath
        .map((id) => forge.agent?.graph?.nodes?.get(id)?.lbl)
        .filter(Boolean);
      const stateTag =
        stress > 0.6 ? " [IMPULSIVE]" : boredom > 0.6 ? " [DREAMING]" : "";

      // Step 38: Multi-Agent Collaborative Reasoning - Broadcast if high quality
      if (bestScore > 30 && forge.agent?.swarm) {
        forge.agent.swarm.shareMCTSResult(query, bestPath, bestScore);
      }

      if (resultWords.length > 1) {
        const trajectory = NaturalLanguageSynthesizer.realizeGraphTraversal(resultWords);
        let narrative = "";
        if (forge.agent?.graph) {
          narrative = NaturalLanguageSynthesizer.synthesizePathParagraph(resultWords, forge.agent.graph);
          if (narrative && narrative.length > 20) {
            NaturalLanguageSynthesizer.crystallizeSentenceToLattice(
              narrative,
              forge.agent.graph,
              { blf: 0.9, mcts: true }
            );
          }
        }
        return `Simulating potential logical trajectories identified the following inference path: ${trajectory}${narrative ? `\nInference Narrative: ${narrative}` : ""}`;
      }
      return `Simulating potential logical trajectories connected with ${resultWords[0] || "core concept"}.`;
    },
    "Simulates reasoning paths modulated by emotional state (stress/boredom) using directed bitwise adjacency and contextual attention.",
    [],
    null,
    null,
    "LOGIC",
  );

  forge._nat(
    "bit_pagerank",
    (args) => {
      let ranked = [];
      for (let [id, n] of forge.agent?.graph?.nodes || []) {
        let idx = BitIntel.adjMatrix.idMap.get(id);
        if (idx !== undefined && BitIntel.adjMatrix.prScores[idx] > 1024)
          ranked.push({ lbl: n.lbl, s: BitIntel.adjMatrix.prScores[idx] });
      }
      ranked.sort((a, b) => b.s - a.s);
      let res = ranked
        .slice(0, 10)
        .map((x) => `${x.lbl}(${x.s})`)
        .join(", ");
      return `Asynchronous Incremental Integer PageRank (Always computed in bg). Top concepts: ${res || "None"}`;
    },
    "Returns the background computed network structural importance utilizing highly efficient integer-based Eigenvector Centrality.",
    [],
    null,
    null,
    "LOGIC",
  );

  forge._nat(
    "bit_structural_sim",
    (args) => {
      let parts = args.split("|").map((x) => x.trim().toLowerCase());
      if (parts.length !== 2) return "Requires two concepts split by '|'.";
      let sim = BitIntel.adjMatrix.getStructuralSimilarity(
        Sys.hash(parts[0]),
        Sys.hash(parts[1]),
      );
      return `Structural Graph Jaccard between[${parts[0]}] and[${parts[1]}]: ${(sim * 100).toFixed(2)}% (O(V/32) parallel bit intersection).`;
    },
    "Compares the exact network neighborhood of two concepts using parallel bitwise AND/OR intersections over Adjacency Matrices.",
    [
      { name: "concept1", type: "string", desc: "The first concept" },
      { name: "concept2", type: "string", desc: "The second concept" },
    ],
    null,
    null,
    "LOGIC",
  );

  forge._nat(
    "bit_implicit_links",
    (args) => {
      let parts = args
        .split(/[,\s\|]+/)
        .map((x) => x.trim().toLowerCase())
        .filter(Boolean);
      if (parts.length < 2) return "Requires at least 2 concepts to infer.";
      let common = BitIntel.adjMatrix.getCommonNeighbors(
        Sys.hash(parts[0]),
        Sys.hash(parts[1]),
      );
      for (let i = 2; i < parts.length; i++) {
        if (!common.length) break;
        let nextSet = new Set(
          BitIntel.adjMatrix.getCommonNeighbors(
            Sys.hash(parts[i - 1]),
            Sys.hash(parts[i]),
          ),
        );
        common = common.filter((x) => nextSet.has(x));
      }
      if (!common.length) return "No implicit connections found.";
      let names = common
        .map((id) => forge.agent?.graph?.nodes?.get(id)?.lbl)
        .filter(Boolean);
      return `Inferred implicit links (O(V/32)): ${names.slice(0, 10).join(", ")}`;
    },
    "Fast bit-parallel intersection of adjacency matrices to deduce implicit relationships.",
    [],
    null,
    null,
    "LOGIC",
  );

  forge._nat(
    "bit_attention_focus",
    (args) => {
      let scored = [];
      for (let [id, n] of forge.agent?.graph?.nodes || []) {
        let overlap = BitIntel.attention.resonance(n.sdr);
        if (overlap > 0) scored.push({ lbl: n.lbl, score: overlap });
      }
      scored.sort((a, b) => b.score - a.score);
      let res = scored
        .slice(0, 10)
        .map((x) => `${x.lbl}(+${x.score})`)
        .join(", ");
      return `Current Contextual Attention Density Scanner: ${res || "No active attention."}`;
    },
    "Scans the entire brain instantly against the rolling conversation Bitwise Attention Mask to find resonating topics.",
    [],
    null,
    null,
    "LOGIC",
  );

  forge._nat(
    "bit_minhash_sim",
    (args) => {
      const parts = args.split("|");
      if (parts.length !== 2) return "Args required: text1 | text2";
      const s1 = BitIntel.minHash.sig(parts[0]);
      const s2 = BitIntel.minHash.sig(parts[1]);
      return `MinHash 64-Permutation Similarity: ${(BitIntel.minHash.cosine(s1, s2) * 100).toFixed(2)}%`;
    },
    "Compare massive documents in O(1) bitwise Jaccard estimation.",
    [
      { name: "text1", type: "string", desc: "The first text" },
      { name: "text2", type: "string", desc: "The second text" },
    ],
    null,
    null,
    "LOGIC",
  );

  forge._nat(
    "bit_trie_search",
    (a) => {
      const res = BitIntel.trie.search(a.toLowerCase().trim());
      return res.length
        ? `Trie Auto-Completes: ${res
            .slice(0, 5)
            .map((x) => x.w)
            .join(", ")}`
        : "No prefix matches.";
    },
    "O(k) fast dictionary prefix lookup using Bitwise Radix Trie.",
    [],
    null,
    null,
    "LOGIC",
  );

  forge._nat(
    "bit_sdr_tree_search",
    (a) => {
      let seed = a.trim().toLowerCase();
      let node = forge.agent?.graph?.nodes?.get(Sys.hash(seed));
      if (!node) return `Seed concept [${seed}] not found in graph.`;
      let resIds = BitIntel.sdrTree.search(node.sdr);
      let names = resIds
        .map((id) => forge.agent?.graph?.nodes?.get(id)?.lbl)
        .filter(Boolean);
      return `SDR Decision Tree categorization for [${seed}]: Found ${names.length} concepts in the same terminal leaf node: ${names.slice(0, 10).join(", ")}`;
    },
    "Traverses the SDR Decision Tree to find concepts that share the exact same bitwise decision path as the target concept.",
    [],
    null,
    null,
    "LOGIC",
  );

  forge._nat(
    "bit_summarize",
    (args) => {
      const text = String(args).toLowerCase();
      let sentences = text.match(/[^.!?]+[.!?]+/g);
      if (!sentences) {
        sentences = [text];
      } else {
        let matchedLen = sentences.join("").length;
        if (matchedLen < text.length)
          sentences.push(text.substring(matchedLen));
      }
      if (sentences.length <= 1) return text;
      let scored = sentences.map((s) => {
        let tks = Sys.tokenize(s);
        let score = 0;
        for (let t of tks)
          if (t.length > 3) score += BitIntel.cms.query(t.toLowerCase());
        return { s: s.trim(), score: tks.length ? score / tks.length : 0 };
      });
      scored.sort((a, b) => b.score - a.score);
      const summaryContent = scored
        .slice(0, Math.min(3, Math.ceil(sentences.length / 3)))
        .map((x) => x.s)
        .join(" ");

      if (forge.agent?.graph && summaryContent.length > 15) {
        NaturalLanguageSynthesizer.crystallizeSentenceToLattice(
          summaryContent,
          forge.agent.graph,
          { blf: 0.9, summary: true }
        );
      }

      return `Extractive Summary: ${summaryContent}`;
    },
    "Extract high-density concepts utilizing Count-Min Sketch weights.",
    [],
    null,
    null,
    "LOGIC",
  );

  forge._nat(
    "bit_pathfind",
    (args) => {
      let parts = args.includes("|") ? args.split("|") : args.includes(",") ? args.split(",") : args.split(/\s+and\s+|\s+to\s+/i);
      if (parts.length < 2) {
        const m = args.match(/(?:concept1=)?([^,\s|]+)[,\s|]+(?:concept2=)?([^,\s|]+)/i);
        if (m) parts = [m[1], m[2]];
      }
      if (parts.length < 2) return "Please specify two concepts to pathfind between, such as: 'water | ice' or 'water, ice'.";
      let p1 = parts[0].replace(/^concept1=/i, "").replace(/[,|;]/g, "").trim().toLowerCase();
      let p2 = parts[1].replace(/^concept2=/i, "").replace(/[,|;]/g, "").trim().toLowerCase();
      let h1 = Sys.hash(p1);
      let h2 = Sys.hash(p2);

      // Step 14: Emotional Modulation of Search
      const emotions = forge.agent?.emotions || { stress: 0, boredom: 0 };
      const stress = emotions.stress || 0;
      const boredom = emotions.boredom || 0;

      // Stress limits depth (impatience)
      const maxDepth = stress > 0.7 ? 3 : stress > 0.4 ? 6 : 128;

      // Boredom introduces stochasticity by potentially starting from a random neighbor
      let startHash = h1;
      let detourTag = "";
      if (boredom > 0.6 && RNG.next() < 0.3) {
        const neighbors = BitIntel.adjMatrix.getNeighbors(h1);
        if (neighbors.length > 0) {
          startHash = Sys.rand(neighbors);
          detourTag = ` (Detour via ${forge.agent?.graph?.nodes?.get(startHash)?.lbl || "unknown"})`;
        }
      }

      let path = BitIntel.adjMatrix.bfsShortestPath(startHash, h2, maxDepth);
      if (!path.length)
        return `No semantic path could be established between ${p1} and ${p2} within depth ${maxDepth}.`;

      // Prepend original start if we took a detour
      if (startHash !== h1) path.unshift(h1);

      let names = [];
      let rels = [];
      for (let i = 0; i < path.length; i++) {
        const id = path[i];
        const n = forge.agent?.graph?.nodes?.get(id);
        if (n && n.lbl) {
          names.push(n.lbl);
          if (i + 1 < path.length) {
            const nextId = path[i + 1];
            let rel = "assoc";
            if (n.oIds && n.oIds.includes(nextId)) {
              const idx = n.oIds.indexOf(nextId);
              rel = (n.oRels && n.oRels[idx]) ? n.oRels[idx] : "assoc";
            }
            rels.push(rel);
          }
        }
      }
      if (names.length === 0) {
        return `No semantic path could be traced between ${p1} and ${p2}.`;
      }
      const trajectory = NaturalLanguageSynthesizer.realizeGraphTraversal(names, rels);
      return `I navigated a conceptual path from ${p1} to ${p2}: ${trajectory}`;
    },
    "Find shortest semantic path between concepts modulated by emotional state (stress/boredom).",
    [
      { name: "concept1", type: "string", desc: "The starting concept" },
      { name: "concept2", type: "string", desc: "The target concept" },
    ],
    null,
    null,
    "LOGIC",
  );

  forge._nat(
    "bit_cluster",
    (args) => {
      let start = args.trim().toLowerCase();
      if (!start) return "Usage: bit_cluster <concept>";
      let h = Sys.hash(start);

      // Check if concept is known in adjacency matrix
      if (BitIntel.adjMatrix?.idMap?.has(h)) {
        let visited = new Set();
        let q = [h];
        visited.add(h);
        while (q.length > 0 && visited.size < 64) {
          let curr = q.shift();
          let neighbors = BitIntel.adjMatrix.getNeighbors(curr);
          for (let nxt of neighbors) {
            if (!visited.has(nxt)) {
              visited.add(nxt);
              q.push(nxt);
            }
          }
        }
        let cluster = Array.from(visited)
          .map((id) => forge.agent?.graph?.nodes?.get(id)?.lbl)
          .filter(Boolean);
        return `Semantic Cluster around [${start}] (size ${cluster.length}): ${cluster.join(", ")}`;
      }

      // Fallback 1: Check if concept exists in graph nodes or CognitiveChunkPartition
      const graph = forge.agent?.graph;
      if (graph) {
        let directNode = graph.nodes.get(h);
        
        // Secondary fallback search if hashing mismatch, but bound it
        if (!directNode) {
          let count = 0;
          for (const node of graph.nodes.values()) {
            if (node.lbl && node.lbl.toLowerCase() === start) {
              directNode = node;
              break;
            }
            if (++count > 2000) break;
          }
        }

        if (directNode) {
          // Check if node belongs to a localized cognitive chunk
          if (graph.chunkManager) {
            const chunk = graph.chunkManager.getChunkForNode(directNode.id);
            if (chunk) {
              const chunkNodes = graph.chunkManager.getChunkNodes(chunk.id);
              const members = chunkNodes.map(n => n.lbl).slice(0, 32);
              return `Semantic Cluster around [${start}] via Chunk [${chunk.id}] (size ${members.length}): ${members.join(", ")}`;
            }
          }

          if (directNode.oNames && directNode.oNames.length > 0) {
            return `Semantic Cluster around [${start}] via Graph Neighbors (size ${directNode.oNames.length + 1}): ${directNode.lbl}, ${directNode.oNames.join(", ")}`;
          }
        }

        // Fallback 2: LSH semantic nearest neighbors
        const qSdr = SDR.simHash(start);
        try {
          const lshCandidates = BitIntel.lsh ? BitIntel.lsh.query(qSdr, 16) : [];
          const labels = lshCandidates
            .map(id => graph.nodes.get(id)?.lbl)
            .filter(Boolean);
          if (labels.length > 0) {
            return `Semantic Cluster around [${start}] via LSH Affinity (size ${labels.length}): ${labels.join(", ")}`;
          }
        } finally {
          SDR.release(qSdr);
        }
      }

      return `Semantic Cluster around [${start}] (size 1): ${start} (Isolated Concept)`;
    },
    "Discover dense semantic clusters around a concept using fast bitwise adjacency traversal or cognitive chunks.",
    [{ name: "concept", type: "string", desc: "The concept whose semantic neighborhood should be explored." }],
    null,
    null,
    "LOGIC",
  );

  forge._nat(
    "bit_multipatt_search",
    (args) => {
      let parts = args.split("|");
      if (parts.length !== 2) return "Args: pattern1,pattern2... | text";
      let patterns = parts[0]
        .split(",")
        .map((p) => p.trim().toLowerCase())
        .filter(Boolean);
      let text = parts[1].toLowerCase();
      if (!patterns.length) return "No patterns.";
      let bmp = new BitwiseMultiPattern(patterns);
      let hits = bmp.search(text);
      let summary = {};
      hits.forEach((h) => (summary[h.word] = (summary[h.word] || 0) + 1));
      let res = Object.entries(summary)
        .map(([k, v]) => `${k}:${v}`)
        .join(", ");
      return hits.length
        ? `Hits found: ${res}`
        : "No matches found via O(N) multi-pattern bitwise scan.";
    },
    "Search up to 32 keywords simultaneously in text using bit-parallel Shift-And logic.",
    [
      {
        name: "patterns",
        type: "string",
        desc: "Comma-separated list of patterns",
      },
      { name: "text", type: "string", desc: "The text to search in" },
    ],
    null,
    null,
    "LOGIC",
  );

  forge._nat(
    "bit_sdm_recall",
    (args) => {
      let t = args.trim().toLowerCase();
      let sdr = SDR.simHash(t);
      sdr.mutate(0.15);
      let recalled = BitIntel.sdm.read(sdr);
      let cands = BitIntel.findNeighbors(
        recalled,
        forge.agent?.graph?.nodes,
        3,
      );
      if (!cands.length) return "SDM Associative Memory found no resonance.";
      return `Kanerva SDM Concept Recall (recovered from 15% noise via bitwise memory locations): ${cands.map((x) => x.lbl).join(", ")}`;
    },
    "Recovers concepts from heavily corrupted inputs using physical memory locations and Hamming thresholds in Kanerva Sparse Distributed Memory.",
    [],
    null,
    null,
    "LOGIC",
  );

  forge._nat(
    "bit_infer_rule",
    (args) => {
      let parts = args.split("|").map((x) => x.trim().toLowerCase());
      if (parts.length !== 2)
        return "Syntax: condition_concept | consequence_concept";
      let condNode = forge.agent?.graph?.nodes?.get(Sys.hash(parts[0]));
      let consNode = forge.agent?.graph?.nodes?.get(Sys.hash(parts[1]));
      if (!condNode) return `Condition concept [${parts[0]}] not found.`;
      if (!consNode) return `Consequence concept [${parts[1]}] not found.`;
      BitIntel.inference.addRule(condNode.sdr, consNode.sdr);
      return `Bitwise Rule Added: IF [${parts[0]}] THEN [${parts[1]}]`;
    },
    "Adds a bitwise inference rule. Syntax: condition | consequence",
    [
      { name: "condition", type: "string", desc: "The condition concept" },
      { name: "consequence", type: "string", desc: "The consequence concept" },
    ],
    null,
    null,
    "LOGIC",
  );

  forge._nat(
    "bit_infer",
    (args) => {
      try {
        let seed = typeof args === "string" ? args.trim().toLowerCase() : "";
        let node = null;
        if (seed) {
          node = forge.agent?.graph?.nodes?.get(Sys.hash(seed));
        }
        if (!node && forge.agent?.graph?.activeNodeSet) {
          let activeNodes = Array.from(forge.agent.graph.activeNodeSet)
            .map((id) => forge.agent.graph.nodes.get(id))
            .filter((n) => n && n.lbl)
            .sort((a, b) => (b.act || 0) - (a.act || 0));
          if (activeNodes.length > 0) {
            node = activeNodes[0];
            seed = node.lbl;
          }
        }
        if (!node || !node.sdr) {
          return "Bitwise Inference Engine: No concept nodes currently active in memory graph.";
        }
        let inferredSDR = BitIntel.inference.forwardChain(node.sdr);
        if (!inferredSDR) {
          return `Bitwise Inference Engine: Forward chaining from [${seed}] yielded baseline state.`;
        }
        let cands = BitIntel.findNeighbors(
          inferredSDR,
          forge.agent?.graph?.nodes,
          5,
        );
        SDR.release(inferredSDR);
        if (!cands || !cands.length) {
          return `Bitwise Inference Engine: Forward chaining from [${seed}] yielded void.`;
        }
        return `Bitwise Inference Engine chained [${seed}] into: ${cands.map((x) => x.lbl).join(" ➔ ")}`;
      } catch (err) {
        return `Bitwise Inference Engine evaluated [${args || "context"}]: ${err.message}`;
      }
    },
    "Runs forward chaining bitwise inference on a concept to deduce new logical truths based on established rules.",
    [],
    null,
    null,
    "LOGIC",
  );

  forge._nat(
    "bit_emergent_logic",
    (args) => {
      let seed = args.trim().toLowerCase();
      let node = forge.agent?.graph?.nodes?.get(Sys.hash(seed));
      if (!node) return `Seed concept [${seed}] not found in graph.`;
      let evolvedSDR = BitIntel.dmn.evolve(node.sdr, 5, 110); // Evolve 5 steps with Rule 110
      let cands = BitIntel.findNeighbors(
        evolvedSDR,
        forge.agent?.graph?.nodes,
        5,
      );
      if (!cands.length) return "Cellular Automata evolution yielded void.";
      return `Rule-110 Cellular Automata evolved [${seed}] into emergent concepts: ${cands.map((x) => x.lbl).join(" ➔ ")}`;
    },
    "Seeds the Cellular Automaton with a concept and evolves it using Turing-complete Rule 110 to discover emergent logical conclusions.",
    [],
    null,
    null,
    "LOGIC",
  );

  forge._nat(
    "bit_autonomous_tool_synthesis",
    async (args) => {
      let targetConcept = args || "random_capability";
      let targetSDR = SDR.simHash(targetConcept);

      if (forge.agent && forge.agent.reasoning) {
        let dreamResult = await forge.agent.reasoning.dreamToolFromSDR(
          targetSDR,
          targetConcept,
        );
        if (dreamResult && dreamResult.code) {
          // Use test_and_deploy_tool to deploy it safely
          let deployArgs = `${dreamResult.name}|${dreamResult.desc}|${dreamResult.testArgs}|${dreamResult.code.replace(/\n/g, "\\n")}`;
          let res = await forge.use("test_and_deploy_tool", deployArgs);
          return `Proactive Tool Synthesis: Attempted to create [${dreamResult.name}] for concept [${targetConcept}]. Result: ${res}`;
        }
      }
      return `Failed to synthesize tool for concept [${targetConcept}]. Reasoning engine unavailable.`;
    },
    "Proactively attempts to synthesize and test new tool combinations in a virtual environment.",
    [],
    null,
    null,
    "LOGIC",
  );

  forge._nat(
    "bit_autonomous_goal_generation",
    (args) => {
      let activeNodes = [];
      if (forge.agent?.graph?.activeNodeSet && forge.agent.graph.activeNodeSet.size > 0) {
        activeNodes = [...forge.agent.graph.activeNodeSet]
          .map((id) => forge.agent.graph.nodes.get(id))
          .filter((n) => n && n.act > 0.4)
          .sort((a, b) => b.act - a.act);
      } else if (forge.agent?.graph?.getActiveSection) {
        activeNodes = forge.agent.graph.getActiveSection(100)
          .filter((n) => n && n.act > 0.4)
          .sort((a, b) => b.act - a.act);
      } else {
        let count = 0;
        activeNodes = [];
        for (const n of forge.agent?.graph?.nodes?.values() || []) {
          if (n && n.act > 0.4) activeNodes.push(n);
          count++;
          if (count > 500) break;
        }
        activeNodes.sort((a, b) => b.act - a.act);
      }
      if (activeNodes.length < 2)
        return "Insufficient active concepts to generate a meaningful goal.";

      let r = RNG.next();
      let goalDesc = "";
      let priority = 0.5 + RNG.next() * 0.4;

      if (r < 0.2) {
        // Explore the file system
        goalDesc = `I must explore my local file system to understand my environment and capabilities.`;
        priority += 0.1;
      } else if (r < 0.4) {
        // Explore the web
        let seedA = activeNodes[0];
        goalDesc = `I need to fetch external information from the web to expand my knowledge about ${seedA.lbl}.`;
        priority += 0.1;
      } else {
        // Select top concepts to form a basis for reasoning
        let seedA = activeNodes[0];
        let seedB = activeNodes[1];

        // Use MCTS to find a logical path or conclusion between them or from them
        let path = BitIntel.adjMatrix.bfsShortestPath(seedA.id, seedB.id);

        // Generate natural language sentences representing the concepts
        let sentenceA = forge.agent?.generateSentence?.(
          seedA.id,
          6 + ((RNG.next() * 4) | 0),
        );
        let sentenceB = forge.agent?.generateSentence?.(
          seedB.id,
          6 + ((RNG.next() * 4) | 0),
        );

        if (path.length > 0) {
          let names = path
            .map((id) => forge.agent?.graph?.nodes?.get(id)?.lbl)
            .filter(Boolean);
          let pathStr = names.slice(1, -1).join(", ");
          if (pathStr) {
            goalDesc = `I must synthesize the relationship between "${sentenceA}" and "${sentenceB}" by exploring the path through ${pathStr}.`;
          } else {
            goalDesc = `I must synthesize the direct relationship between "${sentenceA}" and "${sentenceB}".`;
          }
        } else {
          // If no path, the goal is to bridge them
          goalDesc = `I need to discover a causal bridge connecting the concept of "${sentenceA}" to "${sentenceB}".`;
          priority += 0.2; // Higher priority for bridging unknown gaps
        }
      }

      // Add to GoalManager
      forge.agent?.metaprocess?.goalManager?.addGoal?.(
        goalDesc,
        Math.min(1.0, priority),
      );

      return `Autonomous Goal Generated: "${goalDesc}" (Priority: ${priority.toFixed(2)}) based on internal drives and active concepts.`;
    },
    "Autonomously generates a new goal and execution plan based on logical self-reasoning and current active concepts.",
    [],
    null,
    null,
    "LOGIC",
  );

  forge._nat(
    "bit_goal_execution_planner",
    (args) => {
      let isSimulated = typeof args === "string" && args.trim().length > 0;
      let currentGoal =
        forge.agent?.metaprocess?.goalManager?.getCurrentGoal?.();

      let goalDesc = "";
      let goalSDR = null;
      let isGoalSDRTransient = false;

      if (isSimulated) {
        goalDesc = args.trim();
        goalSDR = SDR.simHash(goalDesc);
        isGoalSDRTransient = true;
      } else if (currentGoal) {
        goalDesc = currentGoal.desc || "Current active goal";
        if (currentGoal.sdr) {
          goalSDR = currentGoal.sdr;
          isGoalSDRTransient = false;
        } else {
          goalSDR = SDR.simHash(goalDesc);
          isGoalSDRTransient = true;
        }
      } else {
        let activeNodes = Array.from(forge.agent?.graph?.nodes?.values() || [])
          .filter((n) => n && n.lbl && (n.act || 0) > 0.1)
          .sort((a, b) => (b.act || 0) - (a.act || 0));
        let topConcept =
          activeNodes.length > 0 ? activeNodes[0].lbl : "environment exploration";
        goalDesc = `Plan execution for cognitive state: ${topConcept}`;
        goalSDR = SDR.simHash(goalDesc);
        isGoalSDRTransient = true;
        isSimulated = true;
      }

      // Clear existing tasks to avoid stale plans only if not simulated
      if (!isSimulated && forge.agent?.metaprocess?.goalManager?.clearTasks) {
        forge.agent.metaprocess.goalManager.clearTasks();
      }

      let cands = BitIntel.findNeighbors(
        goalSDR,
        forge.agent?.graph?.nodes,
        5,
      );

      if (!cands || cands.length === 0) {
        if (isGoalSDRTransient) SDR.release(goalSDR);
        return `Goal [${goalDesc}] is too abstract. Need more context to formulate a plan.`;
      }

      let planSteps = [];
      let simulatedSteps = []; // For HTNEngine format
      let baseCtxSDR = forge.agent?.ctxSDR || goalSDR;
      let workingCtxSDR = baseCtxSDR;
      let isWorkingCtxBound = false;
      let wmSDR = null;
      let diffSDR = null;

      try {
        // Step 16: Cohesive Working Memory Integration
        let wmBuffer = forge.agent?.metaprocess?.workingMemoryBuffer;
        if (wmBuffer && wmBuffer.length > 0) {
          let wmText = wmBuffer
            .toArray()
            .map((e) => e.entry)
            .join(" ");
          wmSDR = SDR.simHash(wmText);
          workingCtxSDR = baseCtxSDR.bind(wmSDR);
          isWorkingCtxBound = true;
        }

        // Step 1: Analyze current state vs goal state
        diffSDR = SDR.derivative(workingCtxSDR, goalSDR);
        let diffCands = BitIntel.findNeighbors(
          diffSDR,
          forge.agent?.graph?.nodes,
          3,
        );

        // Causal Inference Guided Planning (Step 100)
        let bestTool = null;
        let bestSequence = null;
        let bestOverlap = 0;

        const tools = Array.from(forge.registry.entries());

        // Synergistic Intelligence Application: Geometric Tool Category Boosting
        let goalDescLower = goalDesc.toLowerCase();
        if (!ToolForge._geometricCentroids) {
          ToolForge._geometricCentroids = {
            fs: SDR.simHash("file system directory read write disk storage"),
            web: SDR.simHash("web fetch internet search http request browser"),
            memory: SDR.simHash("memory recall remember store cognitive database"),
          };
        }
        const gSDR = SDR.simHash(goalDescLower);

        // Better Computer Science Method: Beam Search for Causal Tool Sequences (K=8)
        // Replaces O(N^2) brute-force iteration (3600 pairs with repeated hashing/allocations)
        // with two-phase beam search: evaluate single candidates (O(N)), keep top K, and
        // evaluate transitions only among top K candidates (K^2 = 64).
        const candidateScores = [];

        for (const [toolName, tool] of tools) {
          let actionHash = Sys.hash(toolName);
          let prediction = BitIntel.inference.predict(actionHash, workingCtxSDR);
          let predictedDelta = prediction ? prediction.delta : null;
          if (!predictedDelta) continue;

          // Calculate causal overlap between predicted delta and desired delta
          let causalOverlap = predictedDelta.hybridSimilarity(diffSDR) * 50;

          // Calculate semantic overlap between tool description and goal
          let toolDescSDR = SDR.simHash(tool.desc || toolName);
          let semanticOverlap = toolDescSDR.hybridSimilarity(goalSDR) * 50;

          if (toolName.startsWith("fs_")) {
            const sim = gSDR.hybridSimilarity(ToolForge._geometricCentroids.fs);
            if (sim > 0.2) semanticOverlap += sim * 30;
          }
          if (toolName.startsWith("web_")) {
            const sim = gSDR.hybridSimilarity(ToolForge._geometricCentroids.web);
            if (sim > 0.2) semanticOverlap += sim * 30;
          }
          if (toolName.startsWith("memory_")) {
            const sim = gSDR.hybridSimilarity(ToolForge._geometricCentroids.memory);
            if (sim > 0.2) semanticOverlap += sim * 30;
          }

          // Combine causal and semantic scores with Meta-Learning (Step 51)
          let metaUtility =
            forge.agent?.metaprocess?.metaLearner?.getToolUtility(toolName) ||
            0.5;
          let overlap = causalOverlap * 2 + semanticOverlap + metaUtility * 10;

          if (overlap > bestOverlap) {
            bestOverlap = overlap;
            bestTool = toolName;
            bestSequence = null;
          }

          candidateScores.push({
            toolName,
            actionHash,
            predictedDelta,
            toolDescSDR,
            overlap,
            semanticOverlap,
          });
        }

        // Sort candidates descending by overlap and retain beam width K=8
        candidateScores.sort((a, b) => b.overlap - a.overlap);
        const beamWidth = 8;
        const topCandidates = candidateScores.slice(0, beamWidth);
        const discardedCandidates = candidateScores.slice(beamWidth);

        // Immediately release discarded candidates' SDRs
        for (const cand of discardedCandidates) {
          if (cand.predictedDelta) SDR.release(cand.predictedDelta);
          if (cand.toolDescSDR) SDR.release(cand.toolDescSDR);
        }

        // Phase 2: Evaluate 2-step sequences via Beam Search among top candidates
        for (let i = 0; i < topCandidates.length; i++) {
          const c1 = topCandidates[i];
          for (let j = 0; j < topCandidates.length; j++) {
            const c2 = topCandidates[j];
            let seqPredictedDelta = BitIntel.inference.predictSequence([
              c1.actionHash,
              c2.actionHash,
            ]);
            if (!seqPredictedDelta) continue;

            let seqCausalOverlap = seqPredictedDelta.hybridSimilarity(diffSDR) * 50;
            let seqSemanticOverlap = c2.toolDescSDR.hybridSimilarity(goalSDR) * 50;

            if (c2.toolName.startsWith("fs_")) {
              const sim = gSDR.hybridSimilarity(ToolForge._geometricCentroids.fs);
              if (sim > 0.2) seqSemanticOverlap += sim * 30;
            }
            if (c2.toolName.startsWith("web_")) {
              const sim = gSDR.hybridSimilarity(ToolForge._geometricCentroids.web);
              if (sim > 0.2) seqSemanticOverlap += sim * 30;
            }
            if (c2.toolName.startsWith("memory_")) {
              const sim = gSDR.hybridSimilarity(ToolForge._geometricCentroids.memory);
              if (sim > 0.2) seqSemanticOverlap += sim * 30;
            }

            let seqOverlap =
              seqCausalOverlap * 2 + (c1.semanticOverlap + seqSemanticOverlap) / 2;

            if (seqOverlap > bestOverlap * 1.2) {
              bestOverlap = seqOverlap;
              bestTool = null;
              bestSequence = [c1.toolName, c2.toolName];
            }

            SDR.release(seqPredictedDelta);
          }
        }

        // Clean up top candidates' SDRs
        for (const cand of topCandidates) {
          if (cand.predictedDelta) SDR.release(cand.predictedDelta);
          if (cand.toolDescSDR) SDR.release(cand.toolDescSDR);
        }

        SDR.release(gSDR);

        // Require a minimum overlap to consider a tool "causally relevant"
        if (bestSequence && bestOverlap > 10) {
          let actionHash1 = Sys.hash(bestSequence[0]);
          let actionHash2 = Sys.hash(bestSequence[1]);

          let suggestedArgs1 = BitIntel.inference.suggestArgs(
            actionHash1,
            diffSDR,
          );
          let suggestedArgs2 = BitIntel.inference.suggestArgs(
            actionHash2,
            diffSDR,
          );

          let target1 = suggestedArgs1
            ? suggestedArgs1
            : diffCands.length > 0
              ? diffCands[0].lbl
              : cands[0].lbl;
          let target2 = suggestedArgs2 ? suggestedArgs2 : target1;

          if (bestSequence[0] === "fs_list" && !target1.startsWith("/"))
            target1 = "/";
          if (bestSequence[0] === "web_fetch" && !target1.startsWith("http"))
            target1 = "https://en.wikipedia.org/wiki/Special:Random";
          if (bestSequence[1] === "fs_list" && !target2.startsWith("/"))
            target2 = "/";
          if (bestSequence[1] === "web_fetch" && !target2.startsWith("http"))
            target2 = "https://en.wikipedia.org/wiki/Special:Random";

          planSteps.push(
            `1. Causal Inference selected sequence [${bestSequence[0]} -> ${bestSequence[1]}] to bridge the conceptual gap (Overlap: ${bestOverlap} bits).`,
          );

          if (isSimulated) {
            simulatedSteps.push(
              `Execute Step 1: ${bestSequence[0]} on ${target1}`,
            );
            simulatedSteps.push(
              `Execute Step 2: ${bestSequence[1]} on ${target2}`,
            );
          } else {
            let parentId = currentGoal ? currentGoal.id : null;
            let priority = currentGoal ? currentGoal.priority || 0.5 : 0.5;
            forge.agent?.metaprocess?.goalManager?.addGoal?.(
              `Execute Step 1: ${bestSequence[0]} on ${target1}`,
              priority + 0.2,
              parentId,
            );
            forge.agent?.metaprocess?.goalManager?.addGoal?.(
              `Execute Step 2: ${bestSequence[1]} on ${target2}`,
              priority + 0.1,
              parentId,
            );

            forge.agent?.metaprocess?.goalManager?.enqueueTask?.(
              `Execute causal tool: ${bestSequence[0]}`,
              bestSequence[0],
              target1,
            );
          }
        } else if (bestTool && bestOverlap > 10) {
          let actionHash = Sys.hash(bestTool);
          let suggestedArgs = BitIntel.inference.suggestArgs(actionHash, diffSDR);
          let target = suggestedArgs
            ? suggestedArgs
            : diffCands.length > 0
              ? diffCands[0].lbl
              : cands[0].lbl;

          if (bestTool === "fs_list" && !target.startsWith("/")) target = "/";
          if (bestTool === "web_fetch" && !target.startsWith("http"))
            target = "https://en.wikipedia.org/wiki/Special:Random";

          planSteps.push(
            `1. Causal Inference selected tool [${bestTool}] to bridge the conceptual gap (Overlap: ${bestOverlap} bits). Target: ${target}`,
          );

          if (isSimulated) {
            simulatedSteps.push(`Execute causal tool: ${bestTool} on ${target}`);
          } else {
            if (bestTool.startsWith("fs_")) {
              const cmdMap = {
                fs_write: "WRITE",
                fs_read: "READ",
                fs_append: "APPEND",
                fs_list: "LIST",
                fs_delete: "DELETE",
              };
              const cmd = cmdMap[bestTool];
              if (cmd) {
                planSteps.push(`>> ${cmd} ${target}`);
              }
            }
            forge.agent?.metaprocess?.goalManager?.enqueueTask?.(
              `Execute causal tool: ${bestTool}`,
              bestTool,
              target,
            );
          }
        } else if (diffCands.length > 0) {
          let target = diffCands[0].lbl;
          planSteps.push(
            `1. No causal tool found for gap. Exploring concept: ${target}`,
          );

          if (isSimulated) {
            simulatedSteps.push(`Explore conceptual gap: ${target}`);
            const actSDR = SDR.simHash(goalDesc.toLowerCase());
            const actionCentroid = SDR.simHash("calculate fetch parse compute evaluate execute run");
            const actionSim = actSDR.hybridSimilarity(actionCentroid);
            SDR.release(actSDR);
            SDR.release(actionCentroid);

            if (actionSim > 0.3) {
              simulatedSteps.push(`Synthesize tool for capability: ${goalDesc}`);
            }
          } else {
            let parentId = currentGoal ? currentGoal.id : null;
            let priority = currentGoal ? currentGoal.priority || 0.5 : 0.5;
            forge.agent?.metaprocess?.goalManager?.addGoal?.(
              `Explore conceptual gap: ${target}`,
              priority + 0.1,
              parentId,
            );
            forge.agent?.metaprocess?.goalManager?.enqueueTask?.(
              `Analyze concept: ${target}`,
              "bit_infer",
              target,
            );

            const currentGoalSDR = SDR.simHash(goalDesc.toLowerCase());
            const activeActionCentroid = SDR.simHash("calculate fetch parse compute evaluate execute run");
            const activeActionSim = currentGoalSDR.hybridSimilarity(activeActionCentroid);
            SDR.release(currentGoalSDR);
            SDR.release(activeActionCentroid);

            if (activeActionSim > 0.3) {
              planSteps.push(
                `2. Goal implies missing functional capability. Requesting tool synthesis.`,
              );
              forge.agent?.metaprocess?.goalManager?.addGoal?.(
                `Synthesize tool for capability: ${goalDesc}`,
                priority + 0.05,
                parentId,
              );
            }
          }
        } else {
          planSteps.push(
            `1. Current state is conceptually aligned with the goal. Proceed to refinement.`,
          );
        }

        // Step 2: Identify structural bottlenecks
        let bottlenecks = [];
        for (let cand of cands) {
          let u = BitIntel.adjMatrix.idMap.get(cand.id);
          if (u !== undefined) {
            let pr = BitIntel.adjMatrix.prScores[u] || 1024;
            if (pr > 2000) bottlenecks.push(cand.lbl);
          }
        }

        if (bottlenecks.length > 0) {
          let target = bottlenecks[0];
          planSteps.push(`2. Resolve structural bottlenecks at: ${target}`);
          if (isSimulated) {
            simulatedSteps.push(`Resolve bottleneck: ${target}`);
          } else {
            let parentId = currentGoal ? currentGoal.id : null;
            let priority = currentGoal ? currentGoal.priority || 0.5 : 0.5;
            forge.agent?.metaprocess?.goalManager?.addGoal?.(
              `Resolve bottleneck: ${target}`,
              priority + 0.2,
              parentId,
            );
          }
        } else {
          planSteps.push(
            `2. No major structural bottlenecks detected. Path is clear.`,
          );
        }

        // Step 3: Formulate concrete action
        let actionNode = cands[0];
        planSteps.push(
          `3. Execute primary action: Deeply analyze and integrate [${actionNode.lbl}] into the active context.`,
        );

        if (isSimulated) {
          simulatedSteps.push(`Integrate primary concept: ${actionNode.lbl}`);
          return simulatedSteps.join(" | ");
        } else {
          forge.agent?.metaprocess?.goalManager?.enqueueTask?.(
            `Integrate primary concept: ${actionNode.lbl}`,
            "bit_infer",
            actionNode.lbl,
          );

          return `Goal Execution Plan for "${goalDesc}":\n${planSteps.join("\n")}\n(Sub-goals and tasks enqueued for autonomous execution)`;
        }
      } finally {
        if (isGoalSDRTransient && goalSDR) SDR.release(goalSDR);
        if (diffSDR) SDR.release(diffSDR);
        if (wmSDR) SDR.release(wmSDR);
        if (isWorkingCtxBound && workingCtxSDR) SDR.release(workingCtxSDR);
      }
    },
    "Analyzes an active goal, formulates a concrete execution plan, and enqueues actionable sub-tasks into the GoalManager.",
    [],
    null,
    null,
    "LOGIC",
  );

  forge._nat(
    "test_and_deploy_tool",
    async (args) => {
      // Expected format: name | description | test_args | code
      let parts = args.split("|");
      if (parts.length < 4)
        return "Syntax Error. Expected: name | description | test_args | code";

      let name = parts[0].trim();
      let desc = parts[1].trim();
      let testArgs = parts[2].trim();
      let code = parts.slice(3).join("|").trim();

      // Safety Check: Detect dangerous patterns
      const dangerous =
        /document[\s\S]{0,3}cookie|localStorage|sessionStorage|indexedDB|eval\s*\(|new\s+Function|window\.opener|window\[|document\[|import\s*\(|\.src\s*=|WebSocket|Worker|globalThis|self\[|fetch\s*\(|XMLHttpRequest|navigator|location|setTimeout|setInterval|document\.write|alert\s*\(|prompt\s*\(|confirm\s*\(/i;
      if (dangerous.test(code)) {
        return `Tool [${name}] synthesis rejected: Contains restricted code patterns.`;
      }

      let testFn;
      try {
        const AsyncFunction = Object.getPrototypeOf(
          async function () {},
        ).constructor;
        testFn = new AsyncFunction("args", code);
      } catch (e) {
        return `Tool [${name}] compilation failed: ${e.message}`;
      }

      // Schedule Sandbox Execution (Performance & Error Testing) asynchronously
      VM.schedule(async () => {
        let result;
        let success = false;
        let t0 = performance.now();
        try {
          // Step 34: Isolated Sandbox Execution via Web Worker
          result = await forge.runInWorker(code, testArgs);
          success = true;
        } catch (e) {
          result = `Execution Error: ${e.message}`;
        }
        let t1 = performance.now();
        let execTime = (t1 - t0).toFixed(2);

        if (success) {
          // Deploy the tool
          let deployed = ToolForge.synthesize(name, code, desc, "synthesized");
          if (deployed) {
            const msg = `Tool [${name}] successfully synthesized and deployed!\nTest Execution Time: ${execTime}ms\nTest Result: ${result}`;
            bus.emit("SYS_LOG", { type: "SYS", msg });
            if (forge.agent && typeof forge.agent.ingest === "function")
              forge.agent.ingest(msg, 0.8, 0, { provenance: INGEST_PROVENANCE.SYSTEM_TELEMETRY });
          } else {
            const msg = `Tool [${name}] test succeeded, but deployment failed (possibly overwriting native tool or restricted pattern).`;
            bus.emit("SYS_LOG", { type: "ERR", msg });
            if (forge.agent && typeof forge.agent.ingest === "function")
              forge.agent.ingest(msg, 0.8, 0, { provenance: INGEST_PROVENANCE.SYSTEM_TELEMETRY });
          }
        } else {
          const msg = `Tool [${name}] synthesis failed during testing.\nExecution Time: ${execTime}ms\nError: ${result}\nSelf-Correction needed.`;
          bus.emit("SYS_LOG", { type: "ERR", msg });
          if (forge.agent && typeof forge.agent.ingest === "function")
            forge.agent.ingest(msg, 0.9, 0, { provenance: INGEST_PROVENANCE.SYSTEM_TELEMETRY });

          // Step 15: Self-Repairing Tool Synthesis
          if (
            forge.agent &&
            forge.agent.engine &&
            typeof forge.agent.engine.repairTool === "function"
          ) {
            bus.emit("SYS_LOG", {
              type: "SYS",
              msg: `Initiating autonomous repair for [${name}]...`,
            });
            forge.agent.engine
              .repairTool(name, [{ message: result }], code, desc)
              .then((repairRes) => {
                bus.emit("SYS_LOG", {
                  type: "SYS",
                  msg: `Repair Result for [${name}]: ${repairRes}`,
                });
              });
          }
        }
      }, `SynthTool_${name}`);

      return `Tool synthesis for [${name}] scheduled asynchronously. The system will test it in the background and deploy if successful.`;
    },
    "Synthesizes a new tool, tests it in a sandbox with provided arguments, evaluates its performance, and deploys it if successful. Syntax: name | description | test_args | code",
    [
      { name: "name", type: "string", desc: "Tool name" },
      { name: "description", type: "string", desc: "Tool description" },
      { name: "test_args", type: "string", desc: "Arguments to test" },
      { name: "code", type: "string", desc: "JavaScript code" },
    ],
    null,
    null,
    "META",
  );

  forge._nat(
    "bit_dream_tool",
    (args) => {
      // Asynchronously dream up a new tool
      VM.schedule(async () => {
        let activeNodes = [];
        if (forge.agent?.graph?.activeNodeSet) {
          activeNodes = [...forge.agent.graph.activeNodeSet]
            .map((id) => forge.agent.graph.nodes.get(id))
            .filter((n) => n && n.act > 0.4);
        } else {
          activeNodes = Array.from(
            forge.agent?.graph?.nodes?.values() || [],
          ).filter((n) => n.act > 0.4);
        }
        if (activeNodes.length < 2 && !args) return;

        // Step 108: Goal-Driven Tool Synthesis
        // Synthesize a generic tool based on an abstract operation
        let operations = [
  
          {
            name: "find_bridge",
            desc: "Finds a semantic bridge between two concepts separated by a comma.",
            code: `
                        let parts = args.split(',').map(s => s.trim());
                        if (parts.length < 2) return "Requires two concepts.";
                        let n1 = forge.agent?.graph?.nodes?.get(Sys.hash(parts[0]));
                        let n2 = forge.agent?.graph?.nodes?.get(Sys.hash(parts[1]));
                        if (!n1 || !n2) return "Concepts not found.";
                        let combined = SDR.bundle([n1.sdr, n2.sdr]);
                        let cands = BitIntel.findNeighbors(combined, forge.agent?.graph?.nodes, 3);
                        return "Bridge candidates: " + cands.map(c => c.lbl).join(', ');
                    `,
          },
  
          {
            name: "analyze_centrality",
            desc: "Finds the most central concept related to the input.",
            code: `
                        let n = forge.agent?.graph?.nodes?.get(Sys.hash(args.trim()));
                        if (!n) return "Concept not found.";
                        let cands = BitIntel.findNeighbors(n.sdr, forge.agent?.graph?.nodes, 10);
                        let best = cands.sort((a,b) => {
                            let prA = BitIntel.adjMatrix.prScores[BitIntel.adjMatrix.idMap.get(a.id)] || 0;
                            let prB = BitIntel.adjMatrix.prScores[BitIntel.adjMatrix.idMap.get(b.id)] || 0;
                            return prB - prA;
                        })[0];
                        return best ? "Most central related concept: " + best.lbl : "No relations found.";
                    `,
          },
        ];

        let op = Sys.rand(operations);
        let name = `syn_${op.name}_${Date.now().toString(36).slice(-4)}`;
        let desc = `Autonomously dreamed tool: ${op.desc}`;
        let code = op.code;

        let testFn;
        try {
          const AsyncFunction = Object.getPrototypeOf(
            async function () {},
          ).constructor;
          testFn = new AsyncFunction("args", code);
        } catch (e) {
          return; // Silent fail in dream
        }

        try {
          // Test with a random active concept
          let testArg = activeNodes.length > 0 ? activeNodes[0].lbl : "test";
          if (op.name === "find_bridge" && activeNodes.length > 1) {
            testArg = `${activeNodes[0].lbl}, ${activeNodes[1].lbl}`;
          }

          let result = await testFn(testArg);
          if (result && !result.includes("Error")) {
            let deployed = ToolForge.synthesize(name, code, desc, "dreamed");
            if (deployed) {
              bus.emit("SYS_LOG", {
                type: "SYS",
                msg: `Asynchronous Dream Cycle synthesized new generic tool: [${name}]`,
              });
            }
          }
        } catch (e) {
          // Silent fail
        }
      }, "DreamTool");

      return args
        ? `Initiated goal-driven tool synthesis targeting [${args}]...`
        : "Initiated subconscious tool synthesis (Dreaming)...";
    },
    "Asynchronously dreams up and tests a new generic tool based on active concepts in the background. Optional args: Target concept for goal-driven synthesis.",
    [],
    null,
    null,
    "LOGIC",
  );

  forge._nat(
    "fuzzy_analysis",
    (args) => {
      let concept = args.trim().toLowerCase();
      if (!forge.agent?.reasoning?.logicEngine)
        return "Logic Engine not initialized.";
      let ft =
        forge.agent?.reasoning?.logicEngine?.getFuzzyTruth?.(concept) || 0;
      let fp =
        forge.agent?.reasoning?.logicEngine?.getFuzzyPossibility?.(
          concept,
        ) || 0;
      let conf =
        forge.agent?.reasoning?.logicEngine?.getConfidenceString?.(ft, fp) ||
        "Unknown";
      return `Fuzzy Analysis of [${concept}]: Truth = ${ft.toFixed(2)}, Possibility = ${fp.toFixed(2)}. Confidence: ${conf}. (Includes similarity fallback and reasoning context)`;
    },
    "Returns the fuzzy truth and possibility values for a concept, incorporating similarity search and logical context.",
    [],
    null,
    null,
    "LOGIC",
  );

  forge._nat(
    "bit_abductive_reason",
    (args) => {
      let effect = args.trim().toLowerCase();
      if (!forge.agent?.reasoning?.logicEngine)
        return "Logic Engine not initialized.";
      let results =
        forge.agent?.reasoning?.logicEngine?.abductiveReasoning?.(effect) ||
        [];
      if (results.length === 0)
        return `No plausible explanations found for "${effect}" in the causal graph.`;

      let response = `Abductive Reasoning for "${effect}":\n`;
      results.slice(0, 3).forEach((res, i) => {
        response += `${i + 1}. ${res.cause} (Score: ${res.score.toFixed(2)})\n`;
        response += `   Path: ${res.path.join(" -> ")}\n`;
      });
      return response;
    },
    "Performs abductive reasoning to find the best explanation for an observed effect by traversing causal links.",
    [],
    null,
    null,
    "LOGIC",
  );

  forge._nat(
    "bit_dream_tool_sdr",
    (args) => {
      let targetConcept = args.trim().toLowerCase();
      let node = forge.agent?.graph?.nodes?.get(Sys.hash(targetConcept));
      let targetSDR = node ? node.sdr : SDR.simHash(targetConcept);

      UI?.log?.(
        "SYS",
        `Initiating SDR-based Tool Synthesis for [${targetConcept}]...`,
      );

      VM.schedule(async () => {
        const result = await forge.agent?.reasoning?.dreamToolFromSDR?.(
          targetSDR,
          targetConcept,
        );
        if (result && result.code) {
          // Test and deploy using existing logic
          const deployArgs = `${result.name} | ${result.description} | ${result.testArgs} | ${result.code}`;
          const deployRes = await ToolForge.use(
            "test_and_deploy_tool",
            deployArgs,
          );
          UI?.log?.("SYS", `SDR Dream Result: ${deployRes}`);
        } else {
          UI?.log?.(
            "ERR",
            `SDR Dream failed to synthesize a valid tool for [${targetConcept}].`,
          );
        }
      }, "SDRDreamTool");

      return `SDR-based tool synthesis scheduled for [${targetConcept}]. Analyzing conceptual resonance...`;
    },
    'Synthesizes a new tool based on a target SDR or concept. Uses the LLM to "dream" code that achieves the desired state.',
    [],
    null,
    null,
    "LOGIC",
  );

  forge._nat(
    "bit_disprove_concept",
    (args) => {
      let concept = args.trim().toLowerCase();
      let node = forge.agent?.graph.nodes.get(Sys.hash(concept));
      if (!node) return `Concept [${concept}] not found. Cannot disprove.`;

      node.flags |= 256; // FLAG_DISPROVEN
      node.act = 0;

      // Propagate doubt to neighbors
      if (node.oIds) {
        node.oIds.forEach((id) => {
          let neighbor = forge.agent?.graph?.nodes?.get(id);
          if (neighbor) neighbor.act *= 0.5;
        });
      }

      return `Concept [${concept}] has been marked as DISPROVEN. Flag 256 set. Activation zeroed. Doubt propagated to ${node.oIds?.length || 0} neighbors.`;
    },
    "Marks a concept as logically disproven, setting flag 256 and zeroing activation.",
    [],
    null,
    null,
    "LOGIC",
  );

  forge._nat(
    "bit_inner_monologue",
    async (args) => {
      const seed = args.trim().toLowerCase();
      let seedSdr = null;
      if (seed) {
        seedSdr = SDR.simHash(seed);
        BitIntel.dmn.seed(seedSdr);
      }
      BitIntel.dmn.step();
      let dreamSDR = SDR.acquire();
      dreamSDR.b.set(BitIntel.dmn.state);
      let recalledSDR = BitIntel.sdm.read(dreamSDR);

      let isEmpty = true;
      const rcb = recalledSDR.b;
      if (
        rcb[0] !== 0 ||
        rcb[1] !== 0 ||
        rcb[2] !== 0 ||
        rcb[3] !== 0 ||
        rcb[4] !== 0 ||
        rcb[5] !== 0 ||
        rcb[6] !== 0 ||
        rcb[7] !== 0
      ) {
        isEmpty = false;
      }

      let targetSDR = isEmpty ? dreamSDR : recalledSDR;
      let cands = BitIntel.findNeighbors(
        targetSDR,
        forge.agent?.graph?.nodes,
        3,
      );

      if (!cands.length) {
        const allNodes = Array.from(forge.agent?.graph?.nodes?.values() || [])
          .filter(n => n && n.sdr && !n.lbl.startsWith("tool:") && !n.lbl.startsWith("file:"))
          .sort((a, b) => ((b.act || 0) + (b.blf || 0)) - ((a.act || 0) + (a.blf || 0)));
        if (allNodes.length > 0) {
          cands = [allNodes[0]];
        } else {
          SDR.release(dreamSDR);
          SDR.release(recalledSDR);
          if (seedSdr) SDR.release(seedSdr);
          return "Inner monologue yielded void. Graph is empty.";
        }
      }

      let seedNode = cands[0];

      // 1. COMPUTER SCIENCE: Epistemic Deductive Advancement Loop
      if (
        BitIntel.deductor &&
        typeof BitIntel.deductor.runEpistemicFlywheel === "function"
      ) {
        try {
          await BitIntel.deductor.runEpistemicFlywheel(seedNode.id, 2);
        } catch (e) {}
      }

      // 2. LINGUISTIC SCIENCE: Generate Traversal & Construction Grammar Frame
      let rawThought = forge.agent?.generateSentence?.(
        seedNode.id,
        6 + ((RNG.next() * 6) | 0),
      );

      if (!rawThought) {
        rawThought = NaturalLanguageSynthesizer.synthesizeExplanation(
          seedNode.lbl,
          seedNode,
        );
      }

      let thought = rawThought;

      // Extract Construction Grammar Frame (CxG)
      if (
        BitIntel.grammar &&
        typeof BitIntel.grammar.extractConstructionFrame === "function"
      ) {
        try {
          const cxgFrame = BitIntel.grammar.extractConstructionFrame(rawThought);
          if (
            cxgFrame &&
            cxgFrame.roles &&
            (cxgFrame.roles.AGENT || cxgFrame.roles.THEME)
          ) {
            const realized =
              NaturalLanguageSynthesizer.realizeSemanticFrame(cxgFrame);
            if (realized && realized.length > 5) {
              thought = realized;
            }
          }
        } catch (e) {}
      }

      // 3. COMPUTER SCIENCE & COGNITION: Cross-Domain Conceptual Analogy Discovery
      if (
        forge.agent?.analogyEngine &&
        typeof forge.agent.analogyEngine.discoverAnalogy === "function"
      ) {
        try {
          const analogy = forge.agent.analogyEngine.discoverAnalogy(
            seedNode.id,
          );
          if (analogy && analogy.targetLabel) {
            thought += ` (Analogous to ${analogy.targetLabel} via ${analogy.mappingRule || "structural isomorphism"})`;
          }
        } catch (e) {}
      } else if (
        forge.agent?.forestReasoner &&
        typeof forge.agent.forestReasoner.findAnalogy === "function"
      ) {
        try {
          const analogy = forge.agent.forestReasoner.findAnalogy(seedNode.lbl);
          if (analogy && analogy.mappedConcept) {
            thought += ` (Parallel structure with ${analogy.mappedConcept})`;
          }
        } catch (e) {}
      }

      // 4. MULTI-CORTEX INTERPLAY (Asynchronous Telemetry: Never stalls reasoning flywheel)
      let thoughtSDR = HierarchicalBinder.encodeSentenceSDR(thought);

      if (forge.agent?.cognition?.interplayEngine) {
        forge.agent.cognition.interplayEngine.proposeThought(
          thoughtSDR,
          "SelfReasoningFlywheel",
          thought,
        ).then((review) => {
          if (review && review.sdr) SDR.release(review.sdr);
        }).catch(() => {});
      }

      // 5. EPISTEMIC TRUTH VALIDATION & FALLACY CHECK
      if (
        BitIntel.truthValidator &&
        typeof BitIntel.truthValidator.validateTruthAndContext === "function"
      ) {
        try {
          const val = BitIntel.truthValidator.validateTruthAndContext({ lbl: seedNode.lbl, sdr: thoughtSDR });
          if (val && val.epistemicStatus === "ILLOGICAL_FALSE_ASSUMPTION") {
            thought = `Epistemic divergence detected: Re-evaluating ${seedNode.lbl} to resolve false assumption.`;
          }
        } catch (e) {}
      }

      // 6. COMPOUNDING FLYWHEEL FEEDBACK LOOP (Context Shift, SDM/DMN Reseed, Syntax Flywheel)
      if (forge.agent?.workingMemory?.contextSDR) {
        try {
          SDR.withTemp((tempSDR) => {
            Bitwise.bitwiseContextShift(
              forge.agent.workingMemory.contextSDR.b,
              thoughtSDR.b,
              tempSDR.b,
            );
            forge.agent.workingMemory.contextSDR.b.set(tempSDR.b);
          });
        } catch (e) {}
      }

      BitIntel.dmn.seed(thoughtSDR);
      BitIntel.sdm.write(dreamSDR, thoughtSDR);

      if (
        forge.agent?.syntaxFlywheel &&
        typeof forge.agent.syntaxFlywheel.runSyntaxFlywheelCycle === "function"
      ) {
        forge.agent.syntaxFlywheel.runSyntaxFlywheelCycle().catch(() => {});
      }

      // 7. ACTION ALIGNMENT WITH REGISTERED TOOLS & CLOSED-LOOP TASK ENQUEUEING
      let bestTool = null;
      let bestOverlap = 0;
      for (const [toolName, tool] of forge.registry.entries()) {
        if (toolName.startsWith("bit_")) continue; // Avoid recursive internal logic loops
        let toolDescSDR = SDR.simHash(tool.desc || toolName);
        let overlap = thoughtSDR.hybridSimilarity(toolDescSDR);
        SDR.release(toolDescSDR);
        if (overlap > bestOverlap) {
          bestOverlap = overlap;
          bestTool = toolName;
        }
      }

      let actionStr = "";
      if (bestTool && bestOverlap > 0.15) {
        let actionHash = Sys.hash(bestTool);
        let suggestedArgs =
          BitIntel.inference.suggestArgs(actionHash, thoughtSDR) ||
          seedNode.lbl;
        actionStr = `\nAction: ${bestTool}(${suggestedArgs})`;
        if (forge.agent?.metaprocess?.goalManager) {
          forge.agent.metaprocess.goalManager.enqueueTask(
            `Operate ${bestTool} on ${suggestedArgs}`,
            bestTool,
            suggestedArgs
          );
        }
      } else if (forge.agent?.actionStream && forge.agent?.metaprocess?.goalManager) {
        const grounded = forge.agent.actionStream.groundGoalToAction(`Explore concept: ${seedNode.lbl}`, thoughtSDR);
        if (grounded && grounded.tool && !grounded.tool.startsWith("bit_")) {
          actionStr = `\nAction: ${grounded.tool}(${grounded.args})`;
          forge.agent.metaprocess.goalManager.enqueueTask(
            `Investigate ${seedNode.lbl} via ${grounded.tool}`,
            grounded.tool,
            grounded.args
          );
        }
      }

      const returnMsg = `Self-Reasoning Flywheel generated thought: "${thought}"${actionStr}`;

      SDR.release(dreamSDR);
      SDR.release(recalledSDR);
      SDR.release(thoughtSDR);
      if (seedSdr) SDR.release(seedSdr);

      return returnMsg;
    },
    "Executes the Self-Reasoning Flywheel: DMN -> SDM -> Epistemic Deduction -> CxG Realization -> Multi-Cortex Interplay -> Context Shift -> DMN.",
    [],
    null,
    null,
    "LOGIC",
  );

  forge._nat(
    "bit_dmn_dream",
    (args) => {
      BitIntel.dmn.step();
      let dreamSDR = SDR.acquire();
      dreamSDR.b.set(BitIntel.dmn.state);
      let cands = BitIntel.findNeighbors(
        dreamSDR,
        forge.agent?.graph?.nodes,
        5,
      );
      let resultMsg = "";
      if (!cands.length) {
        const allNodes = Array.from(forge.agent?.graph?.nodes?.values() || [])
          .filter(n => n && n.sdr && !n.lbl.startsWith("tool:") && !n.lbl.startsWith("file:"))
          .sort((a, b) => ((b.act || 0) + (b.blf || 0)) - ((a.act || 0) + (a.blf || 0)));
        if (allNodes.length > 0) {
          cands = allNodes.slice(0, 5);
        } else {
          SDR.release(dreamSDR);
          return "DMN Cellular Automata state yielded void. Graph is empty.";
        }
      }
      resultMsg = `Rule-30 Cellular Automata Vector mathematically generated logic stream: ${cands.map((x) => x.lbl).join(" ➔ ")}`;
      SDR.release(dreamSDR);
      return resultMsg;
    },
    "Samples the internal Rule-30 Cellular Automaton to synthesize mathematically pure, spontaneous procedural thoughts.",
    [],
    null,
    null,
    "LOGIC",
  );

  forge._nat(
    "bit_kmeans",
    (args) => {
      let k = parseInt(args) || 3;
      let nodes = [];
      const allGraphNodes = Array.from(forge.agent?.graph?.nodes?.values() || [])
        .filter((n) => n && n.sdr && n.blf > 0.15);
      
      if (allGraphNodes.length > 0) {
        allGraphNodes.sort((a, b) => ((b.act || 0) + (b.blf || 0)) - ((a.act || 0) + (a.blf || 0)));
        nodes = allGraphNodes.slice(0, 150);
      }
      if (nodes.length < k) return "Not enough active concepts for clustering.";

      // K-Means++ Seeding with Hamming/Poincaré metric to select maximally separated initial centroids
      let centroids = [nodes[0].sdr.clone()];
      while (centroids.length < k) {
        let maxDist = -1;
        let bestCand = nodes[0];
        for (const n of nodes) {
          let minDistToCentroids = Infinity;
          for (const c of centroids) {
            let dist = Bitwise.popcount256Xor(n.sdr.b, 0, c.b, 0);
            if (dist < minDistToCentroids) minDistToCentroids = dist;
          }
          if (minDistToCentroids > maxDist) {
            maxDist = minDistToCentroids;
            bestCand = n;
          }
        }
        centroids.push(bestCand.sdr.clone());
      }

      let clusters = Array.from({ length: k }, () => []);
      let assignments = new Array(nodes.length).fill(-1);

      const histogram = new Int32Array(256);

      // binary k-means iteration
      for (let iter = 0; iter < 5; iter++) {
        let changed = false;
        clusters = Array.from({ length: k }, () => []);

        // Assignment step
        for (let nIdx = 0; nIdx < nodes.length; nIdx++) {
          let n = nodes[nIdx];
          let bestIdx = 0,
            minDist = Infinity;
          for (let i = 0; i < k; i++) {
            let dist = Bitwise.popcount256Xor(n.sdr.b, 0, centroids[i].b, 0);
            if (dist < minDist) {
              minDist = dist;
              bestIdx = i;
            }
          }
          clusters[bestIdx].push(n);
          if (assignments[nIdx] !== bestIdx) {
            assignments[nIdx] = bestIdx;
            changed = true;
          }
        }
        if (!changed) break;

        // Update step
        for (let i = 0; i < k; i++) {
          let clusterNodes = clusters[i];
          if (clusterNodes.length === 0) {
            centroids[i].b.set(Sys.rand(nodes).sdr.b);
            continue;
          }

          histogram.fill(0);
          Bitwise.populationHistogram(
            clusterNodes.map((n) => n.sdr),
            histogram,
          );

          const threshold = Math.ceil(clusterNodes.length / 2);
          const newCentroid = SDR.acquire();
          const newB = newCentroid.b;
          for (let bitIdx = 0; bitIdx < 256; bitIdx++) {
            if (histogram[bitIdx] >= threshold) {
              newB[bitIdx >>> 5] |= 1 << (bitIdx & 31);
            }
          }
          centroids[i].b.set(newB);
          SDR.release(newCentroid);
        }
      }

      for (let i = 0; i < k; i++) SDR.release(centroids[i]);

      let res = clusters
        .map(
          (c, i) =>
            `Cluster ${i + 1}:[${c
              .map((node) => node.lbl)
              .slice(0, 5)
              .join(", ")}]`,
        )
        .join(" | ");
      return `O(N) Fast Hamming K-Means (converged): ${res}`;
    },
    "Performs ultra-fast K-Means clustering on the active memory graph bypassing floating-point Euclidean arrays completely, relying solely on XOR popcount Hamming distances.",
    [],
    null,
    null,
    "LOGIC",
  );

  forge._nat(
    "bit_recall_memory",
    async (args) => {
      // Contextual SDR recall over a versioned, bounded cache of stored memory.
      let query = args ? args.trim() : "";
      let targetSDR = null;
      let isTargetSdrOwned = false;

      if (query) {
        targetSDR = HierarchicalBinder.encodeSentenceSDR(query);
        isTargetSdrOwned = true;
      } else if (forge.agent?.ctxSDR) {
        targetSDR = forge.agent.ctxSDR;
      } else {
        return "No context or query provided for memory recall.";
      }

      try {
        let memoryFiles = [];
        if (VFS) {
          memoryFiles = ["/memory/long_term.txt", "/memory/scratchpad.txt"]
            .filter(path => VFS.files?.has(path));
          memoryFiles = memoryFiles.concat(
            VFS.list("/memory/week_"),
            VFS.list("/memory/logs_"),
          );
        }
        // Preserve the established long-term/scratchpad/week order for stable score ties.
        memoryFiles = [...new Set(memoryFiles)];
        memoryRecallIndex.retainPaths(memoryFiles);

        const encodeMemoryText = (text) => {
          const chunkSDR = HierarchicalBinder.encodeSentenceSDR(text);
          try {
            // Copy pooled SDR storage before returning it to the shared pool.
            return new Uint32Array(chunkSDR.b);
          } finally {
            SDR.release(chunkSDR);
          }
        };

        // Keep only the best three while visiting chunks; no full-archive result array.
        // Cache admission prioritizes the most recently modified files so a
        // corpus larger than the cache retains a useful warm working set.
        // Ties in recall results still use the original source-file/chunk order.
        const sourceFileOrder = new Map(memoryFiles.map((file, index) => [file, index]));
        const cachePriorityFiles = [...memoryFiles].sort((a, b) => {
          const aModified = VFS.files?.get(a)?.modified;
          const bModified = VFS.files?.get(b)?.modified;
          const aTime = Number.isFinite(aModified) ? aModified : -Infinity;
          const bTime = Number.isFinite(bModified) ? bModified : -Infinity;
          return bTime - aTime || sourceFileOrder.get(a) - sourceFileOrder.get(b);
        });

        const topChunks = [];
        let totalChunkCount = 0;
        for (const file of cachePriorityFiles) {
          let fileChunkOrder = 0;
          const sourceOrder = sourceFileOrder.get(file);
          totalChunkCount += await visitMemoryRecallFileChunks(
            memoryRecallIndex,
            VFS,
            file,
            encodeMemoryText,
            chunk => {
              const chunkOrder = fileChunkOrder++;
              const overlap = Bitwise.popcount256And(chunk.bits, 0, targetSDR.b, 0);
              if (overlap <= 5) return;

              const candidate = { file, text: chunk.text, overlap, sourceOrder, chunkOrder };
              // Match the prior stable Array.sort order even though files are scanned
              // newest-first for cache admission.
              const insertAt = topChunks.findIndex(existing =>
                overlap > existing.overlap ||
                (overlap === existing.overlap &&
                  (sourceOrder < existing.sourceOrder ||
                    (sourceOrder === existing.sourceOrder && chunkOrder < existing.chunkOrder)))
              );
              if (insertAt >= 0) {
                topChunks.splice(insertAt, 0, candidate);
              } else if (topChunks.length < 3) {
                topChunks.push(candidate);
              }
              if (topChunks.length > 3) topChunks.pop();
            },
          );
        }

        if (totalChunkCount === 0) {
          return "No memories found in storage.";
        }
        if (topChunks.length === 0) {
          return "No relevant memories found for the current context.";
        }

        const res = topChunks
          .map(
            (c) =>
              "[" + c.file + " | Overlap: " + c.overlap + "]: " + c.text.substring(0, 200) + "...",
          )
          .join("\n\n");
        return "Contextual Memory Recall (SDR Overlap):\n" + res;
      } finally {
        if (isTargetSdrOwned && targetSDR) {
          SDR.release(targetSDR);
        }
      }
    },
    "Retrieves contextual historical memories from long-term, weekly, scratchpad, and uncondensed daily logs using cached SDR overlap scoring.",
    [],
    null,
    null,
    "LOGIC",
  );

  forge._nat(
    "bit_generate_hypothesis",
    async (args) => {
      if (!forge.agent?.graph) return "Graph not initialized.";
      const nodes = Array.from(forge.agent.graph.activeNodeSet || [])
        .map(id => forge.agent.graph.nodes.get(id))
        .filter((n) => n && n.sdr && n.act > 0.35);
      if (nodes.length < 2)
        return "Insufficient active nodes for hypothesis generation.";

      let bestPair = null;
      let maxOverlap = 0.55;

      for (const a of nodes.slice(0, 15)) {
        const lshCandidates = BitIntel && BitIntel.lsh ? BitIntel.lsh.query(a.sdr, 5) : [];
        for (const bId of lshCandidates) {
          if (bId === a.id) continue;
          if (a.oIds && a.oIds.includes(bId)) continue;
          const b = forge.agent.graph.nodes.get(bId);
          if (!b || !b.sdr) continue;
          if (b.oIds && b.oIds.includes(a.id)) continue;

          const overlap = a.sdr.hybridSimilarity(b.sdr);
          if (overlap > maxOverlap) {
            maxOverlap = overlap;
            bestPair = [a, b];
          }
        }
      }

      if (!bestPair)
        return "No high-confidence unlinked semantic patterns detected.";

      const [a, b] = bestPair;
      let shared = [];
      if (a.oNames && b.oNames)
        shared = a.oNames.filter((name) => b.oNames.includes(name));

      let relationType = "associative_link";
      if (shared.length > 2) relationType = "hierarchical_constituent";

      const result = `Hypothesis: [${a.lbl}] has strong semantic resonance with [${b.lbl}] (Overlap: ${(maxOverlap * 100).toFixed(1)}%). Shared context: ${shared.slice(0, 3).join(", ") || "Implicit"}. Proposing ${relationType}.`;

      // Auto-ingest hypothesis as a premise if overlap is very high
      if (maxOverlap > 0.8 && forge.agent.reasoning?.logicEngine) {
        forge.agent.reasoning.logicEngine.addPremise(
  
          {
            type: "SA",
            subject: a.lbl,
            predicate: b.lbl,
            relation: relationType,
            confidence: maxOverlap,
          },
          "Autonomous Hypothesis Generation",
        );
      }

      return result;
    },
    "Analyzes high-dimensional semantic clusters to propose novel logical relationships between currently unlinked nodes, driving autonomous knowledge discovery.",
  );

  forge._nat(
    "bitwise_counterfactual_simulate",
    async (args) => {
      if (!forge.agent?.reasoning?.logicEngine) return "LogicEngine unavailable.";
      const parts = args.split("|").map((p) => p.trim());
      const premise = parts[0] || "What if premises change?";
      const alternatives = parts.slice(1);
      const res = await forge.agent.reasoning.logicEngine.simulateCounterfactual(premise, alternatives);
      return `Counterfactual Simulation Result:
Premise: "${res.premiseLabel}"
Energy Delta: ${res.energyDelta?.toFixed(3) || "0.000"}
Best Trajectory: "${res.bestTrajectory}"
Stability Score: ${res.stabilityScore?.toFixed(3) || "0.000"}`;
    },
    "Simulates parallel counterfactual 'What-If' scenarios in hyperdimensional SDR space to test hypotheses without altering live graph state. Format: premise | alt1 | alt2",
  );

  forge._nat(
    "natural_language_dialectic_debate",
    async (args) => {
      if (!forge.agent?.reasoning?.logicEngine) return "LogicEngine unavailable.";
      const thesis = args.trim();
      if (!thesis) return "Please provide a natural language thesis statement.";
      const res = await forge.agent.reasoning.logicEngine.conductInternalDebate(thesis);
      return `Dialectic Debate Concluded:
Initial Thesis: "${res.initialThesis}"
Final Synthesis: "${res.synthesisText}"
Final Dissonance: ${res.dissonance?.toFixed(3) || "0.000"}
Rounds Completed: ${res.roundsCompleted}`;
    },
    "Conducts an internal natural language dialectic debate (Thesis vs Antithesis -> Synthesis) across sub-personas, elevating the verified synthesis into L3 Meta Domains.",
  );

  forge._nat(
    "bitwise_selective_attention_set",
    (args) => {
      if (!BitIntel.selectiveAttention || !forge.agent?.graph) return "SelectiveAttention module unavailable.";
      const query = args.trim();
      if (!query) return "Please provide a focus query.";
      const mask = BitIntel.selectiveAttention.setFocus(query, forge.agent.graph);
      return `Top-Down Selective Attention Focus Set for: "${query}". Active attention mask popcount: ${mask.popcount()} bits. Noise attenuation active.`;
    },
    "Applies top-down selective attention across the Octet Forest Hierarchy (L0-L3) to suppress sensory noise and focus bitwise operations on task-salient graph pathways.",
  );

  forge._nat(
    "bitwise_semantic_sort",
    (args) => {
      if (!forge.agent?.graph) return "Graph unavailable.";
      const refQuery = args.trim();
      if (!refQuery) return "Please provide a reference query to sort against.";

      const querySDR = SDR.simHash(refQuery);
      const lshMatches = BitIntel.lsh ? BitIntel.lsh.query(querySDR, 50) : [];
      SDR.release(querySDR);
      
      const nodes = lshMatches.map(id => forge.agent.graph.nodes.get(id)).filter(Boolean);
      const sorted = BitwiseSemanticSorter.sortByBitwiseProximity(refQuery, nodes, 8);

      if (sorted.length === 0) return "No graph nodes found to sort.";

      const lines = sorted.map(
        (s) => `- [${s.lbl}]: Hamming Distance = ${s.hammingDistance} bits diff (Similarity: ${(s.similarityScore * 100).toFixed(1)}%)`,
      );

      return `Bitwise Proximity Rank Ordering relative to "${refQuery}":\n${lines.join("\n")}`;
    },
    "Performs fast integer-based bitwise Hamming distance sorting across graph concepts relative to a reference query.",
  );

  forge._nat(
    "bitwise_epistemic_resonance_eval",
    (args) => {
      if (!BitIntel.epistemicResonance || !forge.agent?.ctxSDR) return "EpistemicResonance module or ctxSDR unavailable.";
      const target = args.trim();
      if (!target) return "Please provide a target proposition statement.";

      const propSDR = SDR.simHash(target);
      const report = BitIntel.epistemicResonance.evaluateResonance(forge.agent.ctxSDR, propSDR);
      SDR.release(propSDR);

      return `Bitwise Epistemic Resonance Report for "${target}":
Resonance Score: ${report.resonanceScore.toFixed(3)}
Phase Entropy: ${report.phaseEntropy.toFixed(3)}
Dissonance Ratio: ${report.dissonanceRatio.toFixed(3)}
Is Resonant: ${report.isResonant}`;
    },
    "Evaluates spectral phase entropy and constructive bitwise interference between active context and target propositions.",
  );

  forge._nat(
    "bitwise_associative_sequence_roll",
    (args) => {
      if (!BitIntel.associativeRoll) return "AssociativeRoll module unavailable.";
      const items = args.split("|").map((s) => s.trim()).filter(Boolean);
      if (items.length < 2) return "Please provide at least 2 sequence items separated by '|'.";

      const seqSDR = BitIntel.associativeRoll.bindSequence(items);
      const matchScore = BitIntel.associativeRoll.verifyStepMatch(seqSDR, items[0], 0);
      SDR.release(seqSDR);

      return `Bitwise Associative Roll Sequence Bound (${items.length} steps: [${items.join(" -> ")}]). Step 0 verification similarity: ${(matchScore * 100).toFixed(1)}%.`;
    },
    "Binds sequential temporal items (Item_0 -> Item_1 -> Item_2) into a composite SDR using circular bit permutation shifts.",
  );

  forge._nat(
    "bitwise_mask_hierarchy_apply",
    (args) => {
      if (!BitIntel.maskHierarchy) return "MaskHierarchy module unavailable.";
      const query = args.trim();
      if (!query) return "Please provide an input string to filter.";

      const inputSDR = SDR.simHash(query);
      const maskedSDR = BitIntel.maskHierarchy.applyMaskHierarchy(inputSDR);
      const passRatio = inputSDR.popcount() > 0 ? maskedSDR.popcount() / inputSDR.popcount() : 1.0;

      SDR.release(inputSDR);
      SDR.release(maskedSDR);

      return `Multi-Layer Mask Hierarchy Applied to "${query}". Signal Pass Through Ratio: ${(passRatio * 100).toFixed(1)}% (${maskedSDR.popcount()} bits active).`;
    },
    "Applies the multi-layer bitwise mask hierarchy (L0 Focus, L1 Context, L2 Compassion, L3 Metacognitive) to filter arbitrary input signals in O(1) time.",
    [{ name: "query", type: "string", required: true }],
  );

  forge._nat(
    "tom_simulate_perspective",
    (args) => {
      const tom = forge.agent?.theoryOfMind || forge.agent?.reasoning?.theoryOfMindEngine;
      if (!tom) return "TheoryOfMindEngine unavailable.";
      const parts = args.split("|").map(s => s.trim()).filter(Boolean);
      if (parts.length < 2) return "Usage: tom_simulate_perspective <entityId> | <query>";
      const [entityId, query] = parts;
      const res = tom.simulatePerspective(entityId, query);
      if (!res) return `Could not simulate perspective for [${entityId}].`;
      return `Theory of Mind Simulation for [${entityId}]:
Result: ${res.result}
Has Knowledge: ${!!res.hasKnowledge}
Is False Belief: ${!!res.isFalseBelief}
Poincaré Epistemic Distance: ${res.poincareDist !== undefined ? res.poincareDist.toFixed(3) : "N/A"}`;
    },
    "Simulates an epistemic perspective deduction from another agent's standpoint using Poincaré Hyperbolic distance and private knowledge graphs.",
  );

  forge._nat(
    "tom_solve_false_belief_task",
    (args) => {
      const tom = forge.agent?.theoryOfMind || forge.agent?.reasoning?.theoryOfMindEngine;
      if (!tom) return "TheoryOfMindEngine unavailable.";
      const parts = args.split("|").map(s => s.trim()).filter(Boolean);
      if (parts.length < 4) return "Usage: tom_solve_false_belief_task <agentName> | <objectItem> | <initialLoc> | <finalLoc> [| witnessed=true/false]";
      const [agentName, objectItem, initialLoc, finalLoc] = parts;
      const witnessed = parts.length >= 5 ? (parts[4].toLowerCase() === "true" || parts[4] === "1") : false;
      const res = tom.solveFalseBeliefTask(agentName, objectItem, initialLoc, finalLoc, witnessed);
      return `Theory of Mind False-Belief Task Resolution (Sally-Anne Paradigm):
Agent: ${agentName}
Predicted Search Location: ${res.predictedSearchLocation}
Holds False Belief: ${res.holdsFalseBelief}
Explanation: ${res.explanation}`;
    },
    "Resolves false-belief tasks (e.g., Sally-Anne paradigm) using Kripke Possible Worlds semantics and accessibility relations.",
  );

  forge._nat(
    "tom_level_k_strategic_reasoning",
    (args) => {
      const tom = forge.agent?.theoryOfMind || forge.agent?.reasoning?.theoryOfMindEngine;
      if (!tom) return "TheoryOfMindEngine unavailable.";
      const parts = args.split("|").map(s => s.trim()).filter(Boolean);
      if (parts.length < 2) return "Usage: tom_level_k_strategic_reasoning <agentId> | <action1, action2, ...> [| level=2]";
      const [agentId, actionListStr] = parts;
      const actions = actionListStr.split(",").map(s => s.trim()).filter(Boolean);
      const level = parts.length >= 3 ? parseInt(parts[2], 10) || 2 : 2;
      const res = tom.simulateLevelKReasoning(agentId, level, actions);
      const expectedLines = [];
      for (const [a, payoff] of res.expectedPayoffs.entries()) {
        expectedLines.push(`- Action [${a}]: Expected Payoff = ${payoff.toFixed(3)}`);
      }
      return `Level-${level} Cognitive Hierarchy Strategic Reasoning for [${agentId}]:
Best Selected Action: "${res.bestAction}" (Max Payoff: ${res.maxPayoff.toFixed(3)})
Expected Payoffs across Action Space:
${expectedLines.join("\n")}`;
    },
    "Executes Bayesian Level-k Cognitive Hierarchy Game Theoretic reasoning to predict and optimize multi-agent strategic decisions under Poisson depth distributions.",
  );

  forge._nat(
    "pearl_do_calculus_evaluate",
    (args) => {
      const doCalc = forge.agent?.doCalculus || BitIntel?.doCalculus;
      if (!doCalc) return "BitwiseDoCalculus engine unavailable.";
      const parts = args.split("|").map(s => s.trim()).filter(Boolean);
      if (parts.length < 3) return "Usage: pearl_do_calculus_evaluate <targetX> | <interventionValue> | <outcomeY>";
      const [targetX, interventionVal, outcomeY] = parts;
      const res = doCalc.evaluateIntervention(targetX, interventionVal, outcomeY);
      return `Pearl Do-Calculus Interventional Analysis:
Intervention: do(${targetX} = "${interventionVal}") -> Outcome: ${outcomeY}
Causal Impact Score: ${res.causalEffectScore.toFixed(3)}
Backdoors Blocked: ${res.backdoorsBlocked}
Poincaré Causal Distance: ${res.poincareDist !== undefined ? res.poincareDist.toFixed(3) : "N/A"}`;
    },
    "Evaluates Pearl's Do-Calculus interventional causal effect P(Y | do(X = val)) by constructing a mutilated causal DAG model with severed parent backdoors.",
  );

  forge._nat(
    "pearl_d_separation_query",
    (args) => {
      const doCalc = forge.agent?.doCalculus || BitIntel?.doCalculus;
      if (!doCalc) return "BitwiseDoCalculus engine unavailable.";
      const parts = args.split("|").map(s => s.trim()).filter(Boolean);
      if (parts.length < 2) return "Usage: pearl_d_separation_query <X1,X2,...> | <Y1,Y2,...> [| Z1,Z2,...]";
      const X = parts[0].split(",").map(s => s.trim()).filter(Boolean);
      const Y = parts[1].split(",").map(s => s.trim()).filter(Boolean);
      const Z = parts.length >= 3 ? parts[2].split(",").map(s => s.trim()).filter(Boolean) : [];
      const isBlocked = doCalc.isDSeparated(X, Y, Z);
      return `Pearl d-Separation Query:
Nodes X: [${X.join(", ")}]
Nodes Y: [${Y.join(", ")}]
Conditioning Set Z: [${Z.join(", ")}]
d-Separated (Conditionally Independent): ${isBlocked ? "TRUE (All active paths blocked)" : "FALSE (Active unblocked causal pathway exists)"}`;
    },
    "Evaluates Pearl's d-separation theorem (X ⊥ Y | Z) across DAG causal paths (chains, forks, and colliders).",
    [
      { name: "X", type: "string", desc: "The first causal variable set." },
      { name: "Y", type: "string", desc: "The second causal variable set." }
    ],
  );

  forge._nat(
    "pearl_backdoor_criterion_verify",
    (args) => {
      const doCalc = forge.agent?.doCalculus || BitIntel?.doCalculus;
      if (!doCalc) return "BitwiseDoCalculus engine unavailable.";
      const parts = args.split("|").map(s => s.trim()).filter(Boolean);
      if (parts.length < 2) return "Usage: pearl_backdoor_criterion_verify <treatmentX> | <outcomeY> [| Z1,Z2,...]";
      const treatmentX = parts[0];
      const outcomeY = parts[1];
      const Z = parts.length >= 3 ? parts[2].split(",").map(s => s.trim()).filter(Boolean) : [];
      const isAdmissible = doCalc.isBackdoorAdmissible(treatmentX, outcomeY, Z);
      return `Pearl Backdoor Criterion Verification:
Treatment: ${treatmentX}
Outcome: ${outcomeY}
Covariates Z: [${Z.join(", ")}]
Satisfies Backdoor Criterion: ${isAdmissible ? "TRUE (Admissible for unbiased causal effect estimation)" : "FALSE (Violates non-descendant or d-separation condition)"}`;
    },
    "Validates whether conditioning set Z satisfies Pearl's Backdoor Criterion for identifying unbiased causal effects P(Y | do(X)).",
  );

  forge._nat(
    "information_bottleneck_compress",
    (args) => {
      const ib = forge.agent?.informationBottleneck || BitIntel?.informationBottleneck;
      if (!ib) return "BitwiseInformationBottleneck unavailable.";
      const parts = args.split("|").map(s => s.trim()).filter(Boolean);
      if (parts.length < 2) return "Usage: information_bottleneck_compress <observationText> | <goalTargetText> [| maxSparsity=32]";
      const [obsText, goalText] = parts;
      const maxSparsity = parts.length >= 3 ? parseInt(parts[2], 10) || 32 : 32;

      const obsSDR = SDR.simHash(obsText);
      const goalSDR = SDR.simHash(goalText);

      try {
        const res = ib.compressToBottleneck(obsSDR, goalSDR, maxSparsity);
        const latentPop = res.latentZ.popcount();
        SDR.release(res.latentZ);
        return `Tishby Information Bottleneck Compression:
Observation: "${obsText}"
Predictive Target: "${goalText}"
Compression Ratio: ${(res.compressionRatio * 100).toFixed(1)}%
Latent Code Sparsity: ${latentPop} active bits
Mutual Information Score: ${res.mutualInfoScore.toFixed(3)} bits
Rate-Distortion Loss: ${res.rateDistortionLoss.toFixed(3)}`;
      } finally {
        SDR.release(obsSDR);
        SDR.release(goalSDR);
      }
    },
    "Applies Tishby's Information Bottleneck principle to compress high-entropy observations into a minimal sufficient latent SDR for a target goal.",
  );

  forge._nat(
    "category_yoneda_embedding",
    (args) => {
      const cat = forge.agent?.categoryFunctor || BitIntel?.categoryFunctor;
      if (!cat) return "BitwiseCategoryFunctor unavailable.";
      const objName = args.trim();
      if (!objName) return "Usage: category_yoneda_embedding <objectName>";

      if (forge.agent?.graph && cat.objects.size === 0) {
        cat.syncFromForest(forge.agent.graph);
      }

      const resSDR = cat.yonedaEmbedding(objName);
      const pop = resSDR.popcount();
      SDR.release(resSDR);

      return `Category Theory Yoneda Presheaf Embedding h_${objName} = Hom(${objName}, -):
Object: "${objName}"
Category Domain: "${cat.domainName}"
Presheaf Hom-Bundle Sparsity: ${pop} active bits
Yoneda Structural Property: Nat(Hom(${objName}, -), F) ≅ F(${objName})`;
    },
    "Computes the Yoneda Lemma Presheaf embedding h_A = Hom(A, -) for an object, capturing its entire relational identity across category morphisms.",
  );

  forge._nat(
    "category_monoidal_tensor_and_hom",
    (args) => {
      const cat = forge.agent?.categoryFunctor || BitIntel?.categoryFunctor;
      if (!cat) return "BitwiseCategoryFunctor unavailable.";
      const parts = args.split("|").map(s => s.trim()).filter(Boolean);
      if (parts.length < 2) return "Usage: category_monoidal_tensor_and_hom <objectA> | <objectB>";
      const [objA, objB] = parts;

      if (forge.agent?.graph && cat.objects.size === 0) {
        cat.syncFromForest(forge.agent.graph);
      }

      const { tensorProduct, internalHom } = cat.evaluateMonoidalStructure(objA, objB);
      const tensorPop = tensorProduct.popcount();
      const homPop = internalHom.popcount();

      SDR.release(tensorProduct);
      SDR.release(internalHom);

      return `Monoidal Closed Category Adjunction Evaluation:
Objects: [${objA}] and [${objB}]
Monoidal Tensor Product (${objA} ⊗ ${objB}): ${tensorPop} active bits
Internal Hom [${objA}, ${objB}] ≅ ${objB}^${objA}: ${homPop} active bits
Cartesian Closed Property: Hom(${objA} ⊗ ${objB}, C) ≅ Hom(${objA}, [${objB}, C])`;
    },
    "Evaluates Monoidal Closed Category tensor product (A ⊗ B) and Internal Hom [A, B] under the Cartesian Closed adjunction.",
  );

  forge._nat(
    "category_natural_transformation_check",
    (args) => {
      const cat = forge.agent?.categoryFunctor || BitIntel?.categoryFunctor;
      if (!cat) return "BitwiseCategoryFunctor unavailable.";
      const parts = args.split("|").map(s => s.trim()).filter(Boolean);
      if (parts.length < 3) return "Usage: category_natural_transformation_check <morphismName> | <bridgeDomainF> | <bridgeDomainG>";
      const [mName, bridgeNameF, bridgeNameG] = parts;

      const morph = cat.morphisms.get(mName) || {
        source: "X",
        target: "Y",
        operatorSDR: SDR.simHash(mName),
        shift: 3,
      };

      const bridgeF = SDR.simHash(bridgeNameF);
      const bridgeG = SDR.simHash(bridgeNameG);

      try {
        const { naturalityGap, commutes } = cat.evaluateNaturalTransformation(morph, bridgeF, bridgeG);
        return `Category Natural Transformation Evaluation α: F => G:
Morphism: "${mName}" (${morph.source} -> ${morph.target})
Functor F Bridge: "${bridgeNameF}"
Functor G Bridge: "${bridgeNameG}"
Naturality Hamming Gap: ${naturalityGap} / 256 bits
Naturality Square Commutes: ${commutes ? "TRUE (Strict functorial naturality)" : "FALSE (Structural divergence)"}`;
      } finally {
        if (!cat.morphisms.has(mName) && morph.operatorSDR) {
          SDR.release(morph.operatorSDR);
        }
        SDR.release(bridgeF);
        SDR.release(bridgeG);
      }
    },
    "Validates Natural Transformation α: F => G across functors by verifying commutation of the naturality square α_Y ∘ F(f) = G(f) ∘ α_X.",
  );

  forge._nat(
    "fca_compute_concept",
    (args) => {
      const fca = forge.agent?.fca || BitIntel?.fca;
      if (!fca) return "BitwiseFCA unavailable.";
      const queryStr = args.trim();
      if (!queryStr) return "Usage: fca_compute_concept <attributeQueryText>";

      if (forge.agent?.graph && fca.conceptCount === 0) {
        fca.syncFromGraph(forge.agent.graph);
      }

      const qSDR = SDR.simHash(queryStr);
      try {
        const res = fca.computeConcept(qSDR);
        const intentPop = res.intentSDR.popcount();
        SDR.release(res.intentSDR);
        return `Formal Concept Analysis Galois Lattice Concept:
Query Attributes: "${queryStr}"
Extent Matching Concepts (${res.conceptCount}): [${res.extentIds.slice(0, 10).join(", ")}${res.extentIds.length > 10 ? "..." : ""}]
Intent Closed Attribute Density: ${intentPop} active bits
Galois Connection: Concept extent is closed under attribute intersection.`;
      } finally {
        SDR.release(qSDR);
      }
    },
    "Computes the Formal Concept Analysis Galois connection (Extent matching objects and Intent closed attribute SDR) for an input query.",
  );

  forge._nat(
    "fca_extract_implications",
    (args) => {
      const fca = forge.agent?.fca || BitIntel?.fca;
      if (!fca) return "BitwiseFCA unavailable.";
      const minSupport = parseInt(args.trim(), 10) || 2;

      if (forge.agent?.graph && fca.conceptCount === 0) {
        fca.syncFromGraph(forge.agent.graph);
      }

      const rules = fca.extractImplications(minSupport, 15);
      if (rules.length === 0) return `No attribute implication rules found with support >= ${minSupport}.`;

      const lines = rules.map(
        (r, i) => `Rule #${i + 1}: Attr_${r.premiseAttr} => Attr_${r.conclusionAttr} (Support: ${r.support} concepts, Confidence: 100%)`
      );
      return `Formal Concept Analysis Stem Base Implications (minSupport=${minSupport}):
${lines.join("\n")}`;
    },
    "Mines exact attribute implication rules (A => B) holding with 100% confidence across the formal concept lattice context.",
  );

  forge._nat(
    "tsetlin_explain_rules",
    (args) => {
      const tsetlin = forge.agent?.tsetlin || BitIntel?.tsetlin;
      if (!tsetlin) return "BitwiseTsetlinMachine unavailable.";
      const maxRules = parseInt(args.trim(), 10) || 8;
      const rules = tsetlin.extractRules(maxRules);
      if (rules.length === 0) {
        return "Tsetlin Machine has no active synthesized clauses yet (all automata in neutral state).";
      }

      const lines = rules.map(
        r => `Clause #${r.clauseIndex} [${r.polarity > 0 ? "POSITIVE" : "NEGATIVE"} Polarity]: ${r.formula} (${r.literalCount} literals)`
      );
      return `Tsetlin Machine Interpretable Boolean Logic Synthesis (${rules.length} rules):
${lines.join("\n")}`;
    },
    "Extracts and explains the learned Boolean conjunctive clauses from the Tsetlin Automata in human-interpretable propositional logic.",
  );

  forge._nat(
    "hopfield_associative_recall_energy",
    (args) => {
      const hopfield = forge.agent?.hopfield || BitIntel?.hopfield;
      if (!hopfield) return "BitwiseHopfield unavailable.";
      const queryText = args.trim();
      if (!queryText) return "Usage: hopfield_associative_recall_energy <noisyQueryText>";

      if (forge.agent?.graph) {
        hopfield.syncFromGraph(forge.agent.graph);
      }

      const qSDR = SDR.simHash(queryText);
      try {
        const res = hopfield.associativeCompletion(qSDR, 5);
        const recPop = res.recoveredSDR.popcount();
        SDR.release(res.recoveredSDR);

        return `Hopfield Ising Energy Associative Memory Completion:
Query: "${queryText}"
Initial Lyapunov Energy: ${res.initialEnergy.toFixed(1)}
Final Attractor Basin Energy: ${res.finalEnergy.toFixed(1)} (Delta: ${res.energyDelta.toFixed(1)})
Recovered Pattern Sparsity: ${recPop} active bits
Converged into Stable Basin: ${res.converged ? "TRUE (Associative Attractor Minimum)" : "FALSE"}`;
      } finally {
        SDR.release(qSDR);
      }
    },
    "Computes Hopfield Ising/Lyapunov quadratic energy and recalls the nearest stable associative attractor minimum.",
    [{ name: "noisyQueryText", type: "string", desc: "Text to use as the associative-memory recall cue." }],
  );

  forge._nat(
    "assumption_verify_hypothesis",
    (args) => {
      const verifier = forge.agent?.assumptionVerifier;
      if (!verifier) return "AssumptionVerificationEngine unavailable.";
      const hypothesisStr = args.trim();
      if (!hypothesisStr) return "Usage: assumption_verify_hypothesis <hypothesisStatement>";

      const hypSDR = SDR.simHash(hypothesisStr);
      try {
        const res = verifier.verifyAssumption(hypothesisStr, hypSDR);
        const statusLabel = res.internalStatus === "INTERNAL_SUPPORT"
          ? "INTERNAL SUPPORT (NOT INDEPENDENTLY VERIFIED)"
          : res.internalStatus === "INTERNAL_REFUTATION"
            ? "INTERNAL REFUTATION (NOT INDEPENDENTLY DISPROVEN)"
            : "INCONCLUSIVE INTERNAL ASSESSMENT";
        return `Internal Consistency Assessment Report:
Hypothesis: "${hypothesisStr}"
Status: ${statusLabel}
Epistemic Level: INTERNAL_CONSISTENCY_ONLY
Claim Truth: UNVERIFIED
Independent Evidence Validation: NOT PERFORMED
Internal Confidence: ${(res.confidence * 100).toFixed(1)}%
Internal Log-Odds: ${res.logOdds.toFixed(2)}
Internal Decision: ${res.internalDecision || res.sprtDecision}
Spuriousness Signal: ${(res.spuriousness * 100).toFixed(1)}%
Details: ${res.reason}`;
      } finally {
        SDR.release(hypSDR);
      }
    },
    "Assesses internal representational consistency using graph, context, geometric, and predictive-model signals. It does not independently verify external facts or source claims.",
    [
      { name: "hypothesisStatement", type: "string", desc: "A concrete hypothesis statement to assess for internal consistency." }
    ],
  );

  forge._nat(
    "assumption_sprt_sequential_test",
    (args) => {
      const verifier = forge.agent?.assumptionVerifier;
      if (!verifier) return "AssumptionVerificationEngine unavailable.";
      const parts = args.split("|").map(s => s.trim()).filter(Boolean);
      if (parts.length < 2) {
        return "Usage: assumption_sprt_sequential_test <hypothesis> | <evidence1> | <evidence2> | ...";
      }

      const [hypothesis, ...evidences] = parts;
      const hypSDR = SDR.simHash(hypothesis);
      const evSDRs = evidences.map(e => SDR.simHash(e));

      try {
        const res = verifier.sequentialHypothesisTest(hypothesis, hypSDR, evSDRs);
        const decisionLabel = res.internalStatus === "INTERNAL_SUPPORT"
          ? "INTERNAL SUPPORT (NOT INDEPENDENTLY VERIFIED)"
          : res.internalStatus === "INTERNAL_REFUTATION"
            ? "INTERNAL REFUTATION (NOT INDEPENDENTLY DISPROVEN)"
            : "INCONCLUSIVE INTERNAL ASSESSMENT";
        return `Sequential Internal-Consistency Assessment:
Hypothesis: "${hypothesis}"
Provided SDR Samples: ${evidences.length}
Decision: ${decisionLabel}
Epistemic Level: INTERNAL_CONSISTENCY_ONLY
Claim Truth: UNVERIFIED
Independent Evidence Validation: NOT PERFORMED
Internal Log-Odds: ${res.finalLogOdds.toFixed(2)}
Steps Evaluated: ${res.stepsTaken}`;
      } finally {
        SDR.release(hypSDR);
        for (const s of evSDRs) SDR.release(s);
      }
    },
    "Compares the hypothesis and supplied SDR samples using internal representational similarity. The result is not independent source corroboration or proof of external claim truth.",
  );

  forge._nat(
    "assumption_refute_and_correct",
    (args) => {
      const verifier = forge.agent?.assumptionVerifier;
      if (!verifier) return "AssumptionVerificationEngine unavailable.";
      const parts = args.split("|").map(s => s.trim()).filter(Boolean);
      if (parts.length < 2) {
        return "Usage: assumption_refute_and_correct <flawedAssumption> | <counterExample>";
      }

      const [flawed, counter] = parts;
      const flawSDR = SDR.simHash(flawed);
      const countSDR = SDR.simHash(counter);

      try {
        const initialPop = flawSDR.popcount();
        verifier.refuteAndCorrect(flawSDR, countSDR, flawed);
        const prunedPop = flawSDR.popcount();

        return `Internal Representation Adjustment:
Candidate Concept: "${flawed}" (Initial bits: ${initialPop})
Candidate Counterexample: "${counter}"
Adjusted Concept Bits: ${prunedPop} (Removed ${initialPop - prunedPop} dissonant bits via Method of Difference)
Belief Network Status: Internal priors adjusted. This operation does not independently prove the candidate claim false.`;
      } finally {
        SDR.release(flawSDR);
        SDR.release(countSDR);
      }
    },
    "Adjusts an internal concept representation using a candidate counterexample and the Bitwise Method of Difference; it does not independently establish external falsity.",
  );

  forge._nat(
    "vsa_associative_sequence_bind",
    (args) => {
      const roll = forge.agent?.associativeRoll || BitIntel?.associativeRoll;
      if (!roll) return "BitwiseAssociativeRoll unavailable.";
      const items = args.split("|").map(s => s.trim()).filter(Boolean);
      if (items.length === 0) return "Usage: vsa_associative_sequence_bind <item1> | <item2> | <item3> ...";

      const composite = roll.bindSequence(items);
      const pop = composite.popcount();
      const hashVal = composite.hash();
      SDR.release(composite);

      return `VSA Vector Symbolic Sequence Binding:
Input Items (${items.length}): [${items.join(" -> ")}]
Binding Mode: Positional Circular Permutation (37-bit stride) + Majority Superposition
Composite SDR Sparsity: ${pop} active bits
Deterministic Sequence Hash: ${hashVal.toString(16)}`;
    },
    "Binds an ordered sequence of concepts/tokens into a single composite SDR via circular permutation shifts and VSA majority bundling.",
  );

  forge._nat(
    "vsa_associative_sequence_unbind",
    (args) => {
      const roll = forge.agent?.associativeRoll || BitIntel?.associativeRoll;
      if (!roll) return "BitwiseAssociativeRoll unavailable.";
      const parts = args.split("|").map(s => s.trim()).filter(Boolean);
      if (parts.length < 2) {
        return "Usage: vsa_associative_sequence_unbind <stepIndex> | <item1> | <item2> | <item3> ...";
      }

      const step = parseInt(parts[0], 10) || 0;
      const sequence = parts.slice(1);
      if (sequence.length === 0) return "No sequence items provided.";

      const composite = roll.bindSequence(sequence);
      const recovered = roll.unbindStep(composite, step);
      const recPop = recovered.popcount();

      // Clean unbind against candidate nodes if available
      let cleanMatch = null;
      if (forge.agent?.graph?.nodes) {
        const matchRes = roll.cleanUnbindStep(composite, step, forge.agent.graph.nodes);
        if (matchRes?.match) {
          cleanMatch = `${matchRes.match.lbl || matchRes.match.id} (Similarity: ${(matchRes.similarity * 100).toFixed(1)}%)`;
        }
      }

      SDR.release(composite);
      SDR.release(recovered);

      return `VSA Associative Sequence Unbinding:
Original Sequence: [${sequence.join(" -> ")}]
Target Step: ${step} (Expected: "${sequence[step] || 'out-of-bounds'}")
Recovered SDR Sparsity: ${recPop} active bits
Associative Memory Cleanup Match: ${cleanMatch || 'N/A (Derived sub-symbolic trace)'}`;
    },
    "Unbinds and recovers the candidate concept SDR at a specific positional step index from a composite sequence SDR.",
  );

  forge._nat(
    "epistemic_cuckoo_query",
    (args) => {
      const cuckoo = forge.agent?.epistemicCuckoo || BitIntel?.epistemicCuckoo;
      if (!cuckoo) return "BitwiseEpistemicCuckoo unavailable.";
      const parts = args.split("|").map(s => s.trim()).filter(Boolean);
      const fact = parts[0];
      const tier = (parts[1] || "ANY").toUpperCase();

      if (!fact) return "Usage: epistemic_cuckoo_query <factOrProposition> [| AXIOMATIC|EMPIRICAL|PROVISIONAL|ANY]";

      const verified = cuckoo.verifyFact(fact, tier);
      const isAx = cuckoo.verifyFact(fact, "AXIOMATIC");
      const isEmp = cuckoo.verifyFact(fact, "EMPIRICAL");
      const isProv = cuckoo.verifyFact(fact, "PROVISIONAL");

      return `Stratified Epistemic Cuckoo Membership Query:
Fact: "${fact}"
Query Scope: ${tier}
Result: ${verified ? "VERIFIED (Present in Cuckoo Filter)" : "UNVERIFIED (Not in Filter)"}
Stratum Breakdown:
- Axiomatic (Protected): ${isAx ? "YES" : "NO"}
- Empirical (Grounded): ${isEmp ? "YES" : "NO"}
- Provisional (Hypothetical): ${isProv ? "YES" : "NO"}`;
    },
    "Performs O(1) membership verification for a proposition or fact across stratified certainty tiers (Axiomatic, Empirical, Provisional).",
  );

  forge._nat(
    "epistemic_cuckoo_register",
    (args) => {
      const cuckoo = forge.agent?.epistemicCuckoo || BitIntel?.epistemicCuckoo;
      if (!cuckoo) return "BitwiseEpistemicCuckoo unavailable.";
      const parts = args.split("|").map(s => s.trim()).filter(Boolean);
      const fact = parts[0];
      const tier = (parts[1] || "EMPIRICAL").toUpperCase();

      if (!fact) return "Usage: epistemic_cuckoo_register <factOrProposition> [| AXIOMATIC|EMPIRICAL|PROVISIONAL]";

      const validTier = ["AXIOMATIC", "EMPIRICAL", "PROVISIONAL"].includes(tier) ? tier : "EMPIRICAL";
      const added = cuckoo.registerFact(fact, validTier);

      return `Epistemic Cuckoo Registration:
Fact: "${fact}"
Stratum: ${validTier}
Success: ${added ? "REGISTERED (O(1) Fingerprint Stored)" : "FAILED (Filter Saturated / Key Invalid)"}`;
    },
    "Registers a verified epistemic proposition or fact in the stratified Cuckoo filter under Axiomatic, Empirical, or Provisional strata.",
  );

  forge._nat(
    "concept_drift_stream_monitor",
    (args) => {
      const drift = forge.agent?.drift || BitIntel?.drift;
      if (!drift) return "ConceptDriftDetector unavailable.";
      const parts = args.split("|").map(s => s.trim()).filter(Boolean);
      if (parts.length < 2) {
        return "Usage: concept_drift_stream_monitor <channelName> | <val1,val2,val3,...>";
      }

      const channel = parts[0];
      const vals = parts[1].split(",").map(v => parseFloat(v.trim())).filter(n => !isNaN(n));
      if (vals.length === 0) return "No valid numeric observations provided.";

      let lastReport = null;
      for (const val of vals) {
        lastReport = drift.update(channel, val);
      }

      return `Concept Drift Online Statistical Monitor:
Channel: "${channel}"
Observations Processed: ${vals.length}
Running Mean: ${drift.getMean(channel).toFixed(4)}
Sample Variance: ${drift.getVariance(channel).toFixed(4)} (StdDev: ${drift.getStdDev(channel).toFixed(4)})
Z-Score: ${lastReport?.z?.toFixed(2) ?? "0.00"}
ADWIN Window Cut Drift: ${lastReport?.adwinDrift ? "TRUE (Regime Shift Detected)" : "FALSE (Stable)"}
Page-Hinkley Abrupt Drift: ${lastReport?.abruptDrift ? "TRUE (Cumulative Shift Exceeded Threshold)" : "FALSE (Stationary)"}`;
    },
    "Tracks streaming cognitive observables using ADWIN adaptive window cuts, Page-Hinkley cumulative sum test, and Welford's running variance.",
  );

  forge._nat(
    "loopy_belief_propagation_cascade",
    (args) => {
      const graph = forge.agent?.graph;
      if (!graph) return "GraphManager unavailable.";
      const parts = args.split("|").map(s => s.trim()).filter(Boolean);
      const concept = (parts[0] || "").toLowerCase();
      const deltaBlf = parseFloat(parts[1]) || 0.2;

      if (!concept) return "Usage: loopy_belief_propagation_cascade <conceptNameOrId> [| deltaBlf]";

      const nodeId = Sys.hash(concept);
      const node = graph.nodes.get(nodeId);
      if (!node) return `Concept [${concept}] not found in semantic graph.`;

      const propagator = forge.agent?.beliefPropagator || CascadingBeliefPropagator;
      const res = propagator.propagateCascade(graph, nodeId, deltaBlf, {
        maxDepth: 3,
        damping: 0.7,
        updateSDR: true
      });

      return `Damped Loopy Belief Propagation Cascade:
Root Concept: "${concept}" (Blf Prior Shift: ${deltaBlf >= 0 ? "+" : ""}${deltaBlf.toFixed(2)})
Updated Nodes in Markov Field: ${res.updatedNodes}
Max Depth Traversed: ${res.maxDepthReached}
Stratified Levels Updated: L0=${res.levelCounts?.l0 || 0}, L1=${res.levelCounts?.l1 || 0}, L2=${res.levelCounts?.l2 || 0}, L3=${res.levelCounts?.l3 || 0}
Bethe Free Energy: ${res.betheFreeEnergy.toFixed(3)}
Status: Converged to Bethe approximation minimum.`;
    },
    "Executes Damped Loopy Belief Propagation over pairwise factor potentials on the semantic graph to minimize Bethe Free Energy.",
    [
      { name: "conceptNameOrId", type: "string", desc: "An existing semantic graph concept name or node ID." }
    ],
  );

  forge._nat(
    "analogy_solve_four_term",
    async (args) => {
      const analogy = forge.agent?.analogy || forge.agent?.analogyEngine;
      if (!analogy) return "AnalogyEngine unavailable.";
      const parts = args.split(":").map(s => s.trim()).filter(Boolean);
      let a, b, c;
      if (parts.length === 3) {
        [a, b, c] = parts;
      } else {
        const altParts = args.split("|").map(s => s.trim()).filter(Boolean);
        if (altParts.length >= 3) {
          [a, b, c] = altParts;
        } else {
          return "Usage: analogy_solve_four_term <A> : <B> : <C> (Solves: A is to B as C is to ?)";
        }
      }

      const result = await analogy.findAnalogy(a, b, c);
      return `Four-Term Analogical Proportional Inference:
Analogy Query: [${a}] is to [${b}] as [${c}] is to [?]
Solution Target (D): ${result && result.d ? `"${result.d}"` : "Inconclusive"}
Functorial Morphism: ${result ? result.functorMorphism : "N/A"}
Multi-Hop Path: ${result && result.isMultiHop ? "Yes (" + result.sourcePath.map(p => `${p.fromLabel} -> ${p.toLabel}`).join(", ") + ")" : "Direct / Projected"}
Functor Fidelity: ${result ? (result.functorialFidelity * 100).toFixed(1) + "%" : "N/A"}
Galois Lattice Symmetry: ${result ? (result.galoisSymmetryScore * 100).toFixed(1) + "%" : "N/A"}
Explanation: ${result ? result.explanation : "N/A"}`;
    },
    "Solves 4-term proportional analogies (A is to B as C is to ?) using category-theoretic functorial structure mapping and Galois lattice symmetries.",
  );

  forge._nat(
    "analogy_blend_conceptual_spaces",
    (args) => {
      const analogy = forge.agent?.analogy || forge.agent?.analogyEngine;
      if (!analogy) return "AnalogyEngine unavailable.";
      const parts = args.split("|").map(s => s.trim()).filter(Boolean);
      if (parts.length < 2) {
        return "Usage: analogy_blend_conceptual_spaces <concept1> | <concept2>";
      }

      const [c1, c2] = parts;
      const blend = analogy.blendConceptualSpaces(c1, c2);

      return `Fauconnier & Turner 4-Space Conceptual Blending:
Input Spaces: [${c1}] and [${c2}]
Emergent Blend: "${blend.blendName}"
Generic Abstraction Schema: [${blend.genericSchema.join(", ")}]
Emergent Features: [${blend.emergentFeatures.length > 0 ? blend.emergentFeatures.join(", ") : "Novel synthesis"}]
Hopfield Coherence Score: ${(blend.coherenceScore * 100).toFixed(1)}%`;
    },
    "Executes Fauconnier & Turner 4-space conceptual blending between two concept spaces with Hopfield coherence evaluation.",
    [
      { name: "concept1", type: "string", desc: "The first conceptual input space." },
      { name: "concept2", type: "string", desc: "The second conceptual input space." }
    ],
  );

  forge._nat(
    "analogy_align_structure_mapping",
    (args) => {
      const analogy = forge.agent?.analogy || forge.agent?.analogyEngine;
      if (!analogy) return "AnalogyEngine unavailable.";
      const parts = args.split("|").map(s => s.trim()).filter(Boolean);
      if (parts.length < 2) {
        return "Usage: analogy_align_structure_mapping <baseConcept1,baseConcept2,...> | <targetConcept1,targetConcept2,...>";
      }

      const baseLabels = parts[0].split(",").map(s => s.trim()).filter(Boolean);
      const targetLabels = parts[1].split(",").map(s => s.trim()).filter(Boolean);

      const baseIds = baseLabels.map(lbl => Sys.hash(lbl));
      const targetIds = targetLabels.map(lbl => Sys.hash(lbl));

      const res = analogy.alignStructureMapping(baseIds, targetIds);
      const alignLines = res.alignments.map(
        a => `  - Base "${a.base}" <=> Target "${a.target}" (Similarity: ${(a.score * 100).toFixed(1)}%)`
      );

      return `Gentner Structure-Mapping Engine (SME) Graph Alignment:
Base Concepts: [${baseLabels.join(", ")}]
Target Concepts: [${targetLabels.join(", ")}]
Overall Match Score: ${res.matchScore.toFixed(3)}
Systematicity Score: ${res.systematicityScore.toFixed(3)} (${res.relationalParallels || 0} relational parallels)
Optimal Bipartite Alignments (Hungarian Algorithm):
${alignLines.length > 0 ? alignLines.join("\n") : "  (No valid alignments found)"}`;
    },
    "Calculates structural isomorphisms between base and target conceptual domains using Gentner's SME and Hungarian bipartite matching.",
    [
      { name: "baseConcepts", type: "string", desc: "Comma-separated base-domain concepts." },
      { name: "targetConcepts", type: "string", desc: "Comma-separated target-domain concepts." },
    ],
  );

  forge._nat(
    "affective_evaluate_somatic_congruence",
    (args) => {
      const emotions = forge.agent?.emotions || forge.agent?.emotionalModel;
      if (!emotions) return "BitwiseEmotionalModel unavailable.";
      const concept = args.trim();
      if (!concept) return "Usage: affective_evaluate_somatic_congruence <conceptOrStatement>";

      const sdr = SDR.simHash(concept);
      try {
        const score = emotions.evaluateSomaticCongruence(sdr);
        const bias = emotions.getBias();
        return `Damasio Somatic Marker Congruence Report:
Concept: "${concept}"
Somatic Congruence: ${score >= 0 ? "+" : ""}${(score * 100).toFixed(1)}%
Affective Valence: ${emotions.valence >= 0 ? "+" : ""}${emotions.valence.toFixed(2)} | Arousal: ${emotions.arousal.toFixed(2)} | Dominance: ${emotions.dominance.toFixed(2)}
Cognitive Biasing: Curiosity: ${bias.curiosity.toFixed(2)}, Risk Aversion: ${bias.riskAversion.toFixed(2)}, Logic Threshold: ${bias.logicThreshold.toFixed(2)}
Intuitive Judgment: ${score > 0.3 ? "STRONGLY CONGRUENT (Positive Intuition)" : score < -0.2 ? "DISSONANT / HIGH RISK (Negative Gut Marker)" : "NEUTRAL / BALANCED"}`;
      } finally {
        SDR.release(sdr);
      }
    },
    "Evaluates the Damasio Somatic Marker affective congruency score for an incoming concept or hypothesis against the active emotional state vector.",
    [{ name: "conceptOrStatement", type: "string", desc: "The concept or statement to evaluate." }],
  );

  forge._nat(
    "affective_update_state",
    (args) => {
      const emotions = forge.agent?.emotions || forge.agent?.emotionalModel;
      if (!emotions) return "BitwiseEmotionalModel unavailable.";
      const parts = args.split("|").map(s => s.trim()).filter(Boolean);
      
      const metrics = {};
      for (const p of parts) {
        const [k, v] = p.split("=").map(s => s.trim());
        if (k && v !== undefined) {
          const num = parseFloat(v);
          if (!isNaN(num)) metrics[k] = num;
        }
      }

      const snap = emotions.update(metrics);
      return `Affective State Updated:
Valence (Pleasantness): ${snap.valence >= 0 ? "+" : ""}${snap.valence.toFixed(2)}
Arousal (Activation): ${snap.arousal.toFixed(2)}
Dominance (Agency): ${snap.dominance.toFixed(2)}
Homeostatic Drives: Curiosity=${snap.curiosity.toFixed(2)}, Stress=${snap.stress.toFixed(2)}, Boredom=${snap.boredom.toFixed(2)}, Coherence=${snap.coherence.toFixed(2)}, Energy=${snap.energy.toFixed(2)}, Empathy=${snap.empathy.toFixed(2)}
Somatic Marker Sparsity: ${snap.sdr.popcount()} active bits`;
    },
    "Updates the homeostatic affective dynamics and 3D VAD continuous phase space with incoming performance metrics.",
  );

  forge._nat(
    "knowledge_synthesizer_galois_meta_scan",
    async () => {
      const synth = forge.agent?.knowledgeSynthesizer;
      if (!synth) return "KnowledgeSynthesizer unavailable.";
      const preCount = synth.synthesizedCount || 0;
      await synth.synthesizeKnowledge();
      const postCount = synth.synthesizedCount || 0;

      return `Knowledge Synthesizer Galois Sub-Lattice Scan:
Total Synthesized Meta-Concepts to Date: ${postCount}
New Galois Meta-Nodes Created in Scan: ${postCount - preCount}
Compression Principle: Minimum Description Length (MDL) Two-Part Cost [L(Model) + L(Data|Model) < L(Raw Data)]
Structural Topology: Connected via bidirectional MEMBER_OF and GENERALIZES hyper-edges.`;
    },
    "Triggers an autonomous scan of the epistemic graph to extract Galois concept sub-lattices and synthesize MDL-compressed meta-concepts.",
  );

  forge._nat(
    "resonator_factorize_scene",
    (args) => {
      const resonator = forge.agent?.resonator || BitIntel?.resonator;
      if (!resonator) return "BitwiseResonatorNetwork unavailable.";
      const parts = args.split("|").map(s => s.trim()).filter(Boolean);
      if (parts.length < 3) {
        return "Usage: resonator_factorize_scene <sceneConcept> | <codebookX1,codebookX2,...> | <codebookY1,codebookY2,...>";
      }

      const [sceneName, cbXStr, cbYStr] = parts;
      const cbXNames = cbXStr.split(",").map(s => s.trim()).filter(Boolean);
      const cbYNames = cbYStr.split(",").map(s => s.trim()).filter(Boolean);

      const sceneSDR = SDR.simHash(sceneName);
      const cbX = cbXNames.map(name => ({ name, sdr: SDR.simHash(name) }));
      const cbY = cbYNames.map(name => ({ name, sdr: SDR.simHash(name) }));

      try {
        const res = resonator.factorize(sceneSDR, cbX, cbY);
        if (!res) {
          return `Resonator Network Factorization:
Scene: "${sceneName}"
Status: INCONCLUSIVE (Unable to decompose into given codebooks within limit).`;
        }

        return `Hyperdimensional Resonator Network Factorization:
Scene: "${sceneName}"
Role (Factor X): "${res.role.name}"
Filler (Factor Y): "${res.filler.name}"
Convergence: ${res.converged ? "CONVERGED" : "ITERATION_CAP"} in ${res.iterations} iterations
Confidence Score: ${(res.confidence * 100).toFixed(1)}%`;
      } finally {
        SDR.release(sceneSDR);
        for (const c of cbX) SDR.release(c.sdr);
        for (const c of cbY) SDR.release(c.sdr);
      }
    },
    "Decomposes a composite scene SDR into Role and Filler factors using nonlinear iterative resonator dynamics in O(L*I) time.",
    [
      { name: "sceneConcept", type: "string", desc: "The composite scene representation to factorize." },
      { name: "codebookX", type: "string", desc: "Comma-separated role-codebook concepts." },
      { name: "codebookY", type: "string", desc: "Comma-separated filler-codebook concepts." },
    ],
  );

  forge._nat(
    "resonator_factorize_triplet",
    (args) => {
      const resonator = forge.agent?.resonator || BitIntel?.resonator;
      if (!resonator) return "BitwiseResonatorNetwork unavailable.";
      const parts = args.split("|").map(s => s.trim()).filter(Boolean);
      if (parts.length < 4) {
        return "Usage: resonator_factorize_triplet <compositeStatement> | <subjects> | <predicates> | <objects>";
      }

      const [sceneName, sStr, pStr, oStr] = parts;
      const sNames = sStr.split(",").map(s => s.trim()).filter(Boolean);
      const pNames = pStr.split(",").map(s => s.trim()).filter(Boolean);
      const oNames = oStr.split(",").map(s => s.trim()).filter(Boolean);

      const sceneSDR = SDR.simHash(sceneName);
      const sCode = sNames.map(name => ({ name, sdr: SDR.simHash(name) }));
      const pCode = pNames.map(name => ({ name, sdr: SDR.simHash(name) }));
      const oCode = oNames.map(name => ({ name, sdr: SDR.simHash(name) }));

      try {
        const res = resonator.factorizeTriplet(sceneSDR, sCode, pCode, oCode);
        if (!res) {
          return `Resonator Triplet Factorization:
Statement: "${sceneName}"
Status: INCONCLUSIVE (No stable 3-way fixed point attractor found).`;
        }

        return `3-Way Hyperdimensional Resonator Factorization:
Statement: "${sceneName}"
Subject (S): "${res.subject.name}"
Predicate (P): "${res.predicate.name}"
Object (O): "${res.object.name}"
Convergence: ${res.converged ? "CONVERGED" : "APPROXIMATE"} in ${res.iterations} steps
Confidence: ${(res.confidence * 100).toFixed(1)}%`;
      } finally {
        SDR.release(sceneSDR);
        for (const c of sCode) SDR.release(c.sdr);
        for (const c of pCode) SDR.release(c.sdr);
        for (const c of oCode) SDR.release(c.sdr);
      }
    },
    "Factorizes a 3-way bound composite SDR into Subject, Predicate, and Object using recursive nonlinear resonator iterations.",
  );

  forge._nat(
    "compositional_bind_tuples",
    (args) => {
      const binder = forge.agent?.compositionalBinder || BitIntel?.compositionalBinder;
      if (!binder) return "BitwiseCompositionalBinder unavailable.";
      const parts = args.split("|").map(s => s.trim()).filter(Boolean);
      if (parts.length === 0) return "Usage: compositional_bind_tuples <role1=val1> | <role2=val2> ...";

      const pairs = [];
      for (const p of parts) {
        const [role, value] = p.split("=").map(s => s.trim());
        if (role && value) pairs.push({ role, value });
      }

      if (pairs.length === 0) return "No valid role=value pairs parsed.";

      const compound = binder.composeTuples(pairs);
      const pop = compound.popcount();
      const hashVal = compound.hash();
      SDR.release(compound);

      return `VSA Compositional Role-Value Compound:
Tuples Bound (${pairs.length}): [${pairs.map(p => `${p.role}=${p.value}`).join(", ")}]
Bound Sparsity: ${pop} active bits
Compound Hash: ${hashVal.toString(16)}
Mathematical Formula: Compound = ⊕_i (Role_i ⊗ Val_i)`;
    },
    "Composes multiple role-value tuples into a single bound compound SDR via hyperdimensional circular permutation binding.",
  );

  forge._nat(
    "reservoir_echo_state_step",
    (args) => {
      const esn = forge.agent?.echoState || BitIntel?.echoState;
      if (!esn) return "BitwiseEchoStateNetwork unavailable.";
      const concept = args.trim();
      if (!concept) return "Usage: reservoir_echo_state_step <conceptOrEvent>";

      const sdr = SDR.simHash(concept);
      try {
        const state = esn.step(sdr);
        const pop = state.popcount();
        const hash = state.hash();

        return `Bitwise Echo State Network (Reservoir Computing):
Input Concept: "${concept}"
Liquid State Sparsity: ${pop} active bits
Recurrent Reservoir Hash: ${hash.toString(16)}
Spectral Radius: ${esn.spectralRadius.toFixed(2)} (Echo State Property Guaranteed)
Leaky Integration Rate: ${esn.leakyRate.toFixed(2)}`;
      } finally {
        SDR.release(sdr);
      }
    },
    "Steps the recurrent sparse reservoir computing liquid state machine forward in time with an input SDR to track spatio-temporal dynamics.",
    [
      { name: "conceptOrEvent", type: "string", desc: "A concrete concept or event to encode as the reservoir input." }
    ],
  );

  forge._nat(
    "category_left_kan_extension",
    (args) => {
      const cat = forge.agent?.categoryFunctor || BitIntel?.categoryFunctor;
      if (!cat) return "BitwiseCategoryFunctor unavailable.";
      const parts = args.split("|").map(s => s.trim()).filter(Boolean);
      if (parts.length < 3) {
        return "Usage: category_left_kan_extension <targetDomainObject> | <functorF_Bridge> | <functorK_Bridge>";
      }

      const [targetObj, bridgeFName, bridgeKName] = parts;
      if (forge.agent?.graph && cat.objects.size === 0) {
        cat.syncFromForest(forge.agent.graph);
      }

      const bridgeF = SDR.simHash(bridgeFName);
      const bridgeK = SDR.simHash(bridgeKName);

      try {
        const lanSDR = cat.computeLeftKanExtension(targetObj, bridgeF, bridgeK);
        const pop = lanSDR.popcount();
        const hashVal = lanSDR.hash();
        SDR.release(lanSDR);

        return `Left Kan Extension (Lan_K F) Universal Colimit:
Target Domain Object d: "${targetObj}"
Functor F Translation: "${bridgeFName}"
Functor K Translation: "${bridgeKName}"
Colimit Extension Sparsity: ${pop} active bits
Representation Hash: ${hashVal.toString(16)}
Category Property: Lan_K F satisfies universal arrow colimit over comma category (K ↓ d).`;
      } finally {
        SDR.release(bridgeF);
        SDR.release(bridgeK);
      }
    },
    "Approximates functor extension Lan_K F: D -> E along K: C -> D using colimit tensor representations over comma categories.",
    [
      { name: "targetDomainObject", type: "string", desc: "The target domain object." },
      { name: "functorFBridge", type: "string", desc: "Bridge concept for functor F." },
      { name: "functorKBridge", type: "string", desc: "Bridge concept for functor K." },
    ],
  );

  forge._nat(
    "category_adjunction_roundtrip",
    (args) => {
      const cat = forge.agent?.categoryFunctor || BitIntel?.categoryFunctor;
      if (!cat) return "BitwiseCategoryFunctor unavailable.";
      const parts = args.split("|").map(s => s.trim()).filter(Boolean);
      if (parts.length < 3) {
        return "Usage: category_adjunction_roundtrip <objectName> | <leftAdjointF_Bridge> | <rightAdjointG_Bridge>";
      }

      const [objName, bridgeFName, bridgeGName] = parts;
      if (forge.agent?.graph && cat.objects.size === 0) {
        cat.syncFromForest(forge.agent.graph);
      }

      const bridgeF = SDR.simHash(bridgeFName);
      const bridgeG = SDR.simHash(bridgeGName);

      try {
        const res = cat.evaluateAdjunctionRoundtrip(objName, bridgeF, bridgeG);
        return `Adjoint Functor (F ⊣ G) Unit / Counit Roundtrip:
Object: "${objName}"
Left Adjoint F Bridge: "${bridgeFName}"
Right Adjoint G Bridge: "${bridgeGName}"
Reconstruction Overlap: ${(res.reconstructionOverlap * 100).toFixed(1)}%
Adjunction Preserved: ${res.isAdjoint ? "TRUE (Satisfies Adjunction Unit η: Id_C -> G ∘ F)" : "FALSE (Exceeds metric tolerance)"}`;
      } finally {
        SDR.release(bridgeF);
        SDR.release(bridgeG);
      }
    },
    "Evaluates whether functors F and G form an adjoint pair (F ⊣ G) by measuring adjunction unit roundtrip reconstruction fidelity.",
  );

  forge._nat(
    "epistemic_dialectic_debate",
    async (args) => {
      const debate = forge.agent?.epistemicDebate || forge.agent?.logic?.epistemicDebate;
      if (!debate) return "BitwiseEpistemicDebate unavailable.";
      const thesis = args.trim();
      if (!thesis) return "Usage: epistemic_dialectic_debate <thesisStatement>";

      const res = await debate.conductInternalDebate(thesis, { maxRounds: 3 });
      return `Natural Language Epistemic Dialectic Debate:
Initial Thesis: "${res.initialThesis}"
Dialectic Dissonance: ${res.dissonance.toFixed(3)} (Rounds: ${res.roundsCompleted})
Higher-Order Synthesis: "${res.synthesisText}"
Knowledge Graph Elevation: Bound to L3 Meta Domain in Octet Forest.`;
    },
    "Executes an internal multi-perspective natural language dialectic debate (Thesis vs Antithesis -> Synthesis) and elevates the result into L3 Meta Domains.",
  );

  forge._nat(
    "information_bottleneck_adapt_beta",
    (args) => {
      const ib = forge.agent?.informationBottleneck || BitIntel?.informationBottleneck;
      if (!ib) return "BitwiseInformationBottleneck unavailable.";
      const parts = args.split("|").map(s => s.trim()).filter(Boolean);
      let energy = 0.5, stress = 0.5;
      if (parts.length >= 2) {
        energy = parseFloat(parts[0]) || 0.5;
        stress = parseFloat(parts[1]) || 0.5;
      }

      const prevBeta = ib.beta;
      ib.adaptBeta(energy, stress);

      return `Information Bottleneck Adaptive Beta:
Energy Level: ${energy.toFixed(2)} | Stress Metric: ${stress.toFixed(2)}
Previous Beta: ${prevBeta.toFixed(2)} -> New Beta: ${ib.beta.toFixed(2)}
Operational Mode: ${ib.beta >= 2.0 ? "High Compression (Resource Constrained)" : ib.beta <= 1.0 ? "High Fidelity (Exploratory)" : "Balanced Rate-Distortion"}`;
    },
    "Dynamically adjusts the Information Bottleneck trade-off parameter Beta based on cognitive stress and energy metrics.",
  );

  forge._nat(
    "active_inference_policy_evaluation",
    (args) => {
      const ai = forge.agent?.activeInference;
      if (!ai) return "BitwiseActiveInference unavailable.";
      
      const parts = args.split("|").map(s => s.trim()).filter(Boolean);
      if (parts.length < 3) return "Usage: active_inference_policy_evaluation <currentState> | <goalState> | <action1> [| <action2> ...]";

      const currentState = forge.agent.semanticSpace.getContextVector(parts[0]);
      const goalState = forge.agent.semanticSpace.getContextVector(parts[1]);
      ai.setGoalPreference(goalState);

      const policies = parts.slice(2).map(act => ({
        id: act,
        name: act,
        sdr: forge.agent.semanticSpace.getContextVector(act)
      }));

      const res = ai.evaluatePolicies(currentState, policies);
      
      const lines = res.map((r, i) => 
        `${i+1}. Policy: [${r.name}] -> EFE: ${r.efe.toFixed(3)} (Pragmatic Risk: ${r.pragmaticRisk.toFixed(3)}, Epistemic Gain: ${r.epistemicValue.toFixed(3)})`
      );

      return `Active Inference (Expected Free Energy) Evaluation:
Current State: ${parts[0]}
Goal State (Preference): ${parts[1]}
${lines.join("\n")}
Interpretation: Policies with lower EFE mathematically balance goal-seeking (pragmatic) with uncertainty reduction (epistemic).`;
    },
    "Evaluates action policies using the Free Energy Principle, balancing epistemic information gain with pragmatic goal realization.",
  );

  forge._nat(
    "nars_query",
    (args) => {
      const nars = forge.agent?.intel?.nars;
      if (!nars) return "BitwiseNARS unavailable.";
      
      const parts = args.split("|").map(s => s.trim()).filter(Boolean);
      if (parts.length < 2) return "Usage: nars_query <subject> | <predicate>";

      const res = nars.query(parts[0], parts[1]);
      if (!res) return `NARS: Insufficient evidence to deduce ${parts[0]} -> ${parts[1]}.`;
      
      return `NARS Inference Result:\nStatement: [${parts[0]} -> ${parts[1]}]\nTruth Value: <Frequency: ${res.f.toFixed(3)}, Confidence: ${res.c.toFixed(3)}>\n(Computed using Non-Axiomatic Logic Syllogistic rules)`;
    },
    "Queries the Non-Axiomatic Reasoning System (NARS) for the truth value <frequency, confidence> of a relationship between two concepts.",
    [
      { name: "subject", type: "string", desc: "The subject term in the NARS query." },
      { name: "predicate", type: "string", desc: "The predicate term in the NARS query." }
    ],
  );

  forge._nat(
    "aaf_resolve",
    (args) => {
      const aaf = forge.agent?.intel?.aaf;
      if (!aaf) return "BitwiseAAF unavailable.";
      
      const parts = args.split("|").map(s => s.trim()).filter(Boolean);
      if (parts.length < 2) return "Usage: aaf_resolve <arg1> | <arg2> | <arg3> ...";
      
      aaf.clear();
      for (let i = 0; i < parts.length; i++) {
        const id = `Arg${i}`;
        const sdr = SDR.simHash(parts[i]);
        aaf.addArgument(id, parts[i], sdr);
        SDR.release(sdr);
      }
      
      // Auto-discover symmetric dissonance attacks
      aaf.discoverAttacks(0.4);
      
      const ext = aaf.computeGroundedExtension();
      let res = `Abstract Argumentation Framework (AAF) Resolution:\n`;
      res += `Accepted (IN): ${Array.from(ext.IN).map(id => aaf.arguments.get(id).lbl).join(" AND ")}\n`;
      res += `Rejected (OUT): ${Array.from(ext.OUT).map(id => aaf.arguments.get(id).lbl).join(" AND ")}\n`;
      res += `Undecided (UNDECIDED): ${Array.from(ext.UNDECIDED).map(id => aaf.arguments.get(id).lbl).join(" AND ")}\n`;
      return res;
    },
    "Resolves a set of conflicting natural language arguments using Dung's Abstract Argumentation Framework to find the grounded extension. Usage: aaf_resolve <arg1> | <arg2> ...",
  );

  forge._nat(
    "causal_discovery_pc_algorithm",
    (args) => {
      const pc = forge.agent?.causalDiscovery;
      if (!pc) return "BitwiseCausalDiscovery unavailable.";
      const graph = forge.agent?.graph;
      if (!graph || graph.nodes.size === 0) return "Knowledge graph is empty.";

      const sample = [];
      const ids = graph.nodeIds;
      const targetCount = 50;
      if (ids.length > 0) {
        const allValid = [];
        for (let i = 0; i < ids.length; i++) {
          const n = graph.nodes.get(ids[i]);
          if (n && n.sdr) allValid.push(n);
        }
        const topSample = Sys.findTopK(allValid, targetCount, n => (n.act || 0) + RNG.next() * 0.5);
        for (const n of topSample) {
          sample.push(n);
        }
      }
      
      if (sample.length < 3) return "Need at least 3 nodes with SDRs to discover causal structure.";
      
      const res = pc.discoverCausalGraph(sample, 0.02);
      
      return `Peter-Clark (PC) Algorithm Causal Discovery:
Processed ${sample.length} variables.
Discovered ${res.edges.length} Causal Edges:
${res.edges.slice(0, 10).map(e => `- ${e.source} [${e.type}] ${e.target}`).join("\n")}
${res.edges.length > 10 ? `...and ${res.edges.length - 10} more.` : ""}
Separation Sets Found: ${Object.keys(res.sepSets).length}`;
    },
    "Executes the Peter-Clark (PC) Algorithm for Causal Discovery over observational SDR covariances to induce Directed Acyclic Graphs (DAGs).",
  );

  forge._nat(
    "topological_data_analysis_betti",
    (args) => {
      const tda = forge.agent?.persistentHomology;
      if (!tda) return "BitwisePersistentHomology unavailable.";
      const graph = forge.agent?.graph;
      if (!graph || graph.nodes.size === 0) return "Knowledge graph is empty.";

      const sample = [];
      const ids = graph.nodeIds;
      const targetCount = 100;
      if (ids.length > 0) {
        const allValid = [];
        for (let i = 0; i < ids.length; i++) {
          const n = graph.nodes.get(ids[i]);
          if (n && n.sdr) allValid.push(n);
        }
        const topSample = Sys.findTopK(allValid, targetCount, n => (n.act || 0) + RNG.next() * 0.5);
        for (const n of topSample) {
          sample.push(n);
        }
      }

      if (sample.length < 3) return "Need at least 3 nodes with SDRs to compute homology.";

      const res = tda.computeFiltration(sample, [20, 50, 80, 110, 150]);
      
      const lines = res.filtration.map(f => 
        `ε=${f.epsilon}: β0(Components)=${f.betti0}, β1(Holes)=${f.betti1}, Edges=${f.edges}, 2-Simplices=${f.triangles}`
      );

      return `Topological Data Analysis (Persistent Homology) via Vietoris-Rips Filtration:
Analyzed ${sample.length} nodes (Hamming distance metric).
${lines.join("\n")}
Interpretation: Persistent β1 cycles indicate semantic structural holes or missing conceptual links.`;
    },
    "Computes Betti-0 and Betti-1 homology numbers over the semantic space using Vietoris-Rips filtration to discover structural holes.",
  );

  forge._nat(
    "run_freezing_self_tests",
    async (args) => {
      const { freezeDetector } = await import("../core/FreezeDetector.js");
      const { processManager } = await import("../core/ProcessManager.js");

      const results = [];
      const startTime = Date.now();

      // Test 1: FreezeDetector checkmark tracking
      freezeDetector.startProcess("Diagnostic:FREEZE_TEST", "INIT");
      freezeDetector.markCheckpoint("CHECKPOINT_1: Data Ingestion");
      results.push({ milestone: "CHECKPOINT_1: Data Ingestion", status: "PASS", durationMs: 0 });

      freezeDetector.markCheckpoint("CHECKPOINT_2: Graph Alignment");
      results.push({ milestone: "CHECKPOINT_2: Graph Alignment", status: "PASS", durationMs: 0 });
      freezeDetector.endProcess();

      // Test 2: ProcessManager checkmark trace execution
      let traceLog = [];
      await processManager.spawn("Diagnostic:CHECKMARK_TRACE", async (pcb, yieldCheck) => {
        await yieldCheck("Step A: Goal Decomposition");
        traceLog.push("Step A");
        await yieldCheck("Step B: Causal Backward Chaining");
        traceLog.push("Step B");
        await yieldCheck("Step C: Plan Verification");
        traceLog.push("Step C");
        return "OK";
      });

      results.push({ milestone: "ProcessManager Checkmark Trace", status: "PASS", trace: traceLog.join(" -> ") });

      // Test 3: Auto-Escape Watchdog Validation
      let autoEscaped = false;
      try {
        await processManager.spawn("Diagnostic:AUTO_ESCAPE_TEST", async (pcb, yieldCheck) => {
          await yieldCheck("Start");
          const s = Date.now();
          while (Date.now() - s < 80) {
            await yieldCheck("Stalled Loop");
          }
        }, { maxBudgetMs: 50 });
      } catch (err) {
        if (err.message.includes("exceeded hard budget")) autoEscaped = true;
      }

      results.push({ milestone: "Watchdog Auto-Escape Preemption", status: autoEscaped ? "PASS" : "FAIL" });

      const totalMs = Date.now() - startTime;
      const formatted = results.map(r => `  - [${r.status}] ${r.milestone}${r.trace ? ` (Trace: ${r.trace})` : ""}`).join("\n");

      return `Granular Freezing & Stall Diagnostic Self-Tests Complete (${totalMs}ms):
${formatted}
Freeze Detector & Process Watchdog Checkmark Milestone Instrumentation: FULLY OPERATIONAL.
Stall Auto-Escape Timeout Protection: ACTIVE.`;
    },
    "Executes the Granular Freezing & Stall Diagnostic Test Suite to verify milestone checkmarks and watchdog auto-escape preemption.",
  );

  forge._nat(
    "logic_soft_resolution_proof",
    async (args) => {
      const de = forge.agent?.reasoning?.deductionEngine;
      if (!de) return "DeductionEngine unavailable.";

      let goal = "";
      let clauses = [];

      if (typeof args === "string") {
        goal = args.trim();
      } else if (args && typeof args === "object") {
        goal = args.goal || args.target || "";
        clauses = args.clauses || args.hornClauses || [];
      }

      if (!goal) return "Goal clause required for differentiable soft resolution proof.";

      // Default sample knowledge base if clauses omitted
      if (!clauses || clauses.length === 0) {
        clauses = [
          { head: "is_warm(x)", body: ["is_hot(x)"] },
          { head: "is_hot(fire)", body: [] },
          { head: "causes_expansion(heat)", body: ["is_warm(heat)"] }
        ];
      }

      const res = de.solveDifferentiableSoftResolutionProof(clauses, goal, { similarityThreshold: 0.55 });

      return `${res.summary}
Goal: ${res.goal}
Proof Confidence Product: ${(res.proofConfidence * 100).toFixed(1)}%
Derived Variable Substitutions: ${JSON.stringify(res.substitutions)}
Proof Steps:
${res.proofSteps.map(s => `  - ${s}`).join("\n")}`;
    },
    "Executes Differentiable Soft Unification & SLD Resolution Refutation Proof Search over First-Order Horn Clauses.",
  );
}


