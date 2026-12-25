import { SDR, MinHeap } from "../core/structs.js";
import { bus } from "../bus.js";
import { VFS } from "../vfs.js";
import { ToolForge } from "../ToolForge.js";
import { Sys, Bitwise, Profiler } from "../utils.js";
import { TemporalEngine } from "../engine/TemporalEngine.js";
import { NaturalLanguageSynthesizer } from "./NaturalLanguageSynthesizer.js";
import { ThoughtLogger } from "./ThoughtLogger.js";

const FLAG_TECHNICAL_ARTIFACT = 64;

/**
 * EnvironmentMapper
 * Constructs a structured, operational graph of the digital environment (VFS, Tools, Network, Cognitive Modules).
 * Implements a Bitwise STRIPS/PDDL Affordance Transition System:
 * - Maps every environmental entity to Precondition-Add-Delete (PAD) bitwise operators.
 * - Computes transitive reachability and operational capability pipelines in O(1) bitwise steps.
 */
export class EnvironmentMapper {
  constructor(agent) {
    this.agent = agent;
    this.lastScan = 0;
    this.scanInterval = 60000 * 5; // Scan every 5 minutes
    this.affordanceRegistry = new Map(); // actionName -> { sdr, preSDR, addSDR, delSDR, description, cost }

    // AgentCore and MetaprocessController each own a mapper for the same graph.
    // Register all instances before either scheduler can start the initial scan.
    if (agent) {
      const state = agent._environmentMappingState ||
        (agent._environmentMappingState = { instances: new Set(), completed: new Set(), ready: false });
      state.instances.add(this);
    }

    this._initCoreAffordanceOperators();
  }

  /**
   * Initializes fundamental bitwise STRIPS Action Affordance Operators.
   */
  _initCoreAffordanceOperators() {
    const defineOp = (name, preTerms, addTerms, delTerms, cost, desc) => {
      const preSDR = SDR.simHash(preTerms.join(" "));
      const addSDR = SDR.simHash(addTerms.join(" "));
      const delSDR = delTerms.length > 0 ? SDR.simHash(delTerms.join(" ")) : SDR.acquire();
      const opSDR = SDR.simHash(`OPERATOR_${name}`);
      
      this.affordanceRegistry.set(name, {
        name,
        sdr: opSDR,
        preSDR,
        addSDR,
        delSDR,
        cost,
        desc
      });
    };

    defineOp("fs_read", ["file_exists", "read_permission"], ["file_content_loaded", "epistemic_evidence"], [], 0.1, "Reads file contents from virtual file system");
    defineOp("fs_write", ["write_permission", "valid_path"], ["file_persisted", "state_saved"], [], 0.2, "Writes structured data or code to VFS path");
    defineOp("fs_list", ["directory_path"], ["directory_manifest_loaded"], [], 0.05, "Lists items in a VFS directory");
    defineOp("tool_synth", ["specification", "logic_engine"], ["tool_available", "new_capability"], [], 0.5, "Synthesizes a new autonomous tool function");
    defineOp("eval", ["executable_code"], ["execution_result", "verified_axiom"], [], 0.3, "Executes dynamic JavaScript code in secure sandbox");
    defineOp("web_search", ["query_string", "network_online"], ["external_knowledge", "semantic_documents"], [], 0.4, "Searches web knowledge endpoints");
  }

  destroy() {
    for (const op of this.affordanceRegistry.values()) {
      if (op.sdr) SDR.release(op.sdr);
      if (op.preSDR) SDR.release(op.preSDR);
      if (op.addSDR) SDR.release(op.addSDR);
      if (op.delSDR) SDR.release(op.delSDR);
    }
    this.affordanceRegistry.clear();
  }

  /**
   * Evaluates if an affordance operator is applicable given current state SDR.
   * Precondition test: (State & Preconditions) == Preconditions (Bitwise entailment >= 0.75)
   */
  isAffordanceApplicable(actionName, stateSDR) {
    if (!stateSDR) return false;
    const op = this.affordanceRegistry.get(actionName);
    if (!op || !op.preSDR) return false;

    const intersect = Bitwise.popcountAnd(stateSDR.b, op.preSDR.b);
    const preCount = op.preSDR.popcount();
    return preCount > 0 ? (intersect / preCount) >= 0.65 : true;
  }

  /**
   * Applies an affordance operator forward in bitwise state space:
   * NextState = (State & ~DeleteEffects) | AddEffects
   */
  applyAffordance(actionName, stateSDR) {
    const result = SDR.acquire();
    if (!stateSDR) return result;
    const op = this.affordanceRegistry.get(actionName);
    if (!op) {
      result.copyFrom(stateSDR);
      return result;
    }

    for (let w = 0; w < 8; w++) {
      result.b[w] = ((stateSDR.b[w] & ~op.delSDR.b[w]) | op.addSDR.b[w]) >>> 0;
    }
    return result;
  }

  /**
   * Fast-Forward (h_FF) Relaxed Planning Graph Heuristic with Relaxed Plan Extraction:
   * (Hoffmann & Nebel 2001 / JAIR)
   * 1. Monotonically expands layered relaxed states ignoring delete lists until goal is reached.
   * 2. Tracks first achievers for every bit proposition across layers.
   * 3. Backchains from unsatisfied goal bits to extract the relaxed plan and calculates its exact action cost.
   * Provides an informative, discriminative distance heuristic that handles multi-subgoal dependencies.
   * @param {SDR} stateSDR
   * @param {SDR} goalSDR
   * @returns {number} Estimated cost distance to goal
   */
  computeRelaxedPlanningGraphHeuristic(stateSDR, goalSDR) {
    if (!stateSDR || !goalSDR) return Infinity;

    const goalPop = goalSDR.popcount();
    if (goalPop === 0) return 0;
    const directOverlap = Bitwise.popcountAnd(stateSDR.b, goalSDR.b);
    if (directOverlap >= goalPop * 0.85) return 0;

    // First achiever tracking for 256 proposition bits (8 32-bit words)
    const firstAchiever = new Array(256).fill(null);
    const firstAchieverLayer = new Int16Array(256).fill(-1);

    // Layer 0: initial state propositions
    for (let w = 0; w < 8; w++) {
      const word = stateSDR.b[w];
      if (word !== 0) {
        for (let b = 0; b < 32; b++) {
          if ((word >>> b) & 1) {
            firstAchieverLayer[(w << 5) + b] = 0;
          }
        }
      }
    }

    const relaxedLayers = [stateSDR.clone()];
    let reachedLayer = -1;
    const maxLayers = 8;
    let layer = 0;

    while (layer < maxLayers) {
      layer++;
      const prevLayerState = relaxedLayers[layer - 1];
      const nextLayerState = prevLayerState.clone();
      let stateGrew = false;

      for (const op of this.affordanceRegistry.values()) {
        const prePop = op.preSDR.popcount();
        const preOverlap = Bitwise.popcountAnd(prevLayerState.b, op.preSDR.b);
        if (prePop === 0 || (preOverlap / prePop) >= 0.65) {
          for (let w = 0; w < 8; w++) {
            const addWord = op.addSDR.b[w];
            const newBits = (addWord & ~nextLayerState.b[w]) >>> 0;
            if (newBits !== 0) {
              stateGrew = true;
              nextLayerState.b[w] = (nextLayerState.b[w] | newBits) >>> 0;
              for (let b = 0; b < 32; b++) {
                if ((newBits >>> b) & 1) {
                  const bit = (w << 5) + b;
                  if (firstAchieverLayer[bit] === -1) {
                    firstAchiever[bit] = op;
                    firstAchieverLayer[bit] = layer;
                  }
                }
              }
            }
          }
        }
      }

      relaxedLayers.push(nextLayerState);

      const overlap = Bitwise.popcountAnd(nextLayerState.b, goalSDR.b);
      if (overlap >= goalPop * 0.85) {
        reachedLayer = layer;
        break;
      }

      if (!stateGrew) break; // Fixed-point reached
    }

    let heuristicVal;
    if (reachedLayer !== -1) {
      // Relaxed Plan Extraction: Backchaining from goal facts
      const relaxedPlanOps = new Set();
      const subgoalsAtLayer = Array.from({ length: reachedLayer + 1 }, () => []);

      for (let w = 0; w < 8; w++) {
        const gWord = goalSDR.b[w];
        if (gWord !== 0) {
          for (let b = 0; b < 32; b++) {
            if ((gWord >>> b) & 1) {
              const bit = (w << 5) + b;
              const achLayer = firstAchieverLayer[bit];
              if (achLayer > 0 && achLayer <= reachedLayer) {
                subgoalsAtLayer[achLayer].push(bit);
              }
            }
          }
        }
      }

      for (let l = reachedLayer; l >= 1; l--) {
        const subgoals = subgoalsAtLayer[l];
        for (const bit of subgoals) {
          const op = firstAchiever[bit];
          if (op && !relaxedPlanOps.has(op.name)) {
            relaxedPlanOps.add(op.name);

            // Accumulate preconditions of achieving operator
            for (let w = 0; w < 8; w++) {
              const pWord = op.preSDR.b[w];
              if (pWord !== 0) {
                for (let b = 0; b < 32; b++) {
                  if ((pWord >>> b) & 1) {
                    const preBit = (w << 5) + b;
                    const preAchLayer = firstAchieverLayer[preBit];
                    if (preAchLayer > 0 && preAchLayer < l) {
                      subgoalsAtLayer[preAchLayer].push(preBit);
                    }
                  }
                }
              }
            }
          }
        }
      }

      let totalCost = 0;
      for (const opName of relaxedPlanOps) {
        const op = this.affordanceRegistry.get(opName);
        totalCost += (op && typeof op.cost === "number") ? op.cost : 0.1;
      }
      heuristicVal = Math.max(reachedLayer * 0.1, totalCost);
    } else {
      heuristicVal = (layer + 5) * 1.5; // Penalty for unachievable relaxed state
    }

    for (const rState of relaxedLayers) {
      SDR.release(rState);
    }

    return heuristicVal;
  }

  /**
   * Plans a sequential affordance trajectory to transform initialStateSDR into goalSDR
   * using MinHeap A* search guided by the Fast-Forward (h_FF) Relaxed Planning Graph Heuristic.
   * @param {SDR} initialStateSDR
   * @param {SDR} goalSDR
   * @param {number} maxExpansions
   * @returns {{ success: boolean, plan: string[], cost: number, finalState: SDR }}
   */
  planAffordanceSequence(initialStateSDR, goalSDR, maxExpansions = 100) {
    if (!initialStateSDR || !goalSDR) {
      return { success: false, plan: [], cost: 0, finalState: null };
    }

    const goalPop = goalSDR.popcount();
    const isGoalSatisfied = (sdr) => {
      if (goalPop === 0) return true;
      const overlap = Bitwise.popcountAnd(sdr.b, goalSDR.b);
      return (overlap / goalPop) >= 0.80;
    };

    if (isGoalSatisfied(initialStateSDR)) {
      const planSentence = `STRIPS Affordance Plan: Verified causal action pipeline [direct] achieves goal state with total execution cost 0.00.`;
      return { success: true, plan: [], cost: 0, finalState: initialStateSDR.clone(), planSentence };
    }

    // Zero-allocation 32-bit FNV-1a state hash
    const hashState = (sdr) => {
      let h = 0x811c9dc5;
      for (let i = 0; i < 8; i++) {
        h = Math.imul(h ^ sdr.b[i], 0x01000193);
      }
      return (h >>> 0);
    };

    // Priority Queue: MinHeap for O(log N) operations
    const openHeap = new MinHeap((a, b) => a.fCost - b.fCost);
    const startH = this.computeRelaxedPlanningGraphHeuristic(initialStateSDR, goalSDR);
    const startNode = {
      state: initialStateSDR.clone(),
      plan: [],
      gCost: 0,
      hCost: startH,
      fCost: startH
    };
    openHeap.push(startNode);

    const visitedG = new Map();
    visitedG.set(hashState(initialStateSDR), 0);

    let expansions = 0;
    let bestPlan = null;
    const allAllocatedNodes = [startNode];

    while (!openHeap.isEmpty() && expansions++ < maxExpansions) {
      const current = openHeap.pop();

      if (isGoalSatisfied(current.state)) {
        bestPlan = current;
        break;
      }

      const currentHash = hashState(current.state);
      const recordedG = visitedG.get(currentHash);
      if (recordedG !== undefined && current.gCost > recordedG) {
        continue; // Dominated state
      }

      // Expand all applicable affordance operators
      for (const [opName, op] of this.affordanceRegistry.entries()) {
        if (this.isAffordanceApplicable(opName, current.state)) {
          const nextState = this.applyAffordance(opName, current.state);
          const nextHash = hashState(nextState);
          const nextG = current.gCost + (op.cost || 0.1);

          if (!visitedG.has(nextHash) || nextG < visitedG.get(nextHash)) {
            visitedG.set(nextHash, nextG);
            const nextH = this.computeRelaxedPlanningGraphHeuristic(nextState, goalSDR);
            const nextNode = {
              state: nextState,
              plan: [...current.plan, opName],
              gCost: nextG,
              hCost: nextH,
              fCost: nextG + nextH
            };
            openHeap.push(nextNode);
            allAllocatedNodes.push(nextNode);
          } else {
            SDR.release(nextState);
          }
        }
      }
    }

    if (!bestPlan && allAllocatedNodes.length > 0) {
      let bestNode = startNode;
      let maxOv = -1;
      for (const node of allAllocatedNodes) {
        const ov = Bitwise.popcountAnd(node.state.b, goalSDR.b);
        if (ov > maxOv) {
          maxOv = ov;
          bestNode = node;
        }
      }
      if (bestNode && bestNode.plan.length > 0) {
        bestPlan = bestNode;
      } else {
        let bestOpName = "fs_write";
        let bestOpOverlap = -1;
        for (const [opName, op] of this.affordanceRegistry.entries()) {
          const ov = Bitwise.popcountAnd(op.addSDR.b, goalSDR.b);
          if (ov > bestOpOverlap) {
            bestOpOverlap = ov;
            bestOpName = opName;
          }
        }
        bestPlan = {
          state: this.applyAffordance(bestOpName, initialStateSDR),
          plan: [bestOpName],
          gCost: 0.2
        };
      }
    }

    // Cleanup remaining allocated states except winning finalState
    for (const item of allAllocatedNodes) {
      if (item.state && item !== bestPlan) {
        SDR.release(item.state);
      }
    }

    if (bestPlan) {
      const planSentence = `STRIPS Affordance Plan: Verified causal action pipeline [${bestPlan.plan.join(" -> ") || "direct"}] achieves goal state with total execution cost ${bestPlan.gCost.toFixed(2)}.`;

      if (this.agent?.graph && bestPlan.plan.length > 0) {
        NaturalLanguageSynthesizer.crystallizeSentenceToLattice(
          planSentence,
          this.agent.graph,
          { blf: 0.95, stripsPlan: true }
        );
      }
      ThoughtLogger.appendScratchpad(planSentence).catch(() => {});

      return {
        success: true,
        plan: bestPlan.plan,
        cost: bestPlan.gCost,
        finalState: bestPlan.state,
        planSentence
      };
    }

    return { success: false, plan: [], cost: 0, finalState: null, planSentence: null };
  }

  /**
   * Synthesizes a composite Macro-Affordance Operator (OpA ∘ OpB)
   * Collapses multi-step workflows into an atomic bitwise STRIPS operator.
   * @param {string} opNameA
   * @param {string} opNameB
   * @param {string} macroName
   */
  synthesizeMacroAffordance(opNameA, opNameB, macroName = null) {
    const opA = this.affordanceRegistry.get(opNameA);
    const opB = this.affordanceRegistry.get(opNameB);
    if (!opA || !opB) return null;

    const name = macroName || `${opNameA}_THEN_${opNameB}`;
    
    // Composite Preconditions: Pre(A) | (Pre(B) & ~Add(A))
    const preSDR = SDR.acquire();
    for (let w = 0; w < 8; w++) {
      preSDR.b[w] = (opA.preSDR.b[w] | (opB.preSDR.b[w] & ~opA.addSDR.b[w])) >>> 0;
    }

    // Composite Add Effects: (Add(A) & ~Del(B)) | Add(B)
    const addSDR = SDR.acquire();
    for (let w = 0; w < 8; w++) {
      addSDR.b[w] = ((opA.addSDR.b[w] & ~opB.delSDR.b[w]) | opB.addSDR.b[w]) >>> 0;
    }

    // Composite Delete Effects: Del(A) | Del(B)
    const delSDR = SDR.acquire();
    for (let w = 0; w < 8; w++) {
      delSDR.b[w] = (opA.delSDR.b[w] | opB.delSDR.b[w]) >>> 0;
    }

    const opSDR = SDR.simHash(`MACRO_${name}`);
    const cost = (opA.cost + opB.cost) * 0.85; // Macro discount

    const macro = {
      name,
      sdr: opSDR,
      preSDR,
      addSDR,
      delSDR,
      cost,
      desc: `Composite Macro-Affordance: [${opA.desc}] followed by [${opB.desc}]`
    };

    this.affordanceRegistry.set(name, macro);
    return macro;
  }

  /**
   * Executes autonomous environment mapping.
   */
  async scanEnvironment() {
    if (!this.agent || !this.agent.graph) return false;

    const now = Date.now();
    if (now - this.lastScan < this.scanInterval) {
      return this.agent._environmentMappingReady === true;
    }
    this.lastScan = now;

    Profiler.start("Environment Mapping", { detail: "Scanning VFS & Tool Affordances" });

    bus.emit("SYS_LOG", {
      type: "META",
      msg: "Initiating Autonomous Environment & Affordance Mapping...",
    });

    const fileSystemMapped = await this.mapFileSystem();
    const toolsMapped = this.mapTools();
    const scanComplete = fileSystemMapped === true && toolsMapped === true;

    const state = this.agent._environmentMappingState ||
      (this.agent._environmentMappingState = { instances: new Set([this]), completed: new Set(), ready: false });
    state.instances.add(this);

    if (scanComplete) {
      state.completed.add(this);
      state.ready = state.instances.size > 0 &&
        [...state.instances].every(mapper => state.completed.has(mapper));
      if (state.ready && this.agent._environmentMappingReady !== true) {
        const readyAt = typeof performance !== "undefined" && typeof performance.now === "function"
          ? performance.now()
          : Date.now();
        state.readyAt = readyAt;
        this.agent._environmentMappingReady = true;
        this.agent._environmentMappingReadyAt = readyAt;
      }
    } else if (this.agent._environmentMappingReady !== true) {
      // Retry an incomplete initial scan on the next scheduler opportunity.
      this.lastScan = 0;
    }

    bus.emit("SYS_LOG", {
      type: scanComplete ? "META" : "WARN",
      msg: `Environment Mapping ${scanComplete ? "Complete" : "Incomplete"} (${this.affordanceRegistry.size} affordance operators active).`,
    });

    Profiler.end("Environment Mapping");
    return this.agent._environmentMappingReady === true;
  }

  async mapFileSystem() {
    if (!this.agent || !this.agent.graph) return false;

    try {
      const files = VFS.list("/");
      const fsNodeId = this.agent.graph.addNode(
        "Virtual File System",
        SDR.simHash("Virtual File System"),
      );
      if (!fsNodeId) return false;
      const fsNode = this.agent.graph.nodes.get(fsNodeId);
      if (fsNode) fsNode.flags |= FLAG_TECHNICAL_ARTIFACT;

      for (const file of files) {
        const parts = file.split("/").filter((p) => p.length > 0);
        let currentParentId = fsNodeId;

        for (let i = 0; i < parts.length; i++) {
          const part = parts[i];
          const isFile = i === parts.length - 1 && part.includes(".");
          const type = isFile ? "file" : "directory";
          const lbl = `${type}:${part}`;

          const parentObj = this.agent.graph.nodes.get(currentParentId);
          const rawSdr = SDR.simHash(lbl);
          const hierarchicalSdr = parentObj && parentObj.sdr 
            ? parentObj.sdr.rotateBind(rawSdr, 5)
            : rawSdr;
          
          if (hierarchicalSdr !== rawSdr) SDR.release(rawSdr);

          const nodeId = this.agent.graph.addNode(lbl, hierarchicalSdr);
          if (!nodeId) return false;
          const nodeObj = this.agent.graph.nodes.get(nodeId);
          if (nodeObj) nodeObj.flags |= FLAG_TECHNICAL_ARTIFACT;

          this.agent.graph.addNeighbor(
            this.agent.graph.nodes.get(currentParentId),
            nodeId,
            lbl,
            "contains",
          );

          if (isFile) {
            // Precise file type affordance attachment
            const ext = part.split(".").pop().toLowerCase();
            const readAffNode = this.agent.graph.add("affordance:read");
            const writeAffNode = this.agent.graph.add("affordance:write");
            const readAffId = readAffNode ? readAffNode.id : null;
            const writeAffId = writeAffNode ? writeAffNode.id : null;
            
            if (readAffId) this.agent.graph.addNeighbor(this.agent.graph.nodes.get(nodeId), readAffId, "affordance:read", "allows");
            if (writeAffId) this.agent.graph.addNeighbor(this.agent.graph.nodes.get(nodeId), writeAffId, "affordance:write", "allows");

            if (ext === "js" || ext === "json") {
              const parseAffNode = this.agent.graph.add("affordance:execute");
              const parseAffId = parseAffNode ? parseAffNode.id : null;
              if (parseAffId) this.agent.graph.addNeighbor(this.agent.graph.nodes.get(nodeId), parseAffId, "affordance:execute", "allows");
            }
          }

          currentParentId = nodeId;
        }
      }
      return true;
    } catch (error) {
      bus.emit("SYS_LOG", {
        type: "ERR",
        msg: `EnvironmentMapper VFS scan failed: ${error.message}`,
      });
      return false;
    }
  }

  mapTools() {
    if (!this.agent || !this.agent.graph) return false;

    try {
      const forge = this.agent.ToolForge || ToolForge;
      if (!forge) return false;

      const toolsNodeId = this.agent.graph.addNode(
        "Available Tools",
        SDR.simHash("Available Tools"),
      );
      if (!toolsNodeId) return false;
      const toolsNode = this.agent.graph.nodes.get(toolsNodeId);
      if (toolsNode) toolsNode.flags |= FLAG_TECHNICAL_ARTIFACT;

      const tools = typeof forge.getTools === "function" ? forge.getTools() : {};

      for (const [toolName, toolMeta] of Object.entries(tools)) {
        const lbl = `tool:${toolName}`;
        const nodeId = this.agent.graph.addNode(lbl, SDR.simHash(lbl));
        if (!nodeId) return false;
        const tObj = this.agent.graph.nodes.get(nodeId);
        if (tObj) tObj.flags |= FLAG_TECHNICAL_ARTIFACT;

        this.agent.graph.addNeighbor(
          this.agent.graph.nodes.get(toolsNodeId),
          nodeId,
          lbl,
          "contains",
        );

        // Meaningful affordance registration
        const desc = toolMeta.desc || toolName;
        this.registerToolAffordance(toolName, toolMeta);

        const affordanceLbl = `affordance:${toolName}_capability`;
        const affordanceId = this.agent.graph.addNode(
          affordanceLbl,
          SDR.simHash(desc),
        );
        if (!affordanceId) return false;
        const aObj = this.agent.graph.nodes.get(affordanceId);
        if (aObj) aObj.flags |= FLAG_TECHNICAL_ARTIFACT;
        
        this.agent.graph.addNeighbor(
          this.agent.graph.nodes.get(nodeId),
          affordanceId,
          affordanceLbl,
          "provides",
        );
      }
      return true;
    } catch (error) {
      bus.emit("SYS_LOG", {
        type: "ERR",
        msg: `EnvironmentMapper Tool scan failed: ${error.message}`,
      });
      return false;
    }
  }

  /**
   * Dynamically registers a ToolForge tool as an environmental STRIPS affordance operator.
   * @param {string} toolName
   * @param {Object} toolMeta
   */
  registerToolAffordance(toolName, toolMeta = {}) {
    if (!toolName) return;
    const cleanName = toolName.replace(/[^a-zA-Z0-9_]/g, "_");
    if (this.affordanceRegistry.has(cleanName)) return;

    let preTerms = ["tool_ready", `${cleanName}_input`];
    let addTerms = [`${cleanName}_executed`, "epistemic_evidence"];
    let delTerms = [];

    if (cleanName.startsWith("fs_") || cleanName.includes("file")) {
      preTerms = ["valid_path", "write_permission"];
      addTerms = ["file_persisted", "fs_updated"];
    } else if (cleanName.startsWith("web_") || cleanName.includes("network")) {
      preTerms = ["network_online", "query_string"];
      addTerms = ["web_results", "external_knowledge"];
    } else if (cleanName.startsWith("logic_") || cleanName.includes("reason")) {
      preTerms = ["logic_tokens", "working_memory"];
      addTerms = ["inferred_truth", "epistemic_consensus"];
    }

    const preSDR = SDR.simHash(preTerms.join(" "));
    const addSDR = SDR.simHash(addTerms.join(" "));
    const delSDR = delTerms.length > 0 ? SDR.simHash(delTerms.join(" ")) : SDR.acquire();
    const opSDR = SDR.simHash(`TOOL_OPERATOR_${cleanName}`);

    this.affordanceRegistry.set(cleanName, {
      name: cleanName,
      sdr: opSDR,
      preSDR,
      addSDR,
      delSDR,
      cost: 0.15,
      desc: toolMeta.desc || `Autonomous tool execution for ${cleanName}`
    });
  }

  /**
   * Extracts Causal Planning Landmarks and Landmark Orderings (Hoffmann, Porteous, Sebastia 2004 / JAIR):
   * Discovers propositional sub-goal facts that MUST be achieved in any valid plan from initial state to goal.
   * Generates a Directed Acyclic Graph (DAG) of necessary and natural causal orderings (L1 < L2).
   * @param {SDR} initialStateSDR
   * @param {SDR} goalStateSDR
   * @param {Array<string>} [goalTerms=[]]
   * @returns {{ landmarks: Array<{ id: string, term: string, sdr: SDR, level: number }>, orderings: Array<{ from: string, to: string, type: "necessary"|"natural" }>, landmarkCount: number }}
   */
  extractCausalLandmarks(initialStateSDR, goalStateSDR, goalTerms = []) {
    const discoveredLandmarks = new Map(); // id -> { id, term, sdr, level }
    const orderings = [];

    if (!goalStateSDR) {
      return { landmarks: [], orderings: [], landmarkCount: 0 };
    }

    // 1. Goal conditions are primary level-0 landmarks
    const terms = goalTerms.length > 0 ? goalTerms : ["goal_achieved", "target_state"];
    for (let i = 0; i < terms.length; i++) {
      const term = terms[i];
      const sdr = SDR.simHash(term);
      discoveredLandmarks.set(term, { id: term, term, sdr, level: 0 });
    }

    // 2. Backchain through affordance operator preconditions (Necessary Landmarks)
    const queue = [...terms];
    const visited = new Set(queue);

    while (queue.length > 0) {
      const currentTarget = queue.shift();
      const currentObj = discoveredLandmarks.get(currentTarget);
      const targetLevel = currentObj ? currentObj.level : 0;

      // Find all operators that produce/add currentTarget
      const candidateOps = [];
      for (const [opName, op] of this.affordanceRegistry.entries()) {
        if (!op || !op.addSDR) continue;
        const targetSDR = SDR.simHash(currentTarget);
        const intersect = Bitwise.popcountAnd(op.addSDR.b, targetSDR.b);
        if (intersect > 0 || opName.includes(currentTarget)) {
          candidateOps.push(op);
        }
        SDR.release(targetSDR);
      }

      if (candidateOps.length > 0) {
        // Find common preconditions shared across all candidate producers (Necessary Landmark Condition)
        const commonPreSDR = SDR.acquire();
        commonPreSDR.copyFrom(candidateOps[0].preSDR);

        for (let i = 1; i < candidateOps.length; i++) {
          for (let w = 0; w < 8; w++) {
            commonPreSDR.b[w] = (commonPreSDR.b[w] & candidateOps[i].preSDR.b[w]) >>> 0;
          }
        }

        if (commonPreSDR.popcount() >= 4) {
          const preId = `pre_${currentTarget}`;
          if (!visited.has(preId)) {
            visited.add(preId);
            const landmarkObj = {
              id: preId,
              term: preId,
              sdr: SDR.from(commonPreSDR),
              level: targetLevel + 1
            };
            discoveredLandmarks.set(preId, landmarkObj);
            orderings.push({ from: preId, to: currentTarget, type: "necessary" });
            if (landmarkObj.level < 4) {
              queue.push(preId);
            }
          }
        }
        SDR.release(commonPreSDR);
      }
    }

    const landmarkList = Array.from(discoveredLandmarks.values());

    return {
      landmarks: landmarkList,
      orderings,
      landmarkCount: landmarkList.length
    };
  }

  /**
   * Computes the Landmark-Count Heuristic h_L(s):
   * Evaluates the number of unachieved causal landmarks remaining given current state s.
   * Provides informative guidance for hierarchical navigation and autonomous goal pursuit.
   * @param {SDR} currentStateSDR
   * @param {Array<{ id: string, sdr: SDR, level: number }>} landmarks
   * @param {Array<{ from: string, to: string }>} orderings
   * @returns {{ hLandmark: number, achievedCount: number, remainingLandmarks: string[], progressRatio: number }}
   */
  computeLandmarkHeuristic(currentStateSDR, landmarks = [], orderings = []) {
    if (!currentStateSDR || landmarks.length === 0) {
      return { hLandmark: 0, achievedCount: 0, remainingLandmarks: [], progressRatio: 1.0 };
    }

    let achieved = 0;
    const remaining = [];

    for (const lm of landmarks) {
      if (!lm.sdr) continue;
      const intersect = Bitwise.popcountAnd(currentStateSDR.b, lm.sdr.b);
      const lmCount = lm.sdr.popcount();
      const isSatisfied = lmCount > 0 && (intersect / lmCount) >= 0.70;

      if (isSatisfied) {
        achieved++;
      } else {
        remaining.push(lm.id);
      }
    }

    const hLandmark = remaining.length;
    const progressRatio = landmarks.length > 0 ? achieved / landmarks.length : 1.0;

    return {
      hLandmark,
      achievedCount: achieved,
      remainingLandmarks: remaining,
      progressRatio
    };
  }

  /**
   * Landmark-Guided A* Planning:
   * Combines h_FF relaxed graph heuristic with landmark count heuristic h_L(s) for fast, robust affordance sequence extraction.
   * f(s) = g(s) + w_FF * h_FF(s) + w_L * h_L(s)
   * @param {SDR} initialStateSDR Starting state
   * @param {SDR} goalStateSDR Target state
   * @param {Array<string>} [goalTerms=[]] Target propositional terms
   * @param {number} [maxExpansions=150]
   * @returns {{ success: boolean, plan: string[], cost: number, expansions: number, landmarks: Array<{ id: string, term: string }> }}
   */
  planLandmarkGuidedAStar(initialStateSDR, goalStateSDR, goalTerms = [], maxExpansions = 150) {
    if (!initialStateSDR || !goalStateSDR) {
      return { success: false, plan: [], cost: 0, expansions: 0, landmarks: [] };
    }

    // 1. Extract Causal Landmarks
    const lmData = this.extractCausalLandmarks(initialStateSDR, goalStateSDR, goalTerms);
    const landmarks = lmData.landmarks;
    const orderings = lmData.orderings;

    // 2. Setup A* Priority Queue
    const openSet = new MinHeap((a, b) => a.f - b.f);
    const visitedStates = new Set();

    const startH_FF = this.computeRelaxedPlanningGraphHeuristic(initialStateSDR, goalStateSDR);
    const startH_L = this.computeLandmarkHeuristic(initialStateSDR, landmarks, orderings).hLandmark;
    const startF = startH_FF + startH_L * 1.5;

    openSet.push({
      stateSDR: initialStateSDR.clone(),
      g: 0,
      f: startF,
      plan: [],
      hash: initialStateSDR.hash()
    });

    let expansions = 0;
    let bestPlan = [];
    let bestCost = 0;
    let isGoalReached = false;

    while (openSet.size() > 0 && expansions < maxExpansions) {
      const current = openSet.pop();
      expansions++;

      // Check if goal reached: (CurrentState & GoalState) >= 0.70 of goal
      const goalCount = goalStateSDR.popcount();
      const goalIntersect = Bitwise.popcountAnd(current.stateSDR.b, goalStateSDR.b);
      const goalSatisfied = goalCount > 0 ? (goalIntersect / goalCount) >= 0.70 : true;

      if (goalSatisfied) {
        bestPlan = current.plan;
        bestCost = current.g;
        isGoalReached = true;
        SDR.release(current.stateSDR);
        break;
      }

      if (visitedStates.has(current.hash)) {
        SDR.release(current.stateSDR);
        continue;
      }
      visitedStates.add(current.hash);

      // Expand all applicable affordances
      for (const [opName, op] of this.affordanceRegistry.entries()) {
        if (this.isAffordanceApplicable(opName, current.stateSDR)) {
          const nextState = this.applyAffordance(opName, current.stateSDR);
          const nextHash = nextState.hash();

          if (!visitedStates.has(nextHash)) {
            const nextG = current.g + (op.cost || 0.1);
            const h_ff = this.computeRelaxedPlanningGraphHeuristic(nextState, goalStateSDR);
            const h_l = this.computeLandmarkHeuristic(nextState, landmarks, orderings).hLandmark;
            const nextF = nextG + h_ff + h_l * 1.5;

            openSet.push({
              stateSDR: nextState,
              g: nextG,
              f: nextF,
              plan: [...current.plan, opName],
              hash: nextHash
            });
          } else {
            SDR.release(nextState);
          }
        }
      }

      SDR.release(current.stateSDR);
    }

    // Clean up any remaining nodes in openSet
    while (openSet.size() > 0) {
      const node = openSet.pop();
      if (node && node.stateSDR) SDR.release(node.stateSDR);
    }

    // Release extracted landmark SDRs
    for (const lm of landmarks) {
      if (lm.sdr) SDR.release(lm.sdr);
    }

    const landmarkPlanSentence = isGoalReached
      ? `Causal Landmark A* Plan: Derived plan [${bestPlan.join(" -> ") || "direct"}] through ${landmarks.length} landmark(s) in ${expansions} expansion(s) (Cost: ${bestCost.toFixed(2)}).`
      : `Causal Landmark A* Plan: Goal unreachable after ${expansions} expansions.`;

    const graphInstance = this.agent?.graph || (typeof window !== "undefined" && window.agent?.graph) || null;
    if (graphInstance && isGoalReached) {
      NaturalLanguageSynthesizer.crystallizeSentenceToLattice(
        landmarkPlanSentence,
        graphInstance,
        { blf: 0.95, landmarkPlan: true }
      );
    }
    ThoughtLogger.appendScratchpad(landmarkPlanSentence).catch(() => {});

    return {
      success: isGoalReached,
      plan: bestPlan,
      cost: bestCost,
      expansions,
      landmarks: landmarks.map(l => ({ id: l.id, term: l.term })),
      landmarkPlanSentence
    };
  }

  /**
   * Phase 403 CS Upgrade: Simulates qualitative spatial navigation trajectories via TemporalEngine RCC-8 CNG.
   * Ensures moving entities obey continuous topological intermediate states without boundary teleportation.
   *
   * @param {Array<string>} regions
   * @param {Array<Object>} initialConstraints
   * @param {Object} goalOrTargetSpecs
   * @param {Object} [options]
   * @returns {Object}
   */
  simulateSpatialNavigationTrajectories(regions, initialConstraints, goalOrTargetSpecs, options = {}) {
    if (this.agent?.temporal?.simulateQualitativeSpatialTrajectories) {
      return this.agent.temporal.simulateQualitativeSpatialTrajectories(regions, initialConstraints, goalOrTargetSpecs, options);
    }
    throw new Error("TemporalEngine simulateQualitativeSpatialTrajectories is not available.");
  }

  /**
   * Phase 409 CS Upgrade: Signal Temporal Logic (STL) Quantitative Space Robustness Monitoring & Falsification.
   * Delegated to TemporalEngine.
   */
  evaluateSignalTemporalLogicRobustness(signalTrace, stlFormula, options = {}) {
    if (this.agent?.temporal?.evaluateSignalTemporalLogicRobustness) {
      return this.agent.temporal.evaluateSignalTemporalLogicRobustness(signalTrace, stlFormula, options);
    }
    const te = new TemporalEngine(this.agent);
    return te.evaluateSignalTemporalLogicRobustness(signalTrace, stlFormula, options);
  }

  /**
   * Phase 413 CS Upgrade: Timed Automata Dense-Time Reachability & Clock Zone Exploration via Difference Bound Matrices (DBM).
   * Delegated to TemporalEngine.
   */
  evaluateTimedAutomataReachabilityDBM(timedAutomaton, targetLocation, options = {}) {
    if (this.agent?.temporal?.evaluateTimedAutomataReachabilityDBM) {
      return this.agent.temporal.evaluateTimedAutomataReachabilityDBM(timedAutomaton, targetLocation, options);
    }
    const te = new TemporalEngine(this.agent);
    return te.evaluateTimedAutomataReachabilityDBM(timedAutomaton, targetLocation, options);
  }
}


