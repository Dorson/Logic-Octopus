import { Bitwise, RNG, Sys } from "../core/utils.js";
import { SDR } from "../core/structs.js";
import { bus } from "../bus.js";
import { NaturalLanguageSynthesizer } from "../cognition/NaturalLanguageSynthesizer.js";
import { ThoughtLogger } from "../cognition/ThoughtLogger.js";

/**
 * Global Workspace Orchestrator (GWT)
 * Implements the Baars-Dehaene Global Neuronal Workspace Architecture:
 * 1. Non-linear all-or-none Ignition phase transitions (Sigmoid thresholding).
 * 2. Divisive lateral inhibition on sub-threshold candidate representations.
 * 3. Habituation and refractory dynamics to prevent hyper-salient state monopolization.
 * 4. Episodic reverberation working memory buffer with cognitive continuity metrics.
 */
export class GlobalWorkspaceOrchestrator {
  constructor(agent) {
    this.agent = agent;
    this.globalWorkspaceSDR = SDR.acquire();
    this.candidates = new Map(); // moduleName -> { sdr, priority, staleCount, momentum, refractory }
    this.attentionThreshold = 0.35; // Base threshold for winning attention
    this.ignitionSteepness = 12.0; // Non-linear sigmoid slope for all-or-none ignition
    this.competitionTemperature = 0.35;
    
    // Episodic conscious trace buffer (sliding ring of recent ignited thoughts)
    this.episodicTrace = [];
    this.maxTraceLength = 8;
    this.continuityIndex = 1.0;
    this._recentAttractorMask = SDR.acquire();
    this._lastVerifiedByModule = new Map();
    this._recentIgnitionKeys = new Map();
    this.verificationLogCooldownMs = 15_000;
    this.ignitionLogDedupeMs = 25_000;
  }

  destroy() {
    if (this.globalWorkspaceSDR) {
      SDR.release(this.globalWorkspaceSDR);
      this.globalWorkspaceSDR = null;
    }
    if (this._recentAttractorMask) {
      SDR.release(this._recentAttractorMask);
      this._recentAttractorMask = null;
    }
    for (const candidate of this.candidates.values()) {
      if (candidate && candidate.sdr) {
        SDR.release(candidate.sdr);
      }
    }
    this.candidates.clear();
    for (const item of this.episodicTrace) {
      if (item && item.sdr) SDR.release(item.sdr);
    }
    this.episodicTrace = [];
    this._lastVerifiedByModule.clear();
    this._recentIgnitionKeys.clear();
    this._recentGroundedConcepts = [];
  }

  removeCandidate(moduleName) {
    const existing = this.candidates.get(moduleName);
    if (!existing) return false;
    if (existing.sdr) {
      SDR.release(existing.sdr);
    }
    this.candidates.delete(moduleName);
    return true;
  }

  /**
   * Modules submit their current thought/state to the orchestrator.
   * Supports both (moduleName, candidateSDR, priority) and descriptor objects ({ source, sdr, salience, detail }).
   */
  submitCandidate(moduleNameOrObj, candidateSDR = null, priority = 1.0, options = null, fallbackConcept = null) {
    let moduleName = moduleNameOrObj;
    let sdr = candidateSDR;
    let prio = priority;
    let concept = null;
    let tempSDR = null;

    if (moduleNameOrObj && typeof moduleNameOrObj === "object" && !(moduleNameOrObj instanceof SDR)) {
      moduleName = moduleNameOrObj.source || moduleNameOrObj.moduleName || "AnonymousModule";
      prio = moduleNameOrObj.salience !== undefined ? moduleNameOrObj.salience : (moduleNameOrObj.priority !== undefined ? moduleNameOrObj.priority : 1.0);
      concept = moduleNameOrObj.concept || moduleNameOrObj.detail || moduleNameOrObj.desc || null;
      if (moduleNameOrObj.sdr && moduleNameOrObj.sdr.b) {
        sdr = moduleNameOrObj.sdr;
      } else {
        const desc = moduleNameOrObj.detail || moduleNameOrObj.type || moduleName;
        tempSDR = SDR.simHash(String(desc));
        sdr = tempSDR;
      }
    } else if (options && typeof options === "object") {
      concept = options.concept || options.detail || options.desc || null;
    } else if (typeof fallbackConcept === "string" && fallbackConcept.trim()) {
      concept = fallbackConcept.trim();
    } else if (typeof options === "string" && options.trim()) {
      concept = options.trim();
    }

    if (!sdr || !sdr.b) {
      if (tempSDR) SDR.release(tempSDR);
      return;
    }

    const existing = this.candidates.get(moduleName);
    if (existing) {
        existing.sdr.copyFrom(sdr);
        existing.priority = prio;
        if (concept) existing.concept = concept;
        existing.momentum = Math.min(2.0, (existing.momentum || 1.0) + 0.05);
        if (existing.refractory > 0) {
          existing.refractory = Math.max(0, existing.refractory - 0.2);
        }
    } else {
        this.candidates.set(moduleName, {
            sdr: sdr.clone(),
            priority: prio,
            concept: concept || null,
            staleCount: 0,
            momentum: 1.0,
            refractory: 0.0
        });
    }

    if (tempSDR) {
      SDR.release(tempSDR);
    }
  }

  /**
   * Runs the competition to determine which module's thought enters the Global Workspace.
   */
  orchestrate(options = {}) {
    const gm = this.agent?.metaprocess?.goalManager || this.agent?.goalManager;
    if (gm && Array.isArray(gm.goals) && gm.goals.length === 0 && this.candidates.has("GoalManager")) {
      this.removeCandidate("GoalManager");
    }

    if (this.candidates.size === 0) return null;

    let bestCandidate = null;
    let bestScore = -Infinity;
    let bestRawSaliency = 0;
    let winningModule = null;

    const contextSDR = this.globalWorkspaceSDR;
    const scoredList = [];

    // 1. Calculate raw saliency with resonance, structural coherence, novelty, habituation, and momentum
    for (const [moduleName, candidate] of this.candidates.entries()) {
        const resonance = candidate.sdr.hybridSimilarity(contextSDR);
        const structuralIntegrity = this._evaluateStructuralCoherence(candidate.sdr);
        const novelty = 1.0 / (1.0 + candidate.staleCount);
        const momentum = candidate.momentum || 1.0;
        const refractorySuppression = Math.max(0.1, 1.0 - (candidate.refractory || 0.0));

        const rawSaliency = (resonance * 0.25 + structuralIntegrity * 0.4 + novelty * 0.35) *
                            candidate.priority * momentum * refractorySuppression;
        scoredList.push({ moduleName, candidate, rawSaliency, isCoalition: false });
        candidate.staleCount++;
        candidate.momentum = Math.max(0.5, (candidate.momentum || 1.0) * 0.88); // Gradual decay
        if (candidate.refractory > 0) {
          candidate.refractory = Math.max(0, candidate.refractory - 0.25);
        }
    }

    // 1b. Dynamic Multi-Module Coalitional Assembly (Cell Assembly Synchronization)
    const coalitions = this.formCoalitions(scoredList);
    for (const coal of coalitions) {
      scoredList.push(coal);
    }

    // 2. Lateral Softmax Competition with Dehaene All-or-None Ignition Transformation
    const maxSaliency = Math.max(...scoredList.map(s => s.rawSaliency));
    let expSum = 0;
    const expScores = scoredList.map(s => {
      const expVal = Math.exp((s.rawSaliency - maxSaliency) / this.competitionTemperature);
      expSum += expVal;
      return { ...s, expVal };
    });

    // Adaptive Ignition Threshold: Modulated by predictive coding surprise / free energy
    let dynamicThreshold = this.attentionThreshold;
    const surprise = this.agent?.reasoning?.activeInference?.lastSurprise || 0.0;
    if (surprise > 0.1) {
      // Lower threshold under unexpected sensory/epistemic surprise to allow rapid conscious intervention
      dynamicThreshold = Math.max(0.15, this.attentionThreshold * (1.0 - 0.3 * Math.min(1.0, surprise)));
    }

    for (const item of expScores) {
      const softmaxProb = item.expVal / Math.max(1e-6, expSum);
      
      // Baars-Dehaene Non-Linear Ignition: Sigmoid gating S(x) = 1 / (1 + exp(-beta * (x - theta)))
      const combinedSaliency = item.rawSaliency * 0.6 + softmaxProb * 0.4;
      const ignitionValue = 1.0 / (1.0 + Math.exp(-this.ignitionSteepness * (combinedSaliency - dynamicThreshold)));
      
      if (ignitionValue > bestScore) {
        bestScore = ignitionValue;
        bestRawSaliency = combinedSaliency;
        bestCandidate = item.candidate.sdr;
        winningModule = item.moduleName;
      }
    }

    // Ignition occurs when the non-linear ignition response exceeds the conscious threshold
    const ignitionThreshold = this.candidates.size === 1 ? 0.25 : 0.45;
    if (bestCandidate && bestScore > ignitionThreshold) {
        // Assess internal consistency before workspace entry. This signal is not
        // independent evidence that the underlying external-world claim is false.
        if (this.agent && this.agent.assumptionVerifier && !options.skipVerification) {
            const nowVerify = Date.now();
            const canonicalVerifyKey = winningModule && winningModule.includes("+")
              ? winningModule.split("+").sort().join("+")
              : String(winningModule || "");
            let verifyOptions = undefined;
            if (bestCandidate && bestCandidate.b) {
              const cached = this._lastVerifiedByModule.get(canonicalVerifyKey);
              if (
                cached &&
                (nowVerify - cached.timestamp) < this.verificationLogCooldownMs &&
                Bitwise.cosine(bestCandidate.b, cached.words) >= 0.85
              ) {
                verifyOptions = { silent: true };
              } else {
                const copyWords = cached ? cached.words : new Uint32Array(8);
                copyWords.set(bestCandidate.b);
                this._lastVerifiedByModule.set(canonicalVerifyKey, {
                  words: copyWords,
                  timestamp: nowVerify,
                });
                if (this._lastVerifiedByModule.size > 64) {
                  for (const [k, v] of this._lastVerifiedByModule.entries()) {
                    if (nowVerify - v.timestamp >= this.verificationLogCooldownMs) {
                      this._lastVerifiedByModule.delete(k);
                    }
                  }
                  while (this._lastVerifiedByModule.size > 64) {
                    const oldestKey = this._lastVerifiedByModule.keys().next().value;
                    this._lastVerifiedByModule.delete(oldestKey);
                  }
                }
              }
            }
            const assessment = this.agent.assumptionVerifier.verifyWorkspaceCandidate(
              winningModule,
              bestCandidate,
              verifyOptions
            );
            if (
                assessment.internalStatus === "INTERNAL_REFUTATION" &&
                !assessment.internallySupported &&
                assessment.confidence < 0.1
            ) {
                // Adjust the internal candidate representation and reduce saliency.
                this.agent.assumptionVerifier.refuteAndCorrect(bestCandidate, contextSDR);
                bestScore *= assessment.confidence;
            }
        }

        if (bestScore > ignitionThreshold) {
            // Divisive Lateral Inhibition: Suppress all competing candidate states
            for (const [modName, cand] of this.candidates.entries()) {
              if (modName !== winningModule) {
                cand.momentum = Math.max(0.2, cand.momentum * (1.0 - 0.4 * bestScore));
              }
            }

            // Synergistic Intelligence Application: Bitwise Liquid Time-Constant (LTC)
            const outState = SDR.acquire();
            Bitwise.bitwiseLiquidTimeConstant(bestCandidate.b, this.globalWorkspaceSDR.b, outState.b);
            outState.sparsify(30);

            // Compute Consciousness Continuity Index (Autocorrelation with previous conscious state)
            const prevSim = this.globalWorkspaceSDR.hybridSimilarity(outState);
            this.continuityIndex = 0.8 * this.continuityIndex + 0.2 * prevSim;

            this.globalWorkspaceSDR.copyFrom(outState);

            // Record into episodic conscious trace buffer
            if (this.episodicTrace.length >= this.maxTraceLength) {
              const old = this.episodicTrace.shift();
              if (old && old.sdr) SDR.release(old.sdr);
            }
            this.episodicTrace.push({
              module: winningModule,
              sdr: outState.clone(),
              score: bestScore,
              timestamp: Date.now()
            });

            SDR.release(outState);

            const winner = this.candidates.get(winningModule);
            if (winner) {
              winner.staleCount = 0;
              winner.momentum = Math.min(2.5, (winner.momentum || 1.0) + 0.3);
              winner.refractory = 0.6; // Incur refractory period to allow dynamic module alternation
            } else if (winningModule && winningModule.includes("+")) {
              // Update all constituent modules in the winning coalition
              const parts = winningModule.split("+");
              for (const part of parts) {
                const cMod = this.candidates.get(part);
                if (cMod) {
                  cMod.staleCount = 0;
                  cMod.momentum = Math.min(2.5, (cMod.momentum || 1.0) + 0.3);
                  cMod.refractory = 0.5;
                }
              }
            }

            let consciousThoughtSentence = "";
            if (this.agent && this.agent.graph) {
              let groundedConcept = null;
              // 1. Goal-Anchored Conscious Workspace Focus (Prevents dictionary hallucinations)
              const activeGoal = (this.agent.metaprocess?.goalManager || this.agent.goalManager)?.getCurrentGoal()?.desc;
              if (activeGoal) {
                groundedConcept = typeof this.agent.thoughtChain?.constructor?.distillCoreConcept === "function"
                  ? this.agent.thoughtChain.constructor.distillCoreConcept(activeGoal)
                  : activeGoal.split(/\s+/).slice(-2).join(" ");
              }

              // 2. Candidate concept from winning module or coalition
              if (!groundedConcept) {
                const cand = this.candidates.get(winningModule);
                if (cand?.concept && typeof cand.concept === "string" && !cand.concept.includes("+") && !cand.concept.includes("Module") && !cand.concept.includes("Engine")) {
                  groundedConcept = cand.concept;
                } else if (winningModule && winningModule.includes("+")) {
                  const parts = winningModule.split("+");
                  for (const part of parts) {
                    const pCand = this.candidates.get(part);
                    if (pCand?.concept && typeof pCand.concept === "string" && !pCand.concept.includes("Module") && !pCand.concept.includes("Engine")) {
                      groundedConcept = pCand.concept;
                      break;
                    }
                  }
                }
              }

              // 3. Fallback: retrieve most recently activated concept from activeNodeSet (working attention only)
              if (!groundedConcept && this.agent.graph.activeNodeSet && this.agent.graph.activeNodeSet.size > 0) {
                const actIds = Array.from(this.agent.graph.activeNodeSet);
                for (let i = actIds.length - 1; i >= 0; i--) {
                  const actNode = this.agent.graph.nodes.get(actIds[i]);
                  if (actNode && actNode.lbl && !actNode.lbl.includes("Module") && !actNode.lbl.includes("Engine") && !actNode.lbl.startsWith("tool:") && actNode.lbl.split(/\s+/).length <= 3) {
                    groundedConcept = actNode.lbl;
                    break;
                  }
                }
              }

              // 4. Anti-rumination with fixed nodes.get lookup, POS/nominal hygiene, and orthogonal novelty repulsion
              if (!this._recentGroundedConcepts) this._recentGroundedConcepts = [];
              const recentSlice = this._recentGroundedConcepts.slice(-4);
              const isRepeating = Boolean(groundedConcept) && (
                (this._recentGroundedConcepts.length >= 2 && this._recentGroundedConcepts.slice(-2).every(c => c === groundedConcept)) ||
                recentSlice.filter(c => c === groundedConcept).length >= 2
              );
              if (isRepeating) {
                const gId = typeof this.agent.graph.findId === "function" ? this.agent.graph.findId(groundedConcept) : Sys.hash(groundedConcept.toLowerCase());
                const gNode = gId ? this.agent.graph.nodes.get(gId) : null;
                const neighborPool = [];
                if (gNode && gNode.oIds && gNode.oIds.length > 0) {
                  for (const nId of gNode.oIds) {
                    const neighbor = this.agent.graph.nodes.get(nId);
                    if (neighbor) neighborPool.push(neighbor);
                  }
                }
                if (neighborPool.length === 0 && this.agent.graph.activeNodeSet?.size > 0) {
                  let scanned = 0;
                  for (const actId of this.agent.graph.activeNodeSet) {
                    if (scanned++ >= 24) break;
                    const actNode = this.agent.graph.nodes.get(actId);
                    if (actNode) neighborPool.push(actNode);
                  }
                }

                let bestNeighbor = null;
                let bestNoveltyScore = -Infinity;
                for (const neighbor of neighborPool) {
                  const nLbl = neighbor?.lbl ? neighbor.lbl.trim() : "";
                  if (!nLbl || nLbl.toLowerCase() === groundedConcept.toLowerCase()) continue;
                  if (nLbl.includes("Module") || nLbl.includes("Engine") || nLbl.startsWith("tool:") || nLbl.startsWith("file:")) continue;
                  if (nLbl.split(/\s+/).length > 4) continue;
                  if (!NaturalLanguageSynthesizer._isValidNominalConcept(nLbl)) continue;

                  const recentHit = this._recentGroundedConcepts.includes(nLbl);
                  let maskOverlap = 0;
                  if (neighbor.sdr && this._recentAttractorMask) {
                    const nPop = typeof neighbor.sdr.popcount === "function" ? neighbor.sdr.popcount() : Bitwise.popcount256(neighbor.sdr.b, 0);
                    if (nPop > 0) {
                      maskOverlap = Bitwise.popcountAnd(neighbor.sdr.b, this._recentAttractorMask.b) / nPop;
                    }
                  }
                  const degreeBonus = Math.min(0.25, ((neighbor.oIds?.length || 0) * 0.04));
                  const score = (recentHit ? -1.5 : 1.0) - maskOverlap + degreeBonus;
                  if (score > bestNoveltyScore) {
                    bestNoveltyScore = score;
                    bestNeighbor = nLbl;
                  }
                }
                if (bestNeighbor) {
                  groundedConcept = bestNeighbor;
                }
              }
              if (groundedConcept) {
                this._recentGroundedConcepts.push(groundedConcept);
                if (this._recentGroundedConcepts.length > 8) this._recentGroundedConcepts.shift();
                if (this._recentAttractorMask) {
                  const selId = typeof this.agent.graph.findId === "function" ? this.agent.graph.findId(groundedConcept) : Sys.hash(groundedConcept.toLowerCase());
                  const selNode = selId ? this.agent.graph.nodes.get(selId) : null;
                  const selSDR = selNode?.sdr || SDR.simHash(groundedConcept);
                  if (this._recentGroundedConcepts.length <= 1) {
                    this._recentAttractorMask.copyFrom(selSDR);
                  } else {
                    for (let wi = 0; wi < 8; wi++) {
                      // Retain saturated subspace bits across recent cycle while gradually rotating via blend
                      this._recentAttractorMask.b[wi] = (this._recentAttractorMask.b[wi] | selSDR.b[wi]) >>> 0;
                    }
                    this._recentAttractorMask.sparsify(48);
                  }
                  if (!selNode?.sdr) SDR.release(selSDR);
                }
              }

              const seedTopic = groundedConcept || "adaptive cognition";

              // Global workspace narration is an ephemeral conscious trace, not
              // semantic evidence. Use the synthesizer's strict grounding path:
              // it may cite verified graph relations or state that evidence is
              // missing, but it must not fill gaps with generic fallback concepts.
              consciousThoughtSentence = NaturalLanguageSynthesizer.synthesizeFromGrammaticalCloud(
                seedTopic,
                this.agent.graph,
                { domain: "global_workspace", focalContext: seedTopic, strictGrounding: true },
              );
              // The thought remains visible in SYS_LOG / scratchpad and the
              // workspace SDR + episodic trace. Do not crystallize generated
              // narration as a high-belief semantic fact.
            }

            const nowIgnition = Date.now();
            const canonicalModuleKey = winningModule && winningModule.includes("+")
              ? winningModule.split("+").sort().join("+")
              : String(winningModule || "");
            const normalizedThought = String(consciousThoughtSentence || "")
              .replace(/\s+/g, " ")
              .trim()
              .toLowerCase();
            const ignitionKey = `${canonicalModuleKey}::${normalizedThought}`;
            const lastIgnitionAt = this._recentIgnitionKeys.get(ignitionKey);
            const isDuplicateIgnition =
              Number.isFinite(lastIgnitionAt) &&
              (nowIgnition - lastIgnitionAt) < this.ignitionLogDedupeMs;

            if (!isDuplicateIgnition) {
              this._recentIgnitionKeys.set(ignitionKey, nowIgnition);
              if (this._recentIgnitionKeys.size > 64) {
                for (const [k, ts] of this._recentIgnitionKeys.entries()) {
                  if (nowIgnition - ts >= this.ignitionLogDedupeMs) {
                    this._recentIgnitionKeys.delete(k);
                  }
                }
                while (this._recentIgnitionKeys.size > 64) {
                  const oldestKey = this._recentIgnitionKeys.keys().next().value;
                  this._recentIgnitionKeys.delete(oldestKey);
                }
              }

              bus.emit("SYS_LOG", {
                type: "META",
                msg: `Global Workspace: Ignition in '${winningModule}' (${consciousThoughtSentence || "Conscious ignition active"}).`
              });

              const ignitionSentence = `Global Workspace Ignition: Ignited conscious state in module '${winningModule}' (Ignition Score: ${bestScore.toFixed(3)}, Continuity Index: ${this.continuityIndex.toFixed(3)}). ${consciousThoughtSentence ? `Content: "${consciousThoughtSentence}"` : ""}`.trim();
              ThoughtLogger.appendScratchpad(ignitionSentence).catch(() => {});
            }

            this.broadcast();
        }
    }

    // Deterministic release of all temporary coalition candidate SDRs
    for (const item of scoredList) {
      if (item.isCoalition && item.candidate?.sdr && item.candidate.isTemporaryCoalition) {
        SDR.release(item.candidate.sdr);
      }
    }
    
    // Cleanup old/stale candidates
    for (const [moduleName, candidate] of this.candidates.entries()) {
        if (candidate.staleCount > 10) {
            SDR.release(candidate.sdr);
            this.candidates.delete(moduleName);
        }
    }

    return winningModule;
  }

  /**
   * Dynamic Multi-Module Coalitional Assembly (Cell Assembly Synchronization):
   * Identifies mutually reinforcing, co-active representations across distinct modules
   * and binds them into a unified coalitional workspace representation.
   * @param {Array<{ moduleName: string, candidate: Object, rawSaliency: number }>} scoredList
   * @param {number} maxCoalitions
   * @returns {Array<Object>}
   */
  formCoalitions(scoredList, maxCoalitions = 3) {
    if (!scoredList || scoredList.length < 2) return [];

    const coalitions = [];
    const n = scoredList.length;

    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) {
        const a = scoredList[i];
        const b = scoredList[j];
        if (!a.candidate?.sdr || !b.candidate?.sdr) continue;
        if (a.rawSaliency < 0.20 || b.rawSaliency < 0.20) continue;

        // Compute cross-module phase synchrony / semantic resonance
        const resonance = a.candidate.sdr.hybridSimilarity(b.candidate.sdr);
        const disson = Bitwise.bitwiseCognitiveDissonance(a.candidate.sdr.b, b.candidate.sdr.b);

        // Discard mutually dissonant/contradictory pairs
        if (disson > 0.65) continue;

        // Coalitional synergy bonus: Boosted when modules exhibit harmonic alignment
        const synergyMultiplier = 0.55 + 0.45 * resonance;
        const coalSaliency = (a.rawSaliency + b.rawSaliency) * synergyMultiplier;

        // Synthesize coalitional SDR via VSA bundling with 30-bit sparsity
        const coalSdr = SDR.bundle([a.candidate.sdr, b.candidate.sdr], 0.30);
        const coalName = `${a.moduleName}+${b.moduleName}`;

        coalitions.push({
          moduleName: coalName,
          constituentModules: [a.moduleName, b.moduleName],
          candidate: {
            sdr: coalSdr,
            priority: (a.candidate.priority + b.candidate.priority) * 0.5,
            staleCount: 0,
            momentum: (a.candidate.momentum + b.candidate.momentum) * 0.5,
            refractory: 0.0,
            isTemporaryCoalition: true
          },
          rawSaliency: coalSaliency,
          isCoalition: true
        });

        if (coalitions.length >= maxCoalitions) break;
      }
      if (coalitions.length >= maxCoalitions) break;
    }

    return coalitions;
  }

  broadcast() {
      bus.emit("GLOBAL_WORKSPACE_UPDATE", {
          sdr: this.globalWorkspaceSDR,
          continuity: this.continuityIndex
      });
      
      if (this.agent && this.agent.ctxSDR) {
          this.agent.ctxSDR.blendMut(this.globalWorkspaceSDR, 0.4);
      }

      // Interconnect with Working Memory
      if (this.agent && this.agent.workingMemory && typeof this.agent.workingMemory.recordConsciousThought === "function") {
          this.agent.workingMemory.recordConsciousThought(this.globalWorkspaceSDR);
      } else if (this.agent && this.agent.workingMemory && this.agent.workingMemory.contextSDR) {
          this.agent.workingMemory.contextSDR.blendMut(this.globalWorkspaceSDR, 0.25);
      }

      // Interconnect with Goal Manager
      if (this.agent && this.agent.goalManager && typeof this.agent.goalManager.recordWorkspaceIgnition === "function") {
          const winningModule = this.episodicTrace.length > 0 ? this.episodicTrace[this.episodicTrace.length - 1].module : "unknown";
          this.agent.goalManager.recordWorkspaceIgnition(winningModule, this.globalWorkspaceSDR);
      }

      // Interconnect with Active Inference
      if (this.agent && this.agent.activeInference && typeof this.agent.activeInference.setGoalPreference === "function") {
          if (!this.agent.goalManager || !this.agent.goalManager.getCurrentGoal()) {
              this.agent.activeInference.setGoalPreference(this.globalWorkspaceSDR);
          }
      }

      // Cognitive Coherence Feedback: Conscious ignition reinforces structural coherence when consistent
      if (this.agent) {
          const unresolved = typeof this.agent.cognition?._collectConflictState === "function"
              ? (this.agent.cognition._collectConflictState().unresolvedCount || 0)
              : 0;
          if (unresolved === 0) {
              this.agent.coherence = Math.min(0.98, (this.agent.coherence || 0.5) + 0.01);
          }
      }
  }

  _evaluateStructuralCoherence(sdr) {
      if (!sdr || !sdr.b) return 0;
      const pop = sdr.popcount();
      if (pop === 0) return 0;
      // Evaluate entropy stability (ideal sparsity is ~24-32 bits in 256-bit SDR)
      const targetSparsity = 32;
      const sparsityRatio = Math.min(pop, targetSparsity) / Math.max(pop, targetSparsity);
      const entropy = sdr.entropy ? sdr.entropy() : 0.5;
      const entropyCoherence = 1.0 - Math.abs(entropy - 0.45);

      // Spectral dispersion across 8 32-bit registers
      let nonZeroRegisters = 0;
      let bitAdjacency = 0;
      for (let i = 0; i < sdr.b.length; i++) {
          if (sdr.b[i] !== 0) nonZeroRegisters++;
          bitAdjacency += Sys.pc32(sdr.b[i] & (sdr.b[i] << 1));
      }
      const dispersionScore = nonZeroRegisters / 8.0;
      const correlation = bitAdjacency / Math.max(1, pop);

      return Math.max(0.0, Math.min(1.0, 0.35 * sparsityRatio + 0.35 * entropyCoherence + 0.15 * dispersionScore + 0.15 * (1.0 - correlation)));
  }
}

