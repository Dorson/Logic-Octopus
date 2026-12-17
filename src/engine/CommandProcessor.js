import { ToolForge } from "../ToolForge.js";
import { recordAutomatedAction } from "../agent/AutomatedActionCounter.js";
import { SDR } from "../structs.js";
import { BitIntel } from "../BitIntel.js";
import { Sys, RNG } from "../utils.js";
import { bus } from "../bus.js";
import { MathEngine } from "./MathEngine.js";
import { QuineEngine } from "./QuineEngine.js";

class CommandTrie {
  constructor() {
    this.root = {};
  }
  add(command, handler) {
    if (!command || typeof command !== "string") return;
    const lower = command.toLowerCase();
    const variations = [lower];
    const trimmed = lower.trim();
    if (trimmed !== lower) variations.push(trimmed);

    for (const v of variations) {
      let node = this.root;
      for (const char of v) {
        if (!node[char]) node[char] = {};
        node = node[char];
      }
      node.handler = handler;
      node.canonical = command;
    }
  }
  lookup(text) {
    if (!text || typeof text !== "string") return null;
    const clean = text.trim();
    if (!clean) return null;

    const hasSlash = clean.startsWith("/");
    const normalized = (hasSlash ? clean.substring(1) : clean).toLowerCase();

    let node = this.root;
    let lastMatch = null;
    for (let i = 0; i < normalized.length; i++) {
      const char = normalized[i];
      if (node[char]) {
        node = node[char];
        if (node.handler) {
          const nextChar = normalized[i + 1];
          const isAtEnd = i + 1 === normalized.length;
          const isBoundary = isAtEnd || /\s|[(=]/.test(nextChar) || char === " ";
          if (isBoundary) {
            const matchLen = (hasSlash ? 1 : 0) + i + 1;
            lastMatch = {
              handler: node.handler,
              command: clean.substring(0, matchLen),
            };
          }
        }
      } else {
        break;
      }
    }
    return lastMatch;
  }
}

export class CommandProcessor {
  constructor(reasoningEngine) {
    this.reasoningEngine = reasoningEngine;
    this.agent = reasoningEngine.agent;
    this.trie = new CommandTrie();
    this._initTrie();
  }

  _initTrie() {
    const addCmd = (prefixes, handler) => {
      prefixes.forEach((p) => this.trie.add(p, handler));
    };
    const addToolCmd = (prefixes, toolName, hasArgs = false) => {
      addCmd(prefixes, async (txt, cmd) => {
        recordAutomatedAction(this.agent, "command_processor");
        const arg = hasArgs ? txt.substring(cmd.length).trim() : "";
        const toolRes = await ToolForge.use(toolName, arg);
        const safeText = (toolRes === null || toolRes === undefined) ? "[No output produced by tool]" : String(toolRes);
        return { text: safeText, src: "TOOL" };
      });
    };
    const addSplitToolCmd = (prefixes, toolName, splitRegex) => {
      addCmd(prefixes, async (txt, cmd) => {
        recordAutomatedAction(this.agent, "command_processor");
        const argStr = txt.substring(cmd.length).trim();
        const parts = argStr.split(splitRegex);
        const arg =
          parts.length >= 2 ? `${parts[0].trim()}|${parts[1].trim()}` : argStr;
        const toolRes = await ToolForge.use(toolName, arg);
        const safeText = (toolRes === null || toolRes === undefined) ? "[No output produced by tool]" : String(toolRes);
        return { text: safeText, src: "TOOL" };
      });
    };

    addToolCmd(
      ["entropy", "graph entropy", "network entropy"],
      "bit_graph_entropy",
    );
    addToolCmd(
      ["bottleneck", "chokepoint", "bridge node"],
      "bit_structural_bottleneck",
    );
    addToolCmd(
      ["project_thought", "trajectory", "predict_next"],
      "bit_trajectory_project",
    );
    addToolCmd(["pagerank", "rank", "centrality"], "bit_pagerank");
    addToolCmd(["attention", "focus"], "bit_attention_focus");
    addToolCmd(["dream", "dmn", "hallucinate"], "bit_dmn_dream");
    addToolCmd(
      ["monologue", "inner monologue", "flywheel", "self reason"],
      "bit_inner_monologue",
    );
    addToolCmd(["quantize", "net_quantize"], "bit_network_quantize");
    addToolCmd(
      ["generate_goal", "autonomous_goal"],
      "bit_autonomous_goal_generation",
    );
    addToolCmd(["plan_goal", "execution_plan"], "bit_goal_execution_planner");

    addToolCmd(["fuzzy ", "evaluate ", "truth "], "fuzzy_evaluate", true);
    addToolCmd(["octet ", "traverse ", "mesh "], "octet_traverse", true);
    addToolCmd(
      ["bit_holographic_compress ", "compress "],
      "bit_holographic_compress",
      true,
    );
    addToolCmd(
      ["generate_thought ", "think of "],
      "bit_generate_thought",
      true,
    );
    addToolCmd(["mcts ", "think ", "simulate "], "bit_mcts_reason", true);
    addToolCmd(["implicit ", "implicit links "], "bit_implicit_links", true);
    addToolCmd(["infer "], "bit_infer", true);
    addToolCmd(["sdm ", "recall "], "bit_sdm_recall", true);
    addToolCmd(["emerge "], "bit_emergent_logic", true);
    addToolCmd(["prefix ", "trie "], "bit_trie_search", true);
    addToolCmd(
      ["sdrtree ", "tree ", "decision_tree "],
      "bit_sdr_tree_search",
      true,
    );
    addToolCmd(["summarize "], "bit_summarize", true);
    addCmd(["explain "], async (txt, cmd) => {
      const arg = txt.substring(cmd.length).trim();
      return { text: this.reasoningEngine.explain(arg), src: "LOGIC" };
    });
    addToolCmd(["bit_and ", "and "], "bit_and", true);
    addToolCmd(["bit_or ", "or "], "bit_or", true);
    addToolCmd(["bit_xor ", "xor "], "bit_xor", true);
    addToolCmd(["bit_not ", "not ", "invert "], "bit_not", true);
    addToolCmd(
      ["bit_popcount ", "popcount ", "density "],
      "bit_popcount",
      true,
    );
    addToolCmd(
      ["test_and_deploy_tool ", "synthesize_tool "],
      "test_and_deploy_tool",
      true,
    );
    addCmd(["repair_tool "], async (txt, cmd) => {
      recordAutomatedAction(this.agent, "command_processor");
      const arg = txt.substring(cmd.length).trim();
      return {
        text: await this.reasoningEngine.toolEvolution.repairTool(arg, []),
        src: "TOOL",
      };
    });
    addCmd(["refactor_tool "], async (txt, cmd) => {
      recordAutomatedAction(this.agent, "command_processor");
      const arg = txt.substring(cmd.length).trim();
      return {
        text: await this.reasoningEngine.toolEvolution.refactorTool(arg),
        src: "TOOL",
      };
    });

    addCmd(
      ["swarm_resonance ", "hive ", "swarm consensus "],
      async (txt, cmd) => {
        recordAutomatedAction(this.agent, "command_processor");
        return {
          text: await ToolForge.use(
            "hive_mind_resonance",
            txt.substring(cmd.length).trim(),
          ),
          src: "HIVE",
        };
      },
    );
    addCmd(["swarm_delta ", "delta "], async (txt, cmd) => {
      recordAutomatedAction(this.agent, "command_processor");
      return {
        text: await ToolForge.use(
          "bit_swarm_delta",
          txt.substring(cmd.length).trim(),
        ),
        src: "HIVE",
      };
    });
    addCmd(
      ["calculate ", "compute ", "eval ", "math ", "solve "],
      async (txt, cmd) => {
        if (this.agent) recordAutomatedAction(this.agent, "command_processor");
        const arg = txt.substring(cmd.length).trim();
        // Route to solveEquation if this is an algebraic equation with an unknown variable
        if (arg.includes("=") && /[a-z]/i.test(arg.replace(/(=|\+|\-|\*|\/|\^|\%)/g, ""))) {
          const eqSol = MathEngine.solveEquation(arg);
          if (eqSol && eqSol.explanation) {
            return { text: eqSol.explanation, src: "MATH" };
          }
        }
        const result = MathEngine.evaluate(arg);
        if (typeof result === "string" && result.startsWith("Error:")) {
          // Fallback to legacy math_eval if MathEngine fails
          return {
            text: `${arg} = ${await ToolForge.use("math_eval", arg)}`,
            src: "TOOL",
          };
        }
        return { text: `${arg} = ${result}`, src: "MATH" };
      },
    );

    addSplitToolCmd(
      ["bind ", "hierarchical_bind "],
      "bit_hierarchical_bind",
      /\s+(?:\||and|with)\s+/i,
    );
    addSplitToolCmd(
      ["causalbridge ", "bridge ", "mediator "],
      "bit_causal_bridge",
      /\s+(?:\||and|to)\s+/i,
    );
    addSplitToolCmd(
      ["holopath ", "transformation ", "shift "],
      "bit_holographic_path",
      /\s+(?:\||and|to)\s+/i,
    );
    addSplitToolCmd(
      ["structsim ", "structural ", "network sim "],
      "bit_structural_sim",
      /\s+(?:\||and|with)\s+/i,
    );
    addSplitToolCmd(
      ["infer_rule ", "add rule "],
      "bit_infer_rule",
      /\s+(?:\||then|->)\s+/i,
    );
    addSplitToolCmd(
      ["path ", "pathfind ", "connect "],
      "bit_pathfind",
      /\s+(?:to|and|\|)\s+/i,
    );
    addSplitToolCmd(
      ["multipatt ", "msearch "],
      "bit_multipatt_search",
      /\s+(?:in|\|)\s+/i,
    );
    addSplitToolCmd(
      ["minhash ", "minhash sim "],
      "bit_minhash_sim",
      /\s+(?:\||and|with|to)\s+/i,
    );
    addSplitToolCmd(
      ["bit_jaccard ", "jaccard ", "similarity "],
      "bit_jaccard",
      /\s+(?:\||and|with|to)\s+/i,
    );

    addCmd(["analogy "], async (txt, cmd) => {
      recordAutomatedAction(this.agent, "command_processor");
      const parts = txt.substring(cmd.length).trim().split(/\s+/);
      const arg =
        parts.length >= 3
          ? `${parts[0]} ${parts[1]} ${parts[2]}`
          : parts.join(" ");
      return { text: await ToolForge.use("bit_analogy", arg), src: "TOOL" };
    });

    addCmd(["cluster ", "explore ", "kmeans "], async (txt, cmd) => {
      recordAutomatedAction(this.agent, "command_processor");
      const arg = txt.substring(cmd.length).trim();
      if (/^\d+$/.test(arg) || cmd.trim() === "kmeans") {
        return { text: await ToolForge.use("bit_kmeans", arg), src: "TOOL" };
      } else {
        return { text: await ToolForge.use("bit_cluster", arg), src: "TOOL" };
      }
    });

    addCmd(
      [
        "bitintel",
        "bloom",
        "count min",
        "countmin",
        "lsh",
        "bitwise",
        "bench",
        "hdc",
        "hll",
        "jaccard",
        "minhash",
        "trie",
      ],
      async () => {
        const stats = `HLL: ~${BitIntel.hll.count()}\nBloom: load=${((BitIntel.bloom?.load || 0) * 100).toFixed(1)}%\nCMS: ${BitIntel.cms.tot} queries\nLSH: ${BitIntel.lsh.totalBuckets} buckets\nBatcher: ${BitIntel.batcher.stats.ops} ops in ${BitIntel.batcher.stats.frames} frames\nDir Syntax: ${BitIntel.adjMatrix.dirEdgeCount} edges\nPR Async Phase: ${((BitIntel.adjMatrix?.prProgress || 0) * 100).toFixed(1)}%\nSDM Writes: ${BitIntel.sdmWrites}`;
        return {
          text: `⚡ **BitIntel HDC Engine Status**\n\n${stats}`,
          src: "",
        };
      },
    );

    addCmd(
      ["evolve", "mutate", "self improve", "selfimprove", "adapt now"],
      async () => {
        this.agent.evolve("USER");
        return {
          text: `Evolution cycle triggered asynchronously. Fitness: ${(this.agent.fitness || 0).toFixed(3)}.`,
          src: "",
        };
      },
    );

    addCmd(
      [
        "download app ",
        "export app ",
        "standalone ",
        "download app",
        "export app",
        "standalone",
        "replicate",
        "spawn",
      ],
      async (txt, cmd) => {
        recordAutomatedAction(this.agent, "command_processor");
        const arg = txt.substring(cmd.length).trim();
        QuineEngine.downloadStandaloneApp(this.agent, arg || null);
        return {
          text: `Standalone app generation initiated${arg ? " for topic: " + arg : ""}.`,
          src: "SYS",
        };
      },
    );

    addCmd(["swarm", "peers", "network status"], async () => {
      const s = this.agent.swarm;
      return {
        text: `WebRTC Swarm: ${s.transport} | Peers: ${s.peers.size} | Msgs: ${s.msgCount} | Synergistic Syncs: ${s.syncCount}`,
        src: "",
      };
    });

    addCmd(["benchmark", "bench", "computronium"], async () => {
      recordAutomatedAction(this.agent, "command_processor");
      BitIntel.runBenchmark();
      return { text: "Benchmark initiated. Check system logs.", src: "TOOL" };
    });

    addCmd(["export", "export_state", "save_state"], async () => {
      recordAutomatedAction(this.agent, "command_processor");
      (this.agent || (typeof window !== "undefined" ? window.Octopus : null))?.exportState();
      return { text: "Exporting Agent State as binary blob...", src: "TOOL" };
    });

    addCmd(["import", "import_state", "load_state"], async () => {
      recordAutomatedAction(this.agent, "command_processor");
      const targetAgent = this.agent || (typeof window !== "undefined" ? window.Octopus : null);
      const triggerFallback = () => {
        const input = document.createElement("input");
        input.type = "file";
        input.accept = ".bin";
        input.onchange = (e) => {
          if (e.target.files.length > 0 && targetAgent) {
            targetAgent.importState(e.target.files[0]);
          }
        };
        input.click();
      };

      if (window.showOpenFilePicker) {
        try {
          const [handle] = await window.showOpenFilePicker({
            types: [
              {
                description: "Binary Agent State",
                accept: { "application/octet-stream": [".bin"] },
              },
            ],
          });
          const file = await handle.getFile();
          if (targetAgent) targetAgent.importState(file);
        } catch (err) {
          if (err.name !== "AbortError") {
            console.warn("showOpenFilePicker failed, falling back to input element:", err);
            triggerFallback();
          }
        }
      } else {
        triggerFallback();
      }
      return {
        text: "Select a .bin file to import the Agent State.",
        src: "TOOL",
      };
    });
  }
}
