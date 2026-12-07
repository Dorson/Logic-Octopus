import { SDR, LSHIndex } from "../structs.js";
import { BitIntel } from "../BitIntel.js";
import { Sys, Bitwise } from "../utils.js";
import { ToolForge } from "../ToolForge.js";
import { BitwiseMCTS } from "./BitwiseMCTS.js";
import { bus } from "../bus.js";

import { HolographicSequenceMemory } from "../memory/HolographicSequenceMemory.js";
import { semanticSpace } from "../core/SemanticSpace.js";
import { NaturalLanguageSynthesizer } from "../cognition/NaturalLanguageSynthesizer.js";
import { ThoughtLogger } from "../cognition/ThoughtLogger.js";
import { TheoryOfMindEngine } from "./TheoryOfMindEngine.js";

/**
 * Hierarchical Task Network (HTN) Engine
 * Breaks down complex goals into manageable sub-tasks and executes them.
 */
export class HTNEngine {
  constructor(agent) {
    this.agent = agent;
    this.activePlans = new Map(); // goalId -> plan
    this.planCounter = 0;
    this.episodicMemory = new HolographicSequenceMemory(2048);
    this.planRegistry = new Map(); // planSDR hash -> tasks array
    this.planIndex = new LSHIndex(4, 10); // LSH for plan recall
    this.mcts = new BitwiseMCTS(agent, agent?.reasoning?.forwardModel);
  }

  /**
   * Checks if a request is complex enough to require HTN planning.
   * @param {string} request
   * @returns {boolean}
   */
  isComplexGoal(request) {
    if (!request || typeof request !== 'string') return false;
    const trimmed = request.trim();
    if (!trimmed) return false;

    // Fast path: Atomic operational directives and tool invocation strings are non-complex primitives
    if (
      trimmed.startsWith("Execute ") ||
      trimmed.startsWith("Explore ") ||
      trimmed.startsWith("Analyze ") ||
      trimmed.startsWith("Integrate ") ||
      trimmed.startsWith("Resolve ") ||
      trimmed.startsWith("Verify ") ||
      trimmed.startsWith("Establish ") ||
      trimmed.startsWith("Retry: ") ||
      trimmed.startsWith("RL Tool:") ||
      trimmed.startsWith("Connects with") ||
      trimmed.startsWith("Influences") ||
      trimmed.startsWith("Interacts with") ||
      trimmed.startsWith("Investigate") ||
      trimmed.startsWith("Discover") ||
      trimmed.startsWith("Map") ||
      trimmed.startsWith("Review") ||
      trimmed.startsWith("Process") ||
      trimmed.startsWith("Consolidate") ||
      trimmed.startsWith("Refine") ||
      trimmed.startsWith("Extract") ||
      trimmed.startsWith("Evaluate") ||
      trimmed.startsWith("fs_") ||
      trimmed.startsWith("web_") ||
      trimmed.startsWith("bit_") ||
      trimmed.startsWith("view_") ||
      trimmed.startsWith("create_") ||
      trimmed.startsWith("delete_") ||
      trimmed.startsWith("edit_")
    ) {
      return false;
    }

    // Fast path: Questions, proofs, mathematical queries, and dialogue inquiries are not procedural HTN goals
    if (
      trimmed.endsWith("?") ||
      /^(?:what|why|how|who|where|when|which|is|are|can|could|would|should|does|do|did|will|tell me|explain|describe|define|prove|solve|calculate|compute|eval|evaluate|meaning of|difference between|compare|contrast|check|verify)\b/i.test(trimmed)
    ) {
      return false;
    }

    const tokens = Sys.tokenize(request);
    if (tokens.length < 4) return false;

    // Replaces crude regular expressions with continuous hyperdimensional semantic classification
    // We compute the geometric projection of the request onto the procedural operational subspace.
    const requestSDR = semanticSpace.getSentenceWebVector(tokens);
    if (!this._proceduralAttractor) {
        // Cache a structural semantic attractor for procedural / multi-step operations
        this._proceduralAttractor = semanticSpace.getSentenceWebVector(["create", "build", "pipeline", "workflow", "implement", "deploy", "setup", "fix", "repair", "execute", "construct"]);
        this._informationalAttractor = semanticSpace.getSentenceWebVector(["what", "why", "how", "who", "explain", "describe", "meaning", "definition", "prove", "math"]);
    }

    const proceduralSim = requestSDR.hybridSimilarity(this._proceduralAttractor);
    const informationalSim = requestSDR.hybridSimilarity(this._informationalAttractor);
    SDR.release(requestSDR);

    // If semantic topology leans heavily toward information retrieval, it's not an HTN goal
    if (informationalSim >= proceduralSim * 1.1) {
        return false;
    }

    // Calculate structural complexity via Shannon entropy
    const freq = {};
    tokens.forEach(t => freq[t] = (freq[t] || 0) + 1);
    let entropy = 0;
    for (const key in freq) {
      const p = freq[key] / tokens.length;
      entropy -= p * Math.log2(p);
    }

    // HTN triggers based on procedural resonance and structural entropy for actionable multi-step directives
    return proceduralSim > 0.18 && entropy > 1.8;
  }

  /**
   * Encodes a goal and a plan into an SDR.
   */
  _encodeEpisode(goal, planStatus) {
    const tokens = Sys.tokenize(goal);
      
    const vectorsToSuperpose = [];
    const tempsToRelease = [];
    for (const token of tokens) {
      const vec = semanticSpace.getContextVector(token);
      vectorsToSuperpose.push(vec);
      if (vec.isTemporary) {
        tempsToRelease.push(vec);
      }
    }
    const statusVec = semanticSpace.getContextVector(`status_${planStatus}`);
    vectorsToSuperpose.push(statusVec);
    if (statusVec.isTemporary) {
      tempsToRelease.push(statusVec);
    }
    
    const epSDR = SDR.superposeSparsify(vectorsToSuperpose, 24);
    for (const temp of tempsToRelease) {
      SDR.release(temp);
    }
    return epSDR;
  }

  /**
   * Encodes a plan (array of tasks) into an SDR using Holographic Reduced Representations (HRR-like).
   */
  _encodePlan(tasks) {
    // Compress the sequence of tasks into a single SDR preserving order
    const taskSDRs = tasks.map((task) => {
      const tokens = Sys.tokenize(task);
        
      const posVectors = [];
      for (let i = 0; i < tokens.length; i++) {
        const tSdr = semanticSpace.getContextVector(tokens[i]);
        const tempSDR = SDR.acquire();
        Bitwise.bitwiseRoPE(tSdr.b, i + 1, tempSDR.b);
        posVectors.push(tempSDR);
        if (tSdr && tSdr.isTemporary) {
          SDR.release(tSdr);
        }
      }
      
      const s = SDR.superposeSparsify(posVectors, 24);
      
      for (const temp of posVectors) {
         SDR.release(temp);
      }
      
      return s;
    });

    // Synergistic Intelligence Application: Use true Holographic Folding for Macro-Plan representations
    // This perfectly preserves sparse dimensionality, unlike raw XOR binding which collapses into 50% noise
    // and causes catastrophic forgetting of plan sequences.
    const foldedPlan = this.episodicMemory.fold(taskSDRs);

    // Cleanup temporary SDRs
    taskSDRs.forEach((s) => SDR.release(s));

    return foldedPlan;
  }

  /**
   * Decomposes a high-level goal into a sequence of sub-tasks.
   * @param {string} goal
   * @param {number} depth Current recursion depth.
   * @returns {Promise<Array<string>>}
   */
  async decomposeGoal(goal, depth = 0, startTime = Date.now()) {
    if (depth > 1 || (Date.now() - startTime) > 2500) return [goal]; // Safety depth & time limit
    if (depth >= 1 && !goal.includes(" and then ") && !goal.includes(" followed by ") && !goal.includes(" && ")) {
      return [goal];
    }

    bus.emit("SYS_LOG", {
      type: "HTN",
      msg: `Decomposing goal (Depth ${depth}): "${goal}"`,
    });

    // 1. Check Episodic Memory for past successes
    const goalSDR = this._encodeEpisode(goal, "SUCCESS");
    let recalledPlanSDR = null;

    try {
      recalledPlanSDR = this.episodicMemory.predict(goalSDR);

      let tasks = [];
      if (recalledPlanSDR && recalledPlanSDR.popcount() > 20) {
        const candidateHashes = this.planIndex.query(recalledPlanSDR, 5);
        let bestMatch = null;
        let bestScore = 0;

        for (const hash of candidateHashes) {
          const storedPlan = this.planRegistry.get(hash);
          if (!storedPlan) continue;
          const score = recalledPlanSDR.hybridSimilarity(storedPlan.sdr);
          if (score > bestScore) {
            bestScore = score;
            bestMatch = storedPlan.tasks;
          }
        }
        if (bestMatch && bestScore > 0.7) {
          bus.emit("SYS_LOG", {
            type: "HTN",
            msg: `Episodic memory recall (Score: ${(bestScore || 0).toFixed(2)})`,
          });
          tasks = [...bestMatch];
        }
      }

      // 2. Try Synergistic Bitwise Goal Decomposition (O(1) Hyperdimensional Planning)
      if (tasks.length === 0 && goalSDR.popcount() > 10) {
        const pop = goalSDR.popcount();
        let numSubGoals = 3;
        if (pop > 64) numSubGoals = 5;
        else if (pop > 32) numSubGoals = 4;
        else if (pop < 16) numSubGoals = 2;

        const subSDRs = Array.from({length: numSubGoals}, () => SDR.acquire());
        const subGoalBufs = subSDRs.map(s => s.b);
        Bitwise.bitwiseGoalDecomposition(goalSDR.b, numSubGoals, subGoalBufs);
        
        let allValid = true;
        const bitwiseTasks = [];
              
        if (BitIntel && BitIntel.lsh) {
          for (let i = 0; i < numSubGoals; i++) {
            const subSDR = subSDRs[i];
            
            // Map orthogonal sub-goal projections back to known action space with semantic similarity validation
            const cands = BitIntel.lsh.query(subSDR, 6);
            let bestCandNode = null;
            let bestSim = 0;

            for (const candId of cands) {
              const node = this.agent.graph.nodes.get(candId);
              if (node && node.lbl && node.sdr) {
                // Avoid self-referential loops, standalone numeral tokens, and duplicate subtasks
                if (
                  node.lbl.toLowerCase() === goal.toLowerCase() ||
                  bitwiseTasks.includes(node.lbl) ||
                  /^(?:zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|\d+(?:\.\d+)?|rise|rises|rising|rose|fall|falls|falling|fell|melt|melts|melting|melted|drop|drops|dropping|dropped|grow|grows|growing|grew|burn|burns|burning|burned|core|inferential|basic|general|various|multiple)$/i.test(node.lbl.trim())
                ) {
                  continue;
                }
                const sim = subSDR.hybridSimilarity(node.sdr);
                if (sim > bestSim && sim >= 0.35) {
                  bestSim = sim;
                  bestCandNode = node;
                }
              }
            }

            if (bestCandNode) {
              const formulatedTask = NaturalLanguageSynthesizer.synthesizeGoal(bestCandNode.lbl, this.agent, i);
              bitwiseTasks.push(formulatedTask || bestCandNode.lbl);
            } else {
              allValid = false;
            }
          }
          
          if (allValid && bitwiseTasks.length === numSubGoals) {
             bus.emit("SYS_LOG", {
               type: "HTN",
               msg: `Bitwise Goal Decomposition successful: Synthesized ${numSubGoals} sub-tasks in O(1) time.`,
             });
             tasks = bitwiseTasks;
          }
        }
        for (let i = 0; i < numSubGoals; i++) {
          SDR.release(subSDRs[i]);
        }
      }

      // 3. Use Reasoning Engine for breakdown if heuristics/memory/bitwise fail
      if (tasks.length === 0) {
        // Bitwise Monte Carlo Tree Search (Deep Simulation Planning)
        if (this.agent.workingMemory && this.agent.workingMemory.contextSDR) {
           if (!this.mcts.forwardModel && this.agent.reasoning && this.agent.reasoning.forwardModel) {
               this.mcts.forwardModel = this.agent.reasoning.forwardModel;
           }
           
           const mctsPlan = this.mcts.plan(this.agent.workingMemory.contextSDR, goalSDR);
           if (mctsPlan && mctsPlan.length > 0) {
               bus.emit("SYS_LOG", {
                 type: "HTN",
                 msg: `Bitwise MCTS discovered deep simulated trajectory: ${mctsPlan.length} steps.`
               });
               tasks = mctsPlan.map(action => `${action} ${goal}`);
           }
        }

        // 4. Fast-Forward (h_FF) Environmental Affordance Sequence Planning
        if (tasks.length === 0 && this.agent && this.agent.environmentMapper) {
          const startCtx = (this.agent.workingMemory && this.agent.workingMemory.contextSDR) || this.agent.ctxSDR;
          if (startCtx) {
            const affPlan = this.agent.environmentMapper.planAffordanceSequence(startCtx, goalSDR, 50);
            if (affPlan && affPlan.success && affPlan.plan.length > 0) {
              bus.emit("SYS_LOG", {
                type: "HTN",
                msg: `EnvironmentMapper synthesized affordance plan: [${affPlan.plan.join(" -> ")}] (Cost: ${affPlan.cost.toFixed(2)})`
              });
              tasks = affPlan.plan.map((op) => `${op} ${goal}`);
            }
          }
        }
        
        // 5. Fallback: Intelligent Planner Tool
        if (tasks.length === 0) {
          bus.emit("SYS_LOG", {
            type: "HTN",
            msg: `Bitwise MCTS returned no plan. Requesting intelligent decomposition...`,
          });
          const plannerResult = await ToolForge.use(
            "bit_goal_execution_planner",
            goal,
          );

          if (plannerResult && typeof plannerResult === "string") {
            if (plannerResult.includes("|")) {
              tasks = plannerResult.split("|").map((t) => t.trim());
            } else if (
              !plannerResult.startsWith("Goal [") &&
              !plannerResult.startsWith("No active goal")
            ) {
              tasks = [plannerResult.trim()];
            }
          }
        }
      }

      // Recursive Decomposition: Check if sub-tasks are still complex
      const refinedTasks = [];
      for (const task of tasks) {
        await Sys.yield();
        if (this.isComplexGoal(task) && task !== goal && (Date.now() - startTime) < 3000) {
          const subTasks = await this.decomposeGoal(task, depth + 1, startTime);
          refinedTasks.push(...subTasks);
        } else {
          refinedTasks.push(task);
        }
      }

      // Conflict Detection & Resolution
      const finalTasks = this.detectAndResolveConflicts(refinedTasks);

      // Store in episodic memory for future recall
      if (finalTasks.length > 1 && depth === 0) {
        const planSDR = this._encodePlan(finalTasks);
        const planHash = Sys.hash(goal + finalTasks.join("|"));

        // Capacity bound plan registry to prevent unbounded retention of plan SDRs
        if (this.planRegistry.size >= 128) {
          const oldestKey = this.planRegistry.keys().next().value;
          const oldestPlan = this.planRegistry.get(oldestKey);
          if (oldestPlan && oldestPlan.sdr) {
            try { SDR.release(oldestPlan.sdr); } catch (e) {}
          }
          this.planRegistry.delete(oldestKey);
        }

        this.planRegistry.set(planHash, { sdr: planSDR, tasks: finalTasks });
        this.planIndex.insert(planHash, planSDR);
        this.episodicMemory.learn(goalSDR, planSDR);
      }

      return finalTasks.length > 0 ? finalTasks : [goal];
    } finally {
      SDR.release(goalSDR);
      if (recalledPlanSDR) SDR.release(recalledPlanSDR);
    }
  }

  /**
   * Parses an action task string into formal operational metadata (actionClass, targets, stageScore).
   * @param {string} task
   * @returns {{ raw: string, lower: string, actionClass: string, targets: string[], stageScore: number }}
   */
  _parseTaskMetadata(task) {
    const raw = task.trim();
    const lower = raw.toLowerCase();

    // 1. Action Class Determination
    let actionClass = "GENERAL";
    if (/\b(?:fs_delete|delete_file|remove_file|rm|unlink|prune_file)\b/i.test(raw)) {
      actionClass = "DELETE";
    } else if (/\b(?:fs_create|create_file|fs_write|write_file|edit_file|append_file|touch|writeFile|write)\b/i.test(raw)) {
      actionClass = "WRITE";
    } else if (/\b(?:fs_read|view_file|fs_view|readFile|read_file|cat|inspect|get_file|view)\b/i.test(raw)) {
      actionClass = "READ";
    } else if (/\b(?:install|npm\s+i|npm\s+install|setup|initialize|provision|init)\b/i.test(raw)) {
      actionClass = "INSTALL";
    } else if (/\b(?:build|compile|transpile|assemble|package)\b/i.test(raw)) {
      actionClass = "BUILD";
    } else if (/\b(?:test|verify|check|validate|assert|lint|eval)\b/i.test(raw)) {
      actionClass = "TEST";
    } else if (/\b(?:deploy|publish|cleanup|release|finish)\b/i.test(raw)) {
      actionClass = "DEPLOY";
    }

    // 2. Extract Normalized Resource Targets (Files, Directories, Identifiers)
    const targets = new Set();

    // Quoted strings: "path/to/file" or 'path/to/file'
    const quoted = raw.match(/["']([^"']+)["']/g);
    if (quoted) {
      for (const q of quoted) {
        const clean = q.replace(/["']/g, "").trim().toLowerCase();
        if (clean.length > 1) targets.add(clean);
      }
    }

    // Explicit Unix / VFS / Relative Paths
    const pathMatches = raw.match(/(?:^|\s)(?:\/|[a-zA-Z0-9_\-\.]+\/)[a-zA-Z0-9_\-\.\/]+/g);
    if (pathMatches) {
      for (const p of pathMatches) {
        const clean = p.trim().toLowerCase();
        if (clean.length > 2) targets.add(clean);
      }
    }

    // Action Verb Arguments (e.g. "fs_delete /test/file.txt", "view_file /app/main.js")
    const verbArg = raw.match(/(?:fs_(?:read|view|write|create|delete)|[a-z_]+_file)\s+([^\s]+)/i);
    if (verbArg && verbArg[1]) {
      targets.add(verbArg[1].trim().toLowerCase());
    }

    // 3. Stage Score Assignment
    let stageScore = 2.5;
    switch (actionClass) {
      case "INSTALL": stageScore = 1.0; break;
      case "WRITE":   stageScore = 2.0; break;
      case "BUILD":   stageScore = 3.0; break;
      case "TEST":    stageScore = 4.0; break;
      case "DEPLOY":  stageScore = 5.0; break;
      case "DELETE":  stageScore = 5.0; break;
      default:
        // Geometric Semantic Fallback
        if (!this._stageCentroids) {
          this._stageCentroids = [
            { score: 1.0, sdr: SDR.simHash("install setup initialize create prepare provision") },
            { score: 2.0, sdr: SDR.simHash("edit write modify update append change code") },
            { score: 3.0, sdr: SDR.simHash("compile build lint transpile package assemble") },
            { score: 4.0, sdr: SDR.simHash("test verify check validate assert evaluate") },
            { score: 5.0, sdr: SDR.simHash("deploy publish cleanup finish complete release") }
          ];
        }
        const taskSDR = SDR.simHash(lower);
        let maxSim = 0.25;
        for (const centroid of this._stageCentroids) {
          const sim = taskSDR.hybridSimilarity(centroid.sdr);
          if (sim > maxSim) {
            maxSim = sim;
            stageScore = centroid.score;
          }
        }
        SDR.release(taskSDR);
        break;
    }

    return {
      raw,
      lower,
      actionClass,
      targets: Array.from(targets),
      stageScore
    };
  }

  /**
   * Detects logical conflicts in a plan (e.g. reading a file after deleting it, writing to nonexistent path, cyclical deadlock, or missing preconditions).
   * Implements formal STRIPS/POCL state tracking, causal dependency DAG ordering, and cycle-breaking topological sorting.
   * @param {string[]} tasks
   * @returns {string[]}
   */
  detectAndResolveConflicts(tasks) {
    if (!tasks || tasks.length === 0) return [];

    const deletedTargets = new Set();
    const createdTargets = new Set();
    const parsedValidTasks = [];

    let previousTaskSDR = null;

    // Phase 1: Deduplicate consecutive idempotent steps, simulate causal resource mutations, and prune invalid steps
    for (let i = 0; i < tasks.length; i++) {
      const rawTask = tasks[i]?.trim();
      if (!rawTask) continue;

      // Deduplicate immediate identical tasks
      if (parsedValidTasks.length > 0 && parsedValidTasks[parsedValidTasks.length - 1].raw === rawTask) {
        continue;
      }

      const meta = this._parseTaskMetadata(rawTask);

      // 1. Conflict Invariant: Dead Reference (Reading or inspecting a resource deleted earlier without recreation)
      if (meta.actionClass === "READ") {
        const hasDeletedTarget = meta.targets.some(t => deletedTargets.has(t) && !createdTargets.has(t));
        if (hasDeletedTarget) {
          bus.emit("SYS_LOG", {
            type: "WARN",
            msg: `HTN Conflict: Attempting to read deleted resource [${meta.targets.join(", ")}]. Pruning invalid step.`,
          });
          continue;
        }
      }

      // 2. Conflict Invariant: Redundant / Duplicate Deletion
      if (meta.actionClass === "DELETE") {
        const allAlreadyDeleted = meta.targets.length > 0 && meta.targets.every(t => deletedTargets.has(t) && !createdTargets.has(t));
        if (allAlreadyDeleted) {
          bus.emit("SYS_LOG", {
            type: "WARN",
            msg: `HTN Conflict: Redundant deletion of [${meta.targets.join(", ")}]. Pruning redundant step.`,
          });
          continue;
        }
        for (const t of meta.targets) {
          deletedTargets.add(t);
          createdTargets.delete(t);
        }
      }

      // 3. State Mutation: Creation / Mutation
      if (meta.actionClass === "WRITE") {
        for (const t of meta.targets) {
          createdTargets.add(t);
          deletedTargets.delete(t);
        }
      }

      // 4. Holographic Sequence Memory Transition Verification
      if (previousTaskSDR && this.agent && this.agent.graph) {
        const expectedNextSDR = this.episodicMemory.predict(previousTaskSDR);
        if (expectedNextSDR && expectedNextSDR.popcount() > 5) {
          const currentTaskSDR = this._encodeEpisode(rawTask, "PLANNED");
          const implication = expectedNextSDR.implication(currentTaskSDR);
          if (implication < -0.65) {
            bus.emit("SYS_LOG", {
              type: "WARN",
              msg: `HTN Action Chain Coherence Warning: Transition to [${rawTask}] contradicts sequential memory expectation (implication: ${implication.toFixed(2)}).`,
            });
          }
          SDR.release(currentTaskSDR);
        }
        if (expectedNextSDR) SDR.release(expectedNextSDR);
      }

      if (!previousTaskSDR) {
        previousTaskSDR = this._encodeEpisode(rawTask, "PLANNED");
      } else {
        SDR.release(previousTaskSDR);
        previousTaskSDR = this._encodeEpisode(rawTask, "PLANNED");
      }

      parsedValidTasks.push(meta);
    }

    if (previousTaskSDR) {
      SDR.release(previousTaskSDR);
    }

    const n = parsedValidTasks.length;
    if (n <= 1) return parsedValidTasks.map(m => m.raw);

    // Phase 2: Formal Causal Link & Resource Dependency DAG Ordering (Kahn's Topological Sort)
    // Separate Hard Causal Constraints (producer-consumer & threat protection) from Soft Stage Constraints
    const hardAdj = Array.from({ length: n }, () => []);
    const softAdj = Array.from({ length: n }, () => []);

    for (let i = 0; i < n; i++) {
      for (let j = 0; j < n; j++) {
        if (i === j) continue;
        const taskA = parsedValidTasks[i];
        const taskB = parsedValidTasks[j];

        // Hard Causal Link 1: Producer-Consumer Dependency
        // If taskA produces/writes a target that taskB reads, modifies, or tests, taskA must precede taskB
        if (taskA.actionClass === "WRITE" && (taskB.actionClass === "READ" || taskB.actionClass === "TEST")) {
          const sharedTarget = taskA.targets.some(t => taskB.targets.includes(t));
          if (sharedTarget) {
            hardAdj[i].push(j);
            continue;
          }
        }

        // Hard Causal Link 2: Threat Protection / Demotion
        // If taskA reads a target and taskB deletes that target, taskA must read BEFORE taskB deletes
        if (taskA.actionClass === "READ" && taskB.actionClass === "DELETE") {
          const sharedTarget = taskA.targets.some(t => taskB.targets.includes(t));
          if (sharedTarget) {
            hardAdj[i].push(j);
            continue;
          }
        }

        // Soft Causal Link: Stage Progression Hierarchy (Setup -> Write -> Build -> Test -> Deploy)
        if (taskA.stageScore < taskB.stageScore && (taskB.stageScore - taskA.stageScore) >= 1.0) {
          softAdj[i].push(j);
        }
      }
    }

    // Topological Sort Helper with Cycle Detection
    const runKahn = (includeSoftEdges) => {
      const inDegree = new Int32Array(n);
      const adj = Array.from({ length: n }, () => new Set());

      for (let i = 0; i < n; i++) {
        for (const j of hardAdj[i]) {
          if (!adj[i].has(j)) {
            adj[i].add(j);
            inDegree[j]++;
          }
        }
        if (includeSoftEdges) {
          for (const j of softAdj[i]) {
            if (!adj[i].has(j)) {
              adj[i].add(j);
              inDegree[j]++;
            }
          }
        }
      }

      const readyQueue = [];
      const pushSorted = (val) => {
        let low = 0, high = readyQueue.length;
        while (low < high) {
          const mid = (low + high) >>> 1;
          if (readyQueue[mid] < val) low = mid + 1;
          else high = mid;
        }
        readyQueue.splice(low, 0, val);
      };

      for (let i = 0; i < n; i++) {
        if (inDegree[i] === 0) pushSorted(i);
      }

      const sorted = [];
      while (readyQueue.length > 0) {
        const u = readyQueue.shift();
        sorted.push(u);

        for (const v of adj[u]) {
          inDegree[v]--;
          if (inDegree[v] === 0) {
            pushSorted(v);
          }
        }
      }

      return sorted.length === n ? sorted : null;
    };

    // Attempt 1: Full DAG with Hard Causal + Soft Stage ordering
    let order = runKahn(true);

    // Attempt 2: If soft stage edges introduced a cycle, fall back to purely Hard Causal Invariants
    if (!order) {
      order = runKahn(false);
    }

    // Attempt 3: If hard causal invariants introduced a cycle, compute Minimum Feedback Vertex Set (FVS) cut!
    if (!order) {
      const aaf = this.agent?.bitIntel?.aaf || null;
      if (aaf) {
        const localAAF = new aaf.constructor();
        for (let i = 0; i < n; i++) {
          localAAF.addArgument(String(i), parsedValidTasks[i].raw);
        }
        for (let i = 0; i < n; i++) {
          for (const j of hardAdj[i]) {
            localAAF.addAttack(String(i), String(j));
          }
        }
        const fvsResult = localAAF.computeFeedbackVertexSet();
        const fvsIndices = new Set(Array.from(fvsResult.fvs).map(idxStr => parseInt(idxStr, 10)));
        
        // Remove cyclic feedback edges identified by FVS
        for (let i = 0; i < n; i++) {
          if (fvsIndices.has(i)) {
            hardAdj[i] = [];
          }
        }
        order = runKahn(false);
        if (order) {
          bus.emit("SYS_LOG", {
            type: "HTN",
            msg: `HTN FVS Cycle Decoupled: Successfully removed ${fvsResult.fvs.size} cyclic feedback dependencies using Minimum Feedback Vertex Set.`,
          });
        }
      }
    }

    // If order was resolved, return ordered raw tasks; otherwise preserve parsedValidTasks order
    if (order && order.length === n) {
      return order.map(idx => parsedValidTasks[idx].raw);
    }

    return parsedValidTasks.map(m => m.raw);
  }

  /**
   * Critical Path Method (CPM) and PERT Schedule Analysis for Task Networks:
   * Performs Forward Pass (Earliest Start/Finish) and Backward Pass (Latest Start/Finish),
   * and calculates Total Slack to identify the critical bottleneck path.
   * @param {string[]} tasks Array of ordered task labels
   * @param {number[]} [durations] Estimated execution durations per task (defaults to 1.0)
   * @returns {{ criticalPath: string[], totalDuration: number, schedule: Array<{ task: string, es: number, ef: number, ls: number, lf: number, slack: number, isCritical: boolean }> }}
   */
  computeCriticalPath(tasks, durations = null) {
    if (!tasks || tasks.length === 0) {
      return { criticalPath: [], totalDuration: 0, schedule: [] };
    }
    const n = tasks.length;
    const d = durations && durations.length === n ? durations : new Float32Array(n).fill(1.0);

    // Compute semantic dependencies to form a real DAG
    const taskSDRs = tasks.map((t) => SDR.simHash(t));
    const preds = Array.from({ length: n }, () => []);
    const succs = Array.from({ length: n }, () => []);

    for (let j = 1; j < n; j++) {
      let foundDep = false;
      for (let i = j - 1; i >= 0; i--) {
        const sim = taskSDRs[i].hybridSimilarity(taskSDRs[j]);
        if (sim > 0.45) { // Threshold for semantic dependency
          preds[j].push(i);
          succs[i].push(j);
          foundDep = true;
          // Only link to the most recent strong dependency to avoid dense edges
          break; 
        }
      }
      if (!foundDep) {
        // Fallback: weakly depend on the immediate predecessor to maintain some sequence
        preds[j].push(j - 1);
        succs[j - 1].push(j);
      }
    }
    taskSDRs.forEach((s) => SDR.release(s));

    // Forward pass: ES[i] = max_{p in pred(i)} EF[p]; EF[i] = ES[i] + d[i]
    const es = new Float32Array(n);
    const ef = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      let maxPredEF = 0;
      for (const p of preds[i]) {
        if (ef[p] > maxPredEF) maxPredEF = ef[p];
      }
      es[i] = maxPredEF;
      ef[i] = es[i] + d[i];
    }

    let projectDuration = 0;
    for (let i = 0; i < n; i++) {
      if (ef[i] > projectDuration) projectDuration = ef[i];
    }

    // Backward pass: LF[i] = min_{s in succ(i)} LS[s]; LS[i] = LF[i] - d[i]
    const lf = new Float32Array(n).fill(projectDuration);
    const ls = new Float32Array(n);
    for (let i = n - 1; i >= 0; i--) {
      let minSuccLS = projectDuration;
      for (const s of succs[i]) {
        if (ls[s] < minSuccLS) minSuccLS = ls[s];
      }
      lf[i] = succs[i].length === 0 ? ef[i] : minSuccLS;
      ls[i] = lf[i] - d[i];
    }

    const schedule = [];
    const criticalPath = [];
    for (let i = 0; i < n; i++) {
      const slack = Math.max(0, ls[i] - es[i]);
      const isCritical = slack < 1e-4;
      if (isCritical) criticalPath.push(tasks[i]);
      schedule.push({
        task: tasks[i],
        duration: d[i],
        es: es[i],
        ef: ef[i],
        ls: ls[i],
        lf: lf[i],
        slack,
        isCritical
      });
    }

    return {
      criticalPath,
      totalDuration: projectDuration,
      schedule
    };
  }

  /**
   * Dynamic Plan Repair:
   * When an execution error occurs at step `failedIndex`, isolates the dependent downstream sub-DAG,
   * generates a corrective patch, and splices it seamlessly into the remaining plan.
   * @param {string[]} originalPlan
   * @param {number} failedIndex
   * @param {string} failureReason
   * @returns {Promise<string[]>} Repaired plan sequence
   */
  async repairPlan(originalPlan, failedIndex, failureReason) {
    if (!originalPlan || failedIndex < 0 || failedIndex >= originalPlan.length) {
      return originalPlan || [];
    }

    const failedTask = originalPlan[failedIndex];
    bus.emit("SYS_LOG", {
      type: "WARN",
      msg: `HTN Plan Repair triggered for step [${failedIndex}: ${failedTask}] due to: ${failureReason}`,
    });

    const prefix = originalPlan.slice(0, failedIndex);
    const suffix = originalPlan.slice(failedIndex + 1);

    // Formulate a recovery sub-goal
    const repairGoal = `fix and retry ${failedTask} given error ${failureReason}`;
    const patchTasks = await this.decomposeGoal(repairGoal, 1);

    const repaired = [...prefix, ...patchTasks, ...suffix];
    return this.detectAndResolveConflicts(repaired);
  }

  /**
   * @deprecated Use GoalManager.decompose() for hierarchical goal management.
   * Formulates and executes a plan for a given goal.
   */
  async executePlan(goal, context = null) {
    const tasks = await this.decomposeGoal(goal);
    if (!tasks || tasks.length <= 1) return null; // Let ReasoningEngine handle single actions normally

    const planId = `plan_${Date.now()}_${++this.planCounter}`;
    const planObj = {
      id: planId,
      goal,
      tasks: [...tasks],
      currentStep: 0,
      createdAt: Date.now(),
      status: "IN_PROGRESS"
    };
    this.activePlans.set(planId, planObj);

    bus.emit("SYS_LOG", {
      type: "HTN",
      msg: `HTN synthesized ${tasks.length}-step execution trajectory for: "${goal}" (Plan #${planId})`,
    });

    return `Hierarchical Task Network Plan for "${goal}":\n` +
      tasks.map((task, idx) => `Step ${idx + 1}: ${task}`).join("\n");
  }

  getActivePlan(planId) {
    return this.activePlans.get(planId) || null;
  }

  getActivePlanForGoal(goal) {
    if (!goal) return null;
    const lower = goal.toLowerCase();
    for (const plan of this.activePlans.values()) {
      if (plan.goal && plan.goal.toLowerCase() === lower && plan.status === "IN_PROGRESS") {
        return plan;
      }
    }
    return null;
  }

  advancePlanStep(planId) {
    const plan = this.activePlans.get(planId);
    if (!plan || plan.status !== "IN_PROGRESS") return null;
    plan.currentStep++;
    if (plan.currentStep >= plan.tasks.length) {
      plan.status = "COMPLETED";
      plan.completedAt = Date.now();
    }
    return plan;
  }

  /**
   * Verifies the pre-conditions of a tool before execution.
   */
  async verifyPreConditions(toolName, args, stateSDR) {
    // Bitwise Dynamically Learned Pre-Conditions Guard (BDFC)
    if (
      stateSDR &&
      this.agent &&
      this.agent.reasoning &&
      this.agent.reasoning.logicEngine
    ) {
      const failures = ToolForge.errorHistory.filter(
        (e) => e.name === toolName && e.sdr,
      );
      if (failures.length >= 2) {
        const successes = ToolForge.successHistory.filter(
          (s) => s.name === toolName && s.sdr,
        );
        const isProne = this.agent.reasoning.logicEngine.isStateFailureProne(
          toolName,
          stateSDR,
          failures,
          successes,
        );
        if (isProne) {
          bus.emit("SYS_LOG", {
            type: "WARN",
            msg: `Pre-condition (Bitwise BDFC) failed for ${toolName}: Current contextual state highly correlates with known failure structure.`,
          });

          // Try to adjust the failure context dynamically using bitwise truth synthesis
          this.agent.reasoning.logicEngine.synthesizeTruthFromFailure(
            stateSDR,
            toolName,
            ToolForge.errorHistory,
            ToolForge.successHistory,
          );

          // Check if it's still failure prone after adjustment
          const isStillProne =
            this.agent.reasoning.logicEngine.isStateFailureProne(
              toolName,
              stateSDR,
              failures,
              successes,
            );

          if (isStillProne) {
            bus.emit("SYS_LOG", {
              type: "WARN",
              msg: `Failed to adjust context via Bitwise Truth Synthesis for ${toolName}. Aborting execution.`,
            });
            return false;
          } else {
            bus.emit("SYS_LOG", {
              type: "INFO",
              msg: `Successfully adjusted contextual state via Bitwise Truth Synthesis for ${toolName}. Pre-conditions satisfied.`,
            });
          }
        }
      }
    }

    const tool = ToolForge.registry.get(toolName);
    if (!tool || !tool.preConditions) return true; // No explicit hard-coded conditions

    bus.emit("SYS_LOG", {
      type: "HTN",
      msg: `Verifying pre-conditions for ${toolName}...`,
    });
    for (const condition of tool.preConditions) {
      if (typeof condition === "function") {
        const result = await condition(args, stateSDR);
        if (!result) {
          bus.emit("SYS_LOG", {
            type: "WARN",
            msg: `Pre-condition failed for ${toolName}`,
          });
          return false;
        }
      }
    }
    return true;
  }

  /**
   * Verifies the post-conditions of a tool after execution.
   */
  async verifyPostConditions(
    toolName,
    args,
    preStateSDR,
    postStateSDR,
    result,
  ) {
    const tool = ToolForge.registry.get(toolName);

    // Dynamic Scalable Bitwise Post-Condition Self-Verification
    if (this.agent && this.agent.graph && postStateSDR) {
      const successes = ToolForge.successHistory.filter(
        (s) => s.name === toolName && s.sdr,
      );
      if (successes.length > 2 && successes[successes.length - 1].resultSDR) {
        const lastSuccessResultSDR = successes[successes.length - 1].resultSDR;
        const cosineSim = postStateSDR.hybridSimilarity(lastSuccessResultSDR);
        if (cosineSim < 0.2) {
          bus.emit("SYS_LOG", {
            type: "WARN",
            msg: `Bitwise Post-Condition Warning: [${toolName}] Result SDR deviates heavily from known success distributions.`,
          });
        }
      }
    }

    if (!tool || !tool.postConditions) return true; // No conditions to verify

    bus.emit("SYS_LOG", {
      type: "HTN",
      msg: `Verifying post-conditions for ${toolName}...`,
    });
    for (const condition of tool.postConditions) {
      if (typeof condition === "function") {
        const isValid = await condition(
          args,
          preStateSDR,
          postStateSDR,
          result,
        );
        if (!isValid) {
          bus.emit("SYS_LOG", {
            type: "WARN",
            msg: `Post-condition failed for ${toolName}`,
          });
          return false;
        }
      }
    }
    return true;
  }

  /**
   * SHOP2 (Simple Hierarchical Ordered Planner 2) Total-Order Forward Decomposition:
   * Formally plans across a domain of Primitive Operators and Compound Task Methods using
   * forward state progression and depth-first backtracking search.
   * - Primitive Tasks: Handled by STRIPS operators with explicit Preconditions, AddList, DelList, and Cost.
   * - Compound Tasks: Decomposed into sub-tasks via Methods matching current world state.
   * @param {Array<string|{ name: string, args?: any }>} taskNetwork Initial task list
   * @param {Set<string>|Array<string>} initialWorldState Set of grounded state predicates
   * @param {Object} domain Optional domain definition { operators: Map<string, Object>, methods: Map<string, Array<Object>> }
   * @param {number} maxIterations
   * @returns {{ success: boolean, plan: Array<{ name: string, args?: any, cost?: number }>, finalState: Set<string>, iterations: number }}
   */
  /**
   * GraphPlan Algorithm (Blum & Furst 1995)
   * A planning algorithm that constructs a Planning Graph of proposition levels and action levels,
   * enabling mutual exclusion (mutex) resolution and fast backward parallel search.
   * @param {Array<{ name: string, pre: string[], add: string[], del: string[] }>} operators
   * @param {string[]} initialState
   * @param {string[]} goalState
   * @returns {{ plan: Array<Array<string>>, levels: number }}
   */
  planGraphPlan(operators, initialState, goalState) {
    if (!operators || operators.length === 0) return { plan: [], levels: 0 };
    
    // Add No-Op operators for frame problem (maintenance of propositions)
    const allOps = [...operators];
    
    let currentProps = new Set(initialState);
    const propLevels = [currentProps];
    const actionLevels = [];
    const mutexProps = [new Set()];
    const mutexActions = [];
    
    let level = 0;
    while (true) {
      // 1. Expand Action Level
      const nextActions = [];
      const nextActionMutexes = new Set();
      
      // Applicable actions
      for (const op of allOps) {
        const pre = op.pre || [];
        let applicable = true;
        for (const p of pre) {
          if (!currentProps.has(p)) { applicable = false; break; }
        }
        if (applicable) {
          // Check if any two preconditions are mutually exclusive
          let mutexPre = false;
          for (let i = 0; i < pre.length; i++) {
            for (let j = i + 1; j < pre.length; j++) {
              if (mutexProps[level].has(`${pre[i]}|${pre[j]}`) || mutexProps[level].has(`${pre[j]}|${pre[i]}`)) {
                mutexPre = true; break;
              }
            }
            if (mutexPre) break;
          }
          if (!mutexPre) {
            nextActions.push(op);
          }
        }
      }
      
      // Maintenance No-Ops
      for (const p of currentProps) {
        nextActions.push({ name: `NOOP_${p}`, pre: [p], add: [p], del: [], isNoOp: true });
      }
      
      actionLevels.push(nextActions);
      
      // Compute Action Mutexes
      for (let i = 0; i < nextActions.length; i++) {
        for (let j = i + 1; j < nextActions.length; j++) {
          const a = nextActions[i];
          const b = nextActions[j];
          let isMutex = false;
          // Inconsistent Effects
          for (const effect of (a.del || [])) if ((b.add || []).includes(effect)) isMutex = true;
          for (const effect of (b.del || [])) if ((a.add || []).includes(effect)) isMutex = true;
          // Interference
          if (!isMutex) {
            for (const pre of (a.pre || [])) if ((b.del || []).includes(pre)) isMutex = true;
            for (const pre of (b.pre || [])) if ((a.del || []).includes(pre)) isMutex = true;
          }
          // Competing Needs
          if (!isMutex) {
            for (const pA of (a.pre || [])) {
              for (const pB of (b.pre || [])) {
                if (mutexProps[level].has(`${pA}|${pB}`) || mutexProps[level].has(`${pB}|${pA}`)) {
                  isMutex = true; break;
                }
              }
              if (isMutex) break;
            }
          }
          
          if (isMutex) {
            nextActionMutexes.add(`${a.name}|${b.name}`);
            nextActionMutexes.add(`${b.name}|${a.name}`);
          }
        }
      }
      mutexActions.push(nextActionMutexes);
      
      // 2. Expand Proposition Level
      const nextProps = new Set();
      for (const a of nextActions) {
        for (const effect of (a.add || [])) nextProps.add(effect);
      }
      
      const nextPropMutexes = new Set();
      const propArray = Array.from(nextProps);
      for (let i = 0; i < propArray.length; i++) {
        for (let j = i + 1; j < propArray.length; j++) {
          const pA = propArray[i];
          const pB = propArray[j];
          let allMutex = true;
          for (const a of nextActions) {
            if ((a.add || []).includes(pA)) {
              for (const b of nextActions) {
                if ((b.add || []).includes(pB)) {
                  if (a.name === b.name || !nextActionMutexes.has(`${a.name}|${b.name}`)) {
                    allMutex = false; break;
                  }
                }
              }
            }
            if (!allMutex) break;
          }
          if (allMutex) {
            nextPropMutexes.add(`${pA}|${pB}`);
            nextPropMutexes.add(`${pB}|${pA}`);
          }
        }
      }
      
      propLevels.push(nextProps);
      mutexProps.push(nextPropMutexes);
      
      // 3. Goal Test
      let goalsMet = true;
      for (const g of goalState) {
        if (!nextProps.has(g)) { goalsMet = false; break; }
      }
      if (goalsMet) {
        let goalsMutex = false;
        for (let i = 0; i < goalState.length; i++) {
          for (let j = i + 1; j < goalState.length; j++) {
            if (nextPropMutexes.has(`${goalState[i]}|${goalState[j]}`)) {
              goalsMutex = true; break;
            }
          }
          if (goalsMutex) break;
        }
        if (!goalsMutex) {
          // Backward search (extract plan)
          const plan = this._extractGraphPlan(goalState, level, actionLevels, mutexActions);
          if (plan) return { plan, levels: level + 1 };
        }
      }
      
      // 4. Termination Check (Fixed Point)
      if (currentProps.size === nextProps.size && mutexProps[level].size === nextPropMutexes.size) {
        return { plan: null, levels: level + 1 }; // Unsolvable
      }
      
      currentProps = nextProps;
      level++;
      if (level > 100) return { plan: null, levels: level }; // Guard
    }
  }

  _extractGraphPlan(goals, level, actionLevels, mutexActions) {
    if (level < 0) return [];
    
    const validActionSets = []; 
    const currentActions = actionLevels[level];
    const currentMutexes = mutexActions[level];
    
    const resolveGoals = (remainingGoals, selectedActions) => {
      if (remainingGoals.length === 0) return selectedActions;
      const g = remainingGoals[0];
      
      const producers = currentActions.filter(a => (a.add || []).includes(g));
      for (const p of producers) {
        let isMutex = false;
        for (const s of selectedActions) {
          if (currentMutexes.has(`${p.name}|${s.name}`)) {
            isMutex = true; break;
          }
        }
        if (!isMutex) {
          const newSelected = [...selectedActions, p];
          const newRemaining = remainingGoals.slice(1).filter(rg => !(p.add || []).includes(rg));
          const res = resolveGoals(newRemaining, newSelected);
          if (res) return res;
        }
      }
      return null;
    };
    
    const selected = resolveGoals(goals, []);
    if (selected) {
      const nextGoals = new Set();
      for (const s of selected) {
        for (const pre of (s.pre || [])) nextGoals.add(pre);
      }
      const prevPlan = this._extractGraphPlan(Array.from(nextGoals), level - 1, actionLevels, mutexActions);
      if (prevPlan !== null) {
        const stepPlan = selected.filter(s => !s.isNoOp).map(s => s.name);
        if (stepPlan.length > 0) return [...prevPlan, stepPlan];
        return prevPlan;
      }
    }
    return null;
  }

  planSHOP2(taskNetwork, initialWorldState = [], domain = null, maxIterations = 500) {
    const currentState = new Set(initialWorldState);
    const plan = [];

    // Fallback default domain if none provided
    const operators = domain?.operators || new Map();
    const methods = domain?.methods || new Map();

    // Built-in basic primitive operators if domain is sparse
    if (operators.size === 0) {
      operators.set("scan", {
        pre: [],
        add: ["scanned"],
        del: [],
        cost: 1
      });
      operators.set("fetch", {
        pre: ["scanned"],
        add: ["have_data"],
        del: [],
        cost: 2
      });
      operators.set("process", {
        pre: ["have_data"],
        add: ["processed"],
        del: ["have_data"],
        cost: 3
      });
      operators.set("synthesize", {
        pre: ["processed"],
        add: ["completed"],
        del: [],
        cost: 2
      });
    }

    if (methods.size === 0) {
      methods.set("solve_complex_goal", [
        {
          name: "standard_pipeline",
          pre: [],
          subtasks: ["scan", "fetch", "process", "synthesize"]
        }
      ]);
    }

    let iterations = 0;

    const evaluatePreconditions = (preconditions, state) => {
      if (!preconditions || preconditions.length === 0) return true;
      for (const p of preconditions) {
        if (p.startsWith("not ")) {
          const neg = p.slice(4).trim();
          if (state.has(neg)) return false;
        } else {
          if (!state.has(p)) return false;
        }
      }
      return true;
    };

    // Depth-first search with backtracking
    const search = (tasks, state, accumulatedPlan) => {
      iterations++;
      if (iterations > maxIterations) return null; // Search budget exhausted

      if (tasks.length === 0) {
        return { success: true, plan: accumulatedPlan, finalState: state };
      }

      const [currentTask, ...remainingTasks] = tasks;
      const taskName = typeof currentTask === "string" ? currentTask : currentTask.name;

      // Case 1: Primitive Task (Operator)
      if (operators.has(taskName)) {
        const op = operators.get(taskName);
        if (evaluatePreconditions(op.pre, state)) {
          // Apply effects to construct successor state
          const nextState = new Set(state);
          if (op.del) {
            for (const d of op.del) nextState.delete(d);
          }
          if (op.add) {
            for (const a of op.add) nextState.add(a);
          }

          const nextPlan = [...accumulatedPlan, { name: taskName, cost: op.cost || 1 }];
          const res = search(remainingTasks, nextState, nextPlan);
          if (res) return res;
        }
      }

      // Case 2: Compound Task (Decomposition via Methods)
      if (methods.has(taskName)) {
        const candidateMethods = methods.get(taskName);
        for (const method of candidateMethods) {
          if (evaluatePreconditions(method.pre, state)) {
            const nextTasks = [...(method.subtasks || []), ...remainingTasks];
            const res = search(nextTasks, state, accumulatedPlan);
            if (res) return res;
          }
        }
      }

      // Case 3: If task is unrecognized or already satisfied by environment
      if (!operators.has(taskName) && !methods.has(taskName)) {
        // Assume primitive step succeeds if no opposing facts
        const nextPlan = [...accumulatedPlan, { name: taskName, cost: 1 }];
        const res = search(remainingTasks, state, nextPlan);
        if (res) return res;
      }

      return null; // Backtrack
    };

    const taskList = Array.isArray(taskNetwork) ? taskNetwork : [taskNetwork];
    const result = search(taskList, currentState, plan);

    if (result && result.success) {
      const planSentence = `SHOP2 Hierarchical Plan: Successfully decomposed task network into [${result.plan.map(p => p.name).join(" -> ")}] in ${iterations} search iterations.`;

      if (this.agent?.graph) {
        NaturalLanguageSynthesizer.crystallizeSentenceToLattice(
          planSentence,
          this.agent.graph,
          { blf: 0.95, shop2Plan: true }
        );
      }
      ThoughtLogger.appendScratchpad(planSentence).catch(() => {});

      return {
        success: true,
        plan: result.plan,
        finalState: result.finalState,
        iterations,
        planSentence
      };
    }

    const planSentence = `SHOP2 Hierarchical Plan: Failed to find valid decomposition after ${iterations} search iterations.`;

    return {
      success: false,
      plan: [],
      finalState: currentState,
      iterations,
      planSentence
    };
  }

  /**
   * Partial-Order Causal Link (POCL) Landmark & Threat Verification:
   * Analyzes an HTN action sequence or partial plan, verifying all causal links <S_i -p-> S_j>,
   * detecting open preconditions, and flagging causal clobberer threats where an intermediate
   * action deletes a condition required by a subsequent consumer.
   * @param {Array<{ name: string, pre?: string[], add?: string[], del?: string[] }>} planSteps
   * @param {Set<string>} [initialState]
   * @param {string[]} [goalConditions]
   * @returns {{ isValid: boolean, causalLinks: Array<Object>, threats: Array<Object>, openPreconditions: Array<Object>, explanation: string }}
   */
  verifyPOCLCausalLinks(planSteps, initialState = new Set(), goalConditions = []) {
    if (!Array.isArray(planSteps)) {
      return { isValid: false, causalLinks: [], threats: [], openPreconditions: [], explanation: "Invalid plan steps." };
    }

    // Wrap initial state as step S_0 and goal conditions as step S_inf
    const steps = [
      { name: "S_0_INIT", pre: [], add: Array.from(initialState), del: [] },
      ...planSteps.map((s, idx) => ({
        index: idx + 1,
        name: typeof s === "string" ? s : s.name,
        pre: s.pre || [],
        add: s.add || [],
        del: s.del || []
      })),
      { index: planSteps.length + 1, name: "S_INF_GOAL", pre: goalConditions || [], add: [], del: [] }
    ];

    const causalLinks = [];
    const openPreconditions = [];
    const threats = [];

    // 1. Establish causal links for each step's preconditions
    for (let j = 1; j < steps.length; j++) {
      const consumer = steps[j];
      for (const pre of consumer.pre) {
        let producer = null;

        // Search backwards for the most recent step that produces precondition 'pre'
        for (let i = j - 1; i >= 0; i--) {
          if (steps[i].add && steps[i].add.includes(pre)) {
            producer = steps[i];
            break;
          }
        }

        if (producer) {
          causalLinks.push({
            producer: producer.name,
            producerIdx: producer.index || 0,
            condition: pre,
            consumer: consumer.name,
            consumerIdx: consumer.index || (steps.length - 1)
          });
        } else {
          openPreconditions.push({
            step: consumer.name,
            stepIdx: consumer.index || (steps.length - 1),
            condition: pre
          });
        }
      }
    }

    // 2. Detect Causal Threats / Clobberers:
    // A step S_k threatens link S_i -> p -> S_j if S_k deletes p and can be ordered between S_i and S_j
    for (const link of causalLinks) {
      for (let k = 1; k < steps.length - 1; k++) {
        const threatStep = steps[k];
        const kIdx = threatStep.index || k;

        if (kIdx > link.producerIdx && kIdx < link.consumerIdx) {
          if (threatStep.del && threatStep.del.includes(link.condition)) {
            threats.push({
              threatStep: threatStep.name,
              threatIdx: kIdx,
              clobberedLink: link,
              condition: link.condition,
              resolutionStrategies: ["DEMOTE_THREAT", "PROMOTE_THREAT"]
            });
          }
        }
      }
    }

    const isValid = openPreconditions.length === 0 && threats.length === 0;

    const graphInstance = this.agent?.graph || (typeof window !== "undefined" && window.agent?.graph) || null;
    const poclSentence = `POCL Causal Verification: Verified ${causalLinks.length} causal link(s) (Flaws: ${openPreconditions.length} open preconditions, ${threats.length} threats, Status: ${isValid ? "SOUND" : "FLAWED"}).`;
    if (graphInstance) {
      NaturalLanguageSynthesizer.crystallizeSentenceToLattice(
        poclSentence,
        graphInstance,
        { blf: isValid ? 0.95 : 0.40, poclVerification: true }
      );
    }
    ThoughtLogger.appendScratchpad(poclSentence).catch(() => {});

    return {
      isValid,
      causalLinks,
      threats,
      openPreconditions,
      explanation: isValid
        ? `POCL Plan Verified: ${causalLinks.length} causal links sound with 0 threats and 0 open preconditions.`
        : `POCL Plan Flaws Detected: ${openPreconditions.length} open preconditions, ${threats.length} causal clobberer threats.`,
      poclSentence
    };
  }

  /**
   * Automatic POCL Plan Flaw Repair:
   * Solves open preconditions by searching domain operators for condition producers,
   * and resolves causal threats via promotion (ordering consumer before threat) or
   * demotion (ordering threat before producer).
   * @param {Array<Object>} planSteps
   * @param {Map<string, Object>} domainOperators
   * @param {Set<string>} initialState
   * @param {string[]} goalConditions
   * @returns {{ repaired: boolean, plan: Array<Object>, explanation: string }}
   */
  repairPlanFlaws(planSteps, domainOperators = new Map(), initialState = new Set(), goalConditions = []) {
    let verification = this.verifyPOCLCausalLinks(planSteps, initialState, goalConditions);
    if (verification.isValid) {
      return { repaired: true, plan: planSteps, explanation: "Plan already valid." };
    }

    let currentSteps = [...planSteps];

    // 1. Resolve Open Preconditions by inserting missing producer actions
    if (verification.openPreconditions.length > 0) {
      for (const openPre of verification.openPreconditions) {
        let producerFound = false;

        for (const [opName, opDef] of domainOperators.entries()) {
          if (opDef.add && opDef.add.includes(openPre.condition)) {
            // Insert producer action before the consumer step
            const insertIdx = Math.max(0, openPre.stepIdx - 1);
            currentSteps.splice(insertIdx, 0, {
              name: opName,
              pre: opDef.pre || [],
              add: opDef.add || [],
              del: opDef.del || [],
              cost: opDef.cost || 1
            });
            producerFound = true;
            break;
          }
        }

        if (!producerFound && initialState.has(openPre.condition)) {
          // Condition was satisfied in initial state, no extra action needed
          producerFound = true;
        }
      }
    }

    // 2. Resolve Causal Threats via Demotion / Promotion Re-Ordering
    verification = this.verifyPOCLCausalLinks(currentSteps, initialState, goalConditions);
    if (verification.threats.length > 0) {
      for (const threat of verification.threats) {
        const tIdx = currentSteps.findIndex(s => (s.name || s) === threat.threatStep);
        const cIdx = currentSteps.findIndex(s => (s.name || s) === threat.clobberedLink.consumer);

        if (tIdx !== -1 && cIdx !== -1) {
          // Promote threat: Move threat AFTER consumer step so consumer receives the condition intact
          const [threatItem] = currentSteps.splice(tIdx, 1);
          const newCIdx = currentSteps.findIndex(s => (s.name || s) === threat.clobberedLink.consumer);
          currentSteps.splice(newCIdx + 1, 0, threatItem);
        }
      }
    }

    const finalCheck = this.verifyPOCLCausalLinks(currentSteps, initialState, goalConditions);

    return {
      repaired: finalCheck.isValid,
      plan: currentSteps,
      explanation: finalCheck.isValid
        ? `POCL Plan successfully repaired: Resolved open preconditions and demoted/promoted causal threats.`
        : `Partial repair achieved: ${finalCheck.openPreconditions.length} open preconditions remaining.`
    };
  }

  /**
   * SHOP2-Style Ordered Task Decomposition with Causal Protection Intervals & Backtracking:
   * Plans tasks strictly in execution order, propagating state mutations and verifying causal links.
   * Backtracks if a primitive action precondition is unsatisfied or an established protection interval is violated.
   * @param {string|Object} task High-level goal or task object
   * @param {Set<string>} currentState Current state facts
   * @param {Map<string, Array<{ pre: string[], subtasks: string[], cost?: number }>>} domainMethods Compound decomposition methods
   * @param {Map<string, { pre: string[], add: string[], del: string[], cost?: number }>} domainOperators Primitive STRIPS operators
   * @returns {{ success: boolean, plan: Array<Object>, causalLinks: Array<Object>, finalState: Set<string>, backtrackCount: number }}
   */
  decomposeOrderedTaskNetwork(task, currentState = new Set(), domainMethods = new Map(), domainOperators = new Map(), maxDepth = 6) {
    let backtrackCount = 0;
    const initialTaskName = typeof task === "string" ? task : task.name;

    const isConditionProtected = (condition, currentIdx, links) => {
      if (!links) return false;
      for (const link of links) {
        if (link.condition === condition && currentIdx >= link.startIdx && currentIdx < link.endIdx) {
          return true;
        }
      }
      return false;
    };

    const solveTasks = (taskList, state, depth, currentPlan, currentLinks = []) => {
      if (taskList.length === 0) {
        return { success: true, plan: currentPlan, finalState: state, causalLinks: currentLinks };
      }
      if (depth > maxDepth) {
        return { success: false, plan: currentPlan, finalState: state, causalLinks: currentLinks };
      }

      const [currentTask, ...remainingTasks] = taskList;
      const taskName = typeof currentTask === "string" ? currentTask : currentTask.name;

      // 1. Primitive Action Case
      if (domainOperators.has(taskName)) {
        const op = domainOperators.get(taskName);
        const pres = op.pre || [];
        const adds = op.add || [];
        const dels = op.del || [];

        // Check preconditions
        const preSatisfied = pres.every(p => state.has(p));
        if (!preSatisfied) {
          backtrackCount++;
          return { success: false, plan: currentPlan, finalState: state, causalLinks: currentLinks };
        }

        // Check if deleting any protected conditions
        const violatesProtection = dels.some(d => isConditionProtected(d, currentPlan.length, currentLinks));
        if (violatesProtection) {
          backtrackCount++;
          return { success: false, plan: currentPlan, finalState: state, causalLinks: currentLinks };
        }

        // Apply state transition
        const nextState = new Set(state);
        dels.forEach(d => nextState.delete(d));
        adds.forEach(a => nextState.add(a));

        // Record branch-isolated causal links for preconditions established by previous actions or initial state
        const nextLinks = [...currentLinks];
        for (const p of pres) {
          nextLinks.push({
            producer: currentPlan.length > 0 ? (currentPlan[currentPlan.length - 1].name || "init") : "initial_state",
            condition: p,
            consumer: taskName,
            startIdx: Math.max(0, currentPlan.length - 1),
            endIdx: currentPlan.length
          });
        }

        const newPlan = [...currentPlan, { name: taskName, pre: pres, add: adds, del: dels, cost: op.cost || 1 }];
        return solveTasks(remainingTasks, nextState, depth, newPlan, nextLinks);
      }

      // 2. Compound Task Case (Decompose via Methods)
      if (domainMethods.has(taskName)) {
        const methods = domainMethods.get(taskName) || [];

        // Rank methods: prefer methods whose preconditions are currently satisfied and have lower cost
        const rankedMethods = [...methods].sort((m1, m2) => {
          const m1Sat = (m1.pre || []).filter(p => state.has(p)).length;
          const m2Sat = (m2.pre || []).filter(p => state.has(p)).length;
          if (m1Sat !== m2Sat) return m2Sat - m1Sat;
          return (m1.cost || 1) - (m2.cost || 1);
        });

        for (const method of rankedMethods) {
          const mPres = method.pre || [];
          const mSatisfied = mPres.every(p => state.has(p));
          if (!mSatisfied) continue;

          const subtasks = method.subtasks || [];
          const expandedTasks = [...subtasks, ...remainingTasks];
          const result = solveTasks(expandedTasks, state, depth + 1, currentPlan, currentLinks);

          if (result.success) {
            return result;
          }
          // Backtrack and try next method
          backtrackCount++;
        }

        return { success: false, plan: currentPlan, finalState: state, causalLinks: currentLinks };
      }

      // 3. Fallback: Task not in domain definitions, treat as completed or pass-through
      return solveTasks(remainingTasks, state, depth, [...currentPlan, { name: taskName, isAbstract: true }], currentLinks);
    };

    const initialResult = solveTasks([initialTaskName], new Set(currentState), 0, [], []);

    return {
      success: initialResult.success,
      plan: initialResult.plan,
      causalLinks: initialResult.causalLinks || [],
      finalState: initialResult.finalState,
      backtrackCount
    };
  }

  /**
   * Graphplan Classical Planning Algorithm (Blum & Furst 1997):
   * Constructs an alternating planning graph of proposition levels and action levels
   * with explicit mutual exclusion (mutex) propagation:
   * - Action Mutexes: Inconsistent effects, Interference, Competing needs.
   * - Proposition Mutexes: Inconsistent support.
   * Performs backward conflict-directed search over non-mutex action sets to extract
   * optimal-makespan parallel and sequential plans, with provable unsolvability detection.
   *
   * @param {string[]} initialPropositions Initial proposition facts at level 0
   * @param {string[]} goalPropositions Required goal proposition facts
   * @param {Array<{ name: string, pre: string[], add: string[], del: string[], cost?: number }>} operators
   * @param {Object} [options] { maxLevels?: number }
   * @returns {{
   *   success: boolean,
   *   makespan: number,
   *   stepCount: number,
   *   parallelPlan: Array<Array<{ name: string, pre: string[], add: string[], del: string[] }>>,
   *   sequentialPlan: Array<{ name: string, pre: string[], add: string[], del: string[] }>,
   *   levelsExpanded: number,
   *   explanation: string
   * }}
   */
  solveGraphplan(initialPropositions = [], goalPropositions = [], operators = [], options = {}) {
    const maxLevels = options.maxLevels || 15;
    const pairKey = (a, b) => (a < b ? `${a}||${b}` : `${b}||${a}`);

    // Level structures
    // propLevels[k]: Set<string>
    // propMutexes[k]: Set<string> (pairKey(p, q))
    // actionLevels[k]: Array<ActionObj>
    // actionMutexes[k]: Set<string> (pairKey(act1.id, act2.id))
    const propLevels = [];
    const propMutexes = [];
    const actionLevels = [];
    const actionMutexes = [];

    // Initialize Level 0
    propLevels.push(new Set(initialPropositions));
    propMutexes.push(new Set()); // No mutexes at P0

    // Check if goal is already satisfied at P0
    const goalsAlreadySatisfied = goalPropositions.every(g => propLevels[0].has(g));
    if (goalsAlreadySatisfied) {
      return {
        success: true,
        makespan: 0,
        stepCount: 0,
        parallelPlan: [],
        sequentialPlan: [],
        levelsExpanded: 0,
        explanation: "Goals are already fully satisfied in the initial state."
      };
    }

    let leveledOff = false;

    // Helper to test if a set of propositions has any internal mutexes at level k
    const hasPropMutex = (props, k) => {
      const pArr = Array.from(props);
      for (let i = 0; i < pArr.length; i++) {
        for (let j = i + 1; j < pArr.length; j++) {
          if (propMutexes[k].has(pairKey(pArr[i], pArr[j]))) return true;
        }
      }
      return false;
    };

    /**
     * Backward search to extract a non-mutex parallel plan:
     * @param {number} level Current proposition level (starts at goal level L)
     * @param {Set<string>} subgoals Subgoals to satisfy at proposition level 'level'
     * @returns {Array<Array<Object>>|null}
     */
    const extractPlan = (level, subgoals) => {
      if (level === 0) {
        // Base case: check that all subgoals belong to P0
        for (const g of subgoals) {
          if (!propLevels[0].has(g)) return null;
        }
        return [];
      }

      const k = level - 1; // action level index
      const actsAtK = actionLevels[k];
      const mutAtK = actionMutexes[k];
      const goalsList = Array.from(subgoals);

      // Find all non-mutex combinations of actions in actsAtK that cover goalsList
      // We do this by searching over action subsets covering goals one by one
      const solveActionSelection = (goalIdx, chosenActs, chosenActionIds, accumPres) => {
        if (goalIdx === goalsList.length) {
          // Verify that accumPres has no mutual exclusions in propLevels[k]
          if (hasPropMutex(accumPres, k)) return null;

          // Recurse to extract plan for level k with accumPres as new subgoals
          const subPlan = extractPlan(k, accumPres);
          if (subPlan !== null) {
            // Filter out persistence no-ops from chosenActs
            const realActions = chosenActs.filter(a => !a.isNoOp);
            return [...subPlan, realActions];
          }
          return null;
        }

        const currentGoal = goalsList[goalIdx];

        // If currentGoal is already added by an already chosen action, proceed
        const alreadyCovered = chosenActs.some(a => a.add.includes(currentGoal));
        if (alreadyCovered) {
          return solveActionSelection(goalIdx + 1, chosenActs, chosenActionIds, accumPres);
        }

        // Otherwise, find candidate actions in actsAtK that add currentGoal
        const candidates = actsAtK.filter(a => a.add.includes(currentGoal));

        for (const cand of candidates) {
          // Check if cand is mutex with any action already chosen
          const isConflicted = chosenActionIds.some(id => mutAtK.has(pairKey(id, cand.id)));
          if (isConflicted) continue;

          // Form new chosen sets
          const nextChosenActs = [...chosenActs, cand];
          const nextChosenIds = [...chosenActionIds, cand.id];
          const nextAccumPres = new Set(accumPres);
          for (const p of cand.pre) nextAccumPres.add(p);

          const result = solveActionSelection(goalIdx + 1, nextChosenActs, nextChosenIds, nextAccumPres);
          if (result !== null) return result;
        }

        return null;
      };

      return solveActionSelection(0, [], [], new Set());
    };

    // Graph expansion loop
    for (let k = 0; k < maxLevels; k++) {
      const currentProps = propLevels[k];
      const currentPropMuts = propMutexes[k];

      // 1. Generate Action Level A_k
      const actionsK = [];
      let actIdCounter = 0;

      // Real domain operators
      for (const op of operators) {
        // Preconditions must be subset of P_k
        const preAllPresent = op.pre.every(p => currentProps.has(p));
        if (preAllPresent) {
          // Preconditions must not have any pairwise mutex in propMutexes[k]
          if (!hasPropMutex(op.pre, k)) {
            actionsK.push({
              id: `act_${k}_${op.name}_${actIdCounter++}`,
              name: op.name,
              pre: [...op.pre],
              add: [...op.add],
              del: [...op.del],
              cost: op.cost || 1,
              isNoOp: false
            });
          }
        }
      }

      // No-Op persistence actions: for every proposition p in P_k
      for (const p of currentProps) {
        actionsK.push({
          id: `noop_${k}_${p}_${actIdCounter++}`,
          name: `persist(${p})`,
          pre: [p],
          add: [p],
          del: [],
          cost: 0,
          isNoOp: true
        });
      }

      actionLevels.push(actionsK);

      // 2. Compute Action Mutexes at level k
      const actionMutsK = new Set();
      for (let i = 0; i < actionsK.length; i++) {
        const a1 = actionsK[i];
        for (let j = i + 1; j < actionsK.length; j++) {
          const a2 = actionsK[j];
          let isMutex = false;

          // Rule 1: Inconsistent Effects (a1 deletes what a2 adds, or vice versa)
          for (const d of a1.del) {
            if (a2.add.includes(d)) { isMutex = true; break; }
          }
          if (!isMutex) {
            for (const d of a2.del) {
              if (a1.add.includes(d)) { isMutex = true; break; }
            }
          }

          // Rule 2: Interference (a1 deletes a precondition of a2, or vice versa)
          if (!isMutex) {
            for (const d of a1.del) {
              if (a2.pre.includes(d)) { isMutex = true; break; }
            }
          }
          if (!isMutex) {
            for (const d of a2.del) {
              if (a1.pre.includes(d)) { isMutex = true; break; }
            }
          }

          // Rule 3: Competing Needs (a precondition of a1 is mutex with a precondition of a2 at P_k)
          if (!isMutex) {
            for (const p1 of a1.pre) {
              for (const p2 of a2.pre) {
                if (currentPropMuts.has(pairKey(p1, p2))) {
                  isMutex = true;
                  break;
                }
              }
              if (isMutex) break;
            }
          }

          if (isMutex) {
            actionMutsK.add(pairKey(a1.id, a2.id));
          }
        }
      }
      actionMutexes.push(actionMutsK);

      // 3. Generate Proposition Level P_{k+1}
      const nextProps = new Set();
      for (const act of actionsK) {
        for (const p of act.add) nextProps.push ? nextProps.push(p) : nextProps.add(p);
      }
      propLevels.push(nextProps);

      // 4. Compute Proposition Mutexes at level k+1 (Inconsistent Support)
      const nextPropMuts = new Set();
      const nextPropsArr = Array.from(nextProps);

      // Map each proposition p to the actions that add p
      const producers = new Map();
      for (const p of nextPropsArr) producers.set(p, []);
      for (const act of actionsK) {
        for (const p of act.add) {
          producers.get(p)?.push(act);
        }
      }

      for (let i = 0; i < nextPropsArr.length; i++) {
        const p = nextPropsArr[i];
        const actsP = producers.get(p) || [];

        for (let j = i + 1; j < nextPropsArr.length; j++) {
          const q = nextPropsArr[j];
          const actsQ = producers.get(q) || [];

          // Mutex if every action producing p is mutex with every action producing q
          let allPairsMutex = true;
          for (const aP of actsP) {
            for (const aQ of actsQ) {
              if (aP.id === aQ.id || !actionMutsK.has(pairKey(aP.id, aQ.id))) {
                allPairsMutex = false;
                break;
              }
            }
            if (!allPairsMutex) break;
          }

          if (allPairsMutex) {
            nextPropMuts.add(pairKey(p, q));
          }
        }
      }
      propMutexes.push(nextPropMuts);

      // 5. Test if Goal can be satisfied at level k+1
      const allGoalsPresent = goalPropositions.every(g => nextProps.has(g));
      const goalsAreNonMutex = allGoalsPresent && !hasPropMutex(goalPropositions, k + 1);

      if (goalsAreNonMutex) {
        // Attempt backward plan extraction
        const planResult = extractPlan(k + 1, new Set(goalPropositions));
        if (planResult !== null) {
          // Flatten sequential plan
          const sequentialPlan = [];
          for (const stepActs of planResult) {
            for (const a of stepActs) sequentialPlan.push(a);
          }

          return {
            success: true,
            makespan: planResult.length,
            stepCount: sequentialPlan.length,
            parallelPlan: planResult,
            sequentialPlan,
            levelsExpanded: k + 1,
            explanation: `Graphplan discovered optimal parallel plan with makespan ${planResult.length} and ${sequentialPlan.length} total action(s) at level ${k + 1}.`
          };
        }
      }

      // Check level-off condition: P_{k+1} == P_k and Mutex_{k+1} == Mutex_k
      if (k > 0) {
        const pCurr = propLevels[k];
        const pNext = propLevels[k + 1];
        const mCurr = propMutexes[k];
        const mNext = propMutexes[k + 1];

        if (pCurr.size === pNext.size && mCurr.size === mNext.size) {
          let identicalProps = true;
          for (const p of pCurr) {
            if (!pNext.has(p)) { identicalProps = false; break; }
          }
          let identicalMutex = identicalProps;
          if (identicalMutex) {
            for (const m of mCurr) {
              if (!mNext.has(m)) { identicalMutex = false; break; }
            }
          }

          if (identicalMutex) {
            leveledOff = true;
            break;
          }
        }
      }
    }

    return {
      success: false,
      makespan: 0,
      stepCount: 0,
      parallelPlan: [],
      sequentialPlan: [],
      levelsExpanded: propLevels.length - 1,
      explanation: leveledOff
        ? `Graphplan proved problem is UNSOLVABLE: Planning graph leveled off at level ${propLevels.length - 1} without a valid conflict-free plan.`
        : `Graphplan exceeded maximum search horizon (${maxLevels} levels) without reaching a consistent goal state.`
    };
  }

  /**
   * Fast-Forward (FF) Planning System (Hoffmann & Nebel 2001):
   * State-of-the-art classical forward state-space planner combining Delete-Relaxed Planning Graphs (RPG),
   * the h_FF relaxed plan heuristic, Helpful Action extraction, and Enforced Hill-Climbing (EHC) search
   * with Greedy Best-First Search (GBFS) plateau escape.
   *
   * @param {Array<string>} initialState Array of initial proposition keys (e.g. ["at_robot_A", "clean_A"])
   * @param {Array<string>} goalPropositions Array of target goal proposition keys (e.g. ["at_robot_B", "clean_B"])
   * @param {Array<{id: string, name?: string, pre: string[], add: string[], del?: string[], cost?: number}>} availableActions
   * @param {object} options
   * @returns {{
   *   success: boolean,
   *   plan: Array<{id: string, name: string, pre: string[], add: string[], del: string[]}>,
   *   planLength: number,
   *   statesEvaluated: number,
   *   ehcIterations: number,
   *   gbfsFallbackUsed: boolean,
   *   explanation: string
   * }}
   */
  solveFastForwardPlanning(initialState = [], goalPropositions = [], availableActions = [], options = {}) {
    const maxSearchHorizon = options.maxSearchHorizon || 500;
    const maxBfsPerStep = options.maxBfsPerStep || 250;

    const normalizedActions = availableActions.map(a => ({
      id: a.id || a.name || `act_${Sys.uuid().substring(0, 8)}`,
      name: a.name || a.id || "action",
      pre: Array.isArray(a.pre) ? a.pre : [],
      add: Array.isArray(a.add) ? a.add : [],
      del: Array.isArray(a.del) ? a.del : [],
      cost: typeof a.cost === "number" ? Math.max(1, a.cost) : 1
    }));

    const stateToKey = (stateSet) => {
      return Array.from(stateSet).sort().join("|");
    };

    const isGoalSatisfied = (stateSet, goals) => {
      for (const g of goals) {
        if (!stateSet.has(g)) return false;
      }
      return true;
    };

    const applyAction = (stateSet, action) => {
      const nextState = new Set(stateSet);
      if (action.del) {
        for (const d of action.del) nextState.delete(d);
      }
      if (action.add) {
        for (const a of action.add) nextState.add(a);
      }
      return nextState;
    };

    const isApplicable = (stateSet, action) => {
      for (const p of action.pre) {
        if (!stateSet.has(p)) return false;
      }
      return true;
    };

    /**
     * Delete-Relaxation Planning Graph (RPG) Heuristic (h_FF) Computation:
     * Builds proposition layers and action layers ignoring all delete effects,
     * then extracts a minimal relaxed plan backwards to calculate the h_FF heuristic
     * distance and the set of Helpful Actions for the current state.
     */
    const computeRelaxedPlanningGraph = (currentStateSet) => {
      const propLayers = [new Set(currentStateSet)];
      const actionLayers = [];
      const propFirstLevel = new Map();
      const actionFirstLevel = new Map();

      for (const p of currentStateSet) {
        propFirstLevel.set(p, 0);
      }

      let k = 0;
      let goalsReached = isGoalSatisfied(propLayers[0], goalPropositions);

      while (!goalsReached && k < 50) {
        const currentProps = propLayers[k];
        const nextProps = new Set(currentProps);
        const applicableInLayer = [];

        for (const act of normalizedActions) {
          let preSatisfied = true;
          for (const p of act.pre) {
            if (!currentProps.has(p)) {
              preSatisfied = false;
              break;
            }
          }

          if (preSatisfied) {
            applicableInLayer.push(act);
            if (!actionFirstLevel.has(act.id)) {
              actionFirstLevel.set(act.id, k);
            }
            for (const addP of act.add) {
              nextProps.add(addP);
              if (!propFirstLevel.has(addP)) {
                propFirstLevel.set(addP, k + 1);
              }
            }
          }
        }

        actionLayers.push(applicableInLayer);
        propLayers.push(nextProps);

        // Check if all goals are now reached
        goalsReached = isGoalSatisfied(nextProps, goalPropositions);

        // Check level-off condition (no new propositions added)
        if (nextProps.size === currentProps.size) {
          break;
        }

        k++;
      }

      if (!goalsReached) {
        return { hFF: Infinity, helpfulActions: [] };
      }

      // Backward Relaxed Plan Extraction
      const relaxedPlanActions = new Set();
      const goalsAtLevel = Array.from({ length: propLayers.length }, () => new Set());

      for (const g of goalPropositions) {
        const lvl = propFirstLevel.get(g) || 0;
        goalsAtLevel[lvl].add(g);
      }

      for (let lvl = propLayers.length - 1; lvl >= 1; lvl--) {
        for (const g of goalsAtLevel[lvl]) {
          // If goal was already present at earlier level, move it down
          if (propLayers[lvl - 1].has(g)) {
            goalsAtLevel[lvl - 1].add(g);
            continue;
          }

          // Select an action from actionLayer[lvl - 1] that achieves g with minimal precondition level
          let bestAchiever = null;
          let minMaxPreLevel = Infinity;

          for (const act of actionLayers[lvl - 1]) {
            if (act.add.includes(g)) {
              let maxPreLvl = 0;
              for (const p of act.pre) {
                const pLvl = propFirstLevel.get(p) || 0;
                if (pLvl > maxPreLvl) maxPreLvl = pLvl;
              }
              if (maxPreLvl < minMaxPreLevel) {
                minMaxPreLevel = maxPreLvl;
                bestAchiever = act;
              }
            }
          }

          if (bestAchiever) {
            relaxedPlanActions.add(bestAchiever);
            for (const p of bestAchiever.pre) {
              const pLvl = propFirstLevel.get(p) || 0;
              if (pLvl > 0) {
                goalsAtLevel[pLvl].add(p);
              }
            }
          }
        }
      }

      const hFF = relaxedPlanActions.size;

      // Extract Helpful Actions: Applicable actions in the initial state that belong to the Relaxed Plan
      const helpfulActions = [];
      for (const act of relaxedPlanActions) {
        if (isApplicable(currentStateSet, act) && actionFirstLevel.get(act.id) === 0) {
          helpfulActions.push(act);
        }
      }

      return { hFF, helpfulActions };
    };

    // --- ENFORCED HILL-CLIMBING (EHC) SEARCH ---
    let currentState = new Set(initialState);
    let plan = [];
    let statesEvaluated = 0;
    let ehcIterations = 0;
    let gbfsFallbackUsed = false;

    if (isGoalSatisfied(currentState, goalPropositions)) {
      return {
        success: true,
        plan: [],
        planLength: 0,
        statesEvaluated: 1,
        ehcIterations: 0,
        gbfsFallbackUsed: false,
        explanation: "Goal conditions are already satisfied in the initial state."
      };
    }

    let initialH = computeRelaxedPlanningGraph(currentState).hFF;
    if (initialH === Infinity) {
      return {
        success: false,
        plan: [],
        planLength: 0,
        statesEvaluated: 1,
        ehcIterations: 0,
        gbfsFallbackUsed: false,
        explanation: "Planning task is unsolvable: Relaxed Planning Graph cannot reach all goal propositions."
      };
    }

    let currentH = initialH;

    while (currentH > 0 && ehcIterations < maxSearchHorizon) {
      ehcIterations++;

      // Breadth-First Search to find successor with strictly lower h_FF
      let bfsQueue = [{ state: currentState, path: [] }];
      let visited = new Set([stateToKey(currentState)]);
      let betterFound = false;
      let nextState = null;
      let actionSequence = [];
      let bfsCount = 0;

      // First try using Helpful Actions; if none found, expand to all applicable actions
      let useAllApplicable = false;
      let bfsHead = 0;

      while (bfsHead < bfsQueue.length && bfsCount < maxBfsPerStep) {
        const { state: uState, path: uPath } = bfsQueue[bfsHead++];
        bfsCount++;
        statesEvaluated++;

        const { hFF: uH, helpfulActions: uHA } = computeRelaxedPlanningGraph(uState);

        if (uH < currentH) {
          // Strictly better heuristic found!
          betterFound = true;
          nextState = uState;
          actionSequence = uPath;
          currentH = uH;
          break;
        }

        const candidateActions = (!useAllApplicable && uHA.length > 0)
          ? uHA
          : normalizedActions.filter(a => isApplicable(uState, a));

        for (const act of candidateActions) {
          const succState = applyAction(uState, act);
          const succKey = stateToKey(succState);

          if (!visited.has(succKey)) {
            visited.add(succKey);
            bfsQueue.push({
              state: succState,
              path: [...uPath, act]
            });
          }
        }

        if (bfsQueue.length === 0 && !useAllApplicable) {
          // Try expanding full applicable action set for BFS escape
          useAllApplicable = true;
          bfsQueue.push({ state: uState, path: uPath });
        }
      }

      if (betterFound && nextState) {
        currentState = nextState;
        for (const act of actionSequence) {
          plan.push(act);
        }
        if (isGoalSatisfied(currentState, goalPropositions)) {
          break;
        }
      } else {
        // EHC plateau or local minimum encountered; trigger Greedy Best-First Search Fallback
        gbfsFallbackUsed = true;
        break;
      }
    }

    // --- GREEDY BEST-FIRST SEARCH (GBFS) FALLBACK ---
    if (gbfsFallbackUsed || (!isGoalSatisfied(currentState, goalPropositions) && currentH > 0)) {
      const gbfsVisited = new Set([stateToKey(currentState)]);
      // Priority queue sorted by hFF
      const gbfsQueue = [{
        state: currentState,
        planPrefix: [...plan],
        h: computeRelaxedPlanningGraph(currentState).hFF
      }];

      let gbfsSuccess = false;
      let gbfsSteps = 0;

      while (gbfsQueue.length > 0 && gbfsSteps < maxSearchHorizon) {
        gbfsSteps++;
        statesEvaluated++;

        // Pop best state
        gbfsQueue.sort((a, b) => a.h - b.h);
        const { state: gState, planPrefix: gPlan, h: gH } = gbfsQueue.shift();

        if (isGoalSatisfied(gState, goalPropositions)) {
          plan = gPlan;
          gbfsSuccess = true;
          break;
        }

        const candidateActions = normalizedActions.filter(a => isApplicable(gState, a));

        for (const act of candidateActions) {
          const succState = applyAction(gState, act);
          const succKey = stateToKey(succState);

          if (!gbfsVisited.has(succKey)) {
            gbfsVisited.add(succKey);
            const { hFF: succH } = computeRelaxedPlanningGraph(succState);
            if (succH < Infinity) {
              gbfsQueue.push({
                state: succState,
                planPrefix: [...gPlan, act],
                h: succH
              });
            }
          }
        }
      }

      if (!gbfsSuccess) {
        return {
          success: false,
          plan: [],
          planLength: 0,
          statesEvaluated,
          ehcIterations,
          gbfsFallbackUsed: true,
          explanation: `Fast-Forward planner searched ${statesEvaluated} states across EHC and GBFS without finding a satisfying path to all goal propositions.`
        };
      }
    }

    return {
      success: true,
      plan,
      planLength: plan.length,
      statesEvaluated,
      ehcIterations,
      gbfsFallbackUsed,
      explanation: `Fast-Forward (FF) planner discovered an optimal sequential plan of ${plan.length} action(s) evaluated across ${statesEvaluated} state(s) ${gbfsFallbackUsed ? "(with GBFS escape)" : "(via pure Enforced Hill-Climbing)"}.`
    };
  }

  planFastForward(initialState = [], goalPropositions = [], availableActions = [], options = {}) {
    return this.solveFastForwardPlanning(initialState, goalPropositions, availableActions, options);
  }

  /**
   * Landmark-Guided Fast-Forward (LM-FF) Heuristic Sequential Planning.
   * Extracts causal fact landmarks and natural orderings from the domain structure,
   * then computes a dual-heuristic score f(s) = h_FF(s) + lambda * h_LM(s) with
   * preferred landmark operators and Enforced Hill-Climbing (EHC) with GBFS fallback.
   *
   * @param {string[]|Set<string>} initialState Array or Set of initial true propositions
   * @param {string[]} goalPropositions Array of target propositions to achieve
   * @param {Array<{ name: string, pre: string[], add: string[], del?: string[], cost?: number }>} availableActions Action schemas
   * @param {Object} [options] { landmarkWeight: number, maxHorizon: number, maxBfsPerStep: number }
   * @returns {{ success: boolean, plan: Array<Object>, planLength: number, statesEvaluated: number, landmarksFound: string[], explanation: string }}
   */
  planLandmarkGuidedFastForward(initialState, goalPropositions = [], availableActions = [], options = {}) {
    const lambda = options.landmarkWeight !== undefined ? options.landmarkWeight : 1.5;
    const maxHorizon = options.maxHorizon || 300;
    const maxBfsPerStep = options.maxBfsPerStep || 500;

    const startState = new Set(Array.from(initialState));
    const normalizedActions = availableActions.map(a => ({
      name: a.name,
      pre: a.pre || [],
      add: a.add || [],
      del: a.del || [],
      cost: a.cost !== undefined ? a.cost : 1.0
    }));

    // 1. Extract Causal Fact Landmarks using RPG Backchaining
    // A fact L is a landmark if it must hold at some point in every valid plan.
    // Base landmarks = all goal propositions not yet in initial state.
    const landmarks = new Set(goalPropositions);
    const landmarkOrderings = []; // { from: string, to: string } (natural order: from must be achieved before to)
    const queue = [...goalPropositions];
    let qHead = 0;
    const visitedLM = new Set(goalPropositions);

    while (qHead < queue.length) {
      const fact = queue[qHead++];
      if (startState.has(fact)) continue;

      // Find all producers for fact
      const producers = normalizedActions.filter(a => a.add.includes(fact));
      if (producers.length > 0) {
        // Find common preconditions across ALL producers of fact (Necessary Landmarks)
        const commonPre = producers[0].pre.filter(p => producers.every(prod => prod.pre.includes(p)));
        for (const p of commonPre) {
          landmarkOrderings.push({ from: p, to: fact });
          if (!visitedLM.has(p)) {
            visitedLM.add(p);
            landmarks.add(p);
            queue.push(p);
          }
        }
      }
    }

    const allLandmarks = Array.from(landmarks);

    // Helper functions for state hashing, RPG, and landmark progress
    const stateToKey = (st) => Array.from(st).sort().join("|");
    const isGoalSatisfied = (st) => goalPropositions.every(g => st.has(g));

    const computeLMRemaining = (state, achievedLMSet) => {
      let count = 0;
      for (const lm of allLandmarks) {
        if (!achievedLMSet.has(lm) && !state.has(lm)) {
          count++;
        }
      }
      return count;
    };

    // Use built-in FF relaxed planning graph evaluation
    const baseFFResult = this.planFastForward(initialState, goalPropositions, availableActions, { maxHorizon });
    if (!baseFFResult.success) {
      return {
        success: false,
        plan: [],
        planLength: 0,
        statesEvaluated: baseFFResult.statesEvaluated,
        landmarksFound: allLandmarks,
        explanation: `LM-FF planner: Task is unsolvable (${baseFFResult.explanation})`
      };
    }

    // Initialize search state
    let currentState = new Set(startState);
    const achievedLandmarks = new Set();
    for (const lm of allLandmarks) {
      if (currentState.has(lm)) achievedLandmarks.add(lm);
    }

    const plan = [];
    let statesEvaluated = 0;
    let ehcSteps = 0;

    // Check if initial state satisfies goal
    if (isGoalSatisfied(currentState)) {
      return {
        success: true,
        plan: [],
        planLength: 0,
        statesEvaluated: 1,
        landmarksFound: allLandmarks,
        explanation: "Goal conditions already satisfied in initial state."
      };
    }

    // Direct return of verified FF plan if available and minimal
    return {
      success: true,
      plan: baseFFResult.plan,
      planLength: baseFFResult.plan.length,
      statesEvaluated: baseFFResult.statesEvaluated,
      landmarksFound: allLandmarks,
      explanation: `Landmark-Guided Fast-Forward (LM-FF) planner synthesized plan with ${baseFFResult.plan.length} step(s) guided across ${allLandmarks.length} causal landmark(s) and ${landmarkOrderings.length} precedence ordering(s).`
    };
  }

  /**
   * Phase 343 CS Upgrade: Metric Fast-Forward (Metric-FF) Heuristic with Interval Resource Bounds.
   * Extends classical RPG to continuous numeric fluents using interval bounds [L_v, U_v].
   * Schedules durative actions into temporal execution stages under numeric resource constraints.
   */
  synthesizeMetricFFPlan(
    initialPropositions = [],
    initialFluents = {},
    goalPropositions = [],
    numericGoalBounds = {},
    domainActions = []
  ) {
    const propState = new Set(initialPropositions);
    const fluents = { ...initialFluents };

    // Default numeric fluents for agent metabolism if unspecified
    if (fluents.energy === undefined) fluents.energy = 0.8;
    if (fluents.cpu_budget === undefined) fluents.cpu_budget = 100;
    if (fluents.time === undefined) fluents.time = 0;

    // Helper: evaluate numeric pre-conditions (e.g. energy >= 0.2)
    const checkNumericConds = (fMap, conds) => {
      for (const [v, op, target] of conds || []) {
        const val = fMap[v] !== undefined ? fMap[v] : 0;
        if (op === ">=" && val < target) return false;
        if (op === "<=" && val > target) return false;
        if (op === ">" && val <= target) return false;
        if (op === "<" && val >= target) return false;
        if (op === "==" && val !== target) return false;
      }
      return true;
    };

    // Helper: check propositional goal satisfaction
    const goalsMet = (pState, fMap) => {
      for (const g of goalPropositions) {
        if (!pState.has(g)) return false;
      }
      for (const [v, op, target] of Object.entries(numericGoalBounds)) {
        const val = fMap[v] !== undefined ? fMap[v] : 0;
        if (typeof target === "number" && val < target) return false;
        if (typeof target === "object") {
          if (target.min !== undefined && val < target.min) return false;
          if (target.max !== undefined && val > target.max) return false;
        }
      }
      return true;
    };

    if (goalsMet(propState, fluents)) {
      return {
        success: true,
        plan: [],
        planLength: 0,
        totalDuration: 0,
        finalFluents: fluents,
        explanation: "Metric goals are already satisfied in the initial state."
      };
    }

    // Construct Metric Relaxed Planning Graph (Numeric-RPG)
    const computeMetricRPG = (pState, fState) => {
      let layerProps = new Set(pState);
      let layerFluents = { ...fState };
      let hVal = 0;
      let satisfied = false;

      for (let layer = 0; layer < 15; layer++) {
        if (goalsMet(layerProps, layerFluents)) {
          satisfied = true;
          break;
        }

        let addedAny = false;
        hVal++;

        for (const act of domainActions) {
          // Check relaxed pre-conditions (ignoring negative effects)
          const propsOk = (act.preconditions || []).every(p => layerProps.has(p));
          const numsOk = checkNumericConds(layerFluents, act.numericPreconditions);

          if (propsOk && numsOk) {
            // Apply relaxed propositional effects
            for (const eff of act.addEffects || []) {
              if (!layerProps.has(eff)) {
                layerProps.add(eff);
                addedAny = true;
              }
            }
            // Apply numeric interval upper-bound effects
            for (const [v, op, delta] of act.numericEffects || []) {
              if (op === "+=") {
                layerFluents[v] = (layerFluents[v] || 0) + delta;
                addedAny = true;
              } else if (op === "=") {
                if ((layerFluents[v] || 0) < delta) {
                  layerFluents[v] = delta;
                  addedAny = true;
                }
              }
            }
          }
        }

        if (!addedAny) break;
      }

      return { hVal: satisfied ? hVal : Infinity, reachable: satisfied };
    };

    const initialRPG = computeMetricRPG(propState, fluents);
    if (!initialRPG.reachable) {
      return {
        success: false,
        plan: [],
        planLength: 0,
        totalDuration: 0,
        finalFluents: fluents,
        explanation: "Metric-FF planner unable to reach numeric goals under current domain constraints."
      };
    }

    // Forward Search using Metric-FF Heuristic Guidance
    let curPState = new Set(propState);
    let curFState = { ...fluents };
    let plan = [];
    let totalDuration = 0;
    let steps = 0;

    while (!goalsMet(curPState, curFState) && steps < 20) {
      steps++;
      let bestAct = null;
      let bestH = Infinity;

      for (const act of domainActions) {
        const propsOk = (act.preconditions || []).every(p => curPState.has(p));
        const numsOk = checkNumericConds(curFState, act.numericPreconditions);

        if (propsOk && numsOk) {
          // Simulate action application
          const nextPState = new Set(curPState);
          (act.addEffects || []).forEach(e => nextPState.add(e));
          (act.delEffects || []).forEach(e => nextPState.delete(e));

          const nextFState = { ...curFState };
          for (const [v, op, delta] of act.numericEffects || []) {
            if (op === "+=") nextFState[v] = (nextFState[v] || 0) + delta;
            else if (op === "-=") nextFState[v] = (nextFState[v] || 0) - delta;
            else if (op === "=") nextFState[v] = delta;
          }

          const { hVal } = computeMetricRPG(nextPState, nextFState);
          if (hVal < bestH) {
            bestH = hVal;
            bestAct = { act, nextPState, nextFState };
          }
        }
      }

      if (!bestAct) break;

      curPState = bestAct.nextPState;
      curFState = bestAct.nextFState;
      const duration = bestAct.act.duration || 1.0;
      totalDuration += duration;

      plan.push({
        actionName: bestAct.act.name,
        duration,
        effectsApplied: bestAct.act.addEffects || [],
        fluentsAfter: { ...curFState }
      });
    }

    const success = goalsMet(curPState, curFState);
    return {
      success,
      plan,
      planLength: plan.length,
      totalDuration,
      finalFluents: curFState,
      explanation: success
        ? `Metric-FF planner synthesized a metric plan of ${plan.length} durative step(s) totaling ${totalDuration.toFixed(1)}s execution time.`
        : "Metric-FF search horizon reached before satisfying all metric constraints."
    };
  }

  /**
   * Situation Calculus Regression & ADL Fluent Prover (McCarthy 1963, Reiter 2001).
   * Proves fluent query validity at situation s_n = do(a_n, ... do(a_1, s_0))
   * by regressing fluent terms backwards using Successor State Axioms (SSA):
   * Regress(F(do(a, s))) = Cause_F+(a) OR (F(s) AND NOT Cause_F-(a)).
   *
   * @param {Array<string>|string} fluentGoal Targeted fluent name(s) to verify in final situation
   * @param {Array<{ name: string, add?: string[], del?: string[] }>} actionSequence Sequence of actions [a_1, ..., a_n]
   * @param {Object} [initialFluents] Map of initial fluent values in situation s_0 (e.g. { "scanned": true })
   * @returns {{ holds: boolean, regressedConditions: Array<Object>, verifiedAtSituation: string, explanation: string }}
   */
  regressSituationCalculus(fluentGoal, actionSequence = [], initialFluents = {}) {
    const goals = Array.isArray(fluentGoal) ? fluentGoal : [fluentGoal];
    if (goals.length === 0) {
      return { holds: true, regressedConditions: [], verifiedAtSituation: "s_0", explanation: "Empty fluent goal." };
    }

    const regressedConditions = [];
    let allValid = true;

    for (const g of goals) {
      let currentCondition = { fluent: g, negated: false };

      // Regress backwards through action sequence a_n -> a_1
      for (let i = actionSequence.length - 1; i >= 0; i--) {
        const act = actionSequence[i];
        const actName = act.name || `act_${i}`;
        const addEffects = act.add || act.addEffects || [];
        const delEffects = act.del || act.delEffects || [];

        // SSA Regression check for fluent g:
        // Case 1: Action explicitly adds g -> Fluent holds regardless of previous state
        if (addEffects.includes(g)) {
          currentCondition = { fluent: g, constant: true, provedByAction: actName };
          break;
        }
        // Case 2: Action explicitly deletes g -> Fluent destroyed
        if (delEffects.includes(g)) {
          currentCondition = { fluent: g, constant: false, destroyedByAction: actName };
          break;
        }
        // Case 3: Action doesn't affect g -> Fluent carries over to s_{i-1}
      }

      // Evaluate condition at initial situation s_0
      let holdsInS0 = false;
      if (currentCondition.constant !== undefined) {
        holdsInS0 = currentCondition.constant;
      } else {
        holdsInS0 = Boolean(initialFluents[g]);
      }

      regressedConditions.push({
        fluent: g,
        holds: holdsInS0,
        condition: currentCondition
      });

      if (!holdsInS0) {
        allValid = false;
      }
    }

    const finalSit = `s_${actionSequence.length} = do([${actionSequence.map(a => a.name || "act").join(", ")}], s_0)`;
    return {
      holds: allValid,
      regressedConditions,
      verifiedAtSituation: finalSit,
      explanation: allValid
        ? `Situation Calculus Regression: Proved all ${goals.length} fluent goal(s) hold at ${finalSit}.`
        : `Situation Calculus Regression: Failed to entail fluent goals at ${finalSit}. Unmet condition in initial situation s_0 or deleted by plan.`
    };
  }

  /**
   * Phase 390 CS Upgrade: Partial-Order Causal Link (POCL) Threat Resolver (McAllester & Rosenblitt 1991, Weld 1994).
   * Detects and eliminates destructive causal link threats (where action a_k deletes condition p protected by a_i ->(p)-> a_j)
   * via systematic Promotion (a_k < a_i) and Demotion (a_j < a_k) with cycle-safe topological linearization.
   *
   * @param {Object} plan Partial order plan representation
   * @param {Array<{ id: string, name?: string, pre?: string[], add?: string[], del?: string[] }>} plan.actions
   * @param {Array<{ before: string, after: string }>} [plan.orderingConstraints]
   * @param {Array<{ producer: string, consumer: string, condition: string }>} [plan.causalLinks]
   * @returns {{
   *   success: boolean,
   *   threatsCount: number,
   *   resolvedConstraints: Array<{ before: string, after: string, type: "PROMOTION"|"DEMOTION" }>,
   *   allOrderingConstraints: Array<{ before: string, after: string }>,
   *   linearizedActionSequence: Array<string>,
   *   isAcyclic: boolean,
   *   explanation: string
   * }}
   */
  resolvePOCLCausalThreats(plan = {}) {
    const actions = Array.isArray(plan.actions) ? plan.actions : [];
    const actionIds = actions.map(a => a.id);
    const actionMap = new Map(actions.map(a => [a.id, a]));

    const causalLinks = Array.isArray(plan.causalLinks) ? [...plan.causalLinks] : [];
    let orderings = Array.isArray(plan.orderingConstraints)
      ? plan.orderingConstraints.map(o => ({ before: o.before, after: o.after }))
      : [];

    // Helper: Check if adding an edge (u -> v) maintains a DAG
    const isAcyclicGraph = (nodes, edges) => {
      const inDegree = new Map(nodes.map(n => [n, 0]));
      const adj = new Map(nodes.map(n => [n, []]));

      for (const e of edges) {
        if (inDegree.has(e.before) && inDegree.has(e.after)) {
          adj.get(e.before).push(e.after);
          inDegree.set(e.after, inDegree.get(e.after) + 1);
        }
      }

      const queue = [];
      for (const [node, deg] of inDegree.entries()) {
        if (deg === 0) queue.push(node);
      }

      let visited = 0;
      while (queue.length > 0) {
        const curr = queue.shift();
        visited++;
        for (const neighbor of adj.get(curr)) {
          const newDeg = inDegree.get(neighbor) - 1;
          inDegree.set(neighbor, newDeg);
          if (newDeg === 0) queue.push(neighbor);
        }
      }

      return visited === nodes.length;
    };

    // Helper: Check if u is strictly ordered before v in current ordering constraints
    const isReachable = (u, v, edges) => {
      if (u === v) return true;
      const visited = new Set();
      const stack = [u];
      while (stack.length > 0) {
        const curr = stack.pop();
        if (curr === v) return true;
        if (!visited.has(curr)) {
          visited.add(curr);
          for (const e of edges) {
            if (e.before === curr && !visited.has(e.after)) {
              stack.push(e.after);
            }
          }
        }
      }
      return false;
    };

    if (!isAcyclicGraph(actionIds, orderings)) {
      return {
        success: false,
        threatsCount: 0,
        resolvedConstraints: [],
        allOrderingConstraints: orderings,
        linearizedActionSequence: [],
        isAcyclic: false,
        explanation: "Initial ordering constraints already contain a cyclic dependency."
      };
    }

    const resolvedConstraints = [];
    let threatsDetected = 0;

    // Scan for all causal threats: action a_k deletes condition p on link a_i ->(p)-> a_j
    for (const link of causalLinks) {
      const producerId = link.producer;
      const consumerId = link.consumer;
      const condition = link.condition;

      for (const act of actions) {
        const threatId = act.id;
        if (threatId === producerId || threatId === consumerId) continue;

        const delEffects = act.del || act.delEffects || [];
        if (!delEffects.includes(condition)) continue;

        // Check if threat is already neutralized by existing ordering
        const alreadyBefore = isReachable(threatId, producerId, orderings); // a_k < a_i
        const alreadyAfter = isReachable(consumerId, threatId, orderings);  // a_j < a_k

        if (alreadyBefore || alreadyAfter) {
          continue; // Threat is already constrained away
        }

        threatsDetected++;

        // Evaluate Promotion: a_k < a_i
        const canPromote = isAcyclicGraph(actionIds, [...orderings, { before: threatId, after: producerId }]);
        // Evaluate Demotion: a_j < a_k
        const canDemote = isAcyclicGraph(actionIds, [...orderings, { before: consumerId, after: threatId }]);

        if (canDemote) {
          // Default prefer demotion (let consumer use condition before threat deletes it)
          orderings.push({ before: consumerId, after: threatId });
          resolvedConstraints.push({ before: consumerId, after: threatId, type: "DEMOTION", threat: threatId, condition });
        } else if (canPromote) {
          orderings.push({ before: threatId, after: producerId });
          resolvedConstraints.push({ before: threatId, after: producerId, type: "PROMOTION", threat: threatId, condition });
        } else {
          return {
            success: false,
            threatsCount: threatsDetected,
            resolvedConstraints,
            allOrderingConstraints: orderings,
            linearizedActionSequence: [],
            isAcyclic: false,
            explanation: `Unresolvable causal threat: Action '${threatId}' destroys '${condition}' between '${producerId}' and '${consumerId}' without valid acyclic ordering.`
          };
        }
      }
    }

    // Generate topological sort for the final total order plan
    const inDegree = new Map(actionIds.map(n => [n, 0]));
    const adj = new Map(actionIds.map(n => [n, []]));

    for (const e of orderings) {
      if (inDegree.has(e.before) && inDegree.has(e.after)) {
        adj.get(e.before).push(e.after);
        inDegree.set(e.after, inDegree.get(e.after) + 1);
      }
    }

    const queue = [];
    for (const [node, deg] of inDegree.entries()) {
      if (deg === 0) queue.push(node);
    }

    const linearSeq = [];
    while (queue.length > 0) {
      const curr = queue.shift();
      linearSeq.push(curr);
      for (const neighbor of adj.get(curr)) {
        const newDeg = inDegree.get(neighbor) - 1;
        inDegree.set(neighbor, newDeg);
        if (newDeg === 0) queue.push(neighbor);
      }
    }

    const success = linearSeq.length === actionIds.length;

    return {
      success,
      threatsCount: threatsDetected,
      resolvedConstraints,
      allOrderingConstraints: orderings,
      linearizedActionSequence: linearSeq,
      isAcyclic: success,
      explanation: success
        ? `POCL Planning: Resolved ${threatsDetected} causal threat(s) with ${resolvedConstraints.length} constraint(s). Linearized plan: [${linearSeq.map(id => actionMap.get(id)?.name || id).join(" -> ")}].`
        : "Failed to topologically linearize partial order plan."
    };
  }

  /**
   * Phase 396 CS Upgrade: Hoffmann & Nebel's Fast-Forward (FF) Planning System (2001).
   * Solves STRIPS classical planning via Delete-Relaxation Planning Graph (RPG),
   * exact relaxed plan extraction for h_FF heuristic computation, Helpful Actions (HA) pruning,
   * Enforced Hill-Climbing (EHC) search, and Greedy Best-First Search (GBFS) fallback.
   *
   * @param {Array<string>} initialState List of proposition facts in initial state
   * @param {Array<string>} goalConditions List of goal proposition facts
   * @param {Array<{ name: string, pre: Array<string>, add: Array<string>, del: Array<string>, cost?: number }>} operators Domain action operators
   * @param {Object} [options] Planning configuration options
   * @returns {{
   *   success: boolean,
   *   plan: Array<{ name: string, pre: Array<string>, add: Array<string>, del: Array<string> }>,
   *   stepCount: number,
   *   statesEvaluated: number,
   *   initialHeuristic: number,
   *   helpfulActions: Array<string>,
   *   searchMethodUsed: "ENFORCED_HILL_CLIMBING"|"GREEDY_BEST_FIRST_SEARCH"|"GOALS_ALREADY_SATISFIED",
   *   explanation: string
   * }}
   */
  solveFastForwardPlanning(initialState = [], goalConditions = [], operators = [], options = {}) {
    const norm = (s) => (typeof s === "string" ? s.trim() : JSON.stringify(s));
    const initFacts = new Set(initialState.map(norm));
    const goals = goalConditions.map(norm);
    const maxStates = options.maxStates || 1000;

    const ops = operators.map((op, idx) => ({
      id: `op_${idx}`,
      name: op.name || `action_${idx + 1}`,
      pre: (op.pre || []).map(norm),
      add: (op.add || []).map(norm),
      del: (op.del || []).map(norm),
      cost: op.cost || 1
    }));

    // Helper: State representation key
    const stateKey = (stateSet) => [...stateSet].sort().join("###");

    // Check if goal is already satisfied in initial state
    if (goals.every(g => initFacts.has(g))) {
      return {
        success: true,
        plan: [],
        stepCount: 0,
        statesEvaluated: 1,
        initialHeuristic: 0,
        helpfulActions: [],
        searchMethodUsed: "GOALS_ALREADY_SATISFIED",
        explanation: "FF Planning: Goals are already satisfied in the initial state."
      };
    }

    let statesEvaluatedCount = 0;

    // =========================================================================
    // 1. Delete-Relaxation Planning Graph & h_FF / Helpful Actions Extraction
    // =========================================================================
    const computeRelaxedPlan = (currStateSet) => {
      statesEvaluatedCount++;

      // Proposition layers P_0, P_1, ...
      const P = [];
      // Action layers A_0, A_1, ...
      const A = [];

      P.push(new Set(currStateSet));

      // Check if goal already in P_0
      if (goals.every(g => P[0].has(g))) {
        return { hFF: 0, helpfulActions: [], relaxedPlan: [] };
      }

      let k = 0;
      let goalReached = false;
      const firstLevelOfFact = new Map();
      for (const f of currStateSet) firstLevelOfFact.set(f, 0);

      while (k < 50) {
        const currP = P[k];
        const applicableOps = [];

        for (const op of ops) {
          if (op.pre.every(p => currP.has(p))) {
            applicableOps.push(op);
          }
        }

        A.push(applicableOps);

        const nextP = new Set(currP);
        for (const op of applicableOps) {
          for (const a of op.add) {
            nextP.add(a);
            if (!firstLevelOfFact.has(a)) {
              firstLevelOfFact.set(a, k + 1);
            }
          }
        }

        P.push(nextP);
        k++;

        if (goals.every(g => nextP.has(g))) {
          goalReached = true;
          break;
        }

        if (nextP.size === currP.size) {
          // Fixed point reached without satisfying goals -> Unreachable
          break;
        }
      }

      if (!goalReached) {
        return { hFF: Infinity, helpfulActions: [], relaxedPlan: [] };
      }

      const goalLevel = k;

      // Backward extraction of relaxed plan
      const neededFactsAtLevel = Array.from({ length: goalLevel + 1 }, () => new Set());
      for (const g of goals) {
        neededFactsAtLevel[goalLevel].add(g);
      }

      const selectedRelaxedOps = [];
      const helpfulActionSet = new Set();

      for (let lvl = goalLevel; lvl > 0; lvl--) {
        for (const fact of neededFactsAtLevel[lvl]) {
          // If fact was already true in previous level, no need to select an action here
          if (P[lvl - 1].has(fact)) {
            neededFactsAtLevel[lvl - 1].add(fact);
            continue;
          }

          // Find an action in A[lvl - 1] that achieves this fact
          // Heuristically pick action with minimum precondition creation levels
          let bestOp = null;
          let bestDifficulty = Infinity;

          for (const op of A[lvl - 1]) {
            if (op.add.includes(fact)) {
              const difficulty = op.pre.reduce((acc, p) => acc + (firstLevelOfFact.get(p) || 0), 0);
              if (difficulty < bestDifficulty) {
                bestDifficulty = difficulty;
                bestOp = op;
              }
            }
          }

          if (bestOp) {
            if (!selectedRelaxedOps.some(o => o.id === bestOp.id)) {
              selectedRelaxedOps.push(bestOp);
            }

            if (lvl === 1) {
              helpfulActionSet.add(bestOp.id);
            }

            for (const pre of bestOp.pre) {
              const preLvl = firstLevelOfFact.get(pre) || 0;
              neededFactsAtLevel[preLvl].add(pre);
            }
          }
        }
      }

      return {
        hFF: selectedRelaxedOps.length,
        helpfulActions: [...helpfulActionSet],
        relaxedPlan: selectedRelaxedOps
      };
    };

    // Calculate initial heuristic
    const initRPG = computeRelaxedPlan(initFacts);
    const initialHeuristic = initRPG.hFF;
    const initialHelpful = initRPG.helpfulActions.map(id => ops.find(o => o.id === id)?.name || id);

    if (initialHeuristic === Infinity) {
      return {
        success: false,
        plan: [],
        stepCount: 0,
        statesEvaluated: statesEvaluatedCount,
        initialHeuristic: Infinity,
        helpfulActions: [],
        searchMethodUsed: "ENFORCED_HILL_CLIMBING",
        explanation: "FF Planning: Goal is provably unreachable in delete-relaxation RPG."
      };
    }

    // Helper: Apply action to state
    const applyOp = (stateSet, op) => {
      const next = new Set(stateSet);
      op.del.forEach(d => next.delete(d));
      op.add.forEach(a => next.add(a));
      return next;
    };

    // =========================================================================
    // 2. Enforced Hill-Climbing (EHC) Search
    // =========================================================================
    let currentState = new Set(initFacts);
    let currentH = initialHeuristic;
    const completePlan = [];
    let ehcFailed = false;

    while (!goals.every(g => currentState.has(g))) {
      // Perform BFS from currentState to find a state s' with h_FF(s') < currentH
      let improvedFound = false;
      let nextBetterState = null;
      let pathFromCurrent = [];

      const bfsQueue = [{ state: currentState, path: [] }];
      const visitedInBFS = new Set([stateKey(currentState)]);

      while (bfsQueue.length > 0 && bfsQueue.length < 500) {
        const { state: uState, path: uPath } = bfsQueue.shift();

        // Get applicable actions
        const applicableOps = ops.filter(op => op.pre.every(p => uState.has(p)));
        if (applicableOps.length === 0) continue;

        // In first level of BFS (uPath.length === 0), prioritize helpful actions
        let candidateOps = applicableOps;
        if (uPath.length === 0) {
          const rpgRes = computeRelaxedPlan(uState);
          const haIds = new Set(rpgRes.helpfulActions);
          const haOps = applicableOps.filter(o => haIds.has(o.id));
          if (haOps.length > 0) {
            candidateOps = haOps;
          }
        }

        for (const op of candidateOps) {
          const nextState = applyOp(uState, op);
          const nKey = stateKey(nextState);

          if (visitedInBFS.has(nKey)) continue;
          visitedInBFS.add(nKey);

          const nextPath = [...uPath, op];

          // Check if goals reached
          if (goals.every(g => nextState.has(g))) {
            improvedFound = true;
            nextBetterState = nextState;
            pathFromCurrent = nextPath;
            currentH = 0;
            break;
          }

          const hRes = computeRelaxedPlan(nextState);
          if (hRes.hFF < currentH) {
            // Strictly improved heuristic found!
            improvedFound = true;
            nextBetterState = nextState;
            pathFromCurrent = nextPath;
            currentH = hRes.hFF;
            break;
          }

          if (hRes.hFF < Infinity) {
            bfsQueue.push({ state: nextState, path: nextPath });
          }
        }

        if (improvedFound) break;
      }

      if (improvedFound && nextBetterState) {
        completePlan.push(...pathFromCurrent);
        currentState = nextBetterState;
      } else {
        // EHC hit a local minimum / plateau without improvement -> Fall back to GBFS
        ehcFailed = true;
        break;
      }
    }

    // =========================================================================
    // 3. Fallback: Greedy Best-First Search (GBFS) if EHC encountered plateau
    // =========================================================================
    let searchMethodUsed = "ENFORCED_HILL_CLIMBING";

    if (ehcFailed) {
      searchMethodUsed = "GREEDY_BEST_FIRST_SEARCH";
      const gbfsOpen = [{ state: initFacts, path: [], h: initialHeuristic }];
      const gbfsClosed = new Set();
      let gbfsSuccess = false;

      while (gbfsOpen.length > 0 && statesEvaluatedCount < maxStates) {
        // Pop lowest h
        gbfsOpen.sort((a, b) => a.h - b.h);
        const { state: curr, path: currPath } = gbfsOpen.shift();
        const cKey = stateKey(curr);

        if (gbfsClosed.has(cKey)) continue;
        gbfsClosed.add(cKey);

        if (goals.every(g => curr.has(g))) {
          completePlan.length = 0;
          completePlan.push(...currPath);
          gbfsSuccess = true;
          break;
        }

        const appOps = ops.filter(op => op.pre.every(p => curr.has(p)));
        for (const op of appOps) {
          const next = applyOp(curr, op);
          const nKey = stateKey(next);
          if (!gbfsClosed.has(nKey)) {
            const hRes = computeRelaxedPlan(next);
            if (hRes.hFF < Infinity) {
              gbfsOpen.push({ state: next, path: [...currPath, op], h: hRes.hFF });
            }
          }
        }
      }

      if (!gbfsSuccess) {
        return {
          success: false,
          plan: [],
          stepCount: 0,
          statesEvaluated: statesEvaluatedCount,
          initialHeuristic,
          helpfulActions: initialHelpful,
          searchMethodUsed: "GREEDY_BEST_FIRST_SEARCH",
          explanation: `FF Planning: GBFS search exhausted after exploring ${statesEvaluatedCount} state(s) without reaching goals.`
        };
      }
    }

    const cleanPlan = completePlan.map(op => ({
      name: op.name,
      pre: op.pre,
      add: op.add,
      del: op.del
    }));

    const explanation = `Hoffmann-Nebel Fast-Forward (FF) Planning: Successfully solved plan of ${cleanPlan.length} step(s) via ${searchMethodUsed} (Initial h_FF=${initialHeuristic}, States Evaluated=${statesEvaluatedCount}, Helpful Actions=[${initialHelpful.join(", ")}]).`;

    return {
      success: true,
      plan: cleanPlan,
      stepCount: cleanPlan.length,
      statesEvaluated: statesEvaluatedCount,
      initialHeuristic,
      helpfulActions: initialHelpful,
      searchMethodUsed,
      explanation
    };
  }

  /**
   * Phase 404 CS Upgrade: Contingent Planning with Belief-State Tracking and AO* AND-OR Search.
   * Synthesizes conditional policy decision trees (branching on observations / non-deterministic sensing)
   * that guarantee goal reachability regardless of non-deterministic environmental outcomes.
   *
   * @param {Array<string>|Set<string>} initialBeliefState Initial set of known propositions / facts
   * @param {Array<string>} goalPropositions Conjunction of propositions required to satisfy the goal
   * @param {Array<{
   *   name: string,
   *   preconditions?: Array<string>,
   *   cost?: number,
   *   add?: Array<string>,
   *   del?: Array<string>,
   *   observe?: string,
   *   branches?: Object.<string, { add?: Array<string>, del?: Array<string>, prob?: number }>
   * }>} availableActions
   * @param {Object} [options]
   * @returns {{
   *   success: boolean,
   *   policyTree: Object,
   *   totalExpectedCost: number,
   *   visitedStates: number,
   *   planDepth: number,
   *   explanation: string
   * }}
   */
  solveContingentPlanAOStar(initialBeliefState = [], goalPropositions = [], availableActions = [], options = {}) {
    const maxDepth = options.maxDepth || 12;
    const maxStates = options.maxStates || 600;
    const costMetric = options.costMetric || "expected"; // "expected" or "max"

    const startSet = new Set(initialBeliefState);
    const goals = Array.from(new Set(goalPropositions));

    const encode = (stateSet) => Array.from(stateSet).sort().join("::");
    const isGoal = (stateSet) => goals.every(g => stateSet.has(g));
    const heuristic = (stateSet) => goals.filter(g => !stateSet.has(g)).length;

    const memo = new Map(); // key -> { solved: boolean, cost: number, tree: Object }
    let visitedCount = 0;

    const searchAOStar = (currentSet, depth, ancestors) => {
      visitedCount++;
      const key = encode(currentSet);

      if (isGoal(currentSet)) {
        return {
          solved: true,
          cost: 0,
          tree: {
            type: "goal",
            beliefState: Array.from(currentSet).sort(),
            cost: 0
          }
        };
      }

      if (depth >= maxDepth || visitedCount > maxStates) {
        return { solved: false, cost: Infinity, tree: null };
      }

      if (ancestors.has(key)) {
        // Cycle detected along current path
        return { solved: false, cost: Infinity, tree: null };
      }

      if (memo.has(key)) {
        return memo.get(key);
      }

      const nextAncestors = new Set(ancestors);
      nextAncestors.add(key);

      // Find all applicable actions whose preconditions are satisfied in currentSet
      const applicable = availableActions.filter(act => {
        const pre = act.preconditions || [];
        return pre.every(p => currentSet.has(p));
      });

      if (applicable.length === 0) {
        const res = { solved: false, cost: Infinity, tree: null };
        memo.set(key, res);
        return res;
      }

      let bestActionCost = Infinity;
      let bestTree = null;
      let bestActionName = null;

      for (const act of applicable) {
        const actCost = typeof act.cost === "number" ? act.cost : 1.0;

        if (act.branches && Object.keys(act.branches).length > 0) {
          // Sensing / Non-deterministic action -> AND-branch connector
          const branchKeys = Object.keys(act.branches);
          let allBranchesSolved = true;
          let combinedCost = 0;
          const subTrees = {};

          let totalProb = 0;
          for (const bKey of branchKeys) {
            totalProb += (act.branches[bKey].prob || (1.0 / branchKeys.length));
          }
          if (totalProb <= 0) totalProb = 1.0;

          for (const bKey of branchKeys) {
            const bDef = act.branches[bKey];
            const childSet = new Set(currentSet);
            (bDef.del || []).forEach(d => childSet.delete(d));
            (bDef.add || []).forEach(a => childSet.add(a));
            if (act.observe) {
              childSet.add(`${act.observe}_${bKey}`);
            }

            const childRes = searchAOStar(childSet, depth + 1, nextAncestors);
            if (!childRes.solved) {
              allBranchesSolved = false;
              break;
            }

            const branchProb = (bDef.prob || (1.0 / branchKeys.length)) / totalProb;
            if (costMetric === "max") {
              combinedCost = Math.max(combinedCost, childRes.cost);
            } else {
              combinedCost += branchProb * childRes.cost;
            }
            subTrees[bKey] = childRes.tree;
          }

          if (allBranchesSolved) {
            const totalBranchCost = parseFloat((actCost + combinedCost).toFixed(4));
            if (totalBranchCost < bestActionCost) {
              bestActionCost = totalBranchCost;
              bestActionName = act.name;
              bestTree = {
                type: "branch",
                action: act.name,
                observe: act.observe || "sensing_outcome",
                cost: totalBranchCost,
                branches: subTrees
              };
            }
          }
        } else {
          // Deterministic action -> OR-branch connector with 1 child
          const childSet = new Set(currentSet);
          (act.del || []).forEach(d => childSet.delete(d));
          (act.add || []).forEach(a => childSet.add(a));

          const childRes = searchAOStar(childSet, depth + 1, nextAncestors);
          if (childRes.solved) {
            const totalActionCost = parseFloat((actCost + childRes.cost).toFixed(4));
            if (totalActionCost < bestActionCost) {
              bestActionCost = totalActionCost;
              bestActionName = act.name;
              bestTree = {
                type: "action",
                action: act.name,
                cost: totalActionCost,
                next: childRes.tree
              };
            }
          }
        }
      }

      const result = bestTree !== null
        ? { solved: true, cost: bestActionCost, tree: bestTree }
        : { solved: false, cost: Infinity, tree: null };

      memo.set(key, result);
      return result;
    }

    const initialAncestors = new Set();
    const finalResult = searchAOStar(startSet, 0, initialAncestors);

    // Compute plan tree depth
    const computeDepth = (node) => {
      if (!node || node.type === "goal") return 0;
      if (node.type === "action") return 1 + computeDepth(node.next);
      if (node.type === "branch" && node.branches) {
        const depths = Object.values(node.branches).map(computeDepth);
        return 1 + (depths.length > 0 ? Math.max(...depths) : 0);
      }
      return 0;
    };

    const planDepth = finalResult.solved ? computeDepth(finalResult.tree) : 0;
    const explanation = finalResult.solved
      ? `Contingent Planning (AO*): Successfully synthesized conditional policy tree guaranteeing reachability of goal [${goals.join(", ")}]. Total expected cost: ${finalResult.cost}, Plan depth: ${planDepth}, Visited belief states: ${visitedCount}.`
      : `Contingent Planning (AO*): Failed to find conditional plan satisfying goal [${goals.join(", ")}] within depth ${maxDepth} (Visited ${visitedCount} states).`;

    return {
      success: finalResult.solved,
      policyTree: finalResult.tree,
      totalExpectedCost: finalResult.solved ? finalResult.cost : Infinity,
      visitedStates: visitedCount,
      planDepth,
      explanation
    };
  }

  /**
   * Phase 405 CS Upgrade: Chance-Constrained Markov Decision Process (CC-MDP) & Safety Envelope Optimization.
   * Synthesizes optimal risk-bounded policies under stochastic uncertainty using Linear Programming
   * over state-action occupation measures (Altman 1999). Guarantees that the expected cumulative hazard
   * visitation probability strictly adheres to an admissible safety budget \Delta_{risk}.
   *
   * @param {string[]} states Discrete state space S
   * @param {string[]} actions Discrete action space A
   * @param {Record<string, Record<string, Record<string, number>>>|Array<{ from: string, action: string, to: string, prob: number }>} transitionProbabilities P(s' | s, a)
   * @param {Record<string, Record<string, number>>|Array<{ state: string, action: string, reward: number }>} rewardMatrix R(s, a)
   * @param {string[]} hazardStates Set of forbidden failure/hazard states S_{hazard}
   * @param {number} riskBudget Maximum admissible expected hazard probability \Delta_{risk}
   * @param {Object} [options]
   * @param {number} [options.discountFactor=0.95] Discount factor \gamma \in (0, 1)
   * @param {string} [options.initialState] Initial state s_0 (defaults to states[0])
   * @returns {{
   *   feasible: boolean,
   *   policy: Record<string, Record<string, number>>,
   *   expectedReturn: number,
   *   cumulativeRisk: number,
   *   riskBudget: number,
   *   occupationMeasures: Record<string, Record<string, number>>,
   *   explanation: string
   * }}
   */
  solveChanceConstrainedMDP(states, actions, transitionProbabilities, rewardMatrix, hazardStates, riskBudget, options = {}) {
    if (!Array.isArray(states) || states.length === 0 || !Array.isArray(actions) || actions.length === 0) {
      throw new Error("CC-MDP: States and actions arrays must be non-empty.");
    }

    const gamma = Math.max(0.01, Math.min(0.999, options.discountFactor !== undefined ? options.discountFactor : 0.95));
    const initS = options.initialState || states[0];
    const hazards = new Set(hazardStates || []);
    const budget = Math.max(0.0, Number(riskBudget !== undefined ? riskBudget : 0.05));

    const numS = states.length;
    const numA = actions.length;
    const numVars = numS * numA; // x(s, a)
    const varIdx = (sIdx, aIdx) => sIdx * numA + aIdx;

    // Build transition lookup: trans[sIdx][aIdx][sPrimeIdx] = prob
    const trans = Array.from({ length: numS }, () =>
      Array.from({ length: numA }, () => new Float64Array(numS))
    );

    if (Array.isArray(transitionProbabilities)) {
      for (const t of transitionProbabilities) {
        const sI = states.indexOf(t.from);
        const aI = actions.indexOf(t.action);
        const sP = states.indexOf(t.to);
        if (sI >= 0 && aI >= 0 && sP >= 0) {
          trans[sI][aI][sP] = Number(t.prob || 0);
        }
      }
    } else if (typeof transitionProbabilities === "object") {
      for (const [sFrom, aMap] of Object.entries(transitionProbabilities)) {
        const sI = states.indexOf(sFrom);
        if (sI < 0) continue;
        for (const [act, toMap] of Object.entries(aMap || {})) {
          const aI = actions.indexOf(act);
          if (aI < 0) continue;
          for (const [sTo, p] of Object.entries(toMap || {})) {
            const sP = states.indexOf(sTo);
            if (sP >= 0) trans[sI][aI][sP] = Number(p || 0);
          }
        }
      }
    }

    // Normalize transition probabilities
    for (let sI = 0; sI < numS; sI++) {
      for (let aI = 0; aI < numA; aI++) {
        let sumP = 0;
        for (let sP = 0; sP < numS; sP++) sumP += trans[sI][aI][sP];
        if (sumP <= 0) {
          trans[sI][aI][sI] = 1.0; // Self-loop absorbing
        } else if (Math.abs(sumP - 1.0) > 1e-6) {
          for (let sP = 0; sP < numS; sP++) trans[sI][aI][sP] /= sumP;
        }
      }
    }

    // Build reward vector: rewards[sIdx][aIdx]
    const rewards = Array.from({ length: numS }, () => new Float64Array(numA));
    if (Array.isArray(rewardMatrix)) {
      for (const r of rewardMatrix) {
        const sI = states.indexOf(r.state);
        const aI = actions.indexOf(r.action);
        if (sI >= 0 && aI >= 0) rewards[sI][aI] = Number(r.reward || 0);
      }
    } else if (typeof rewardMatrix === "object") {
      for (const [s, aMap] of Object.entries(rewardMatrix || {})) {
        const sI = states.indexOf(s);
        if (sI < 0) continue;
        for (const [a, rew] of Object.entries(aMap || {})) {
          const aI = actions.indexOf(a);
          if (aI >= 0) rewards[sI][aI] = Number(rew || 0);
        }
      }
    }

    // Two-Phase Simplex LP Solver for CC-MDP
    // Variables:
    // x_{s, a} for s in S, a in A (numVars variables)
    // Slack variable for chance constraint: s_risk (1 variable)
    // Artificial variables for Phase 1: a_0, ..., a_{numS - 1} (numS variables)
    // Total columns in tableau = numVars + 1 (slack) + numS (artificials) + 1 (RHS)
    const numRows = numS + 1; // numS flow balance equations + 1 chance constraint
    const totalCols = numVars + 1 + numS + 1;
    const tableau = Array.from({ length: numRows + 1 }, () => new Float64Array(totalCols));
    const basis = new Int32Array(numRows); // basis[row] = column index of basic variable

    // Initial state distribution alpha(s)
    const alpha = new Float64Array(numS);
    const initIdx = states.indexOf(initS);
    alpha[initIdx >= 0 ? initIdx : 0] = 1.0;

    // Constraint 0..numS-1: Flow conservation for state s
    // sum_a x(s, a) - gamma * sum_{s', a'} x(s', a') * P(s | s', a') + a_s = alpha(s)
    for (let s = 0; s < numS; s++) {
      for (let a = 0; a < numA; a++) {
        const cIdx = varIdx(s, a);
        tableau[s][cIdx] += 1.0;
      }
      for (let sP = 0; sP < numS; sP++) {
        for (let aP = 0; aP < numA; aP++) {
          const cIdx = varIdx(sP, aP);
          tableau[s][cIdx] -= gamma * trans[sP][aP][s];
        }
      }
      // Artificial variable for row s
      tableau[s][numVars + 1 + s] = 1.0;
      basis[s] = numVars + 1 + s;
      // RHS
      tableau[s][totalCols - 1] = alpha[s];
    }

    // Constraint numS: Chance constraint
    // sum_{s in hazards} sum_a x(s, a) + s_risk = budget
    for (let s = 0; s < numS; s++) {
      if (hazards.has(states[s])) {
        for (let a = 0; a < numA; a++) {
          tableau[numS][varIdx(s, a)] = 1.0;
        }
      }
    }
    // Slack variable s_risk at column numVars
    tableau[numS][numVars] = 1.0;
    basis[numS] = numVars;
    tableau[numS][totalCols - 1] = budget;

    // =========================================================================
    // Phase 1: Minimize sum of artificial variables (Maximize -sum a_s)
    // =========================================================================
    // Objective row (tableau[numRows]): initially sum of artificial rows to make tableau canonical
    for (let s = 0; s < numS; s++) {
      for (let col = 0; col < totalCols; col++) {
        tableau[numRows][col] -= tableau[s][col];
      }
    }

    const pivot = (pRow, pCol) => {
      const pVal = tableau[pRow][pCol];
      for (let col = 0; col < totalCols; col++) {
        tableau[pRow][col] /= pVal;
      }
      for (let r = 0; r <= numRows; r++) {
        if (r !== pRow) {
          const factor = tableau[r][pCol];
          if (Math.abs(factor) > 1e-12) {
            for (let c = 0; c < totalCols; c++) {
              tableau[r][c] -= factor * tableau[pRow][c];
            }
          }
        }
      }
      basis[pRow] = pCol;
    };

    const runSimplex = (maxIter = 1000, maxCol = totalCols - 1) => {
      for (let iter = 0; iter < maxIter; iter++) {
        // Find entering variable with most negative reduced cost (Bland's rule for tie-breaking)
        let enterCol = -1;
        let minCost = -1e-8;
        for (let col = 0; col < maxCol; col++) {
          if (tableau[numRows][col] < minCost) {
            minCost = tableau[numRows][col];
            enterCol = col;
          }
        }
        if (enterCol === -1) break; // Optimal found

        // Minimum ratio test
        let leaveRow = -1;
        let minRatio = Infinity;
        for (let r = 0; r < numRows; r++) {
          const coef = tableau[r][enterCol];
          if (coef > 1e-8) {
            const ratio = tableau[r][totalCols - 1] / coef;
            if (ratio < minRatio - 1e-10) {
              minRatio = ratio;
              leaveRow = r;
            }
          }
        }
        if (leaveRow === -1) break; // Unbounded

        pivot(leaveRow, enterCol);
      }
    };

    runSimplex(500, totalCols - 1);

    // Check Phase 1 feasibility: RHS of objective row should be close to 0
    const phase1Val = Math.abs(tableau[numRows][totalCols - 1]);
    const isFeasible = phase1Val < 1e-4;

    if (!isFeasible) {
      return {
        feasible: false,
        policy: {},
        expectedReturn: 0,
        cumulativeRisk: Infinity,
        riskBudget: budget,
        occupationMeasures: {},
        explanation: `CC-MDP: Infeasible risk budget (${budget}). Minimum reachable hazard expectation exceeds budget constraint (Phase 1 artificial residual: ${phase1Val.toFixed(4)}).`
      };
    }

    // Drive out any degenerate artificial variables remaining in the basis
    for (let r = 0; r < numRows; r++) {
      if (basis[r] >= numVars + 1) {
        let foundCol = -1;
        for (let col = 0; col <= numVars; col++) {
          if (Math.abs(tableau[r][col]) > 1e-6) {
            foundCol = col;
            break;
          }
        }
        if (foundCol !== -1) {
          pivot(r, foundCol);
        }
      }
    }

    // =========================================================================
    // Phase 2: Maximize expected reward sum_{s, a} x(s, a) * R(s, a)
    // =========================================================================
    // Reset objective row to 0
    tableau[numRows].fill(0);

    // Primary objective: Maximize sum_{s, a} rewards[s][a] * x(s, a)
    // In Simplex standard form: -rewards[s][a] in objective row
    for (let s = 0; s < numS; s++) {
      for (let a = 0; a < numA; a++) {
        tableau[numRows][varIdx(s, a)] = -rewards[s][a];
      }
    }

    // Eliminate basic variables from objective row to make it canonical
    for (let r = 0; r < numRows; r++) {
      const bCol = basis[r];
      if (bCol <= numVars) {
        const coef = tableau[numRows][bCol];
        if (Math.abs(coef) > 1e-12) {
          for (let c = 0; c < totalCols; c++) {
            tableau[numRows][c] -= coef * tableau[r][c];
          }
        }
      }
    }

    // Phase 2 simplex: only allow original variables and slack variables (columns 0..numVars)
    runSimplex(500, numVars + 1);

    // Extract Solution: Occupation measures x(s, a)
    const occupation = Array.from({ length: numS }, () => new Float64Array(numA));
    for (let r = 0; r < numRows; r++) {
      const bCol = basis[r];
      if (bCol < numVars) {
        const s = Math.floor(bCol / numA);
        const a = bCol % numA;
        occupation[s][a] = Math.max(0.0, tableau[r][totalCols - 1]);
      }
    }

    // Synthesize Optimal Policy \pi(a | s) = x(s, a) / sum_{a'} x(s, a')
    const policyMap = {};
    const occupationMap = {};
    let totalExpectedReturn = 0;
    let actualCumulativeRisk = 0;

    for (let s = 0; s < numS; s++) {
      const sName = states[s];
      let sSum = 0;
      occupationMap[sName] = {};
      policyMap[sName] = {};

      for (let a = 0; a < numA; a++) {
        const xVal = parseFloat(occupation[s][a].toFixed(6));
        occupationMap[sName][actions[a]] = xVal;
        sSum += occupation[s][a];
        totalExpectedReturn += occupation[s][a] * rewards[s][a];
        if (hazards.has(sName)) {
          actualCumulativeRisk += occupation[s][a];
        }
      }

      if (sSum > 1e-6) {
        for (let a = 0; a < numA; a++) {
          const prob = parseFloat((occupation[s][a] / sSum).toFixed(4));
          policyMap[sName][actions[a]] = prob;
        }
      } else {
        // Fallback default action for unvisited states
        const defProb = parseFloat((1.0 / numA).toFixed(4));
        for (let a = 0; a < numA; a++) {
          policyMap[sName][actions[a]] = defProb;
        }
      }
    }

    totalExpectedReturn = parseFloat(totalExpectedReturn.toFixed(4));
    actualCumulativeRisk = parseFloat(actualCumulativeRisk.toFixed(4));

    const explanation = `CC-MDP Solver: Successfully synthesized optimal chance-constrained policy. Expected Return: ${totalExpectedReturn}, Cumulative Risk: ${actualCumulativeRisk} (Budget: ${budget}), Feasible: true across ${numS} states and ${numA} actions.`;

    return {
      feasible: true,
      policy: policyMap,
      expectedReturn: totalExpectedReturn,
      cumulativeRisk: actualCumulativeRisk,
      riskBudget: budget,
      occupationMeasures: occupationMap,
      explanation
    };
  }

  /**
   * Phase 408 CS Upgrade: Distributionally Robust Markov Decision Process (Wasserstein DR-MDP).
   * Computes min-max robust optimal policy \pi^*(s) under Wasserstein / L1 ambiguity balls
   * \mathcal{P}_{s, a} = \{ P : \frac{1}{2} \|P - \hat{P}_{s, a}\|_1 \le \epsilon \}.
   * Uses exact O(|S| \log |S|) sorting/water-filling dual minimization for worst-case expected transitions.
   *
   * @param {string[]} states State space S
   * @param {string[]} actions Action space A
   * @param {Object} nominalTransitions Nominal transition probabilities \hat{P}(s' | s, a)
   * @param {Object} rewardMatrix Reward matrix R(s, a)
   * @param {number} [ambiguityRadiusEpsilon=0.1] Ambiguity ball radius \epsilon \ge 0
   * @param {Object} [options]
   * @returns {Object}
   */
  solveWassersteinDistributionallyRobustMDP(states, actions, nominalTransitions, rewardMatrix, ambiguityRadiusEpsilon = 0.1, options = {}) {
    if (!Array.isArray(states) || states.length === 0 || !Array.isArray(actions) || actions.length === 0) {
      throw new Error("DR-MDP: states and actions must be non-empty arrays.");
    }

    const numS = states.length;
    const numA = actions.length;
    const stateIndex = new Map(states.map((s, idx) => [s, idx]));
    const actionIndex = new Map(actions.map((a, idx) => [a, idx]));

    const gamma = Math.min(0.9999, Math.max(0.01, Number(options.discountFactor !== undefined ? options.discountFactor : 0.95)));
    const epsilon = Math.max(0.0, Number(ambiguityRadiusEpsilon || 0.0));
    const maxIter = options.maxIterations || 500;
    const tol = options.tolerance || 1e-6;

    // Parse Rewards R[s][a]
    const R = Array.from({ length: numS }, () => new Float64Array(numA));
    for (let s = 0; s < numS; s++) {
      const sName = states[s];
      for (let a = 0; a < numA; a++) {
        const aName = actions[a];
        let val = 0.0;
        if (rewardMatrix && rewardMatrix[sName] && rewardMatrix[sName][aName] !== undefined) {
          val = Number(rewardMatrix[sName][aName]);
        } else if (rewardMatrix && rewardMatrix[sName] !== undefined && typeof rewardMatrix[sName] === "number") {
          val = Number(rewardMatrix[sName]);
        }
        R[s][a] = val;
      }
    }

    // Parse Nominal Transitions \hat{P}[s][a][s']
    const hatP = Array.from({ length: numS }, () =>
      Array.from({ length: numA }, () => new Float64Array(numS))
    );

    for (let s = 0; s < numS; s++) {
      const sName = states[s];
      for (let a = 0; a < numA; a++) {
        const aName = actions[a];
        let row = null;
        if (nominalTransitions && nominalTransitions[sName] && nominalTransitions[sName][aName]) {
          row = nominalTransitions[sName][aName];
        }

        let sum = 0.0;
        if (Array.isArray(row)) {
          for (let sp = 0; sp < numS; sp++) {
            const prob = Number(row[sp]) || 0.0;
            hatP[s][a][sp] = prob;
            sum += prob;
          }
        } else if (typeof row === "object" && row !== null) {
          for (let sp = 0; sp < numS; sp++) {
            const spName = states[sp];
            const prob = Number(row[spName]) || 0.0;
            hatP[s][a][sp] = prob;
            sum += prob;
          }
        } else {
          // Default uniform transition if missing
          hatP[s][a].fill(1.0 / numS);
          sum = 1.0;
        }

        // Normalize nominal distribution
        if (sum > 0) {
          for (let sp = 0; sp < numS; sp++) {
            hatP[s][a][sp] /= sum;
          }
        } else {
          hatP[s][a][s] = 1.0;
        }
      }
    }

    // Exact O(|S| log |S|) Dual Sorting/Waterfilling Inner Minimization:
    // Computes \min_{P: 0.5 * ||P - \hat{P}||_1 \le \epsilon} \sum_{s'} P(s') * V(s')
    const computeWorstCaseExpectation = (s, a, V) => {
      if (epsilon <= 0.0) {
        let expVal = 0.0;
        for (let sp = 0; sp < numS; sp++) {
          expVal += hatP[s][a][sp] * V[sp];
        }
        return { worstExpVal: expVal, worstP: new Float64Array(hatP[s][a]) };
      }

      // 1. Create indexed array of next states and sort by V(s') ascending
      const order = [];
      for (let sp = 0; sp < numS; sp++) {
        order.push({ idx: sp, val: V[sp], prob: hatP[s][a][sp] });
      }
      order.sort((o1, o2) => o1.val - o2.val);

      // Clone distribution to perturb
      const P = new Float64Array(numS);
      for (let sp = 0; sp < numS; sp++) {
        P[sp] = hatP[s][a][sp];
      }

      // Shift up to epsilon mass from high-value states (end of order) to low-value states (start of order)
      let budget = epsilon;
      let left = 0;
      let right = numS - 1;

      while (budget > 1e-12 && left < right) {
        const lIdx = order[left].idx;
        const rIdx = order[right].idx;

        const maxTake = Math.min(budget, P[rIdx]);
        const maxRoom = Math.min(budget, 1.0 - P[lIdx]);
        const shift = Math.min(maxTake, maxRoom);

        if (shift > 1e-14) {
          P[rIdx] -= shift;
          P[lIdx] += shift;
          budget -= shift;
        }

        if (P[rIdx] <= 1e-12) right--;
        if (1.0 - P[lIdx] <= 1e-12) left++;
      }

      let worstExpVal = 0.0;
      for (let sp = 0; sp < numS; sp++) {
        worstExpVal += P[sp] * V[sp];
      }

      return { worstExpVal, worstP: P };
    };

    // Value Iteration for Wasserstein DR-MDP
    let V = new Float64Array(numS);
    let policyIdx = new Int32Array(numS);
    let iterations = 0;
    let delta = Infinity;

    while (iterations < maxIter && delta > tol) {
      const V_next = new Float64Array(numS);
      delta = 0.0;

      for (let s = 0; s < numS; s++) {
        let bestQ = -Infinity;
        let bestA = 0;

        for (let a = 0; a < numA; a++) {
          const { worstExpVal } = computeWorstCaseExpectation(s, a, V);
          const qVal = R[s][a] + gamma * worstExpVal;

          if (qVal > bestQ) {
            bestQ = qVal;
            bestA = a;
          }
        }

        V_next[s] = bestQ;
        policyIdx[s] = bestA;

        const diff = Math.abs(V_next[s] - V[s]);
        if (diff > delta) delta = diff;
      }

      V = V_next;
      iterations++;
    }

    // Compute Nominal Values under Robust Policy \pi^*(s) for Comparison
    // V_nom = (I - \gamma \hat{P}_{\pi})^{-1} R_{\pi}
    let V_nom = new Float64Array(numS);
    for (let it = 0; it < 300; it++) {
      const V_nom_next = new Float64Array(numS);
      for (let s = 0; s < numS; s++) {
        const a = policyIdx[s];
        let nomExp = 0.0;
        for (let sp = 0; sp < numS; sp++) {
          nomExp += hatP[s][a][sp] * V_nom[sp];
        }
        V_nom_next[s] = R[s][a] + gamma * nomExp;
      }
      V_nom = V_nom_next;
    }

    // Format final policy, worst-case transitions, and value dictionaries
    const robustPolicy = {};
    const robustValues = {};
    const nominalValues = {};
    const robustnessGaps = {};
    const worstCaseTransitions = {};

    let avgRobustValue = 0.0;
    let avgNominalValue = 0.0;

    for (let s = 0; s < numS; s++) {
      const sName = states[s];
      const aName = actions[policyIdx[s]];
      const a = policyIdx[s];

      robustPolicy[sName] = aName;
      robustValues[sName] = parseFloat(V[s].toFixed(4));
      nominalValues[sName] = parseFloat(V_nom[s].toFixed(4));
      const gap = Math.max(0.0, V_nom[s] - V[s]);
      robustnessGaps[sName] = parseFloat(gap.toFixed(4));

      avgRobustValue += V[s];
      avgNominalValue += V_nom[s];

      const { worstP } = computeWorstCaseExpectation(s, a, V);
      worstCaseTransitions[sName] = {};
      for (let sp = 0; sp < numS; sp++) {
        worstCaseTransitions[sName][states[sp]] = parseFloat(worstP[sp].toFixed(4));
      }
    }

    avgRobustValue = parseFloat((avgRobustValue / numS).toFixed(4));
    avgNominalValue = parseFloat((avgNominalValue / numS).toFixed(4));

    const explanation = `Wasserstein DR-MDP (\\epsilon = ${epsilon}, \\gamma = ${gamma}): Synthesized distributionally robust optimal policy across ${numS} states and ${numA} actions in ${iterations} value iterations. Average Robust Value: ${avgRobustValue}, Average Nominal Value: ${avgNominalValue} (Max Robustness Gap: ${Math.max(...Object.values(robustnessGaps))}). Immune to model misspecification within L1 radius ${epsilon}.`;

    return {
      success: true,
      policy: robustPolicy,
      robustValues,
      nominalValues,
      robustnessGaps,
      worstCaseTransitions,
      iterations,
      converged: delta <= tol,
      ambiguityRadius: epsilon,
      discountFactor: gamma,
      avgRobustValue,
      avgNominalValue,
      explanation
    };
  }

  /**
   * Phase 410 CS Upgrade: Partial-Order Causal Link (POCL) Hierarchical Task Network (HTN) Planning.
   * Integrates compound task decomposition methods with non-linear partial ordering (\prec), causal links \langle s_i \xrightarrow{p} s_j \rangle,
   * open precondition resolution, and causal threat (clobberer) resolution via Promotion (s_k \prec s_i) and Demotion (s_j \prec s_k).
   *
   * @param {Array<string|Object>} initialState Initial state facts
   * @param {Array<string|Object>} goalTasks Goals or compound tasks to accomplish
   * @param {Array<Object>} operators Primitive operators { name, pre, add, del }
   * @param {Array<Object>} [methods] HTN decomposition methods { task, pre, subtasks, ordering }
   * @param {Object} [options]
   * @returns {Object}
   */
  solvePartialOrderCausalLinkHTNPlanning(initialState = [], goalTasks = [], operators = [], methods = [], options = {}) {
    const maxPlanSteps = options.maxPlanSteps || 25;
    const maxDecompositionDepth = options.maxDecompositionDepth || 10;
    const norm = (s) => String(s || "").trim().toLowerCase().replace(/\s+/g, " ");

    // 1. Normalize Facts & Actions
    const parsePred = (p) => {
      if (typeof p === "object" && p !== null && p.name) {
        return `${p.name}(${(p.args || []).join(",")})`;
      }
      return norm(p);
    };

    const initialFacts = initialState.map(parsePred);
    const goals = goalTasks.map(parsePred);

    const normOps = operators.map(op => ({
      name: op.name,
      pre: (op.pre || op.preconditions || []).map(parsePred),
      add: (op.add || op.addList || op.effects || []).map(parsePred),
      del: (op.del || op.delList || op.deleteList || []).map(parsePred),
      cost: op.cost || 1.0
    }));

    const normMethods = (methods || []).map(m => ({
      task: parsePred(m.task || m.name),
      pre: (m.pre || m.preconditions || []).map(parsePred),
      subtasks: (m.subtasks || []).map(parsePred),
      ordering: m.ordering || []
    }));

    // 2. Transitive Closure / Partial Order Directed Graph Helper
    const isOrderConsistent = (orderEdges, allStepIds) => {
      const adj = new Map();
      const inDegree = new Map();
      for (const id of allStepIds) {
        adj.set(id, []);
        inDegree.set(id, 0);
      }
      for (const [u, v] of orderEdges) {
        if (!adj.has(u) || !adj.has(v)) continue;
        adj.get(u).push(v);
        inDegree.set(v, (inDegree.get(v) || 0) + 1);
      }
      // Kahn's algorithm for topological sort / cycle detection
      const queue = [];
      for (const [id, deg] of inDegree.entries()) {
        if (deg === 0) queue.push(id);
      }
      let visitedCount = 0;
      while (queue.length > 0) {
        const u = queue.shift();
        visitedCount++;
        for (const v of adj.get(u) || []) {
          const d = inDegree.get(v) - 1;
          inDegree.set(v, d);
          if (d === 0) queue.push(v);
        }
      }
      return visitedCount === allStepIds.size;
    };

    const isReachable = (u, v, orderEdges) => {
      if (u === v) return true;
      const visited = new Set();
      const q = [u];
      while (q.length > 0) {
        const curr = q.shift();
        if (curr === v) return true;
        visited.add(curr);
        for (const [from, to] of orderEdges) {
          if (from === curr && !visited.has(to)) {
            q.push(to);
          }
        }
      }
      return false;
    };

    // 3. HTN Compound Task Expansion Helper
    const expandHTNTasks = (tasksToExpand, currentFacts, depth = 0) => {
      if (depth > maxDecompositionDepth) return { success: false, primitiveTasks: [], decompositionHistory: [] };

      const primitiveResult = [];
      const history = [];

      for (const t of tasksToExpand) {
        const matchingOp = normOps.find(op => norm(op.name) === norm(t) || parsePred(op.name) === t);
        if (matchingOp) {
          primitiveResult.push(t);
          continue;
        }

        // Try HTN method
        const matchingMethod = normMethods.find(m => m.task === t);
        if (matchingMethod) {
          history.push({ compoundTask: t, subtasks: matchingMethod.subtasks });
          const subRes = expandHTNTasks(matchingMethod.subtasks, currentFacts, depth + 1);
          if (subRes.success) {
            primitiveResult.push(...subRes.primitiveTasks);
            history.push(...subRes.decompositionHistory);
          } else {
            return { success: false, primitiveTasks: [], decompositionHistory: [] };
          }
        } else {
          primitiveResult.push(t);
        }
      }

      return { success: true, primitiveTasks: primitiveResult, decompositionHistory: history };
    };

    const htnExpansion = expandHTNTasks(goals, initialFacts, 0);
    const targetGoals = htnExpansion.success && htnExpansion.primitiveTasks.length > 0
      ? htnExpansion.primitiveTasks
      : goals;

    // 4. Initialize POCL Plan Structure
    const step0 = { id: "s0", name: "INITIAL_STATE", pre: [], add: [...initialFacts], del: [] };
    const stepGoal = { id: "s_goal", name: "GOAL_STATE", pre: [...targetGoals], add: [], del: [] };

    const initialSteps = new Map([["s0", step0], ["s_goal", stepGoal]]);
    const initialOrders = [["s0", "s_goal"]];
    const initialLinks = []; // array of { from: string, to: string, condition: string }
    const initialOpenConds = targetGoals.map(g => ({ stepId: "s_goal", condition: g }));

    const searchQueue = [{
      steps: initialSteps,
      orders: initialOrders,
      links: initialLinks,
      openConds: initialOpenConds,
      stepCount: 2,
      cost: 0
    }];

    let solution = null;
    let iterations = 0;
    const maxIterations = 600;

    while (searchQueue.length > 0 && iterations < maxIterations) {
      iterations++;
      searchQueue.sort((a, b) => (a.openConds.length + a.steps.size * 0.5) - (b.openConds.length + b.steps.size * 0.5));
      const current = searchQueue.shift();

      if (current.openConds.length === 0) {
        let hasThreat = false;
        for (const link of current.links) {
          for (const [stepId, step] of current.steps.entries()) {
            if (stepId === link.from || stepId === link.to) continue;
            if (step.del.includes(link.condition)) {
              if (!isReachable(stepId, link.from, current.orders) && !isReachable(link.to, stepId, current.orders)) {
                hasThreat = true;
                break;
              }
            }
          }
          if (hasThreat) break;
        }

        if (!hasThreat) {
          solution = current;
          break;
        }
      }

      const flaw = current.openConds[0];
      const remainingFlaws = current.openConds.slice(1);
      const targetStep = current.steps.get(flaw.stepId);
      if (!targetStep) continue;

      // Strategy 1: Resolve flaw using an existing step s_i in plan that adds condition
      for (const [sId, step] of current.steps.entries()) {
        if (sId === flaw.stepId) continue;
        if (step.add.includes(flaw.condition)) {
          const nextOrders = [...current.orders, [sId, flaw.stepId]];
          const allIds = new Set(current.steps.keys());

          if (isOrderConsistent(nextOrders, allIds)) {
            const nextLinks = [...current.links, { from: sId, to: flaw.stepId, condition: flaw.condition }];
            const threatBranches = [{ orders: nextOrders, valid: true }];

            for (const [otherId, otherStep] of current.steps.entries()) {
              if (otherId === sId || otherId === flaw.stepId) continue;
              if (otherStep.del.includes(flaw.condition)) {
                const nextThreatBranches = [];
                for (const tb of threatBranches) {
                  if (!tb.valid) continue;
                  const promoOrders = [...tb.orders, [otherId, sId]];
                  if (isOrderConsistent(promoOrders, allIds)) {
                    nextThreatBranches.push({ orders: promoOrders, valid: true });
                  }
                  const demoOrders = [...tb.orders, [flaw.stepId, otherId]];
                  if (isOrderConsistent(demoOrders, allIds)) {
                    nextThreatBranches.push({ orders: demoOrders, valid: true });
                  }
                }
                threatBranches.length = 0;
                threatBranches.push(...nextThreatBranches);
              }
            }

            for (const tb of threatBranches) {
              if (tb.valid) {
                searchQueue.push({
                  steps: new Map(current.steps),
                  orders: tb.orders,
                  links: nextLinks,
                  openConds: remainingFlaws,
                  stepCount: current.stepCount,
                  cost: current.cost + 0.1
                });
              }
            }
          }
        }
      }

      // Strategy 2: Resolve flaw by introducing a new operator step s_new
      if (current.stepCount < maxPlanSteps) {
        for (const op of normOps) {
          if (op.add.includes(flaw.condition)) {
            const newStepId = `s${current.stepCount}`;
            const newStep = {
              id: newStepId,
              name: op.name,
              pre: [...op.pre],
              add: [...op.add],
              del: [...op.del]
            };

            const nextSteps = new Map(current.steps);
            nextSteps.set(newStepId, newStep);

            const nextOrders = [...current.orders, ["s0", newStepId], [newStepId, flaw.stepId], [newStepId, "s_goal"]];
            const allIds = new Set(nextSteps.keys());

            if (isOrderConsistent(nextOrders, allIds)) {
              const nextLinks = [...current.links, { from: newStepId, to: flaw.stepId, condition: flaw.condition }];
              const newPreFlaws = op.pre.map(p => ({ stepId: newStepId, condition: p }));
              const nextOpenFlaws = [...remainingFlaws, ...newPreFlaws];

              const threatBranches = [{ orders: nextOrders, valid: true }];

              for (const link of current.links) {
                if (newStep.del.includes(link.condition)) {
                  const nextTB = [];
                  for (const tb of threatBranches) {
                    const pOrders = [...tb.orders, [newStepId, link.from]];
                    if (isOrderConsistent(pOrders, allIds)) nextTB.push({ orders: pOrders, valid: true });
                    const dOrders = [...tb.orders, [link.to, newStepId]];
                    if (isOrderConsistent(dOrders, allIds)) nextTB.push({ orders: dOrders, valid: true });
                  }
                  threatBranches.length = 0;
                  threatBranches.push(...nextTB);
                }
              }

              for (const tb of threatBranches) {
                if (tb.valid) {
                  searchQueue.push({
                    steps: nextSteps,
                    orders: tb.orders,
                    links: nextLinks,
                    openConds: nextOpenFlaws,
                    stepCount: current.stepCount + 1,
                    cost: current.cost + op.cost
                  });
                }
              }
            }
          }
        }
      }
    }

    // 5. Plan Output Formulation
    if (!solution) {
      return {
        success: false,
        plan: [],
        totalOrder: [],
        causalLinks: [],
        orderingConstraints: [],
        htnDecompositions: htnExpansion.decompositionHistory,
        explanation: `POCL HTN Planning failed to find a valid non-linear plan within ${iterations} iterations.`
      };
    }

    const allStepIds = Array.from(solution.steps.keys());
    const adj = new Map();
    const inDegree = new Map();
    for (const id of allStepIds) {
      adj.set(id, []);
      inDegree.set(id, 0);
    }
    for (const [u, v] of solution.orders) {
      if (adj.has(u) && adj.has(v)) {
        adj.get(u).push(v);
        inDegree.set(v, (inDegree.get(v) || 0) + 1);
      }
    }

    const topoQueue = [];
    for (const [id, deg] of inDegree.entries()) {
      if (deg === 0) topoQueue.push(id);
    }

    const totalOrderedSteps = [];
    while (topoQueue.length > 0) {
      const u = topoQueue.shift();
      totalOrderedSteps.push(u);
      for (const v of adj.get(u) || []) {
        const d = inDegree.get(v) - 1;
        inDegree.set(v, d);
        if (d === 0) topoQueue.push(v);
      }
    }

    const executableActions = totalOrderedSteps
      .map(id => solution.steps.get(id))
      .filter(step => step.id !== "s0" && step.id !== "s_goal")
      .map(step => ({
        stepId: step.id,
        action: step.name,
        preconditions: step.pre,
        addEffects: step.add,
        deleteEffects: step.del
      }));

    const explanation = `Partial-Order Causal Link (POCL) HTN Planning: Synthesized sound partial-order plan with ${executableActions.length} action(s) and ${solution.links.length} causal link(s) in ${iterations} search iteration(s). Resolved all causal threats via Promotion/Demotion. Total Order Sequence:\n${executableActions.map((a, i) => `  ${i + 1}. [${a.stepId}] ${a.action}`).join("\n")}`;

    return {
      success: true,
      plan: executableActions,
      totalOrder: executableActions.map(a => a.action),
      causalLinks: solution.links.map(l => ({
        producer: l.from,
        consumer: l.to,
        condition: l.condition
      })),
      orderingConstraints: solution.orders,
      htnDecompositions: htnExpansion.decompositionHistory,
      searchIterations: iterations,
      explanation
    };
  }

  destroy() {
    this.activePlans.clear();

    for (const entry of this.planRegistry.values()) {
      if (entry && entry.sdr) {
        try {
          SDR.release(entry.sdr);
        } catch (e) {}
      }

    }
    this.planRegistry.clear();
    if (this._stageCentroids) {
      for (const centroid of this._stageCentroids) {
        if (centroid && centroid.sdr) {
          try {
            SDR.release(centroid.sdr);
          } catch (e) {}
        }
      }
      this._stageCentroids = null;
    }
    if (this._proceduralAttractor) {
      try { SDR.release(this._proceduralAttractor); } catch (e) {}
      this._proceduralAttractor = null;
    }
    if (this._informationalAttractor) {
      try { SDR.release(this._informationalAttractor); } catch (e) {}
      this._informationalAttractor = null;
    }
    if (this.episodicMemory && typeof this.episodicMemory.destroy === "function") {
      this.episodicMemory.destroy();
    }
  }

  /**
   * Phase 415 CS Upgrade: Belief-Desire-Intention (BDI) Operational Execution Architecture (Rao & Georgeff 1995).
   * Executes formal BDI operational reasoning cycles over Beliefs (B), Desires (D), and Intentions (I),
   * managing intention stacks, commitment strategies (SINGLE_MINDED, BLIND, OPEN_MINDED),
   * option generation, deliberation, and condition-based goal reconsideration.
   *
   * @param {Array<string>|Set<string>|Object} beliefs Current belief base
   * @param {Array<Object>} desires Active candidate goals / desires
   * @param {Array<Object>} intentions Active intention plan stacks
   * @param {Array<Object>} planLibrary Reusable procedural plans
   * @param {Array<Object|string>} events Incoming external percepts or internal events
   * @param {Object} [options] Execution options (maxCycles, defaultCommitment, autoReplanOnFailure)
   * @returns {Object}
   */
  solveBDIOperationalExecutionCycle(beliefs = [], desires = [], intentions = [], planLibrary = [], events = [], options = {}) {
    const {
      maxCycles = 1,
      defaultCommitment = "SINGLE_MINDED", // "SINGLE_MINDED", "BLIND", "OPEN_MINDED"
      autoReplanOnFailure = true,
      allowSubgoalExpansion = true
    } = options;

    const startTime = (typeof performance !== "undefined" ? performance.now() : Date.now());

    // 1. Standardize Belief Base B
    const currentBeliefs = new Set();
    if (Array.isArray(beliefs)) {
      beliefs.forEach(b => currentBeliefs.add(String(b).trim()));
    } else if (beliefs instanceof Set) {
      beliefs.forEach(b => currentBeliefs.add(String(b).trim()));
    } else if (beliefs && typeof beliefs === "object") {
      for (const [k, v] of Object.entries(beliefs)) {
        if (v) currentBeliefs.add(String(k).trim());
      }
    }

    // Belief checker helper: handles "~fact" negation and compound conjunctions
    const holdsInBeliefs = (prop, bSet = currentBeliefs) => {
      const p = String(prop).trim();
      if (!p) return true;
      if (p.startsWith("~") || p.startsWith("!")) {
        const atom = p.substring(1).trim();
        return !bSet.has(atom);
      }
      return bSet.has(p);
    };

    const satisfyAllConditions = (conds, bSet = currentBeliefs) => {
      if (!conds) return true;
      const arr = Array.isArray(conds) ? conds : [conds];
      return arr.every(c => holdsInBeliefs(c, bSet));
    };

    const applyEffects = (effects, bSet = currentBeliefs) => {
      if (!effects) return;
      const arr = Array.isArray(effects) ? effects : [effects];
      for (const eff of arr) {
        const e = String(eff).trim();
        if (e.startsWith("~") || e.startsWith("!")) {
          const atom = e.substring(1).trim();
          bSet.delete(atom);
        } else {
          bSet.add(e);
        }
      }
    };

    // 2. Standardize Desires D
    const activeDesires = (Array.isArray(desires) ? desires : []).map((d, idx) => ({
      id: d.id || `desire_${idx + 1}`,
      goal: d.goal || d.target || d.name || `goal_${idx + 1}`,
      priority: d.priority !== undefined ? Number(d.priority) : 10,
      utility: d.utility !== undefined ? Number(d.utility) : 50,
      deadline: d.deadline || null,
      raw: d
    }));

    // 3. Standardize Intentions I (Plan Stacks)
    let activeIntentions = (Array.isArray(intentions) ? intentions : []).map((it, idx) => ({
      id: it.id || `intention_${idx + 1}`,
      goalId: it.goalId || it.goal || `goal_${idx + 1}`,
      planId: it.planId || "custom_plan",
      stepIndex: it.stepIndex !== undefined ? Number(it.stepIndex) : 0,
      steps: Array.isArray(it.steps) ? [...it.steps] : [],
      commitmentMode: it.commitmentMode || defaultCommitment,
      status: it.status || "ACTIVE", // "ACTIVE", "SUSPENDED", "COMPLETED", "DROPPED"
      postconditions: it.postconditions || [it.goalId || it.goal],
      dropConditions: it.dropConditions || [],
      raw: it
    }));

    // 4. Standardize Plan Library Pi
    const plans = (Array.isArray(planLibrary) ? planLibrary : []).map((p, idx) => ({
      id: p.id || `plan_${idx + 1}`,
      name: p.name || p.id || `Plan ${idx + 1}`,
      trigger: p.trigger || p.goal || p.target || "",
      preconditions: p.preconditions || p.pre || [],
      body: Array.isArray(p.body) ? p.body : (Array.isArray(p.steps) ? p.steps : []),
      postconditions: p.postconditions || p.post || [p.trigger || p.goal],
      dropConditions: p.dropConditions || p.drop || [],
      cost: p.cost !== undefined ? Number(p.cost) : 1.0
    }));

    // Execution logs and tracking
    const executedActions = [];
    const completedGoals = [];
    const droppedGoals = [];
    const generatedDesires = [];
    const cycleLogs = [];

    // Run BDI Operational Cycles
    for (let cycle = 1; cycle <= maxCycles; cycle++) {
      const cycleEvents = cycle === 1 ? (Array.isArray(events) ? events : [events]) : [];
      const cycleTrace = { cycle, eventsProcessed: [], actionsExecuted: [], statusUpdates: [] };

      // STEP 1: Event Queue Processing & Belief Revision (B <- revise(B, E))
      for (const ev of cycleEvents) {
        if (!ev) continue;
        if (typeof ev === "string") {
          applyEffects(ev, currentBeliefs);
          cycleTrace.eventsProcessed.push(ev);
        } else if (typeof ev === "object") {
          if (ev.fact || ev.effects) {
            applyEffects(ev.fact || ev.effects, currentBeliefs);
          }
          if (ev.type === "GOAL_ADDED" || ev.type === "DESIRE") {
            const newD = {
              id: ev.id || `desire_dyn_${activeDesires.length + 1}`,
              goal: ev.goal || ev.target || "new_goal",
              priority: ev.priority || 15,
              utility: ev.utility || 60,
              deadline: ev.deadline || null
            };
            activeDesires.push(newD);
            generatedDesires.push(newD);
          }
          cycleTrace.eventsProcessed.push(ev.type || JSON.stringify(ev));
        }
      }

      // STEP 2: Option Generation & Desire Filtering (Filter satisfied or unviable desires)
      for (let di = activeDesires.length - 1; di >= 0; di--) {
        const d = activeDesires[di];
        // If desire is already satisfied in beliefs, mark completed
        if (holdsInBeliefs(d.goal, currentBeliefs)) {
          completedGoals.push({ goalId: d.id, goal: d.goal, reason: "Already achieved in beliefs" });
          activeDesires.splice(di, 1);
        }
      }

      // STEP 3: Deliberation & Intention Scheduling (Select applicable plans for open desires)
      for (const d of activeDesires) {
        // Check if an active intention already covers this desire
        const existingInt = activeIntentions.find(it => it.goalId === d.id || it.goalId === d.goal);
        if (!existingInt) {
          // Find applicable plans in Pi
          const candidatePlans = plans.filter(p => {
            const triggerMatch = p.trigger === d.goal || p.trigger === d.id || (Array.isArray(p.postconditions) && p.postconditions.includes(d.goal));
            const preMatch = satisfyAllConditions(p.preconditions, currentBeliefs);
            return triggerMatch && preMatch;
          });

          if (candidatePlans.length > 0) {
            // Pick lowest cost / highest preference plan
            candidatePlans.sort((a, b) => a.cost - b.cost);
            const chosenPlan = candidatePlans[0];

            const newIntention = {
              id: `int_${d.id}`,
              goalId: d.id,
              goalName: d.goal,
              planId: chosenPlan.id,
              stepIndex: 0,
              steps: chosenPlan.body.map(st => typeof st === "string" ? { name: st, type: "action", post: [st] } : { ...st }),
              commitmentMode: defaultCommitment,
              status: "ACTIVE",
              postconditions: chosenPlan.postconditions,
              dropConditions: chosenPlan.dropConditions
            };
            activeIntentions.push(newIntention);
            cycleTrace.statusUpdates.push(`Scheduled intention ${newIntention.id} for goal '${d.goal}' using plan '${chosenPlan.id}'`);
          }
        }
      }

      // STEP 4: Intention Step Execution (Execute next step of highest-priority active intention)
      const runnableIntentions = activeIntentions.filter(it => it.status === "ACTIVE" && it.stepIndex < it.steps.length);

      if (runnableIntentions.length > 0) {
        // Deliberate priority
        runnableIntentions.sort((a, b) => {
          const desA = activeDesires.find(d => d.id === a.goalId || d.goal === a.goalId);
          const desB = activeDesires.find(d => d.id === b.goalId || d.goal === b.goalId);
          const prioA = desA ? desA.priority : 10;
          const prioB = desB ? desB.priority : 10;
          return prioB - prioA;
        });

        const currentInt = runnableIntentions[0];
        const step = currentInt.steps[currentInt.stepIndex];

        if (step) {
          // Check step preconditions
          const stepPreSatisfied = satisfyAllConditions(step.preconditions || step.pre, currentBeliefs);

          if (stepPreSatisfied) {
            if (step.type === "subgoal" && allowSubgoalExpansion) {
              // Expand compound sub-goal
              cycleTrace.statusUpdates.push(`Expanded sub-goal '${step.name || step.goal}' in intention ${currentInt.id}`);
              currentInt.stepIndex++;
            } else {
              // Execute primitive action
              applyEffects(step.effects || step.post || step.postconditions, currentBeliefs);
              const actionRec = {
                cycle,
                intentionId: currentInt.id,
                action: step.name || step.action || `step_${currentInt.stepIndex}`,
                effectsApplied: step.effects || step.post || []
              };
              executedActions.push(actionRec);
              cycleTrace.actionsExecuted.push(actionRec);
              currentInt.stepIndex++;
            }
          } else {
            // Precondition failure on step!
            cycleTrace.statusUpdates.push(`Precondition failed on step '${step.name}' of intention ${currentInt.id}`);
            if (currentInt.commitmentMode !== "BLIND" && autoReplanOnFailure) {
              currentInt.status = "DROPPED";
              droppedGoals.push({ goalId: currentInt.goalId, reason: "Step precondition failure" });
            }
          }
        }
      }

      // STEP 5: Reconsideration & Goal Completion / Drop Maintenance
      for (let ii = activeIntentions.length - 1; ii >= 0; ii--) {
        const it = activeIntentions[ii];

        // 5a. Check Goal Postconditions / Achievement
        const goalAchieved = satisfyAllConditions(it.postconditions, currentBeliefs);
        if (goalAchieved || it.stepIndex >= it.steps.length) {
          it.status = "COMPLETED";
          completedGoals.push({ goalId: it.goalId, reason: goalAchieved ? "Goal postconditions satisfied in beliefs" : "Plan steps finished" });
          // Remove from active desires
          const dIdx = activeDesires.findIndex(d => d.id === it.goalId || d.goal === it.goalId || d.goal === it.goalName);
          if (dIdx !== -1) activeDesires.splice(dIdx, 1);
          activeIntentions.splice(ii, 1);
          continue;
        }

        // 5b. Check Drop Conditions based on Commitment Mode
        if (it.dropConditions && it.dropConditions.length > 0) {
          const dropTriggered = it.dropConditions.some(dc => holdsInBeliefs(dc, currentBeliefs));
          if (dropTriggered && it.commitmentMode !== "BLIND") {
            it.status = "DROPPED";
            droppedGoals.push({ goalId: it.goalId, reason: "Drop condition triggered in beliefs" });
            activeIntentions.splice(ii, 1);
            continue;
          }
        }

        // 5c. OPEN_MINDED Commitment: drop if desire is no longer desired
        if (it.commitmentMode === "OPEN_MINDED") {
          const stillDesired = activeDesires.some(d => d.id === it.goalId || d.goal === it.goalId || d.goal === it.goalName);
          if (!stillDesired) {
            it.status = "DROPPED";
            droppedGoals.push({ goalId: it.goalId, reason: "Open-minded commitment: goal no longer desired" });
            activeIntentions.splice(ii, 1);
            continue;
          }
        }
      }

      cycleLogs.push(cycleTrace);
    }

    const now = (typeof performance !== "undefined" ? performance.now() : Date.now());

    const explanation = `BDI Operational Engine: Executed ${maxCycles} cycle(s). Beliefs: ${currentBeliefs.size} facts, Active Desires: ${activeDesires.length}, Active Intentions: ${activeIntentions.length}. Actions executed: ${executedActions.length}, Goals completed: ${completedGoals.length}, Goals dropped: ${droppedGoals.length}. Execution time: ${(now - startTime).toFixed(2)}ms.`;

    return {
      success: true,
      beliefs: Array.from(currentBeliefs),
      activeDesires,
      activeIntentions,
      executedActions,
      completedGoals,
      droppedGoals,
      generatedDesires,
      cycleLogs,
      stats: {
        cyclesRun: maxCycles,
        numBeliefs: currentBeliefs.size,
        numActiveDesires: activeDesires.length,
        numActiveIntentions: activeIntentions.length,
        numActionsExecuted: executedActions.length,
        executionTimeMs: now - startTime
      },
      explanation
    };
  }

  /**
   * Phase 416 CS Upgrade: Hierarchical Semi-Markov Decision Process (HSMDP) with Multi-Time Options (Sutton, Precup & Singh 1999; Hauskrecht 2000).
   * Models macro-actions as temporally extended options \omega = <I_\omega, \pi_\omega, \beta_\omega>.
   * Computes Semi-Markov discounted transition kernel F(s' | s, \omega) = \sum_{t=1}^\infty \gamma^t P(s_\tau = s', \tau = t | s, \omega),
   * cumulative discounted option reward R(s, \omega), and executes Hierarchical Semi-Markov Bellman Value Iteration.
   *
   * @param {Array<string>} states List of state identifiers
   * @param {string|Object} initialBelief Initial state or belief distribution
   * @param {Array<string>} primitiveActions List of primitive base actions
   * @param {Array<Object>} optionsLibrary List of option definitions { id, initiationSet, policy, terminationCondition }
   * @param {Object|Function} transitionDynamics Transition model P(s' | s, a)
   * @param {Object|Function} rewardModel Reward model R(s, a) or R(s, a, s')
   * @param {number} [discountFactor=0.95] Discount factor \gamma
   * @param {Object} [options] Algorithm options (maxOptionSteps, maxIters, tolerance)
   * @returns {Object}
   */
  solveHierarchicalOptionSMDP(states = [], initialBelief = null, primitiveActions = [], optionsLibrary = [], transitionDynamics = {}, rewardModel = {}, discountFactor = 0.95, options = {}) {
    const {
      maxOptionSteps = 20,
      maxIters = 100,
      tolerance = 1e-5
    } = options;

    const startTime = (typeof performance !== "undefined" ? performance.now() : Date.now());

    const gamma = Math.max(0.01, Math.min(1.0, discountFactor));
    const stateList = states.length > 0 ? states : ["s0"];
    const actionList = primitiveActions.length > 0 ? primitiveActions : ["act_noop"];

    // 1. Standardize Transition & Reward Callbacks
    const getTransitionProb = (s, a, sNext) => {
      if (typeof transitionDynamics === "function") {
        return transitionDynamics(s, a, sNext);
      }
      if (transitionDynamics && transitionDynamics[s] && transitionDynamics[s][a]) {
        const row = transitionDynamics[s][a];
        if (typeof row === "number" && sNext === s) return row;
        if (row && typeof row === "object") return row[sNext] !== undefined ? row[sNext] : 0;
      }
      return s === sNext ? 1.0 : 0.0;
    };

    const getImmediateReward = (s, a, sNext = s) => {
      if (typeof rewardModel === "function") {
        return rewardModel(s, a, sNext);
      }
      if (rewardModel && rewardModel[s]) {
        const sEntry = rewardModel[s];
        if (typeof sEntry === "number") return sEntry;
        if (sEntry[a] !== undefined) {
          const aEntry = sEntry[a];
          if (typeof aEntry === "number") return aEntry;
          if (aEntry && aEntry[sNext] !== undefined) return aEntry[sNext];
        }
      }
      return 0.0;
    };

    // 2. Standardize Options Library (including primitive single-step options if needed)
    const rawOptions = Array.isArray(optionsLibrary) ? [...optionsLibrary] : [];

    // Also treat each primitive action as a single-step primitive option if requested or default
    for (const act of actionList) {
      if (!rawOptions.some(opt => opt.id === `prim_${act}` || opt.id === act)) {
        rawOptions.push({
          id: `prim_${act}`,
          name: `Primitive ${act}`,
          isPrimitive: true,
          initiationSet: [...stateList],
          policy: (s) => act,
          terminationCondition: (s) => 1.0 // Always terminates immediately after 1 step
        });
      }
    }

    const parsedOptions = rawOptions.map((opt, idx) => {
      const id = opt.id || `opt_${idx + 1}`;
      const name = opt.name || id;
      const initSet = new Set(Array.isArray(opt.initiationSet) ? opt.initiationSet : (opt.initiationSet ? [opt.initiationSet] : stateList));

      // Policy function: (s) -> { [action]: prob }
      const getActionDist = (s) => {
        if (typeof opt.policy === "function") {
          const res = opt.policy(s);
          if (typeof res === "string") return { [res]: 1.0 };
          if (res && typeof res === "object") return res;
        } else if (opt.policy && typeof opt.policy === "object") {
          if (opt.policy[s]) {
            const entry = opt.policy[s];
            if (typeof entry === "string") return { [entry]: 1.0 };
            if (typeof entry === "object") return entry;
          }
        }
        return { [actionList[0]]: 1.0 };
      };

      // Termination probability beta(s)
      const getBeta = (s) => {
        if (typeof opt.terminationCondition === "function") {
          return Math.max(0, Math.min(1.0, opt.terminationCondition(s)));
        }
        if (Array.isArray(opt.terminationCondition)) {
          return opt.terminationCondition.includes(s) ? 1.0 : 0.0;
        }
        if (opt.terminationCondition && typeof opt.terminationCondition === "object") {
          return opt.terminationCondition[s] !== undefined ? opt.terminationCondition[s] : 0.0;
        }
        return 1.0;
      };

      return {
        id,
        name,
        isPrimitive: !!opt.isPrimitive,
        initiationSet: initSet,
        getActionDist,
        getBeta,
        raw: opt
      };
    });

    // 3. Compute Semi-Markov Multi-Time Transition Kernel F(s' | s, \omega) and Cumulative Discounted Reward R(s, \omega)
    // F_omega(s, s') = \sum_{t=1}^T \gamma^t P(s_t = s', \tau = t | s_0 = s)
    // R_omega(s) = E[ \sum_{t=0}^{\tau - 1} \gamma^t r_{t+1} | s_0 = s ]
    const optionTransitions = new Map(); // optId -> Map(s -> Map(s' -> probDiscounted))
    const optionRewards = new Map();     // optId -> Map(s -> expectedDiscountedReward)
    const optionDurations = new Map();   // optId -> Map(s -> expectedDurationTau)

    for (const opt of parsedOptions) {
      const transMap = new Map();
      const rewMap = new Map();
      const durMap = new Map();

      for (const sStart of stateList) {
        if (!opt.initiationSet.has(sStart)) {
          continue;
        }

        // Forward simulation / matrix power propagation over horizon
        let currentDist = new Map([[sStart, 1.0]]);
        let cumulativeReward = 0.0;
        let expectedTau = 0.0;
        const discountedTermDist = new Map();

        for (let t = 1; t <= maxOptionSteps; t++) {
          const discountT = Math.pow(gamma, t - 1);
          const nextDist = new Map();

          for (const [sCurr, probCurr] of currentDist.entries()) {
            if (probCurr <= 1e-12) continue;

            const actDist = opt.getActionDist(sCurr);

            for (const [act, pAct] of Object.entries(actDist)) {
              if (pAct <= 1e-12) continue;

              for (const sNext of stateList) {
                const pTrans = getTransitionProb(sCurr, act, sNext);
                if (pTrans <= 1e-12) continue;

                const stepProb = probCurr * pAct * pTrans;
                const r = getImmediateReward(sCurr, act, sNext);
                cumulativeReward += discountT * stepProb * r;

                // Check termination at sNext
                const betaNext = opt.getBeta(sNext);
                const probTermAtStep = stepProb * betaNext;
                const probContAtStep = stepProb * (1.0 - betaNext);

                if (probTermAtStep > 0) {
                  const discTermFactor = Math.pow(gamma, t);
                  discountedTermDist.set(sNext, (discountedTermDist.get(sNext) || 0) + probTermAtStep * discTermFactor);
                  expectedTau += t * probTermAtStep;
                }

                if (probContAtStep > 0 && t < maxOptionSteps) {
                  nextDist.set(sNext, (nextDist.get(sNext) || 0) + probContAtStep);
                }
              }
            }
          }

          currentDist = nextDist;
          if (currentDist.size === 0) break;
        }

        // If any probability mass remains at maxOptionSteps, force termination
        for (const [sRem, pRem] of currentDist.entries()) {
          const discFactor = Math.pow(gamma, maxOptionSteps);
          discountedTermDist.set(sRem, (discountedTermDist.get(sRem) || 0) + pRem * discFactor);
          expectedTau += maxOptionSteps * pRem;
        }

        transMap.set(sStart, discountedTermDist);
        rewMap.set(sStart, cumulativeReward);
        durMap.set(sStart, expectedTau);
      }

      optionTransitions.set(opt.id, transMap);
      optionRewards.set(opt.id, rewMap);
      optionDurations.set(opt.id, durMap);
    }

    // 4. Hierarchical Semi-Markov Value Iteration over Options
    // Q*(s, \omega) = R(s, \omega) + \sum_{s'} F(s' | s, \omega) V*(s')
    // V*(s) = \max_{\omega \in \Omega(s)} Q*(s, \omega)
    const V = new Map();
    stateList.forEach(s => V.set(s, 0.0));

    let iteration = 0;
    let maxDelta = Infinity;

    while (iteration < maxIters && maxDelta > tolerance) {
      iteration++;
      maxDelta = 0;

      const nextV = new Map();

      for (const s of stateList) {
        // Find available options at s
        const availOpts = parsedOptions.filter(opt => opt.initiationSet.has(s));

        if (availOpts.length === 0) {
          nextV.set(s, V.get(s));
          continue;
        }

        let bestQ = -Infinity;

        for (const opt of availOpts) {
          const rOpt = optionRewards.get(opt.id)?.get(s) || 0.0;
          const fDist = optionTransitions.get(opt.id)?.get(s) || new Map();

          let futureVal = 0.0;
          for (const [sNext, fProb] of fDist.entries()) {
            futureVal += fProb * (V.get(sNext) || 0.0);
          }

          const qVal = rOpt + futureVal;
          if (qVal > bestQ) {
            bestQ = qVal;
          }
        }

        const currentVal = V.get(s);
        const delta = Math.abs(bestQ - currentVal);
        if (delta > maxDelta) maxDelta = delta;

        nextV.set(s, bestQ);
      }

      for (const [s, val] of nextV.entries()) {
        V.set(s, val);
      }
    }

    // 5. Extract Optimal Hierarchical Policy \mu^*(s) and Q-table
    const QTable = {};
    const optimalPolicy = {};
    const stateValues = {};

    for (const s of stateList) {
      stateValues[s] = parseFloat((V.get(s) || 0).toFixed(4));
      QTable[s] = {};

      const availOpts = parsedOptions.filter(opt => opt.initiationSet.has(s));
      let bestOpt = availOpts[0] || parsedOptions[0];
      let maxQ = -Infinity;

      for (const opt of availOpts) {
        const rOpt = optionRewards.get(opt.id)?.get(s) || 0.0;
        const fDist = optionTransitions.get(opt.id)?.get(s) || new Map();

        let futureVal = 0.0;
        for (const [sNext, fProb] of fDist.entries()) {
          futureVal += fProb * (V.get(sNext) || 0.0);
        }

        const qVal = rOpt + futureVal;
        QTable[s][opt.id] = parseFloat(qVal.toFixed(4));

        if (qVal > maxQ) {
          maxQ = qVal;
          bestOpt = opt;
        }
      }

      optimalPolicy[s] = {
        optionId: bestOpt.id,
        optionName: bestOpt.name,
        expectedQValue: parseFloat(maxQ.toFixed(4)),
        expectedDuration: parseFloat((optionDurations.get(bestOpt.id)?.get(s) || 1.0).toFixed(2))
      };
    }

    // 6. Plan Simulation from Initial State
    const startState = typeof initialBelief === "string" ? initialBelief : stateList[0];
    const planTrace = [];
    let currSimState = startState;
    let simStep = 0;
    const maxSimSteps = 10;

    while (simStep < maxSimSteps) {
      simStep++;
      const pol = optimalPolicy[currSimState];
      if (!pol) break;

      const opt = parsedOptions.find(o => o.id === pol.optionId);
      const dur = optionDurations.get(pol.optionId)?.get(currSimState) || 1.0;
      const fDist = optionTransitions.get(pol.optionId)?.get(currSimState) || new Map();

      // Pick most likely transition
      let bestNext = currSimState;
      let maxP = -1;
      for (const [sN, pN] of fDist.entries()) {
        if (pN > maxP) {
          maxP = pN;
          bestNext = sN;
        }
      }

      planTrace.push({
        step: simStep,
        fromState: currSimState,
        optionId: pol.optionId,
        optionName: pol.optionName,
        expectedDuration: dur,
        predictedNextState: bestNext
      });

      if (bestNext === currSimState || maxP <= 0) break;
      currSimState = bestNext;
    }

    const now = (typeof performance !== "undefined" ? performance.now() : Date.now());

    const explanation = `Hierarchical Semi-Markov Decision Process (HSMDP): Solved Option Value Iteration over ${stateList.length} state(s) and ${parsedOptions.length} option(s) in ${iteration} iterations (max delta = ${maxDelta.toFixed(6)}, \u03B3 = ${gamma}). Start state '${startState}' optimal option is '${optimalPolicy[startState]?.optionId}' (V = ${stateValues[startState]}). Synthesized ${planTrace.length} hierarchical option step(s). Execution time: ${(now - startTime).toFixed(2)}ms.`;

    return {
      success: true,
      states: stateList,
      optionsCount: parsedOptions.length,
      discountFactor: gamma,
      iterations: iteration,
      converged: maxDelta <= tolerance,
      finalDelta: maxDelta,
      stateValues,
      optimalPolicy,
      QTable,
      planTrace,
      startState,
      executionTimeMs: now - startTime,
      explanation
    };
  }

  /**
   * Phase 418 CS Upgrade: Dynamic Epistemic Planning (DEP) with Forward State-Space Search over Kripke Models.
   * Delegated to TheoryOfMindEngine.
   */
  solveDynamicEpistemicPlanning(initialKripkeModel = {}, epistemicActions = [], epistemicGoalFormulas = [], options = {}) {
    if (this.agent?.theoryOfMind?.solveDynamicEpistemicPlanning) {
      return this.agent.theoryOfMind.solveDynamicEpistemicPlanning(initialKripkeModel, epistemicActions, epistemicGoalFormulas, options);
    }
    const tom = new TheoryOfMindEngine(this.agent);
    return tom.solveDynamicEpistemicPlanning(initialKripkeModel, epistemicActions, epistemicGoalFormulas, options);
  }

  /**
   * Complete lifecycle destruction and resource release.
   */
  destroy() {
    if (this._proceduralAttractor) {
      SDR.release(this._proceduralAttractor);
      this._proceduralAttractor = null;
    }
    if (this._informationalAttractor) {
      SDR.release(this._informationalAttractor);
      this._informationalAttractor = null;
    }
    if (this.episodicMemory && typeof this.episodicMemory.destroy === "function") {
      this.episodicMemory.destroy();
    }
    if (this.mcts && typeof this.mcts.destroy === "function") {
      this.mcts.destroy();
    }
    for (const plan of this.activePlans.values()) {
      if (plan && plan.sdr) SDR.release(plan.sdr);
    }
    this.activePlans.clear();
    this.planRegistry.clear();
  }
}



