import { COGNITIVE_THRESHOLDS } from "../constants.js";
import { RNG, Sys, RingQueue, Profiler, Bitwise } from "../utils.js";
import { ErrorHandler } from "../utils/ErrorHandler.js";
import { BitIntel } from "../BitIntel.js";
import { ToolForge } from "../ToolForge.js";
import { bus } from "../bus.js";
import { GoalManager } from "./GoalManager.js";
import { MemoryCondenser } from "./MemoryCondenser.js";
import { EnvironmentMapper } from "./EnvironmentMapper.js";
import { MetaLearner } from "./MetaLearner.js";
import { KnowledgeSynthesizer } from "./KnowledgeSynthesizer.js";
import { Autobiographer } from "./Autobiographer.js";
import { NaturalLanguageSynthesizer } from "./NaturalLanguageSynthesizer.js";
import { ThoughtLogger } from "./ThoughtLogger.js";
import { VM } from "../VM.js";
import { SDR } from "../core/structs.js";
import { processManager } from "../core/ProcessManager.js";

export class MetaprocessController {
  constructor(agent) {
    this.agent = agent;
    this.metrics = {
      entropy: 0,
      density: 0,
      novelty: 0,
      coherence: 0,
      load: 0,
      resonance: 0,
      efficiency: 1.0,
    };
    this.lastNodeCount = 0;
    this.goalManager = new GoalManager(agent);

    // Step 116: Loop Detection & Inhibition
    this.actionHistory = new RingQueue(32); // (ContextHash, Action, Args)
    this.actionHistoryMax = 16;
    this.inhibitedActions = new Map(); // hash -> timestamp

    // Step 45: Cognitive Load Balancing
    this.cognitiveBudget = 100; // Max operations per cycle
    this.currentLoad = 0;
    this.loadThreshold = 0.8;
    this.environmentMapper = new EnvironmentMapper(agent);
    this.metaLearner = MetaLearner;
    this.metaLearner.init(agent);
    this.knowledgeSynthesizer = KnowledgeSynthesizer;
    this.knowledgeSynthesizer.init(agent);
    this.autobiographer = agent?.autobiographer || Autobiographer.init(agent);
    this.currentState = "IDLE";
    this.cognitiveMomentum = 0.5; // Step 94: Dynamic Flywheel Momentum
    this.stateHistory = new RingQueue(16); // State history ring buffer
    this.workingMemoryBuffer = new RingQueue(512); // Step 16: Cohesive Working Memory
    this.workingMemoryBufferMax = 500;
    this.maxStateHistory = 8;
    this._isExecuting = false;

    // Step 137: Efficiency Tracking
    this._lastCycleTime = Date.now();
    this._lastProgress = 0;
    this._lastCoherence = 0;
    this.metrics.bottleneck = "none";
    this._deltaBuf = new Uint32Array(COGNITIVE_THRESHOLDS.SDR_ARRAY_LENGTH);

    // Adaptive REFLECT weights (10-weight bandit)
    this.reflectWeights = [1.0, 1.0, 1.0, 1.0, 1.0, 1.0, 1.0, 1.0, 1.0, 1.0]; // Added index 9 for hypothesis
    this._reflectWeightSum = this.reflectWeights.reduce((a, b) => a + b, 0);
    this._preReflectEntropy = 0;
    this._lastReflectIdx = -1;
    this._prevEntropy = 0;

    // Dynamic State Transition Thresholds
    this.thresholds = {
      entropyHigh: COGNITIVE_THRESHOLDS.HIGH_ENTROPY,
      entropyLow: COGNITIVE_THRESHOLDS.LOW_ENTROPY,
      densityHigh: 0.08,
      densityLow: 0.02,
      noveltyHigh: 0.25,
      noveltyLow: 0.08,
      coherenceHigh: 0.7,
      coherenceLow: 0.35,
    };

    this.stateRewards = {
      EXPLORE: { avg: 0.1 },
      EXPLOIT: { avg: 0.1 },
      REFLECT: { avg: 0.1 },
      PLAN: { avg: 0.1 },
    };

    // Step 142: ROI-Driven Cognitive Resource Management
    // ROI = (Result Quality) / (Time + Computational Effort)
    this.roiMetrics = {
      EXPLORE: { avg: 1.0, count: 0 },
      EXPLOIT: { avg: 1.0, count: 0 },
      REFLECT: { avg: 1.0, count: 0 },
      PLAN: { avg: 1.0, count: 0 },
    };
    this._stateStartTime = 0;
    this._stateStartStats = {};

    // State Visit Counts for Decaying Recency Penalty
    this.stateVisits = {
      EXPLORE: 0,
      EXPLOIT: 0,
      REFLECT: 0,
      PLAN: 0,
      SLEEP: 0,
    };

    // Bitwise State Definitions
    this.STATE_MASKS = {
      EXPLORE: (1 << 4) | (1 << 3) | (1 << 14), // Novelty High | Density Low | Curiosity High
      EXPLOIT: (1 << 6) | (1 << 8) | (1 << 10), // Coherence High | Goal Active | Momentum High
      REFLECT: (1 << 0) | (1 << 7) | (1 << 11) | (1 << 13), // Entropy High | Coherence Low | Momentum Low | Surprise High
      PLAN: (1 << 8) | (1 << 9) | (1 << 11), // Goal Active | Goal Stalled | Momentum Low
      SLEEP: (1 << 12) | (1 << 0), // Low Energy | High Entropy
    };
  }

  addToWorkingMemory(entry) {
    this.workingMemoryBuffer.push({ timestamp: Date.now(), entry });
    if (this.workingMemoryBuffer.length > this.workingMemoryBufferMax) {
      this.workingMemoryBuffer.shift();
    }
  }

  _shouldRetryExploitTask(task) {
    // The origin owns retry policy for delegated work. Retrying it here would
    // duplicate execution under this peer's unrelated active goal.
    return Boolean(
      task &&
      task.retryCount < 2 &&
      !(task.delegatorId && task.reqId)
    );
  }

  async init() {
    try {
      await this.goalManager.init();
      if (!this.autobiographer && this.agent) {
        this.autobiographer = this.agent.autobiographer || Autobiographer.init(this.agent);
      }
      if (typeof Profiler !== "undefined" && typeof Profiler.registerEscapeHandler === "function") {
        Profiler.registerEscapeHandler((reason) => this.escapeStall(reason));
      }
    } catch (error) {
      ErrorHandler.handleError("MetaprocessController.init", error, {
        agent: this.agent.id,
      });
    }
  }

  escapeStall(reason = "UNKNOWN") {
    this._isExecuting = false;
    this.currentState = "REFLECT";
    this.cognitiveMomentum = 0.1;
    let clearedTasks = 0;
    if (this.goalManager && Array.isArray(this.goalManager.taskQueue)) {
      clearedTasks = this.goalManager.taskQueue.length;
      this.goalManager.taskQueue = [];
    }
    bus.emit("SYS_LOG", {
      type: "META",
      msg: `[META ESCAPE] Circuit breaker tripped state to REFLECT, cleared ${clearedTasks} pending task(s), and reset momentum (${reason}).`,
    });
  }

  evaluateMetrics() {
    try {
      this._metricTick = (this._metricTick || 0) + 1;
      const tick = this._metricTick % 4;

      const currentStateSDR = this.agent.ctxSDR;
      const nodeCount = this.agent.graph.nodes.size;

      // --- PHASE 0: Essential Metrics (Every cycle) ---
      if (tick === 0) {
        // Step 153: Load Evaluation with CPU and Memory Pressure
        const taskCount = this.goalManager.taskQueue
          ? this.goalManager.taskQueue.length
          : 0;
        const stress = VM.stress || 0;

        // Synergistic Intelligence Application: Bitwise Temporal Difference
        // Computes O(1) Cognitive Delta (pure novelty from structural shifts).
        if (this._prevCtxSDR && currentStateSDR && Bitwise) {
            const deltaBuf = this._deltaBuf;
            const deltaBits = Bitwise.bitwiseTemporalDifference(this._prevCtxSDR.b, currentStateSDR.b, deltaBuf);
            const newNovelty = deltaBits / 256.0; // Normalized novelty
            this.metrics.novelty = (this.metrics.novelty * 0.7) + (newNovelty * 0.3);
            if (newNovelty > 0.3) {
                 bus.emit("SYS_LOG", {
                    type: "META",
                    msg: `Bitwise Cognitive Delta detected significant structural shift (Novelty: ${newNovelty.toFixed(2)})`,
                 });
            }
        }
        
        if (currentStateSDR) {
            if (!this._prevCtxSDR) this._prevCtxSDR = SDR.acquire();
            this._prevCtxSDR.b.set(currentStateSDR.b);
        }


        const profilerReport = Profiler.getReport();
        const totalTime = profilerReport.reduce((a, b) => a + b.totalTime, 0);
        const cpuPressure = Math.min(1, totalTime / 1500); // 1.5s of work is high load

        const memoryPressure = Math.min(
          1,
          nodeCount / (this.agent.memoryLimit || 25000),
        );

        // Normalized load (0-1)
        this.metrics.load =
          (Math.min(10, taskCount) / 10) * 0.25 +
          memoryPressure * 0.25 +
          (this.metrics.entropy || 0) * 0.15 +
          stress * 0.1 +
          cpuPressure * 0.25;

        if (this.metrics.load > this.loadThreshold) {
          this._balanceLoad();
        }

        // Cognitive Efficiency Tracker
        const progress = this.goalManager.evaluateProgress(currentStateSDR);
        const deltaProgress = progress - (this._lastProgress || 0);
        this._lastProgress = progress;

        // Quality = Progress + (Novelty * 0.1) + (CoherenceDelta * 0.2)
        const coherenceDelta =
          (this.metrics.coherence || 0) - (this._lastCoherence || 0);
        this._lastCoherence = this.metrics.coherence;
        let quality =
          Math.max(0, deltaProgress) +
          (this.metrics.novelty || 0) * 0.1 +
          Math.max(0, coherenceDelta) * 0.2;

        // Synergistic Intelligence Application: Bitwise Metacognitive Resonance
        // Calculate abstract cognitive alignment with current goal.
        let resonance = 0;
        const currentGoal = this.goalManager.getCurrentGoal();
        if (currentGoal && this.agent.ctxSDR && BitIntel) {
           let goalSDR = currentGoal.sdr;
           let dynGoal = false;
           if (!goalSDR) {
             const goalText = currentGoal.desc || currentGoal.text || "";
             if (goalText) {
               goalSDR = BitIntel.encode(goalText);
               dynGoal = true;
             }
           }
           if (goalSDR) {
             resonance = Bitwise.bitwiseMetacognitiveResonance(this.agent.ctxSDR.b, goalSDR.b);
             if (dynGoal) {
               SDR.release(goalSDR);
             }
           }
           
           // Boost quality if highly resonant ("in the zone")
           if (resonance > 0.8) {
              quality *= 1.2;
           } else if (resonance < 0.2) {
              // High distraction/drift
              this.metrics.entropy = Math.min(1.0, (this.metrics.entropy || 0) + 0.05);
           }
        }
        this.metrics.resonance = resonance;

        
        // Synergistic Intelligence Application: Bitwise Entropy for Meta-Cognitive State
        // Adjusts the entropy tracking natively based on Shannon entropy of the global context.
        if (this.agent.ctxSDR && Bitwise) {
           const shannonEntropy = Bitwise.bitwiseEntropy(this.agent.ctxSDR.b);
           this.metrics.entropy = (this.metrics.entropy * 0.8) + (shannonEntropy * 0.2);
           
           if (shannonEntropy > 0.8) {
               bus.emit("SYS_LOG", {
                  type: "WARN",
                  msg: `Bitwise Metaprocess: Information Chaos Detected (Shannon Entropy: ${shannonEntropy.toFixed(2)}). Agent is overwhelmed or losing focus.`,
               });
               // Synergistic Intelligence Application: Bitwise Information Bottleneck Compression
               const ib = this.agent.memoryOrchestrator?.informationBottleneck || BitIntel?.informationBottleneck;
               if (ib && currentGoal) {
                  let goalSDR = currentGoal.sdr;
                  let dynGoal = false;
                  if (!goalSDR) {
                     const goalText = currentGoal.desc || currentGoal.text || "";
                     if (goalText) {
                        goalSDR = BitIntel ? BitIntel.encode(goalText) : SDR.simHash(goalText);
                        dynGoal = true;
                     }
                  }
                  if (goalSDR) {
                     const { latentZ } = ib.compressToBottleneck(
                        this.agent.ctxSDR,
                        goalSDR,
                        32
                     );
                     this.agent.ctxSDR.copyFrom(latentZ);
                     SDR.release(latentZ);
                     if (dynGoal) {
                        SDR.release(goalSDR);
                     }
                  }
               }
           } else if (shannonEntropy < 0.1 && this.agent.ctxSDR.popcount() > 0) {
               bus.emit("SYS_LOG", {
                  type: "WARN",
                  msg: `Bitwise Metaprocess: Information Collapse Detected. Thoughts are excessively rigid or looped.`,
               });
           }
        }

        const now = Date.now();
        const cycleDuration = now - (this._lastCycleTime || now);
        this._lastCycleTime = now;
        const durationSec = Math.max(0.01, cycleDuration / 1000);
        const qualityEfficiency = quality / durationSec;

        this.metrics.efficiency =
          (this.metrics.efficiency || 1.0) * 0.8 + qualityEfficiency * 0.2;

        // Dynamically adjust cognitive budget based on efficiency
        if (this.metrics.efficiency < 0.1 && this.metrics.load > 0.5) {
          this.cognitiveBudget = Math.max(50, this.cognitiveBudget - 5);
        } else if (this.metrics.efficiency > 0.5) {
          this.cognitiveBudget = Math.min(200, this.cognitiveBudget + 2);
        }

        this._analyzeBottlenecks();

        // Step 148: Dynamic Pruning Feedback
        if (this.agent.logicEngine) {
          // Base pruning is 0.1. Under high load (1.0), it goes up to 0.4.
          const targetPruning = 0.1 + this.metrics.load * 0.3;
          this.agent.logicEngine.pruningThreshold =
            (this.agent.logicEngine.pruningThreshold || 0.1) * 0.9 +
            targetPruning * 0.1;
        }

        if (this._lastPredictedSDR) {
          const sim = this._lastPredictedSDR.hybridSimilarity(currentStateSDR);
          const surprise = 1 - sim;
          this.metrics.surprise =
            (this.metrics.surprise || 0) * 0.7 + surprise * 0.3;
          if (this.metrics.surprise > 0.6) {
            this.cognitiveMomentum *= 0.8;
          }
        }
      }

      // --- PHASE 2: Density, Novelty, Coherence ---
      if (tick === 2) {
        // Incremental Metric Evaluation
        // Skip redundant metric evaluation if graph hasn't changed
        if (this.agent.graph.version !== this._lastGraphVersion) {
          this._lastGraphVersion = this.agent.graph.version;

          // Incremental Density
          this.metrics.density =
            nodeCount > 0
              ? BitIntel.adjMatrix.edgeCount / (nodeCount * nodeCount)
              : 0;

          // Incremental Novelty
          const newNodeCount = nodeCount - this.lastNodeCount;
          if (newNodeCount > 0) {
            this.metrics.novelty =
              this.metrics.novelty * 0.5 +
              (newNodeCount / Math.max(1, nodeCount)) * 0.5;
          } else {
            this.metrics.novelty *= 0.8;
          }
          this.lastNodeCount = nodeCount;
        }

        this.metrics.coherence =
          (1 - (this.metrics.entropy || 0)) * 0.5 +
          Math.min(1, (this.metrics.density || 0) * 100) * 0.5;
        this.metrics.curiosity =
          (this.metrics.entropy || 0) * 0.4 + (this.metrics.novelty || 0) * 0.6;

        if (this.metrics.curiosity > 0.4) {
          this.evaluateTopologicalCuriosity();
        }
      }

      // --- PHASE 1: Entropy (Deterministic Active Subspace) ---
      if (tick === 1) {
        if (this.agent.graph.version !== this._lastEntropyVersion) {
          this._lastEntropyVersion = this.agent.graph.version;
          let sumAct = 0,
            sumActSq = 0;
          const nodes = this.agent.graph.nodes;
          const activeNodes = this.agent.graph.activeNodeSet;

          // Compute exact variance over the active cognitive subspace, bypassing dead static memory nodes
          if (activeNodes && activeNodes.size > 0) {
            let actualCount = 0;
            for (const id of activeNodes) {
              const n = nodes.get(id);
              if (n) {
                sumAct += n.act;
                sumActSq += n.act * n.act;
                actualCount++;
              }
            }
            if (actualCount > 0) {
              let meanAct = sumAct / actualCount;
              let varAct = sumActSq / actualCount - meanAct * meanAct;
              // Scale up active variance to [0,1] range (max variance of [0,1] bounds is 0.25)
              this.metrics.entropy = Math.min(1, varAct * 4);
            } else {
              this.metrics.entropy = 0;
            }
          } else {
            this.metrics.entropy = 0;
          }
        }
      }

      // (Coherence and Curiosity moved to Phase 2)

      // --- PHASE 3: Attention ---
      if (tick === 3) {
        // Step 130: Dynamic Attention Windowing
        if (BitIntel.attention) {
          const currentGoal = this.goalManager
            ? this.goalManager.getCurrentGoal()
            : null;
          const goalComplexity = currentGoal
            ? currentGoal.subGoals
              ? currentGoal.subGoals.length
              : 0
            : 0;
          BitIntel.attention.adjustWindowSize(
            this.metrics.load,
            goalComplexity,
          );
        }
      }

      // (Quality and Efficiency moved to Phase 0)
      this._analyzeBottlenecks();

      // Dynamically adjust cognitive budget based on efficiency
      if (this.metrics.efficiency < 0.05 && this.metrics.load > 0.5) {
        this.cognitiveBudget = Math.max(30, this.cognitiveBudget - 5);
      } else if (this.metrics.efficiency > 0.5) {
        this.cognitiveBudget = Math.min(250, this.cognitiveBudget + 2);
      }
    } catch (error) {
      ErrorHandler.handleError("MetaprocessController.evaluateMetrics", error);
    }
  }

  _getBitwiseState() {
    let stateVal = 0;
    if (this.metrics.entropy > this.thresholds.entropyHigh) stateVal |= 1 << 0;
    if (this.metrics.entropy < this.thresholds.entropyLow) stateVal |= 1 << 1;
    if (this.metrics.density > this.thresholds.densityHigh) stateVal |= 1 << 2;
    if (this.metrics.density < this.thresholds.densityLow) stateVal |= 1 << 3;
    if (this.metrics.novelty > this.thresholds.noveltyHigh) stateVal |= 1 << 4;
    if (this.metrics.novelty < this.thresholds.noveltyLow) stateVal |= 1 << 5;
    if (this.metrics.coherence > this.thresholds.coherenceHigh)
      stateVal |= 1 << 6;
    if (this.metrics.coherence < this.thresholds.coherenceLow)
      stateVal |= 1 << 7;

    const currentGoal = this.goalManager.getCurrentGoal();
    if (currentGoal) {
      stateVal |= 1 << 8;
      const progress = this.goalManager.evaluateProgress(this.agent.ctxSDR);
      if (progress < 0.2) stateVal |= 1 << 9;
    }

    // Step 94: Apply Momentum to State
    if (this.cognitiveMomentum > 0.7) stateVal |= 1 << 10;
    if (this.cognitiveMomentum < 0.3) stateVal |= 1 << 11;

    // Step 32: Sleep & Consolidation Cycle
    if (this.agent.energy < 0.3 || this.metrics.entropy > 0.8)
      stateVal |= 1 << 12;

    // Surprise detection
    if (this.metrics.surprise > 0.5) stateVal |= 1 << 13;

    // Curiosity Drive
    if (this.metrics.curiosity > 0.6) stateVal |= 1 << 14;

    return stateVal;
  }

  _analyzeBottlenecks() {
    const report = Profiler.getReport();
    if (report.length === 0) return;

    // The report is already sorted by totalTime descending
    const top = report[0];
    if (top.totalTime > 500) {
      // Significant time spent (500ms+)
      this.metrics.bottleneck = top.label;

      // If the bottleneck is a reasoning engine, we might need to prune it
      if (
        top.label.includes("LogicEngine") ||
        top.label.includes("ReasoningEngine")
      ) {
        this.cognitiveBudget = Math.max(30, this.cognitiveBudget - 5);
      }
    } else {
      this.metrics.bottleneck = "none";
    }

    // Periodically clear profiler to keep it fresh
    if (RNG.next() < 0.05) Profiler.clear();
  }

  updateStateReward(state, reward) {
    const sr = this.stateRewards[state];
    const roi = this.roiMetrics[state];
    if (sr && roi) {
      // Step 19: Curiosity Drive (Intrinsic Motivation)
      // Add SDR-based novelty score as a small bonus to reward
      const currentStateSDR = this.agent.getStateSDR();
      const novelty = BitIntel.estimateNovelty
        ? BitIntel.estimateNovelty(currentStateSDR)
        : 0;
      const curiosityBonus = (this.agent.curiosity || 0.5) * novelty * 0.2; // 20% max curiosity weighting

      // Final reward = Environment Reward + Curiosity Bonus
      const finalReward = reward + curiosityBonus;

      // Step 142/203: ROI Calculation (Alpha Upgraded)
      // Reward-per-unit-cost using logarithmic time scaling.
      // This prevents low-ms "easy" tasks from overwhelming higher-value deep thinking.
      const elapsedTime = performance.now() - this._stateStartTime;
      const effort = elapsedTime / 100.0;
      const cost = Math.log10(elapsedTime + 10);
      this._lastEffort = effort;
      const quality = Math.max(0, finalReward);
      const currentRoi = quality / cost;

      // Exponential Weighting Moving Average for both reward and ROI
      const boredomPenalty = (this.agent.boredom || 0) * 0.2;
      const effectiveReward = reward - boredomPenalty;

      sr.avg = sr.avg * 0.85 + effectiveReward * 0.15; // Faster adaptation
      roi.avg = roi.avg * 0.9 + currentRoi * 0.1;
      roi.count++;

      // Step 182: Dynamic Threshold Re-calibration based on ROI performance
      if (currentRoi < 0.2 && roi.count > 10) {
        if (state === "EXPLORE")
          this.thresholds.noveltyHigh = Math.min(
            0.9,
            this.thresholds.noveltyHigh * 1.05,
          );
        if (state === "REFLECT")
          this.thresholds.entropyHigh = Math.min(
            0.9,
            this.thresholds.entropyHigh * 1.05,
          );
        if (state === "PLAN")
          this.thresholds.densityHigh = Math.min(
            0.2,
            this.thresholds.densityHigh * 1.05,
          );
        bus.emit("SYS_LOG", {
          type: "META",
          msg: `Strategic Adjustment: Low ROI in [${state}] (${currentRoi.toFixed(2)}). Tightening entry filters.`,
        });
      } else if (currentRoi > 2.0) {
        if (state === "EXPLORE")
          this.thresholds.noveltyHigh = Math.max(
            0.1,
            this.thresholds.noveltyHigh * 0.98,
          );
        if (state === "REFLECT")
          this.thresholds.entropyHigh = Math.max(
            0.2,
            this.thresholds.entropyHigh * 0.98,
          );
        bus.emit("SYS_LOG", {
          type: "META",
          msg: `Strategic Reinforcement: High ROI in [${state}] (${currentRoi.toFixed(2)}). Lowering barriers.`,
        });
      }

      bus.emit("SYS_LOG", {
        type: "META",
        msg: `ROI Update [${state}]: Qual=${quality.toFixed(3)}, Cost=${cost.toFixed(2)}, ROI=${currentRoi.toFixed(3)} (Avg: ${roi.avg.toFixed(3)})`,
      });

      // Adjust thresholds based on relative rewards and ROI
      if (state === "EXPLOIT") {
        if (roi.avg < 0.2 || sr.avg < 0.02) {
          // Low exploit reward or ROI -> lower explore/reflect thresholds (easier to switch)
          this.thresholds.noveltyHigh = Math.max(
            0.05,
            this.thresholds.noveltyHigh - 0.01,
          );
          this.thresholds.entropyHigh = Math.max(
            0.3,
            this.thresholds.entropyHigh - 0.02,
          );
          this.thresholds.coherenceLow = Math.min(
            0.5,
            this.thresholds.coherenceLow + 0.01,
          );
        } else {
          // High exploit reward and ROI -> raise explore threshold (harder to explore)
          this.thresholds.noveltyHigh = Math.min(
            0.4,
            this.thresholds.noveltyHigh + 0.01,
          );
          this.thresholds.entropyHigh = Math.min(
            0.8,
            this.thresholds.entropyHigh + 0.02,
          );
        }
      } else if (state === "EXPLORE") {
        if (sr.avg > 0.15) {
          // High explore reward -> keep explore threshold low
          this.thresholds.noveltyHigh = Math.max(
            0.05,
            this.thresholds.noveltyHigh - 0.01,
          );
        } else {
          // Low explore reward -> raise explore threshold
          this.thresholds.noveltyHigh = Math.min(
            0.4,
            this.thresholds.noveltyHigh + 0.01,
          );
        }
      } else if (state === "REFLECT") {
        if (sr.avg > 0.05) {
          // Reflection is working -> lower density threshold to allow more reflection
          this.thresholds.densityHigh = Math.max(
            0.02,
            this.thresholds.densityHigh - 0.005,
          );
        } else {
          this.thresholds.densityHigh = Math.min(
            0.15,
            this.thresholds.densityHigh + 0.005,
          );
        }
      }
    }
  }

  _balanceLoad() {
    bus.emit("SYS_LOG", {
      type: "META",
      msg: `Cognitive Load High (${((this.metrics.load || 0) * 100).toFixed(1)}%). Balancing resources...`,
    });

    // 1. Task Shedding: retain only sufficiently high-priority work, but
    // remove complete logical sequences so no later step is stranded.
    if (this.goalManager.taskQueue && this.goalManager.taskQueue.length > 5) {
      const currentGoal = this.goalManager.getCurrentGoal();
      // Goal priorities use a 0.4–0.98 scale; task VoI priorities use
      // a 0.5–3.5 scale. With no selected goal, use the neutral goal floor,
      // not 5 (which would push the task cutoff beyond every valid task score).
      const minPriority = Number.isFinite(currentGoal?.priority) ? currentGoal.priority : 0.5;
      const minimumTaskPriority = minPriority + 2;
      const goalById = new Map(
        (Array.isArray(this.goalManager.goals) ? this.goalManager.goals : [])
          .filter(goal => goal && goal.id)
          .map(goal => [goal.id, goal])
      );
      const activeSequenceId = currentGoal?.sequenceId || currentGoal?.id || null;
      const belongsToCurrentGoal = task => {
        if (!currentGoal?.id) return false;
        // A selected child may own only one step of a parent-owned sequence.
        // Protect every sibling step in that same logical sequence as well.
        if (activeSequenceId && task?.sequenceId === activeSequenceId) return true;
        // Walk both the task owner and declared parent. This protects nested
        // decompositions, not only direct children of the selected goal.
        const pending = [task?.goalId, task?.parentGoalId];
        const seen = new Set();
        while (pending.length > 0) {
          const goalId = pending.pop();
          if (!goalId || seen.has(goalId)) continue;
          if (goalId === currentGoal.id) return true;
          seen.add(goalId);
          const owner = goalById.get(goalId);
          if (owner?.parentId) pending.push(owner.parentId);
        }
        return false;
      };
      const shedCount = typeof this.goalManager.shedTasks === "function"
        ? this.goalManager.shedTasks(task => {
            // Never shed work owned by the active goal or any descendant.
            const priority = Number.isFinite(task?.priority) ? task.priority : 0;
            return belongsToCurrentGoal(task) || priority >= minimumTaskPriority;
          })
        : 0;
      if (shedCount > 0) {
        bus.emit("SYS_LOG", {
          type: "META",
          msg: `Shed ${shedCount} task steps as complete low-priority plans to reduce load.`,
        });
      }
    }

    // 2. MLFQ Scheduler Priority Boost & Re-balancing
    if (this.agent && this.agent.scheduler) {
      const mlfqMetrics = this.agent.scheduler.getMLFQMetrics();
      if (mlfqMetrics && mlfqMetrics.l2Count > (mlfqMetrics.l0Count + mlfqMetrics.l1Count)) {
        this.agent.scheduler.boostAllTasks("HIGH_LOAD_REBALANCE");
        bus.emit("SYS_LOG", {
          type: "META",
          msg: `MLFQ Scheduler Re-balanced: Boosted ${mlfqMetrics.l2Count} demoted background tasks back to top levels.`,
        });
      }
    }

    // 2. State Bias: Force reflection if entropy is the main load driver
    if (this.metrics.entropy > 0.7) {
      this.currentState = "REFLECT";
      this.cognitiveMomentum *= 0.5;
    }

    // 3. Throttle VM if stress is high
    if (VM.stress > 0.8) {
      VM.throttle(200); // Add 200ms delay to scheduled tasks
    }
  }

  async decideNextAction() {
    if (this._isExecuting) {
      const now = Date.now();
      const lockDuration = now - (this._lastExecutionStart || now);
      if (lockDuration > 20000) {
        // 20s watchdog circuit breaker
        bus.emit("SYS_LOG", {
          type: "WARN",
          msg: `[Circuit Breaker] Autonomy loop lock held for too long (${(lockDuration / 1000).toFixed(1)}s). Force-unlocking execution lock.`,
        });

        // Ensure we clear the VM queue to shed blocked background tasks that are keeping the lock held
        VM.q.clear && VM.q.clear();

        this._isExecuting = false;
        // Return to give system a moment to recover.
        // Next autonomic tick will resume nominally since lock is cleared.
        return;
      } else {
        return;
      }
    }
    this._isExecuting = true;
    this._lastExecutionStart = Date.now();

    try {
      // Step 0: Interrupt Controller & Cognitive Governor checks
      if (this.agent?.interruptController) {
        await this.agent.interruptController.checkAndEnforce(this.currentState, this.agent.ctxSDR);
      }
      if (this.agent?.governor) {
        this.agent.governor.recordInference(`Metaprocess:${this.currentState}`);
        await this.agent.governor.checkAndGovern(this.currentState);
      }

      this.evaluateMetrics();

      // Step 13: Skip redundant goal reasoning if goals haven't changed
      if (this.goalManager._goalsDirty) {
        await this.goalManager.pruneStaleGoals();
        await this.goalManager.dynamicROIRebalancing(); // ROI evaluation (Step 142)
        this.goalManager.metaReasonOnGoals();
        this.goalManager._goalsDirty = false;
      }

      // Step 42: Autonomous Environment Mapping
      if (this.environmentMapper) {
        await this.environmentMapper.scanEnvironment();
      }

      // Step 31: Intrinsic Motivation System
      // Occasionally generate a goal to satisfy drives
      if (this.agent.drives) {
        if (RNG.next() < 0.05) {
          const intrinsicGoal = this.agent.drives.generateIntrinsicGoal();
          if (intrinsicGoal) {
            bus.emit("SYS_LOG", {
              type: "META",
              msg: `Intrinsic motivation triggered: ${intrinsicGoal.drive}`,
            });
            await this.goalManager.addGoal(
              intrinsicGoal.desc,
              intrinsicGoal.priority,
              null,
              null,
              null,
              intrinsicGoal.drive,
            );
          }
        }
      }

      // Entropy-gated IDLE mode
      const isQuiet =
        this.metrics.entropy < 0.15 &&
        this.metrics.novelty < 0.05 &&
        !this.goalManager.getCurrentGoal();

      if (isQuiet) {
        if (!this._wasQuiet) {
          bus.emit("SYS_LOG", {
            type: "META",
            msg: "Cognitive idle (Low Entropy/Novelty).",
          });
          this.currentState = "IDLE";
        }

        this._wasQuiet = true;
        this._isExecuting = false;
        return;
      }
      this._wasQuiet = false;

      const stateVal = this._getBitwiseState();

      // Decay state visits for recency penalty
      for (let s in this.stateVisits) {
        this.stateVisits[s] *= 0.75; // Decaying penalty
      }

      // Determine optimal state via UCB1 Action Selection with exponential recency decay
      // Total elapsed steps N (sum of all current decayed state visits plus a baseline to avoid division by zero)
      let totalVisits = 0;
      for (let s in this.stateVisits) {
        totalVisits += this.stateVisits[s];
      }
      const lnN = Math.log(Math.max(1, totalVisits));

      let bestState = "IDLE";
      let maxScore = -Infinity;
      let maxOverlap = 0; // Backward compatible confidence value

      // Step 1: Goal-Oriented Behavior - Prioritize EXPLOIT if tasks are queued and ROI is decent
      if (this.goalManager.hasTasks() && this.roiMetrics.EXPLOIT.avg > 0.05) {
        bestState = "EXPLOIT";
        maxScore = 5;
        maxOverlap = 5; // High confidence
      } else {
        for (const [stateName, mask] of Object.entries(this.STATE_MASKS)) {
          // 1. Exploitation Value: Overlap with active bitwise states & ROI bias
          const overlap = Sys.pc32(stateVal & mask);
          const roiBias = Math.min(2.0, this.roiMetrics[stateName]?.avg || 1.0);
          const exploitation = overlap * roiBias;

          // 2. Exploration Value (UCB1 Bound): c * sqrt(ln(N) / (n_s + epsilon))
          const n_s = this.stateVisits[stateName] || 0;
          const explorationConstant = 2.0 + (this.agent.boredom || 0) * 1.5; // Scale with boredom
          const exploration = explorationConstant * Math.sqrt(lnN / (n_s + 0.01));

          // 3. Cognitive Momentum Bias
          const momentum = (stateName === this.currentState) ? this.cognitiveMomentum * 1.0 : 0.0;

          // Final UCB1 score
          const ucbScore = exploitation + exploration + momentum;

          if (ucbScore > maxScore) {
            maxScore = ucbScore;
            bestState = stateName;
            maxOverlap = exploitation; // Store exploitation value for backward compatibility
          }
        }
      }

      // Record in history and update visits
      this.stateHistory.push(bestState);
      if (this.stateHistory.length > this.maxStateHistory) {
        this.stateHistory.shift();
      }
      this.stateVisits[bestState] += 1.0;

      // Log if UCB strongly preferred exploration due to boredom/stress overriding ROI
      const ucbExplorationDominated = maxOverlap < 1 && maxScore > 2;
      if (ucbExplorationDominated) {
        bus.emit("SYS_LOG", {
          type: "META",
          msg: `UCB1 mathematically overrode low-ROI exploitation due to cognitive drives.`,
        });
      }

      // Cognitive Momentum decay
      this.cognitiveMomentum = Math.max(0.0, this.cognitiveMomentum * 0.98); // Natural decay

      if (this.currentState !== bestState) {
        const oldState = this.currentState;
        bus.emit("SYS_LOG", {
          type: "META",
          msg: `State Transition: ${this.currentState} -> ${bestState} (Bitmask: ${stateVal.toString(2)})`,
        });
        this.currentState = bestState;
        if (this.agent?.interruptController) {
          this.agent.interruptController.notifyStateTransition(oldState, bestState);
        }
        if (this.agent && this.agent.episodicMemory) {
          this.agent.episodicMemory.recordInternalState();
        }
      }

      // Step 109: MCTS-lite Lookahead for high-stakes decisions with a lightweight 300ms timeout circuit breaker
      const availableToolKeys = Array.from(ToolForge.registry.keys());
      if (maxOverlap > 1 && bestState === "EXPLOIT") {
        let lookaheadScore = 0.5; // Default is favorable/neutral if lookahead is skipped
        let lookaheadTimer = null;
        try {
          const timeoutPromise = new Promise((_, reject) => {
            lookaheadTimer = setTimeout(
              () =>
                reject(
                  new Error("Lookahead simulation timed out after 300ms"),
                ),
              300,
            );
          });
          timeoutPromise.catch(() => {}); // Prevent unhandled rejection
          try {
            lookaheadScore = await Promise.race([
              this.lookahead(bestState, availableToolKeys, 2),
              timeoutPromise,
            ]);
          } finally {
            if (lookaheadTimer) clearTimeout(lookaheadTimer);
          }
        } catch (lookaheadErr) {
          bus.emit("SYS_LOG", {
            type: "WARN",
            msg: `Lookahead deferred: ${lookaheadErr.message}`,
          });
          lookaheadScore = 0.35;
        }

        // Active Inference Upgrade: Low lookahead score reflects high epistemic uncertainty,
        // which demands exploratory operational action (epistemic probe) rather than retreat into passive rumination.
        if (lookaheadScore < 0.1) {
          bus.emit("SYS_LOG", {
            type: "META",
            msg: `Lookahead detected high model uncertainty (Score: ${lookaheadScore.toFixed(2)}). Transitioning to Epistemic Probe Action.`,
          });
          if (this.agent?.actionStream && this.goalManager) {
            const probeTask = this.agent.actionStream.proposeNextAction(currentGoal, currentStateSDR);
            if (probeTask && probeTask.tool) {
              const probeMetadata = currentGoal ? {
                goalId: currentGoal.id,
                parentGoalId: currentGoal.parentId || null,
                dependsOn: currentGoal.dependsOn || null,
                sequenceId: currentGoal.sequenceId || currentGoal.id,
                sequenceIndex: Number.isInteger(currentGoal.sequenceIndex) ? currentGoal.sequenceIndex : 0,
                sequencePhase: Number.isFinite(currentGoal.sequencePhase) ? currentGoal.sequencePhase : 0,
              } : {};
              if (typeof this.goalManager.enqueueTaskPriority === "function") {
                this.goalManager.enqueueTaskPriority(
                  `[Epistemic Probe] ${probeTask.desc}`,
                  probeTask.tool,
                  probeTask.args,
                  3.0,
                  probeMetadata
                );
              } else {
                this.goalManager.enqueueTask(
                  `[Epistemic Probe] ${probeTask.desc}`,
                  probeTask.tool,
                  probeTask.args,
                  1.0,
                  probeMetadata
                );
              }
            }
          }
          bestState = "EXPLOIT"; // Retain EXPLOIT so the probe executes!
          this.currentState = bestState;
        }
      }

      // Schedule execution through ProcessManager with full PCB, cooperative yielding and stall watchdog
      await processManager.spawn(
        `Metaprocess:${bestState}`,
        async (pcb, yieldCheck) => {
          const snapshotBefore = this.agent?.stateVerifier ? this.agent.stateVerifier.captureSnapshot(this.agent) : null;
          try {
            await this._executeState(bestState, availableToolKeys, yieldCheck);
          } finally {
            if (this.agent?.stateVerifier && snapshotBefore) {
              this.agent.stateVerifier.verifyInferenceStep(snapshotBefore, `Metaprocess:${bestState}`);
            }
            this._isExecuting = false;
          }
        },
        { subsystem: "AUTONOMY", nice: 0, maxBudgetMs: 60000 }
      ).catch((err) => {
        this._isExecuting = false;
        console.warn(`[MetaprocessManager] Metaprocess:${bestState} concluded with notice:`, err?.message || err);
      });
    } catch (e) {
      this._isExecuting = false;
      console.error("Metaprocess error:", e);
    }
  }

  async lookahead(state, availableToolKeys, depth = 2) {
    const currentGoal = this.goalManager.getCurrentGoal();
    if (!currentGoal) return 0;

    const currentStateSDR =
      this.agent.ctxSDR ||
      (this.agent.workingMemory && this.agent.workingMemory.contextSDR);
    if (!currentStateSDR) return 0;

    if (state === "EXPLOIT") {
      let task =
        this.goalManager.taskQueue && this.goalManager.taskQueue.length > 0
          ? this.goalManager.taskQueue[0]
          : null;
      if (!task && this.agent?.actionStream) {
        task = this.agent.actionStream.proposeNextAction(currentGoal, currentStateSDR);
      }
      if (task) {
        const actionHash = Sys.hash(task.tool);
        const lookaheadScore = await this._simulatePath(
          currentStateSDR,
          actionHash,
          currentGoal,
          Math.min(depth, 2),
          availableToolKeys,
        );

        // Linguistic Science: Construction Grammar Frame Realization
        let trajectoryDescription = `Lookahead EXPLOIT action [${task.tool}] targeting goal [${currentGoal.desc}]`;
        if (
          BitIntel.grammar &&
          typeof BitIntel.grammar.extractConstructionFrame === "function"
        ) {
          try {
            const frame = BitIntel.grammar.extractConstructionFrame(
              trajectoryDescription,
            );
            if (frame && frame.roles) {
              const realized =
                NaturalLanguageSynthesizer.realizeSemanticFrame(frame);
              if (realized && realized.length > 5) {
                trajectoryDescription = realized;
              }
            }
          } catch (e) {}
        }

        // Compounding Flywheel Effect on verified EXPLOIT trajectory
        if (lookaheadScore >= 0.15) {
          if (
            this.agent &&
            this.agent.workingMemory &&
            this.agent.workingMemory.contextSDR
          ) {
            SDR.withTemp((tempSDR) => {
              Bitwise.bitwiseContextShift(
                this.agent.workingMemory.contextSDR.b,
                currentStateSDR.b,
                tempSDR.b,
              );
              this.agent.workingMemory.contextSDR.b.set(tempSDR.b);
            });
          }

          if (BitIntel.dmn && BitIntel.sdm) {
            BitIntel.dmn.seed(currentStateSDR);
            BitIntel.sdm.write(currentStateSDR, currentStateSDR);
          }

          bus.emit("SYS_LOG", {
            type: "META",
            msg: `Lookahead Verified EXPLOIT Path (Score: ${lookaheadScore.toFixed(2)}): ${trajectoryDescription}`,
          });
        }

        return lookaheadScore;
      }
    }
    return 0;
  }

  async _simulatePath(sdr, actionHash, goal, depth, availableToolKeys) {
    if (depth === 0) return this.goalManager.evaluateProgress(sdr);

    const prediction = BitIntel.inference.predict(actionHash, sdr);
    if (!prediction || !prediction.delta) return 0;
    const predictedDelta = prediction.delta;

    let nextSDR = null;
    try {
      // 1. Contextual Truth Validation: Suppress false connections or illogical steps
      if (BitIntel.truthValidator) {
        try {
          const neighborNodes = BitIntel.findNeighbors(
            predictedDelta,
            this.agent?.graph?.nodes,
            1,
          );
          if (neighborNodes && neighborNodes.length > 0) {
            const report = BitIntel.truthValidator.validateTruthAndContext(
              neighborNodes[0],
            );
            if (
              report &&
              report.epistemicStatus === "ILLOGICAL_FALSE_ASSUMPTION"
            ) {
              bus.emit("SYS_LOG", {
                type: "META",
                msg: `Lookahead pruned illogical semantic connection to [${neighborNodes[0].lbl}].`,
              });
              return 0;
            }
          }
        } catch (e) {}
      }

      // 2. Goal-Gated Causal Pruning
      if (goal && goal.sdr) {
        const overlap = predictedDelta.hybridSimilarity(goal.sdr);
        const causalImplication = predictedDelta.implication(goal.sdr);
        if (overlap < 0.05 && causalImplication < 0.05 && depth > 1) {
          return 0;
        }
      }

      nextSDR = SDR.acquire();
      nextSDR.b.set(sdr.b);
      nextSDR.bindMut(predictedDelta);
      nextSDR.sparsify();

      // 3. Autonomous progress evaluation using goal progress and Active Inference Expected Free Energy
      let progress = this.goalManager.evaluateProgress(nextSDR);

      if (this.agent?.predictiveCoding && goal?.sdr) {
        const efe = this.agent.predictiveCoding.evaluateExpectedFreeEnergy(nextSDR, goal.sdr, 0.4);
        progress = Math.max(progress, efe.score * 0.9);
      }

      if (progress > 0.8) {
        return progress; // Found winning path
      }

      let nextTool = null;
      if (this.agent?.activeInference && this.agent?.environmentMapper?.affordanceRegistry) {
        const candidateOps = Array.from(this.agent.environmentMapper.affordanceRegistry.values()).slice(0, 6);
        if (candidateOps.length > 0) {
          const trajectories = this.agent.activeInference.evaluateDeepPolicies(
            nextSDR,
            candidateOps,
            1,
            goal?.sdr || null
          );
          if (trajectories.length > 0 && trajectories[0].trajectoryNames?.length > 0) {
            nextTool = trajectories[0].trajectoryNames[0];
          }
          for (const t of trajectories) {
            if (t && t.finalStateSDR) SDR.release(t.finalStateSDR);
          }
        }
      }

      if (!nextTool) {
        const recommendation = BitIntel.rl.recommendAction(
          nextSDR,
          availableToolKeys,
          this.agent,
        );
        nextTool = recommendation?.tool || null;
      }

      let result = progress;
      if (nextTool) {
        const nextActionHash = Sys.hash(nextTool);
        result = await this._simulatePath(
          nextSDR,
          nextActionHash,
          goal,
          depth - 1,
          availableToolKeys,
        );
      }

      return result;
    } finally {
      if (predictedDelta) SDR.release(predictedDelta);
      if (nextSDR) SDR.release(nextSDR);
    }
  }

  /**
   * Step 116: Loop Detection
   * Checks if the current action has been repeated recently with no progress or if context has stalled.
   */
  _checkLoop(actionHash) {
    const history = this.actionHistory.toArray();
    const count = history.filter((h) => h === actionHash).length;

    // 1. Action frequency loop check
    if (count >= 3) {
      if ((this.metrics.efficiency || 0) < 0.1) {
        return true;
      }
    }

    // 2. Semantic context stagnation check
    if (this._lastCoherenceHistory && this._lastCoherenceHistory.length >= 5) {
      const recent = this._lastCoherenceHistory.slice(-5);
      const isStagnant = recent.every((val) => Math.abs(val - recent[0]) < 0.001);
      if (isStagnant && (this.metrics.entropy || 0) < 0.1) {
        return true;
      }
    }
    return false;
  }

  async _executeState(state, availableToolKeys, yieldCheck = null) {
    const safeYield = async (detail = null) => {
      if (typeof yieldCheck === "function") {
        await yieldCheck(detail);
      } else {
        await Sys.yield();
      }
    };
    const r = RNG.next();
    const currentGoal = this.goalManager.getCurrentGoal();
    const currentStateSDR = this.agent.ctxSDR;

    // Start ROI Tracking for this state
    this._stateStartTime = performance.now();

    // Step 121: Curiosity-Driven Foraging
    if (
      this.agent.emotions &&
      this.agent.emotions.curiosity > 0.8 &&
      this.agent.emotions.coherence < 0.4
    ) {
      const topConcept =
        this.agent.ctxWindow.length > 0
          ? this.agent.ctxWindow[this.agent.ctxWindow.length - 1].lbl
          : null;
      if (topConcept) {
        VM.schedule(async () => {
          bus.emit("SYS_LOG", {
            type: "META",
            msg: `Curiosity-Driven Foraging: High curiosity and low coherence. Foraging for [${topConcept}]...`,
          });
          await this.agent.knowledge.autonomousWebForage(topConcept);
        }, "Foraging");
      }
    }

    // Reset adaptive reflection state if we switched context
    if (state !== "REFLECT") {
      this._lastReflectIdx = -1;
      this._consecutiveReflectCount = 0;
    }

    // Step 93: Update global ContextMask synchronously before acting/thinking
    BitIntel.adjMatrix.updateContextMask(
      currentGoal?.sdr,
      currentStateSDR,
      this.agent.graph.nodes,
      BitIntel.lsh,
    );

    switch (state) {
      case "PLAN":
        this.cognitiveMomentum = Math.max(0.0, this.cognitiveMomentum - 0.05); // Planning slows momentum
        this.updateStateReward(
          "PLAN",
          currentGoal ? this.goalManager.evaluateProgress(currentStateSDR) : 0,
        );
        if (currentGoal) {
          bus.emit("SYS_LOG", {
            type: "META",
            msg: `Goal Focus: "${currentGoal.desc}". Initiating execution planning.`,
          });

          // Step 11: Hierarchical Goal Decomposition
          // If the goal is complex and has not yet been decomposed, decompose it
          if (
            this.agent.reasoning &&
            this.agent.reasoning.htnEngine &&
            this.agent.reasoning.htnEngine.isComplexGoal(currentGoal.desc) &&
            !currentGoal._decompositionAttempted &&
            (!currentGoal.subGoals || currentGoal.subGoals.length === 0)
          ) {
            VM.schedule(async () => {
              await this.goalManager.decompose(currentGoal.id);
            }, "Goal Decomposition");
          } else {
            // Action Stream BDI Grounding: Convert intention directly to actionable execution
            VM.schedule(async () => {
              const bdi = this.goalManager.evaluateBDIIntentions();
              const committedGoal = bdi?.committedGoal || currentGoal;
              if (this.agent?.actionStream && !this.goalManager.hasTasks()) {
                const actionProposal = this.agent.actionStream.groundGoalToAction(committedGoal.desc, committedGoal.sdr);
                if (actionProposal && actionProposal.tool) {
                  this.goalManager.enqueueTask(committedGoal.desc, actionProposal.tool, actionProposal.args, committedGoal.priority, {
                    goalId: committedGoal.id,
                    parentGoalId: committedGoal.parentId || null,
                    dependsOn: committedGoal.dependsOn || null,
                    sequenceId: committedGoal.sequenceId || committedGoal.id,
                    sequenceIndex: Number.isInteger(committedGoal.sequenceIndex) ? committedGoal.sequenceIndex : 0,
                    sequencePhase: Number.isFinite(committedGoal.sequencePhase) ? committedGoal.sequencePhase : 0,
                  });
                }
              }
              const thought = `Action Plan formulated for goal "${committedGoal.desc}" (Priority: ${(committedGoal.priority || 0.5).toFixed(2)})`;
              bus.emit("SYS_LOG", { type: "THK", msg: thought });
              this.addToWorkingMemory(thought);
              this.currentState = "EXPLOIT"; // Direct stream pipeline: Plan -> Action
            }, "Action Plan Grounding");
          }
        } else {
          // Fallback if no goal: Formulate immediate operational goal and ground it
          VM.schedule(async () => {
            const success = await this.goalManager.selectGoalBitwise();
            if (!success) {
              if (this.agent?.actionStream) {
                const proactive = this.agent.actionStream.proposeNextAction(null, currentStateSDR);
                if (proactive && proactive.tool) {
                  const newGId = await this.goalManager.addGoal(proactive.desc, 0.75, null, null, null, "proactive_action");
                  this.goalManager.enqueueTask(proactive.desc, proactive.tool, proactive.args, 0.75, {
                    goalId: newGId,
                    sequenceId: newGId,
                    sequenceIndex: 0,
                    sequencePhase: 0,
                  });
                  this.currentState = "EXPLOIT";
                }
              }
            }
          }, "Proactive Goal Grounding");
        }
        break;

      case "EXPLOIT":
        if (currentGoal) {
          // The action stream is shared by the independent scheduler and this
          // metaprocess consumer. Never dequeue while another consumer owns it.
          if (this.agent?.actionStream?._isExecutingStream) return;
          let lastTaskGoal = this.lastExploitTask?.goalId
            ? this.goalManager.goals.find(goal => goal.id === this.lastExploitTask.goalId) || null
            : null;
          if (this.lastExploitTask?.goalId && !lastTaskGoal) {
            // The previous task's goal completed or was removed; do not score
            // that action against whichever unrelated goal is now current.
            this.lastExploitTask = null;
            this.lastExploitAction = null;
            this.lastExploitState = null;
          }
          const progressGoal = lastTaskGoal || currentGoal;
          const progress = this.goalManager.evaluateProgress(currentStateSDR, progressGoal);

          // RL Update from previous action if we were exploiting
          if (this.lastExploitAction) {
            const reward = progress - this.lastExploitProgress; // Delta progress
            const surprise = this.metrics.surprise || 0;

            if (this.agent.episodicMemory) {
              const actionSDR = this.agent.reasoning.forwardModel.encodeAction(
                this.lastExploitAction + " " + (this.lastExploitArgs || ""),
              );
              SDR.withTemp((rewardSDR) => {
                if (reward > 0) rewardSDR.b[0] = 1;
                else if (reward < 0) rewardSDR.b[1] = 1;
                this.agent.episodicMemory.recordEpisode(
                  this.lastExploitState,
                  actionSDR,
                  rewardSDR,
                );
              });
              SDR.release(actionSDR);
            }

            this.updateStateReward("EXPLOIT", reward);

            // Pass ROI/Effort to RL (Centralized update)
            BitIntel.rl.update(
              this.lastExploitState,
              this.lastExploitAction,
              reward,
              currentStateSDR,
              this.lastExploitArgs || "",
              surprise,
              this._lastEffort || 1.0,
            );

            // Step 94: Update Momentum based on reward
            if (reward > 0.05) {
              this.cognitiveMomentum = Math.min(
                1.0,
                this.cognitiveMomentum + 0.1,
              );
            } else if (reward < -0.01) {
              this.cognitiveMomentum = Math.max(
                0.0,
                this.cognitiveMomentum - 0.1,
              );

              // Bitwise Deductive Failure Compensation (BDFC)
              try {
                if (this.agent.reasoning && this.agent.reasoning.logicEngine) {
                  const diagnosis =
                    this.agent.reasoning.logicEngine.diagnoseFailure(
                      this.lastExploitAction,
                      ToolForge.errorHistory,
                      ToolForge.successHistory,
                    );
                  if (diagnosis) {
                    bus.emit("SYS_LOG", {
                      type: "META",
                      msg: `[BDFC] Bitwise Failure Diagnosis: Cohesiveness: ${diagnosis.failureCohesiveness}`,
                    });

                    // 1. Suppress Spurious Factors
                    if (
                      diagnosis.spuriousFactors &&
                      diagnosis.spuriousFactors.length > 0
                    ) {
                      for (const factorName of diagnosis.spuriousFactors) {
                        const factorId = Sys.hash(factorName.toLowerCase());
                        const node = this.agent.graph.nodes.get(factorId);
                        if (node && node.act > 0.1) {
                          bus.emit("SYS_LOG", {
                            type: "META",
                            msg: `[BDFC] Suppressing active spurious factor: "${factorName}"`,
                          });
                          node.act = 0; // Systemic inhibition of unhealthy noise context
                        }
                      }
                    }

                    // 2. Compensate Missing Factors (Prerequisites)
                    if (
                      diagnosis.missingFactors &&
                      diagnosis.missingFactors.length > 0
                    ) {
                      for (const factorName of diagnosis.missingFactors) {
                        const missingGoalDesc = `Establish or verify prerequisite context factor: "${factorName}" for [${this.lastExploitAction}]`;
                        // Trigger a goal dynamically
                        bus.emit("SYS_LOG", {
                          type: "META",
                          msg: `[BDFC] Enqueuing goal to satisfy missing prefix context: "${factorName}"`,
                        });
                        await this.goalManager.addGoal(
                          missingGoalDesc,
                          progressGoal.priority + 0.1,
                          progressGoal.id,
                        );
                      }
                    }

                    // 3. Inhibit Error-aligned Causal Culprits
                    if (
                      diagnosis.errorCausalCulprits &&
                      diagnosis.errorCausalCulprits.length > 0
                    ) {
                      for (const culpritName of diagnosis.errorCausalCulprits) {
                        const culpritId = Sys.hash(culpritName.toLowerCase());
                        const node = this.agent.graph.nodes.get(culpritId);
                        if (node && node.act > 0.1) {
                          bus.emit("SYS_LOG", {
                            type: "META",
                            msg: `[BDFC] Inhibiting error-aligned conceptual culprit: "${culpritName}"`,
                          });
                          node.act = 0; // Inhibit the likely culprit
                        }
                      }
                    }

                    // 4. Bitwise Context Subspace Projection (Synthesize Truth)
                    if (this.agent && this.agent.ctxSDR) {
                      this.agent.reasoning.logicEngine.synthesizeTruthFromFailure(
                        this.agent.ctxSDR,
                        this.lastExploitAction,
                        ToolForge.errorHistory,
                        ToolForge.successHistory,
                      );
                    }
                  }
                }
              } catch (err) {
                ErrorHandler.warn(
                  "BDFC",
                  `BDFC exception bypassed: ${err.message}`,
                );
              }

              // Step 19: Counterfactual Reasoning Engine
              if (
                this.agent.reasoning &&
                this.agent.reasoning.activeInference
              ) {
                // Pick a random alternative tool to simulate
                const altTool = Sys.rand(availableToolKeys);
                if (altTool !== this.lastExploitAction) {
                  const cfResult =
                    this.agent.reasoning.activeInference.simulateCounterfactual(
                      this.lastExploitAction,
                      altTool,
                      this.lastExploitState,
                    );
                  if (cfResult) {
                    if (cfResult.expectedSurprise < 0.5) {
                      bus.emit("SYS_LOG", {
                        type: "META",
                        msg: `Counterfactual: If I had used [${altTool}] instead of [${this.lastExploitAction}], the outcome might have been better.`,
                      });
                      // Update RL with a small positive reward for the alternative to encourage exploration
                      BitIntel.rl.update(
                        this.lastExploitState,
                        altTool,
                        0.05,
                        currentStateSDR,
                        "",
                      );
                    }
                    if (cfResult.predictedDelta)
                      SDR.release(cfResult.predictedDelta);
                    if (
                      cfResult.predictedNextState &&
                      !cfResult.isPredictedNextStateShared
                    ) {
                      SDR.release(cfResult.predictedNextState);
                    }
                  }
                }
              }

              // Step 41: Dynamic Parameter Adjustment & Retry
              if (this._shouldRetryExploitTask(this.lastExploitTask)) {
                VM.stress = Math.min(1.0, VM.stress + 0.2); // Increase stress on failure

                const retryGoal = this.lastExploitTask?.goalId
                  ? this.goalManager.goals.find(goal => goal.id === this.lastExploitTask.goalId) || progressGoal
                  : progressGoal;
                let actionHash = Sys.hash(this.lastExploitAction);
                let diffSDR = SDR.derivative(currentStateSDR, retryGoal.sdr);
                let suggestedArgs = BitIntel.inference.suggestArgs(
                  actionHash,
                  diffSDR,
                );

                if (suggestedArgs && suggestedArgs !== this.lastExploitArgs) {
                  bus.emit("SYS_LOG", {
                    type: "META",
                    msg: `Action [${this.lastExploitAction}] failed to progress goal. Retrying with mutated args: ${suggestedArgs}`,
                  });
                  this.goalManager.enqueueTask(
                    `Retry: ${this.lastExploitTask.desc}`,
                    this.lastExploitAction,
                    suggestedArgs,
                    this.lastExploitTask.priority || 1.0,
                    {
                      goalId: this.lastExploitTask.goalId || retryGoal.id,
                      parentGoalId: this.lastExploitTask.parentGoalId || retryGoal.parentId || null,
                      dependsOn: this.lastExploitTask.dependsOn || retryGoal.dependsOn || null,
                      sequenceId: this.lastExploitTask.sequenceId || retryGoal.sequenceId || retryGoal.id,
                      sequenceIndex: Number.isInteger(this.lastExploitTask.sequenceIndex) ? this.lastExploitTask.sequenceIndex : 0,
                      sequencePhase: Number.isFinite(this.lastExploitTask.sequencePhase) ? this.lastExploitTask.sequencePhase : 0,
                      ...(typeof this.lastExploitTask.argsTemplate === "string"
                        ? { argsTemplate: this.lastExploitTask.argsTemplate }
                        : {}),
                    },
                  );
                  // Mark the retried task
                  let retriedTask =
                    this.goalManager.taskQueue &&
                    this.goalManager.taskQueue.length > 0
                      ? this.goalManager.taskQueue[
                          this.goalManager.taskQueue.length - 1
                        ]
                      : null;
                  if (retriedTask)
                    retriedTask.retryCount =
                      (this.lastExploitTask.retryCount || 0) + 1;
                } else {
                  bus.emit("SYS_LOG", {
                    type: "META",
                    msg: `Action [${this.lastExploitAction}] failed. No viable parameter mutation found. Dropping task.`,
                  });
                }
              }
            }
          }

          const hasPendingTasksForProgressGoal = typeof this.goalManager.hasTasksForGoal === "function"
            ? this.goalManager.hasTasksForGoal(progressGoal.id)
            : this.goalManager.hasTasks();
          const hasActiveSubGoals = Boolean(
            progressGoal.subGoals &&
            progressGoal.subGoals.some(subGoalId =>
              this.goalManager.goals.some(goal => goal.id === subGoalId)
            )
          );
          if (progress > 0.35 && !hasPendingTasksForProgressGoal && !hasActiveSubGoals) {
            await this.goalManager.completeGoal(progressGoal.id || currentStateSDR, true);
            this.lastExploitAction = null;
            this.lastExploitTask = null;
            this.cognitiveMomentum = Math.min(
              1.0,
              this.cognitiveMomentum + 0.2,
            ); // Big momentum boost on goal completion
          } else if (this.goalManager.hasTasks()) {
            // Execute the next dependency-ready task for its owning goal.
            const task = this.goalManager.dequeueTask();
            if (!task || !task.desc || !task.tool) {
              this.lastExploitAction = null;
              this.lastExploitTask = null;
              return;
            }
            const isDelegatedTask = Boolean(task.delegatorId && task.reqId);
            const taskGoal = task.goalId
              ? this.goalManager.goals.find(goal => goal.id === task.goalId)
              : (isDelegatedTask ? null : currentGoal);
            if (task.goalId && !taskGoal) {
              if (task.sdr) {
                try { SDR.release(task.sdr); } catch (e) {}
              }
              this.lastExploitAction = null;
              this.lastExploitTask = null;
              bus.emit("SYS_LOG", {
                type: "WARN",
                msg: `[Metaprocess] Discarded stale task "${task.desc}" because owning goal "${task.goalId}" no longer exists.`,
              });
              return;
            }
            if (this.lastExploitTask && this.lastExploitTask.sdr) {
              try {
                SDR.release(this.lastExploitTask.sdr);
              } catch (e) {}
              this.lastExploitTask.sdr = null;
            }
            this.lastExploitTask = task;

            // Step 90: Swarm-Distributed Task Execution (Load-Balanced)
            const vmStress = Profiler.getMean("VM_STRESS") || 0;
            // TASK_REQUEST is a query-response protocol: it drops tool args and
            // goal/sequence metadata, and the peer answers via reasoning rather
            // than executing the requested ToolForge operation. Keep owned or
            // sequenced plan steps local until the swarm protocol can preserve
            // and acknowledge their exact execution contract.
            const isOwnedPlanTask = Boolean(task.goalId || task.sequenceId || isDelegatedTask);
            // The legacy TASK_REQUEST protocol carries only description + tool.
            // Keep any explicit argument/template-bearing operation local so
            // swarm load balancing cannot silently change its execution contract.
            const hasExplicitExecutionArguments = Boolean(String(task.args || "").trim()) ||
              typeof task.argsTemplate === "string";
            if (
              this.agent.swarm &&
              this.agent.swarm.peers.size > 0 &&
              vmStress > 0.4 &&
              !isOwnedPlanTask &&
              !hasExplicitExecutionArguments
            ) {
              bus.emit("SYS_LOG", {
                type: "META",
                msg: `High Cognitive Load (Stress: ${(vmStress).toFixed(2)}). Distributing unowned exploratory task: "${task.desc}" to Swarm`,
              });
              this.agent.swarm.requestTask(task.desc, task.tool);
            } else {
              bus.emit("SYS_LOG", {
                type: "META",
                msg: `Executing Sub-task: "${task.desc}" via tool [${task.tool}]`,
              });

              this.lastExploitState = currentStateSDR;
              this.lastExploitAction = task.tool;
              this.lastExploitArgs = task.args || "";
              this.lastExploitProgress = taskGoal
                ? this.goalManager.evaluateProgress(currentStateSDR, taskGoal)
                : progress;

              // A peer task has no local goal owner. Recording it against the
              // current local goal would corrupt that goal's action history.
              if (!isDelegatedTask) {
                this.goalManager.recordAction(task.tool, task.args || "", taskGoal?.id || null);
              }

              let streamOutcome = null;
              if (this.agent?.actionStream) {
                streamOutcome = await this.agent.actionStream.executeActionStream(task, taskGoal);
              } else {
                let res = await ToolForge.use(task.tool, task.args || "");
                if (isDelegatedTask && this.agent?.swarm?.sendDelegationResponse) {
                  const delegatedResult = res && typeof res === "object" && res.result !== undefined
                    ? String(res.result)
                    : String(res || "");
                  const delegatedFailure = /^(?:Error:|Fault:|Failed to)/i.test(delegatedResult.trim());
                  this.agent.swarm.sendDelegationResponse(
                    task.reqId,
                    task.delegatorId,
                    delegatedResult,
                    !delegatedFailure,
                  );
                  task.delegationResponseSent = true;
                }
                bus.emit("SYS_LOG", { type: "THK", msg: String(res || "") });
                this.addToWorkingMemory(
                  `Executed [${task.tool}] with args [${task.args || ""}]. Result: ${res}`,
                );
                if (res && typeof res === "string" && res.length > 0 && !res.startsWith("Fault:")) {
                  this.agent.ingest(res, 0.6);
                  if (typeof this.agent.executeActions === "function") {
                    try {
                      let actionResults = await this.agent.executeActions(res);
                      if (actionResults && actionResults.length > 0) {
                        let observation = `Observation from ${task.tool}: ${actionResults.join("; ")}`;
                        bus.emit("SYS_LOG", { type: "OBS", msg: observation });
                        this.agent.ingest(observation, 0.8);
                      }
                    } catch (e) {}
                  }
                }
              }
            }
          } else {
            // No queued tasks: Use ActionStreamEngine to ground and execute next productive action
            if (this.agent?.actionStream) {
              const nextAction = this.agent.actionStream.proposeNextAction(currentGoal, currentStateSDR);
              if (nextAction && nextAction.tool) {
                this.lastExploitState = currentStateSDR;
                this.lastExploitAction = nextAction.tool;
                this.lastExploitArgs = nextAction.args || "";
                this.lastExploitProgress = progress;

                await this.agent.actionStream.executeActionStream(nextAction, currentGoal);
              }
            } else {
              // Fallback to RL tool recommendation without arbitrary tool exclusions
              const availableTools = availableToolKeys.filter((k) => {
                const t = ToolForge.registry.get(k);
                return t && t.type !== "cdn";
              });

              const recommendation = BitIntel.rl.recommendAction(
                currentStateSDR,
                availableTools,
                this.agent,
                currentGoal ? currentGoal.sdr : null,
              );

              let selectedTool = recommendation.tool || "env_explore";
              let args = currentGoal ? currentGoal.desc : "";

              let res = await ToolForge.use(selectedTool, args);
              bus.emit("SYS_LOG", { type: "THK", msg: String(res || "") });
              if (res && typeof res === "string") {
                this.agent.ingest(res, 0.6);
              }
            }
          }
        }
        break;

      case "SLEEP":
        this.cognitiveMomentum = 0;
        bus.emit("SYS_LOG", {
          type: "META",
          msg: "Entering SLEEP state for consolidation and recovery.",
        });

        VM.schedule(async () => {
          // 1. Memory Consolidation (Replay)
          if (this.agent.episodicMemory) {
            await this.agent.episodicMemory.replay();
          }

          // 2. Consolidate Memory (Condenser)
          if (MemoryCondenser && typeof MemoryCondenser.condense === "function") {
            await MemoryCondenser.condense();
          }

          // 2. Self-Optimize
          if (this.agent.optimizer) {
            await this.agent.optimizer.optimize();
          }

          // 3. Recover Energy
          this.agent.energy = Math.min(1.0, this.agent.energy + 0.4);

          // 4. Reduce Entropy by pruning
          if (this.agent.graph) {
            this.agent.graph.asyncPrune();
          }

          // WIRE-04 FIX: Record autobiography entry during sleep
          if (this.autobiographer && typeof this.autobiographer.recordEntry === "function") {
            await this.autobiographer.recordEntry();
          }

          // Thought Trend Analysis & Self-Aware Conclusions on last 1000 thoughts
          if (ThoughtLogger && typeof ThoughtLogger.analyzeThoughtTrends === "function") {
            await ThoughtLogger.analyzeThoughtTrends({ graph: this.agent?.graph });
          }

          bus.emit("SYS_LOG", {
            type: "META",
            msg: "SLEEP cycle complete. Energy restored.",
          });
        }, "Sleep Cycle");
        break;

      case "EXPLORE":
        this.cognitiveMomentum = Math.min(1.0, this.cognitiveMomentum + 0.05); // Exploring builds momentum
        this.updateStateReward("EXPLORE", this.metrics.novelty);

        // RL update for exploration
        BitIntel.rl.update(
          currentStateSDR,
          "EXPLORE",
          this.metrics.novelty,
          currentStateSDR,
          "",
          0,
          this._lastEffort || 1.0,
        );

        if (this.agent.episodicMemory) {
          const actionSDR =
            this.agent.reasoning.forwardModel.encodeAction("EXPLORE");
          SDR.withTemp((rewardSDR) => {
            if (this.metrics.novelty > 0.5) rewardSDR.b[0] = 1;
            else rewardSDR.b[1] = 1;
            this.agent.episodicMemory.recordEpisode(
              currentStateSDR,
              actionSDR,
              rewardSDR,
            );
          });
          SDR.release(actionSDR);
        }

        await Sys.yield();

        if (r < 0.3) {
          let res = await ToolForge.use("bit_autonomous_goal_generation", "");
          bus.emit("SYS_LOG", { type: "THK", msg: res });
          await Sys.yield();
          if (res && typeof res === "string") this.agent.ingest(res, 0.6);
        } else if (r < 0.5) {
          // Step 192: Autonomous Environment Discovery
          let res = await ToolForge.use("bit_browser_audit", "navigator");
          bus.emit("SYS_LOG", { type: "THK", msg: res });
          await Sys.yield();
          if (res && typeof res === "string") this.agent.ingest(res, 0.5);
        } else if (r < 0.8) {
          // CS Upgrade: Semantic Frontier Exploration (replacing naive uniform random walk)
          // Anchors pathfinding from an active focus node and locates a candidate on the semantic frontier (geodesic distance & contrast).
          let startNode = null;
          if (this.agent.graph?.activeNodeSet && this.agent.graph.activeNodeSet.size > 0) {
            const activeSample = Array.from(this.agent.graph.activeNodeSet);
            const chosenId = Sys.rand(activeSample);
            startNode = this.agent.graph.nodes.get(chosenId);
          }
          if (!startNode && currentGoal) {
            const goalNodeId = Sys.hash(currentGoal.desc);
            startNode = this.agent.graph.nodes.get(goalNodeId);
          }
          if (!startNode && this.agent.graph.nodeIds.length > 0) {
            startNode = this.agent.graph.nodes.get(Sys.rand(this.agent.graph.nodeIds));
          }

          if (startNode && startNode.sdr) {
            let frontierNode = null;
            // Probe LSH or Octet mental space for bridge candidates with intermediate semantic distance (0.15 - 0.60 cosine similarity)
            if (BitIntel?.lsh) {
              const matches = BitIntel.lsh.query(startNode.sdr, 16);
              for (const mId of matches) {
                if (mId !== startNode.id) {
                  const cand = this.agent.graph.nodes.get(mId);
                  if (cand && cand.sdr) {
                    const sim = startNode.sdr.cosine(cand.sdr);
                    if (sim >= 0.15 && sim <= 0.60) {
                      frontierNode = cand;
                      break;
                    }
                  }
                }
              }
            }
            if (!frontierNode && this.agent.graph.nodeIds.length > 1) {
              // Fallback to bounded random sample with non-trivial label
              for (let attempts = 0; attempts < 6; attempts++) {
                const randId = Sys.rand(this.agent.graph.nodeIds);
                if (randId !== startNode.id) {
                  const cand = this.agent.graph.nodes.get(randId);
                  if (cand && cand.lbl && cand.lbl.length > 2) {
                    frontierNode = cand;
                    break;
                  }
                }
              }
            }

            if (startNode && frontierNode && startNode.lbl && frontierNode.lbl) {
              let res = await ToolForge.use(
                "bit_pathfind",
                `${startNode.lbl}|${frontierNode.lbl}`,
              );
              bus.emit("SYS_LOG", { type: "THK", msg: `[Semantic Frontier Exploration] Bridging: ${startNode.lbl} <-> ${frontierNode.lbl} | Result: ${res}` });
              await Sys.yield();
              if (res && typeof res === "string" && !res.includes("No path found")) {
                this.agent.ingest(res, 0.65);
              }
            }
          }
        } else {
          this.agent.optimizer.optimize();
          await Sys.yield();
        }
        break;

      case "REFLECT":
        this.cognitiveMomentum = Math.max(0.0, this.cognitiveMomentum - 0.05); // Reflecting slows momentum
        this._consecutiveReflectCount = (this._consecutiveReflectCount || 0) + 1;

        // Anti-Rumination Watchdog: Prohibit getting stuck in reflection loops (>2 cycles)
        if (this._consecutiveReflectCount >= 2 && currentGoal) {
          bus.emit("SYS_LOG", {
            type: "META",
            msg: `[Anti-Rumination Circuit Breaker] Exceeded consecutive reflection quota (${this._consecutiveReflectCount}). Forcing state to EXPLOIT for operational progress.`,
          });
          this._consecutiveReflectCount = 0;
          this.currentState = "EXPLOIT";
          if (this.agent?.actionStream && !this.goalManager.hasTasks()) {
            const grounded = this.agent.actionStream.groundGoalToAction(currentGoal.desc, currentGoal.sdr);
            if (grounded && grounded.tool) {
              if (typeof this.goalManager.enqueueTaskPriority === "function") {
                this.goalManager.enqueueTaskPriority(currentGoal.desc, grounded.tool, grounded.args, 3.0, {
            goalId: currentGoal.id,
            parentGoalId: currentGoal.parentId || null,
            dependsOn: currentGoal.dependsOn || null,
            sequenceId: currentGoal.sequenceId || currentGoal.id,
            sequenceIndex: Number.isInteger(currentGoal.sequenceIndex) ? currentGoal.sequenceIndex : 0,
            sequencePhase: Number.isFinite(currentGoal.sequencePhase) ? currentGoal.sequencePhase : 0,
          });
              } else {
                this.goalManager.enqueueTask(currentGoal.desc, grounded.tool, grounded.args, 1.0, {
            goalId: currentGoal.id,
            parentGoalId: currentGoal.parentId || null,
            dependsOn: currentGoal.dependsOn || null,
            sequenceId: currentGoal.sequenceId || currentGoal.id,
            sequenceIndex: Number.isInteger(currentGoal.sequenceIndex) ? currentGoal.sequenceIndex : 0,
            sequencePhase: Number.isFinite(currentGoal.sequencePhase) ? currentGoal.sequencePhase : 0,
          });
              }
            }
          }
        }

        // Step 125: Cellular Automata DMN Evolve
        if (BitIntel.dmn) {
          BitIntel.dmn.step();
        }
        await safeYield("REFLECT: DMN Step");

        // Semantic Reflection: Read and comprehend the goal
        if (currentGoal) {
          let goalNodeId = Sys.hash(currentGoal.desc);
          if (this.agent.graph.nodes.has(goalNodeId)) {
            let reflectionThought = this.agent.knowledge.generateSentence(
              goalNodeId,
              8,
            );
            if (reflectionThought && reflectionThought.length > 5) {
              bus.emit("SYS_LOG", {
                type: "THK",
                msg: `Semantic Reflection on Goal: ${reflectionThought}`,
              });
            }
          }
        }
        await safeYield("REFLECT: Goal Semantic Reflection");

        // Adaptive Bandit Learning
        const currentEntropy = this.metrics.entropy;

        // Update weights if we have a previous REFLECT action to evaluate
        if (this._lastReflectIdx !== -1) {
          const entropyReduction = this._prevEntropy - currentEntropy;
          this.updateStateReward("REFLECT", entropyReduction);

          BitIntel.rl.update(
            currentStateSDR,
            "REFLECT",
            entropyReduction,
            currentStateSDR,
            "",
            0,
            this._lastEffort || 1.0,
          );

          if (this.agent.episodicMemory) {
            const actionSDR =
              this.agent.reasoning.forwardModel.encodeAction("REFLECT");
            SDR.withTemp((rewardSDR) => {
              if (entropyReduction > 0) rewardSDR.b[0] = 1;
              else rewardSDR.b[1] = 1;
              this.agent.episodicMemory.recordEpisode(
                currentStateSDR,
                actionSDR,
                rewardSDR,
              );
            });
            SDR.release(actionSDR);
          }

          // Reward entropy reduction
          const oldW = this.reflectWeights[this._lastReflectIdx];
          const newW = Math.max(0.1, oldW + entropyReduction * 2.0);
          this.reflectWeights[this._lastReflectIdx] = newW;
          this._reflectWeightSum += newW - oldW;

          if (Math.abs(entropyReduction) > 0.05) {
            bus.emit("SYS_LOG", {
              type: "META",
              msg: `Adaptive Reflect: Action[${this._lastReflectIdx}] reward=${(entropyReduction || 0).toFixed(3)} newW=${(newW || 0).toFixed(2)}`,
            });
          }
        }
        this._prevEntropy = currentEntropy;

        // Multi-Armed Bandit (Deterministic UCB) for Reflection Strategy
        let selectedIdx = 0;
        let maxUcb = -Infinity;
        if (!this._reflectVisits) this._reflectVisits = new Array(this.reflectWeights.length).fill(0);
        
        let totalReflectVisits = this._reflectVisits.reduce((a, b) => a + b, 0);
        let lnTotal = Math.log(Math.max(1, totalReflectVisits));
        
        for (let i = 0; i < this.reflectWeights.length; i++) {
          const exploitation = this.reflectWeights[i]; // The weight already acts as our dynamic ROI/exploitation score
          const exploration = 2.0 * Math.sqrt(lnTotal / (this._reflectVisits[i] + 0.01));
          const ucb = exploitation + exploration;
          
          if (ucb > maxUcb) {
            maxUcb = ucb;
            selectedIdx = i;
          }
        }
        
        this._reflectVisits[selectedIdx]++;
        this._lastReflectIdx = selectedIdx;
        await safeYield("REFLECT: Bandit Selection");

        if (selectedIdx === 0) {
          // CS Upgrade: Salient Semantic Keyword & Concept Extraction (replacing naive first-word split)
          let targetConcept = "";
          if (currentGoal && currentGoal.desc) {
            const stopWords = new Set(["a", "an", "the", "in", "on", "at", "to", "for", "with", "by", "about", "explore", "investigate", "study", "analyze", "examine", "find", "search", "understand", "learn", "resolve", "optimize"]);
            const tokens = Sys.tokenize ? Sys.tokenize(currentGoal.desc) : currentGoal.desc.toLowerCase().split(/\W+/);
            const salientTokens = tokens.filter(t => t.length > 2 && !stopWords.has(t.toLowerCase()));
            if (salientTokens.length > 0) {
              targetConcept = salientTokens.slice(0, 2).join(" ");
            }
          }
          if (!targetConcept) {
            targetConcept = this.agent.focalConcept || "";
          }
          if (!targetConcept && this.agent.graph.nodes.size > 0) {
            const sample = this.agent.graph.getActiveSection(5);
            if (sample.length > 0 && sample[0].lbl) targetConcept = sample[0].lbl.toLowerCase();
          }
          if (targetConcept) {
            let res = await ToolForge.use("bit_cluster", targetConcept);
            bus.emit("SYS_LOG", { type: "THK", msg: res });
            if (res && typeof res === "string" && !res.includes("unknown") && !res.includes("failed")) {
              this.agent.ingest(res, 0.6);
            }
          }
        } else if (selectedIdx === 1) {
          let res = await MemoryCondenser.compactScratchpad();
          if (res && res.includes("Compacted"))
            bus.emit("SYS_LOG", { type: "MEM", msg: res });
        } else if (selectedIdx === 2) {
          // Step 122: Optimized Dream State (Model-Based RL)
          let res = BitIntel.rl.dream(
            BitIntel.inference,
            BitIntel.transformer,
            this.agent.emotions ? this.agent.emotions.state : null,
          );
          bus.emit("SYS_LOG", { type: "THK", msg: res });
          if (res && typeof res === "string" && !res.includes("Error") && !res.includes("failed")) {
            this.agent.ingest(res, 0.6);
          }
        } else if (selectedIdx === 3) {
          let res = await ToolForge.use("bit_inner_monologue", "");
          bus.emit("SYS_LOG", { type: "THK", msg: res });
          if (res && typeof res === "string" && !res.includes("Error") && !res.includes("failed")) {
            this.agent.ingest(res, 0.6);
            let actionResults = await this.agent.executeActions(res);
            if (actionResults && actionResults.length > 0) {
              let observation = `Observation from spontaneous action: ${actionResults.join("; ")}`;
              bus.emit("SYS_LOG", { type: "OBS", msg: observation });
              this.agent.ingest(observation, 0.8);
            }
          }
        } else if (selectedIdx === 4) {
          // Graph Memory Consolidation (Forgetting)
          let res = await BitIntel.consolidateGraphAsync(this.agent);
          if (res && res.includes("Consolidated"))
            bus.emit("SYS_LOG", { type: "MEM", msg: res });
        } else if (selectedIdx === 5) {
          // Step 126: Concept Drift Monitoring
          BitIntel.monitorDrift(this.agent);
        } else if (selectedIdx === 6) {
          // Step 129: Hierarchical Concept Clustering (Abstraction)
          this.agent.knowledge.clusterKnowledge();
        } else if (selectedIdx === 7) {
          // Step 3: Self-Reflection and Parameter Tuning
          this._tuneHyperparameters();
        } else if (selectedIdx === 8) {
          // Step 134: Self-Reflective Tool Synthesis
          VM.schedule(async () => {
            bus.emit("SYS_LOG", {
              type: "META",
              msg: "Proactive Tool Discovery: Reflecting on performance to synthesize new tools.",
            });
            let res = await ToolForge.reflectAndSynthesize();
            bus.emit("SYS_LOG", { type: "THK", msg: res });
            if (res && typeof res === "string" && (res.includes("Synthesized") || res.includes("Created")) && !res.includes("Insufficient") && !res.includes("Error") && !res.includes("failed")) {
              this.agent.ingest(res, 0.6);
            }
          }, "Tool Discovery");
        } else if (selectedIdx === 9) {
          // Step 188: Autonomous Hypothesis Generation (Knowledge Evolution)
          let res = await ToolForge.use("bit_generate_hypothesis", "");
          bus.emit("SYS_LOG", { type: "THK", msg: res });
          if (res && typeof res === "string" && !res.includes("Error") && !res.includes("failed")) {
            this.agent.ingest(res, 0.7);
          }
        } else {
          // Fallback
          let res = await ToolForge.use("bit_infer", "");
          bus.emit("SYS_LOG", { type: "THK", msg: res });
          if (res && typeof res === "string" && !res.includes("Error") && !res.includes("failed")) {
            this.agent.ingest(res, 0.6);
          }
        }

        await safeYield("REFLECT: Post-Strategy Execution");

        // Metacognitive Audit of LogicEngine
        await this.auditLogicEngine();
        await safeYield("REFLECT: Post-Logic Audit");
        break;
    }
  }

  _tuneHyperparameters() {
    if (!this.agent) return;

    let msg = "Self-Tuning: ";
    let changed = false;

    // Adjust curiosity based on novelty
    if (this.metrics.novelty < this.thresholds.noveltyLow) {
      this.agent.curiosity = Math.min(
        1.0,
        (this.agent.curiosity || 0.5) + 0.05,
      );
      msg += `Increased curiosity to ${(this.agent.curiosity || 0).toFixed(2)} due to low novelty. `;
      changed = true;
    } else if (this.metrics.novelty > this.thresholds.noveltyHigh) {
      this.agent.curiosity = Math.max(
        0.1,
        (this.agent.curiosity || 0.5) - 0.05,
      );
      msg += `Decreased curiosity to ${(this.agent.curiosity || 0).toFixed(2)} due to high novelty. `;
      changed = true;
    }

    // Step 126: Emotional Regulation of Learning Rate
    const stress = this.agent.emotions
      ? this.agent.emotions.stress
      : VM.stress || 0;
    const valence = this.agent.emotions
      ? this.agent.emotions.curiosity * 0.5 + (1 - stress) * 0.5
      : 0.5;

    // Arousal (stress) increases learning rate (alertness)
    // Valence (positive/negative) modulates stability
    const emotionalLR = 0.1 * (1 + stress) * (valence > 0.5 ? 1.2 : 0.8);

    // Adjust learning rate based on entropy and emotional state
    let targetLR = emotionalLR;
    if (this.metrics.entropy > this.thresholds.entropyHigh) {
      targetLR *= 0.5; // Reduce learning rate if environment is too chaotic
    } else if (this.metrics.entropy < this.thresholds.entropyLow) {
      targetLR *= 1.2; // Increase learning rate if environment is stable
    }

    if (Math.abs((BitIntel.learningRate || 0.1) - targetLR) > 0.01) {
      BitIntel.learningRate =
        (BitIntel.learningRate || 0.1) * 0.8 + targetLR * 0.2; // EMA
      msg += `Regulated learning rate to ${(BitIntel.learningRate || 0).toFixed(3)} (Stress: ${(stress || 0).toFixed(2)}, Valence: ${(valence || 0).toFixed(2)}). `;
      changed = true;
    }

    if (changed) {
      bus.emit("SYS_LOG", { type: "META", msg: msg });
    }
  }

  async auditLogicEngine() {
    const logic = this.agent.logic;
    if (!logic || !logic.deductionHistory) return;

    const history = logic.deductionHistory;
    if (history.length === 0) return;

    const eBias = this.agent.emotions?.getBias() || {
      logicThreshold: 0.15,
      pruningAggression: 0.4,
    };
    let circularCount = 0;
    let lowConfidenceCount = 0;

    // Step 131: Rule-based confidence weighting
    const ruleWeights = {
      direct: 1.0,
      "Modus Ponens": 0.9,
      "Modus Tollens": 0.9,
      "Syllogism (UA-UA)": 0.85,
      "Syllogism (UA-UN)": 0.85,
      "Syllogism (UA-SN)": 0.8,
      "Syllogism (SA-UA)": 0.8,
      "Transitive Property": 0.75,
      "Causal Chain": 0.7,
    };

    const toKeep = [];
    const auditStart = performance.now();
    const maxToAudit = 24;
    const startIndex = Math.max(0, history.length - maxToAudit);

    // Keep older entries that are outside the current audit window
    for (let i = 0; i < startIndex; i++) {
      toKeep.push(history[i]);
    }

    for (let i = startIndex; i < history.length; i++) {
      if (i > startIndex && (i & 3) === 0 && performance.now() - auditStart > 3.0) {
        // Time budget exceeded, preserve remaining history without blocking
        for (let j = i; j < history.length; j++) toKeep.push(history[j]);
        break;
      }
      const entry = history[i];
      const premise = entry.p;
      const rule = entry.r || "unknown";

      // 1. Check for circularity
      if (logic.checkCircularity(premise)) {
        circularCount++;
        this._pruneDeduction(premise);
        continue;
      }

      // 2. Evaluate confidence based on node activation and fuzzy truth
      const sId =
        premise.subjectId || Sys.hash(premise.subject || premise.cause || "");
      const pId = Sys.hash(
        premise.predicate || premise.object || premise.effect || "",
      );
      const sNode = this.agent.graph.nodes.get(sId);
      const pNode = this.agent.graph.nodes.get(pId);

      let shouldPrune = false;

      if (sNode && pNode) {
        const avgFT = ((sNode.ft || 128) + (pNode.ft || 128)) / 510;
        const avgAct = (sNode.act + pNode.act) / 2;

        // Base confidence from node state
        let baseC = avgFT * 0.7 + avgAct * 0.3;

        // Adjust by rule weight
        const weight = ruleWeights[rule] || 0.6;
        entry.c = baseC * weight;

        // Step 132: Adaptive pruning threshold (influenced by curiosity and emotional bias)
        const threshold =
          eBias.logicThreshold * (1 - this.agent.curiosity * 0.5);

        if (entry.c < threshold && rule !== "direct") {
          lowConfidenceCount++;
          this._pruneDeduction(premise);
          shouldPrune = true;
        }
      }

      if (!shouldPrune) {
        toKeep.push(entry);
      }
    }

    logic.deductionHistory = toKeep;

    if (circularCount > 0 || lowConfidenceCount > 0) {
      bus.emit("SYS_LOG", {
        type: "META",
        msg: `Logic Audit: Pruned ${circularCount} circular and ${lowConfidenceCount} low-confidence deductions.`,
      });
    }
  }

  _pruneDeduction(premise) {
    const sId =
      premise.subjectId || Sys.hash(premise.subject || premise.cause || "");
    const pId = Sys.hash(
      premise.predicate || premise.object || premise.effect || "",
    );
    const sNode = this.agent.graph.nodes.get(sId);
    if (sNode) {
      this.agent.graph.removeNeighbor(sNode, pId);
    }
  }

  /**
   * Evaluates Topological Data Analysis (TDA) persistent H1 cavities in the active memory graph
   * and spawns curiosity goals in GoalManager to explore and resolve semantic knowledge holes.
   */
  evaluateTopologicalCuriosity() {
    if (!this.agent || !this.agent.graph) return;

    const persistentHomology = (this.agent.intel && this.agent.intel.persistentHomology) || (BitIntel && BitIntel.persistentHomology) || null;
    if (!persistentHomology || typeof persistentHomology.computeFiltration !== "function") return;

    const sampleNodes = [];
    const ids = this.agent.graph.nodeIds || [];
    const maxSample = Math.min(24, ids.length);
    for (let i = 0; i < maxSample; i++) {
      const n = this.agent.graph.nodes.get(ids[i]);
      if (n && n.sdr) sampleNodes.push(n);
    }

    if (sampleNodes.length < 5) return;

    const tdaResult = persistentHomology.computeFiltration(sampleNodes, [30, 60, 90, 120]);
    if (tdaResult && tdaResult.persistentHoles && tdaResult.persistentHoles.length > 0) {
      const topHole = tdaResult.persistentHoles[0];
      if (topHole && topHole.persistence > 20 && this.goalManager && typeof this.goalManager.addGoal === "function") {
        this._curiosityGoalCycle = ((this._curiosityGoalCycle || 0) + 1) | 0;
        const goalDesc = NaturalLanguageSynthesizer.synthesizeGoalImperative(
          "topological semantic cavity around memory voids",
          this.agent,
          this._curiosityGoalCycle,
        );
        this.goalManager.addGoal(goalDesc, 0.75, null, "CURIOSITY_TDA");
        bus.emit("SYS_LOG", {
          type: "META",
          msg: `Metaprocess TDA Curiosity: Spawning goal for persistent H1 topological cavity (Persistence: ${topHole.persistence}).`
        });
      }
    }
  }

  destroy() {
    if (this.goalManager && typeof this.goalManager.destroy === "function") {
      try { this.goalManager.destroy(); } catch (e) {}
    }
    if (this.environmentMapper && typeof this.environmentMapper.destroy === "function") {
      try { this.environmentMapper.destroy(); } catch (e) {}
    }
    if (this.knowledgeSynthesizer && typeof this.knowledgeSynthesizer.destroy === "function") {
      try { this.knowledgeSynthesizer.destroy(); } catch (e) {}
    }
    if (this.metaLearner && typeof this.metaLearner.destroy === "function") {
      try { this.metaLearner.destroy(); } catch (e) {}
    }
    if (this.autobiographer && typeof this.autobiographer.destroy === "function") {
      try { this.autobiographer.destroy(); } catch (e) {}
    }
    if (this.workingMemoryBuffer) {
      this.workingMemoryBuffer.clear();
    }
    if (this.actionHistory) {
      this.actionHistory.clear();
    }
    if (this.stateHistory) {
      this.stateHistory.clear();
    }
    if (this._prevCtxSDR) {
      try { SDR.release(this._prevCtxSDR); } catch (e) {}
      this._prevCtxSDR = null;
    }
    this.inhibitedActions.clear();
  }
}
