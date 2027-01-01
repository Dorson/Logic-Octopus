/**
 * Bounded, read-only observer for selector -> thought-chain lineage.
 * This self-contained function is serializable by Playwright page.evaluate().
 */
export function installLiveCognitiveSelectorObserver(config = {}) {
  const root = typeof window !== "undefined" ? window : null;
  const app = root && root.Octopus;
  const capture = root && root.__liveCognitiveOutputTest;
  if (!app || !capture) return { installed: false, reason: "APP_OR_CAPTURE_UNAVAILABLE" };
  if (root.__liveCognitiveSelectorObserverInstalled) {
    const old = capture.cognitivePolicy && capture.cognitivePolicy.selectorTrace;
    return { installed: Boolean(old && old.installed), alreadyInstalled: true };
  }

  const selector = app.thoughtSelector;
  const chain = app.thoughtChain || app.focusedThoughtChain;
  const goals = app.metaprocess && app.metaprocess.goalManager || app.goalManager || null;
  const policy = capture.cognitivePolicy || (capture.cognitivePolicy = {});
  const limits = {
    events: Math.max(1, Math.min(1000, Number(config.maxEvents) || 256)),
    candidates: Math.max(1, Math.min(256, Number(config.maxCandidatesPerBatch) || 96)),
    ranked: Math.max(1, Math.min(128, Number(config.maxRankedCandidates) || 64)),
    seed: Math.max(40, Math.min(240, Number(config.maxSeedChars) || 180)),
  };
  const trace = {
    installed: false, limits,
    candidateBatches: [], graphFrontierScanBatches: [], evaluationBatches: [], cognitionManagerHypothesisEvaluations: [],
    cognitionManagerHypothesisCalls: [], selections: [], thoughtChains: [],
    metaTunerObservations: [],
    hookAvailability: {},
    droppedEvents: {
      candidateBatches: 0, graphFrontierScanBatches: 0, evaluationBatches: 0, cognitionManagerHypothesisEvaluations: 0,
      cognitionManagerHypothesisCalls: 0, selections: 0, thoughtChains: 0, metaTunerObservations: 0
    },
    droppedCandidates: { gathered: 0, evaluated: 0, scannedGraphNodes: 0 },
    provenanceMissingCount: 0, instrumentationErrors: [],
  };
  policy.selectorTrace = trace;

  const safe = (value, max = 180) => String(value == null ? "" : value).replace(/\u0000/g, "").slice(0, max);
  const number = value => Number.isFinite(value) ? Number(Number(value).toFixed(4)) : null;
  const seedOf = candidate => safe(candidate && (candidate.seed || candidate.concept || candidate.text), limits.seed);
  const keyOf = value => safe(value, limits.seed).trim().toLowerCase();
  const elapsed = () => {
    try { return Math.max(0, Math.round(performance.now() - (capture.startedAt || 0))); }
    catch { return null; }
  };
  const push = (name, value) => {
    if (trace[name].length >= limits.events) {
      trace.droppedEvents[name]++;
      return false;
    }
    trace[name].push(value);
    return true;
  };
  const activeGoals = () => (Array.isArray(goals && goals.goals) ? goals.goals : []).slice(0, 12).map(goal => ({
    id: safe(goal && goal.id, 100),
    description: safe(goal && goal.desc, 180),
    drive: safe(goal && goal.drive, 80),
    priority: number(goal && goal.priority),
    explicitUserTask: Boolean(goal && goal.isExplicitUserTask === true),
    suspended: Boolean(goal && goal.suspended === true),
  }));
  const divergenceTail = () => (Array.isArray(capture.sysLog) ? capture.sysLog : [])
    .filter(event => /divergence|context drift|task-context|geodesic|low resonance|misalign/i.test(String(event && event.msg || "")))
    .slice(-4).map(event => ({
      t: Number.isFinite(event.t) ? event.t : null,
      type: safe(event.type, 80),
      message: safe(event.msg, 260),
    }));
  const provenanceOf = candidate => {
    try {
      return selector && typeof selector.getCandidateProvenance === "function"
        ? selector.getCandidateProvenance(candidate) : null;
    } catch (error) {
      if (trace.instrumentationErrors.length < 20) trace.instrumentationErrors.push(safe(error && error.message || error));
      return null;
    }
  };
  const compactProvenance = p => p ? {
    candidateId: safe(p.candidateId, 120), batchId: safe(p.batchId, 120),
    candidateIndex: Number.isSafeInteger(p.candidateIndex) ? p.candidateIndex : null,
    source: safe(p.source, 80), producer: safe(p.producer, 100),
    taskId: p.taskId == null ? null : safe(p.taskId, 100),
    taskGoalId: p.taskGoalId == null ? null : safe(p.taskGoalId, 100),
    taskCount: Array.isArray(p.taskIds) ? p.taskIds.length : 0,
  } : {
    candidateId: null, batchId: null, candidateIndex: null, source: null,
    producer: null, taskId: null, taskGoalId: null, taskCount: 0,
  };
  const graphSupportOf = node => {
    if (!node || typeof node !== "object") return null;
    const ids = Array.isArray(node.oIds) ? node.oIds : [];
    const names = Array.isArray(node.oNames) ? node.oNames : [];
    const relations = Array.isArray(node.oRels) ? node.oRels : [];
    const relationTypes = relations.slice(0, 28).map(relation => safe(relation || "unspecified", 64));
    const graphNodes = app.graph && app.graph.nodes;
    return {
      nodeId: safe(node.id, 120),
      nodeLabel: safe(node.lbl, 120),
      activeGraphNode: Boolean(graphNodes && typeof graphNodes.get === "function" && graphNodes.get(node.id) === node),
      outgoingRelationCount: ids.length,
      outgoingRelationTypes: relationTypes,
      outgoingTargets: ids.slice(0, 8).map((id, index) => ({
        exists: Boolean(graphNodes && typeof graphNodes.has === "function" && graphNodes.has(id)),
        label: index < names.length ? safe(names[index], 100) : null,
        relation: index < relations.length ? safe(relations[index], 64) : null,
      })),
      truncatedTargetCount: Math.max(0, ids.length - 8),
    };
  };
  const structuredCausalHypothesisOf = candidate => {
    const value = candidate && candidate.structuredCausalHypothesis;
    if (!value || typeof value !== "object") return null;
    return {
      claimId: safe(value.claimId, 180),
      subject: safe(value.subject, 100),
      verb: safe(value.verb, 60),
      object: safe(value.object, 100),
      locator: safe(value.locator, 100),
      polarity: safe(value.polarity, 20),
      source: safe(value.source, 40),
      epistemicStatus: safe(value.epistemicStatus, 60),
      independentEvidence: value.independentEvidence === true,
    };
  };
  const provenanceBySeed = new Map();
  const scoreBySeed = new Map();
  const pendingSelections = [];
  let batchSeq = 0, evaluationSeq = 0, hypothesisCallSeq = 0, hypothesisEvaluationSeq = 0;
  let selectionSeq = 0, chainSeq = 0, graphScanSeq = 0;
  let activeGraphScanCapture = null;

  trace.hookAvailability = {
    selector: Boolean(selector),
    getCandidateProvenance: Boolean(selector && typeof selector.getCandidateProvenance === "function"),
    gatherCandidateInquiries: Boolean(selector && typeof selector.gatherCandidateInquiries === "function"),
    graphFrontierScan: Boolean(selector && (selector.agent?.graph?.nodes || app.graph?.nodes)),
    evaluateCandidateInquiries: Boolean(selector && typeof selector.evaluateCandidateInquiries === "function"),
    selectNextInquiry: Boolean(selector && typeof selector.selectNextInquiry === "function"),
    cognitionManagerHypothesis: Boolean(app.cognition && typeof app.cognition._generateHypothesis === "function"),
    thoughtChain: Boolean(chain),
    formulateThoughtChain: Boolean(chain && typeof chain.formulateThoughtChain === "function"),
    metaTunerRecordStep: Boolean(app.metaLearner?.dynamicMetaTuner &&
      typeof app.metaLearner.dynamicMetaTuner.recordStep === "function"),
  };

  // Attribute every meta-tuner update to its actual input path. This wrapper
  // records bounded before/after state and delegates exactly once; it does not
  // alter the evidence, entropy, metadata, or resulting parameters.
  if (trace.hookAvailability.metaTunerRecordStep) {
    const tuner = app.metaLearner.dynamicMetaTuner;
    const original = tuner.recordStep;
    tuner.recordStep = function(evidenceGain, entropyDelta, metadata = {}) {
      const before = {
        regime: safe(this.currentRegime, 80),
        usefulWorkThreshold: number(this.params?.usefulWorkThreshold),
        historyLength: Array.isArray(this.history) ? this.history.length : null,
        totalAdjustments: Number.isSafeInteger(this.totalAdjustments) ? this.totalAdjustments : null,
      };
      const result = original.call(this, evidenceGain, entropyDelta, metadata);
      try {
        push("metaTunerObservations", {
          t: elapsed(),
          source: typeof metadata?.status === "string" ? "EPISTEMIC_INQUIRY"
            : typeof metadata?.action === "string" ? "ACTION_EFFECT"
            : "OTHER",
          evidenceGain: number(evidenceGain),
          entropyDelta: number(entropyDelta),
          metadata: {
            status: safe(metadata?.status, 80),
            reportedStatus: safe(metadata?.reportedStatus, 80),
            type: safe(metadata?.type, 100),
            seed: safe(metadata?.seed, limits.seed),
            action: safe(metadata?.action, 100),
            surprise: number(metadata?.surprise),
          },
          before,
          after: {
            regime: safe(this.currentRegime, 80),
            usefulWorkThreshold: number(this.params?.usefulWorkThreshold),
            historyLength: Array.isArray(this.history) ? this.history.length : null,
            totalAdjustments: Number.isSafeInteger(this.totalAdjustments) ? this.totalAdjustments : null,
          },
        });
      } catch (error) {
        if (trace.instrumentationErrors.length < 20) {
          trace.instrumentationErrors.push(safe(error && error.message || error));
        }
      }
      return result;
    };
  }

  if (trace.hookAvailability.gatherCandidateInquiries) {
    const original = selector.gatherCandidateInquiries;
    selector.gatherCandidateInquiries = function(...args) {
      const graph = this.agent?.graph || app.graph || null;
      const graphNodes = graph?.nodes || null;
      const activeNodeSet = graph?.activeNodeSet || null;
      const useActiveNodeSet = Boolean(activeNodeSet && activeNodeSet.size > 0);
      const scanSource = useActiveNodeSet ? activeNodeSet : graphNodes;
      const scanMethodName = useActiveNodeSet ? "values" : "keys";
      const scanRows = [];
      const structuredHypothesisByNode = new Map();
      const knowledge = this.agent?.knowledge || app.knowledge || null;
      const hypothesisMethodName = "getActiveStructuredCausalHypothesisForNode";
      const originalHypothesisMethod = knowledge && knowledge[hypothesisMethodName];
      const originalHypothesisDescriptor = knowledge
        ? Object.getOwnPropertyDescriptor(knowledge, hypothesisMethodName)
        : null;
      const originalScanMethod = scanSource && scanSource[scanMethodName];
      const originalScanDescriptor = scanSource
        ? Object.getOwnPropertyDescriptor(scanSource, scanMethodName)
        : null;
      const iteratorRestores = [];
      let hypothesisMethodPatched = false;
      let scanMethodPatched = false;

      const recordScanNode = id => {
        try {
          const node = graphNodes && typeof graphNodes.get === "function"
            ? graphNodes.get(id)
            : null;
          const relations = Array.isArray(node?.oIds) ? node.oIds : [];
          let liveNeighborCount = 0;
          for (const targetId of relations) {
            if (graphNodes && typeof graphNodes.has === "function" && graphNodes.has(targetId)) {
              liveNeighborCount++;
            }
          }
          const blfUsed = typeof node?.blf === "number" ? node.blf : 0.5;
          const curiosityUsed = typeof node?.curiosity === "number" ? node.curiosity : 0.3;
          const label = safe(node?.lbl, 120);
          scanRows.push({
            nodeId: safe(node?.id ?? id, 100),
            nodePresent: Boolean(node),
            nodeLabel: label,
            labelGate: Boolean(label) && !label.startsWith("tool:") && !label.startsWith("file:"),
            blfRaw: number(node?.blf),
            curiosityRaw: number(node?.curiosity),
            blfUsed,
            curiosityUsed,
            // Raw, policy-independent admission signals; the active rule is
            // reconstructed separately and the actual emitted candidate is recorded below.
            belowNeutralBeliefSignal: typeof node?.blf === "number" && node.blf < 0.5,
            explicitHighCuriositySignal:
              typeof node?.curiosity === "number" && node.curiosity > 0.45,
            neutralPriorWithoutHighCuriosity:
              blfUsed === 0.5 &&
              !(typeof node?.curiosity === "number" && node.curiosity > 0.45),
            outgoingRelationCount: relations.length,
            liveNeighborCount,
            hasLiveNeighbor: liveNeighborCount > 0,
            relationTypes: Array.isArray(node?.oRels) ? node.oRels.slice(0, 8).map(value => safe(value, 60)) : [],
          });
        } catch (error) {
          if (trace.instrumentationErrors.length < 20) {
            trace.instrumentationErrors.push("graph scan capture: " + safe(error && error.message || error));
          }
        }
      };
      const wrapIterator = iterator => {
        if (!iterator || typeof iterator.next !== "function" || iterator.__loGraphFrontierScanWrapped === true) {
          return iterator;
        }
        const originalNext = iterator.next;
        const oldDescriptor = Object.getOwnPropertyDescriptor(iterator, "next");
        try {
          Object.defineProperty(iterator, "next", {
            configurable: true,
            enumerable: oldDescriptor?.enumerable ?? false,
            writable: true,
            value: function(...nextArgs) {
              const next = originalNext.apply(this, nextArgs);
              if (activeGraphScanCapture && next && next.done !== true) recordScanNode(next.value);
              return next;
            },
          });
          Object.defineProperty(iterator, "__loGraphFrontierScanWrapped", {
            configurable: true,
            value: true,
          });
          iteratorRestores.push({ iterator, oldDescriptor });
        } catch (error) {
          if (trace.instrumentationErrors.length < 20) {
            trace.instrumentationErrors.push("graph iterator wrapper: " + safe(error && error.message || error));
          }
        }
        return iterator;
      };

      // Temporarily wrap the current iterator and the iterator factory used when
      // the rotating scan reaches its end. Each wrapper delegates once; all own
      // properties are restored before gatherCandidateInquiries returns.
      try {
        wrapIterator(this._graphScanIterator);
        if (scanSource && typeof originalScanMethod === "function") {
          Object.defineProperty(scanSource, scanMethodName, {
            configurable: true,
            enumerable: originalScanDescriptor?.enumerable ?? false,
            writable: true,
            value: function(...methodArgs) {
              return wrapIterator(originalScanMethod.apply(this, methodArgs));
            },
          });
          scanMethodPatched = true;
        }
        if (knowledge && typeof originalHypothesisMethod === "function") {
          Object.defineProperty(knowledge, hypothesisMethodName, {
            configurable: true,
            enumerable: originalHypothesisDescriptor?.enumerable ?? false,
            writable: true,
            value: function(node, ...methodArgs) {
              const hypothesis = originalHypothesisMethod.call(this, node, ...methodArgs);
              if (activeGraphScanCapture && node?.id != null) {
                structuredHypothesisByNode.set(String(node.id), Boolean(hypothesis));
              }
              return hypothesis;
            },
          });
          hypothesisMethodPatched = true;
        }
      } catch (error) {
        if (trace.instrumentationErrors.length < 20) {
          trace.instrumentationErrors.push("graph frontier instrumentation setup: " + safe(error && error.message || error));
        }
      }

      let result;
      activeGraphScanCapture = scanRows;
      try {
        result = original.apply(this, args);
      } finally {
        activeGraphScanCapture = null;
        if (hypothesisMethodPatched) {
          try {
            if (originalHypothesisDescriptor) {
              Object.defineProperty(knowledge, hypothesisMethodName, originalHypothesisDescriptor);
            } else {
              delete knowledge[hypothesisMethodName];
            }
          } catch (error) {
            if (trace.instrumentationErrors.length < 20) {
              trace.instrumentationErrors.push("restore hypothesis method: " + safe(error && error.message || error));
            }
          }
        }
        if (scanMethodPatched) {
          try {
            if (originalScanDescriptor) {
              Object.defineProperty(scanSource, scanMethodName, originalScanDescriptor);
            } else {
              delete scanSource[scanMethodName];
            }
          } catch (error) {
            if (trace.instrumentationErrors.length < 20) {
              trace.instrumentationErrors.push("restore graph iterator factory: " + safe(error && error.message || error));
            }
          }
        }
        for (const entry of iteratorRestores) {
          try {
            if (entry.oldDescriptor) {
              Object.defineProperty(entry.iterator, "next", entry.oldDescriptor);
            } else {
              delete entry.iterator.next;
            }
            delete entry.iterator.__loGraphFrontierScanWrapped;
          } catch (error) {
            if (trace.instrumentationErrors.length < 20) {
              trace.instrumentationErrors.push("restore graph iterator: " + safe(error && error.message || error));
            }
          }
        }
      }

      try {
        const list = Array.isArray(result) ? result : [];
        batchSeq++;
        provenanceBySeed.clear();
        scoreBySeed.clear();
        const graphCandidatesByNode = new Map();
        for (const candidate of list) {
          const provenance = provenanceOf(candidate);
          if (provenance && candidate?.node?.id != null && provenance.producer === "GRAPH_FRONTIER") {
            graphCandidatesByNode.set(String(candidate.node.id), {
              seed: seedOf(candidate),
              type: safe(candidate && (candidate.type || candidate.inquiryType), 100),
              hasStructuredCausalHypothesis: Boolean(candidate.structuredCausalHypothesis) ||
                candidate.type === "CAUSAL_TEST",
            });
          }
        }
        for (const row of scanRows) {
          const id = String(row.nodeId);
          const candidate = graphCandidatesByNode.get(id) || null;
          const hasStructuredCausalHypothesis =
            structuredHypothesisByNode.get(id) === true ||
            Boolean(candidate && candidate.hasStructuredCausalHypothesis);
          const hasCandidateAdmissionSignal =
            row.belowNeutralBeliefSignal ||
            row.explicitHighCuriositySignal ||
            hasStructuredCausalHypothesis;
          // This is a counterfactual eligibility label for the proposed rule;
          // row.admitted always records what the checked-out build actually emitted.
          const admissionEligible = row.nodePresent && row.labelGate &&
            hasCandidateAdmissionSignal &&
            (hasStructuredCausalHypothesis || row.hasLiveNeighbor);
          row.hasStructuredCausalHypothesis = hasStructuredCausalHypothesis;
          row.neutralPriorNode = row.neutralPriorWithoutHighCuriosity &&
            !hasStructuredCausalHypothesis;
          row.candidateAdmissionSignal = hasCandidateAdmissionSignal;
          row.admissionEligible = admissionEligible;
          row.admitted = Boolean(candidate);
          row.candidate = candidate ? { seed: candidate.seed, type: candidate.type } : null;
          row.outcome = candidate ? "ADMITTED"
            : !row.nodePresent ? "NODE_MISSING"
            : !row.labelGate ? "LABEL_FILTERED"
            : !hasCandidateAdmissionSignal ? "NO_BELOW_NEUTRAL_OR_EXPLICIT_CURIOSITY_SIGNAL"
            : !(hasStructuredCausalHypothesis || row.hasLiveNeighbor)
              ? "NO_HYPOTHESIS_OR_LIVE_NEIGHBOR"
              : "ELIGIBLE_NOT_EMITTED_POSSIBLE_DUPLICATE_SEED";
        }

        const descriptors = [];
        const count = Math.min(list.length, limits.candidates);
        for (let i = 0; i < count; i++) {
          const candidate = list[i];
          const provenance = provenanceOf(candidate);
          const seed = keyOf(seedOf(candidate));
          if (provenance && seed) provenanceBySeed.set(seed, provenance);
          else trace.provenanceMissingCount++;
          descriptors.push({
            ...compactProvenance(provenance),
            seed: seedOf(candidate),
            type: safe(candidate && (candidate.type || candidate.inquiryType), 100),
            graphSupport: graphSupportOf(candidate && candidate.node),
            structuredCausalHypothesis: structuredCausalHypothesisOf(candidate),
          });
        }
        trace.droppedCandidates.gathered += Math.max(0, list.length - count);
        trace.droppedCandidates.scannedGraphNodes += Math.max(0, scanRows.length - limits.candidates);
        push("graphFrontierScanBatches", {
          observationId: "graph-scan:" + (++graphScanSeq),
          t: elapsed(),
          scanSource: useActiveNodeSet ? "ACTIVE_NODE_SET" : "GRAPH_NODE_MAP",
          scannedNodeCount: scanRows.length,
          eligibleNodeCount: scanRows.filter(row => row.admissionEligible).length,
          neutralPriorNodeCount: scanRows.filter(row => row.neutralPriorNode && row.hasLiveNeighbor).length,
          neutralPriorAdmittedCount: scanRows.filter(row =>
            row.neutralPriorNode && row.hasLiveNeighbor && row.admitted
          ).length,
          belowNeutralBeliefNodeCount: scanRows.filter(row => row.belowNeutralBeliefSignal).length,
          belowNeutralBeliefAdmittedCount: scanRows.filter(row =>
            row.belowNeutralBeliefSignal && row.admitted
          ).length,
          explicitHighCuriosityNodeCount: scanRows.filter(row => row.explicitHighCuriositySignal).length,
          explicitHighCuriosityAdmittedCount: scanRows.filter(row =>
            row.explicitHighCuriositySignal && row.admitted
          ).length,
          structuredHypothesisAdmittedCount: scanRows.filter(row =>
            row.hasStructuredCausalHypothesis && row.admitted
          ).length,
          admittedCandidateCount: scanRows.filter(row => row.admitted).length,
          nodes: scanRows.slice(0, limits.candidates),
        });
        push("candidateBatches", {
          observationId: "gather:" + batchSeq, t: elapsed(),
          batchId: descriptors.find(item => item.batchId)?.batchId || null,
          candidateCount: list.length, sampledCandidateCount: descriptors.length,
          truncatedCandidateCount: Math.max(0, list.length - descriptors.length),
          candidates: descriptors, activeGoals: activeGoals(),
        });
      } catch (error) {
        if (trace.instrumentationErrors.length < 20) trace.instrumentationErrors.push(safe(error && error.message || error));
      }
      return result;
    };
  }

  if (trace.hookAvailability.evaluateCandidateInquiries) {
    const original = selector.evaluateCandidateInquiries;
    selector.evaluateCandidateInquiries = function(candidates, ...args) {
      const result = original.call(this, candidates, ...args);
      try {
        const list = Array.isArray(result) ? result : [];
        evaluationSeq++;
        const directCandidates = Array.isArray(candidates)
          ? candidates.filter(candidate =>
              candidate && candidate.type === "CAUSAL_TEST" &&
              /^Investigate relationship between /i.test(String(candidate.seed || "")))
          : [];
        if (directCandidates.length) {
          hypothesisEvaluationSeq++;
          const directRows = directCandidates.slice(0, limits.ranked).map(candidate => {
            const seed = seedOf(candidate);
            const evaluated = list.find(item => keyOf(seedOf(item)) === keyOf(seed)) || null;
            return {
              input: {
                seed,
                type: safe(candidate.type, 100),
                concept: safe(candidate.concept, 120),
                graphSupport: graphSupportOf(candidate.node),
                structuredCausalHypothesis: structuredCausalHypothesisOf(candidate),
              },
              evaluation: evaluated ? {
                type: safe(evaluated.type, 100),
                compositeScore: number(evaluated.compositeScore),
                expectedEvidenceGain: number(evaluated.expectedEvidenceGain),
                epistemicUncertainty: number(evaluated.epistemicUncertainty),
                curiosityDrive: number(evaluated.curiosityDrive),
                verificationYield: number(evaluated.verificationYield),
                goalAlignment: number(evaluated.goalAlignment),
                taskContextAlignment: number(evaluated.taskContextAlignment),
                circularityScore: number(evaluated.circularityScore),
                circularityPenalty: number(evaluated.circularityPenalty),
                isMerelyInterestingAssociation: Boolean(evaluated.isMerelyInterestingAssociation),
                associationQualityNote: safe(evaluated.associationQualityNote, 160),
              } : null,
            };
          });
          push("cognitionManagerHypothesisEvaluations", {
            observationId: "cognition-hypothesis-evaluate:" + hypothesisEvaluationSeq,
            t: elapsed(),
            inputCandidateCount: directCandidates.length,
            evaluatedCandidateCount: directRows.filter(row => row.evaluation).length,
            evaluations: directRows,
            activeGoals: activeGoals(),
          });
        }
        const ranked = [];
        const count = Math.min(list.length, limits.ranked);
        for (let i = 0; i < count; i++) {
          const item = list[i];
          const seed = keyOf(seedOf(item));
          const p = provenanceBySeed.get(seed) || null;
          const mdl = item && item.mdlEval || {};
          const row = {
            rank: i + 1, ...compactProvenance(p),
            seed: seedOf(item), type: safe(item && item.type, 100),
            graphSupport: graphSupportOf(item && item.node),
            structuredCausalHypothesis: structuredCausalHypothesisOf(item),
            compositeScore: number(item && item.compositeScore),
            validationSampleCount: number(item && item.validationSampleCount),
            explorationBonus: number(item && item.explorationBonus),
            expectedEvidenceGain: number(item && item.expectedEvidenceGain),
            epistemicUncertainty: number(item && item.epistemicUncertainty),
            curiosityDrive: number(item && item.curiosityDrive),
            verificationYield: number(item && item.verificationYield),
            goalAlignment: number(item && item.goalAlignment),
            taskContextAlignment: number(item && item.taskContextAlignment),
            circularityScore: number(item && item.circularityScore),
            circularityPenalty: number(item && item.circularityPenalty),
            orthogonalOverlapPenalty: number(item && item.orthogonalOverlapPenalty),
            superficialPenaltyScale: number(item && item.superficialPenaltyScale),
            mdl: {
              policyId: safe(mdl.policyId, 80), efe: number(mdl.efe),
              compressionRatioPct: number(mdl.compressionRatioPct),
              semanticFidelityPct: number(mdl.semanticFidelityPct),
            },
          };
          ranked.push(row);
          if (seed) scoreBySeed.set(seed, row);
        }
        trace.droppedCandidates.evaluated += Math.max(0, list.length - count);
        push("evaluationBatches", {
          observationId: "evaluate:" + evaluationSeq, t: elapsed(),
          candidateCount: Array.isArray(candidates) ? candidates.length : null,
          evaluatedCount: list.length, sampledCandidateCount: ranked.length,
          contextProvided: Boolean(args[0] || app.ctxSDR),
          activeGoals: activeGoals(), rankedCandidates: ranked,
          truncatedCandidateCount: Math.max(0, list.length - ranked.length),
        });
      } catch (error) {
        if (trace.instrumentationErrors.length < 20) trace.instrumentationErrors.push(safe(error && error.message || error));
      }
      return result;
    };
  }

  if (trace.hookAvailability.cognitionManagerHypothesis) {
    const cognition = app.cognition;
    const original = cognition._generateHypothesis;
    cognition._generateHypothesis = function(...args) {
      const startedAt = performance.now();
      const started = elapsed();
      const evaluationCountBefore = hypothesisEvaluationSeq;
      const graphNodesBefore = app.graph && app.graph.nodes &&
        Number.isSafeInteger(app.graph.nodes.size) ? app.graph.nodes.size : null;
      const shiftsBefore = Number.isFinite(app.shifts) ? app.shifts : null;
      const goalCountBefore = Array.isArray(goals && goals.goals) ? goals.goals.length : null;
      const logLengthBefore = Array.isArray(capture.sysLog) ? capture.sysLog.length : 0;
      let result;
      let thrown = false;
      let errorMessage = null;
      try {
        result = original.apply(this, args);
        return result;
      } catch (error) {
        thrown = true;
        errorMessage = safe(error && error.message || error, 220);
        throw error;
      } finally {
        const graphNodesAfter = app.graph && app.graph.nodes &&
          Number.isSafeInteger(app.graph.nodes.size) ? app.graph.nodes.size : null;
        const shiftsAfter = Number.isFinite(app.shifts) ? app.shifts : null;
        const goalCountAfter = Array.isArray(goals && goals.goals) ? goals.goals.length : null;
        const newEvents = Array.isArray(capture.sysLog) ? capture.sysLog.slice(logLengthBefore) : [];
        push("cognitionManagerHypothesisCalls", {
          observationId: "cognition-hypothesis-call:" + (++hypothesisCallSeq),
          tStart: started,
          tEnd: elapsed(),
          durationMs: number(performance.now() - startedAt),
          argumentCount: args.length,
          directCandidateEvaluationDelta: hypothesisEvaluationSeq - evaluationCountBefore,
          graphNodesBefore,
          graphNodesAfter,
          graphNodeDelta: Number.isSafeInteger(graphNodesBefore) && Number.isSafeInteger(graphNodesAfter)
            ? graphNodesAfter - graphNodesBefore : null,
          shiftsBefore: number(shiftsBefore),
          shiftsAfter: number(shiftsAfter),
          shiftDelta: Number.isFinite(shiftsBefore) && Number.isFinite(shiftsAfter)
            ? shiftsAfter - shiftsBefore : null,
          goalCountBefore,
          goalCountAfter,
          emittedEvents: newEvents.slice(-8).map(event => ({
            t: Number.isFinite(event && event.t) ? event.t : null,
            type: safe(event && event.type, 80),
            message: safe(event && event.msg, 220),
          })),
          threw: thrown,
          error: errorMessage,
        });
      }
    };
  }

  if (trace.hookAvailability.selectNextInquiry) {
    const original = selector.selectNextInquiry;
    selector.selectNextInquiry = function(...args) {
      const result = original.apply(this, args);
      try {
        const inquiry = result && result.inquiry;
        const seed = safe(inquiry && inquiry.seed, limits.seed);
        const rawSeed = safe(inquiry && (inquiry.rawSeed || inquiry.seed), limits.seed);
        const p = (inquiry && provenanceOf(inquiry)) || provenanceBySeed.get(keyOf(rawSeed)) || null;
        const scores = scoreBySeed.get(keyOf(rawSeed)) || scoreBySeed.get(keyOf(seed)) || null;
        const message = (Array.isArray(capture.sysLog) ? capture.sysLog : [])
          .filter(event => event && event.type === "THK_SELECT").slice(-3).map(event => String(event.msg || "")).join("\n");
        const thresholdMatch = message.match(/dynamic threshold\s+([0-9.]+)/i);
        const selected = result && result.hasUsefulWork === true && inquiry ? {
          ...compactProvenance(p), seed, rawSeed,
          type: safe(inquiry.type, 100),
          compositeScore: number(inquiry.compositeScore),
          validationSampleCount: number(scores && scores.validationSampleCount !== undefined ? scores.validationSampleCount : inquiry.validationSampleCount),
          explorationBonus: number(scores && scores.explorationBonus !== undefined ? scores.explorationBonus : inquiry.explorationBonus),
          expectedEvidenceGain: number(scores && scores.expectedEvidenceGain !== undefined ? scores.expectedEvidenceGain : inquiry.expectedEvidenceGain),
          epistemicUncertainty: number(scores && scores.epistemicUncertainty !== undefined ? scores.epistemicUncertainty : inquiry.epistemicUncertainty),
          curiosityDrive: number(scores && scores.curiosityDrive !== undefined ? scores.curiosityDrive : inquiry.curiosityDrive),
          verificationYield: number(scores && scores.verificationYield !== undefined ? scores.verificationYield : inquiry.verificationYield),
          goalAlignment: number(scores && scores.goalAlignment !== undefined ? scores.goalAlignment : inquiry.goalAlignment),
          taskContextAlignment: number(scores && scores.taskContextAlignment !== undefined ? scores.taskContextAlignment : inquiry.taskContextAlignment),
          circularityScore: number(scores && scores.circularityScore !== undefined ? scores.circularityScore : inquiry.circularityScore),
          circularityPenalty: number(scores && scores.circularityPenalty !== undefined ? scores.circularityPenalty : inquiry.circularityPenalty),
          orthogonalOverlapPenalty: number(scores && scores.orthogonalOverlapPenalty !== undefined ? scores.orthogonalOverlapPenalty : inquiry.orthogonalOverlapPenalty),
          superficialPenaltyScale: number(scores && scores.superficialPenaltyScale !== undefined ? scores.superficialPenaltyScale : inquiry.superficialPenaltyScale),
          mdl: scores ? scores.mdl : null,
          graphSupport: scores ? scores.graphSupport : graphSupportOf(inquiry && inquiry.node),
          structuredCausalHypothesis: structuredCausalHypothesisOf(scores || inquiry),
          evaluationRank: scores ? scores.rank : null,
        } : null;
        const selection = {
          selectionId: "selection:" + (++selectionSeq), t: elapsed(),
          hasUsefulWork: Boolean(result && result.hasUsefulWork === true),
          reason: safe(result && result.reason, 120),
          topScore: number(result && result.topScore),
          effectiveThresholdReported: thresholdMatch ? Number(thresholdMatch[1]) : null,
          configuredThreshold: number(this.minUsefulWorkThreshold),
          tunedThreshold: number(app.metaLearner && app.metaLearner.dynamicMetaTuner &&
            app.metaLearner.dynamicMetaTuner.params && app.metaLearner.dynamicMetaTuner.params.usefulWorkThreshold),
          homeostasisMode: safe(app.homeostasisEngine && app.homeostasisEngine.mode ||
            app.affectiveHomeostasisEngine && app.affectiveHomeostasisEngine.mode, 80),
          activeSubject: safe(app.dialogue && (app.dialogue.activeSubject || app.dialogue.currentSubject), 180),
          activeGoals: activeGoals(), divergenceSignals: divergenceTail(),
          selected, linkedChainId: null,
        };
        if (push("selections", selection) && selected) {
          pendingSelections.push({ selection, seed: keyOf(seed), rawSeed: keyOf(rawSeed) });
          if (pendingSelections.length > limits.events) pendingSelections.shift();
        }
      } catch (error) {
        if (trace.instrumentationErrors.length < 20) trace.instrumentationErrors.push(safe(error && error.message || error));
      }
      return result;
    };
  }

  if (trace.hookAvailability.formulateThoughtChain) {
    const original = chain.formulateThoughtChain;
    chain.formulateThoughtChain = function(premise, ...args) {
      const key = keyOf(premise);
      let pending = null;
      for (let i = pendingSelections.length - 1; i >= 0; i--) {
        const item = pendingSelections[i];
        if (!item.selection.linkedChainId && (item.seed === key || item.rawSeed === key)) {
          pending = item;
          break;
        }
      }
      const record = {
        observationId: "chain:" + (++chainSeq), tStart: elapsed(),
        premise: safe(premise, limits.seed),
        selectionId: pending ? pending.selection.selectionId : null,
        selectedCandidateId: pending && pending.selection.selected.candidateId || null,
        selectedBatchId: pending && pending.selection.selected.batchId || null,
        selectedSource: pending && pending.selection.selected.source || null,
        selectedProducer: pending && pending.selection.selected.producer || null,
        selectedSeed: pending && pending.selection.selected.seed || safe(premise, limits.seed),
        activeSubject: safe(app.dialogue && (app.dialogue.activeSubject || app.dialogue.currentSubject), 180),
        activeGoalsAtStart: activeGoals(),
        curiosityAtStart: number(app.curiosity), boredomAtStart: number(app.boredom),
        graphNodesBefore: app.graph && app.graph.nodes && Number.isSafeInteger(app.graph.nodes.size) ? app.graph.nodes.size : null,
        divergenceSignalsAtStart: divergenceTail(), completed: false,
      };
      push("thoughtChains", record);
      const originalResult = original.apply(this, [premise, ...args]);
      const complete = value => {
        try {
          record.completed = true; record.tEnd = elapsed();
          record.chainId = Number.isSafeInteger(value && value.chainId) ? value.chainId : null;
          record.success = Boolean(value && value.success === true);
          record.verificationStatus = safe(value && value.verificationStatus, 100);
          record.internalProgressScore = number(value && value.internalProgressScore);
          record.mindChangedCount = Number.isSafeInteger(value && value.mindChangedCount) ? value.mindChangedCount : null;
          record.toolsSelected = Array.isArray(value && value.toolsSelected) ? value.toolsSelected.slice(0, 12).map(tool => safe(tool, 80)) : [];
          record.conclusion = safe(value && value.conclusion, 360);
          record.nextSeed = safe(value && value.nextThoughtSeed, limits.seed);
          record.elapsedMs = number(value && value.elapsedMs);
          record.graphNodesAfter = app.graph && app.graph.nodes && Number.isSafeInteger(app.graph.nodes.size) ? app.graph.nodes.size : null;
          record.graphDelta = Number.isSafeInteger(record.graphNodesBefore) && Number.isSafeInteger(record.graphNodesAfter)
            ? record.graphNodesAfter - record.graphNodesBefore : null;
          record.activeGoalsAtCompletion = activeGoals();
          record.divergenceSignalsAtCompletion = divergenceTail();
          if (pending) pending.selection.linkedChainId = record.chainId;
        } catch (error) {
          if (trace.instrumentationErrors.length < 20) trace.instrumentationErrors.push(safe(error && error.message || error));
        }
      };
      const fail = error => {
        try {
          record.completed = true; record.failed = true; record.tEnd = elapsed();
          record.error = safe(error && error.message || error, 220);
          record.graphNodesAfter = app.graph && app.graph.nodes && Number.isSafeInteger(app.graph.nodes.size) ? app.graph.nodes.size : null;
          record.graphDelta = Number.isSafeInteger(record.graphNodesBefore) && Number.isSafeInteger(record.graphNodesAfter)
            ? record.graphNodesAfter - record.graphNodesBefore : null;
        } catch (captureError) {
          if (trace.instrumentationErrors.length < 20) trace.instrumentationErrors.push(safe(captureError && captureError.message || captureError));
        }
      };
      if (originalResult && typeof originalResult.then === "function") {
        originalResult.then(complete, fail);
        return originalResult;
      }
      complete(originalResult);
      return originalResult;
    };
  }

  // Core selector lineage remains usable even when an optional diagnostic
  // extension is unavailable in a particular runtime. The graph-frontier and
  // meta-tuner hooks have stricter requirements in the diagnostic summarizer.
  const coreHooks = [
    "selector", "getCandidateProvenance", "gatherCandidateInquiries",
    "evaluateCandidateInquiries", "selectNextInquiry",
    "cognitionManagerHypothesis", "thoughtChain", "formulateThoughtChain",
  ];
  trace.installed = coreHooks.every(name => trace.hookAvailability[name] === true);
  root.__liveCognitiveSelectorObserverInstalled = true;
  return { installed: trace.installed, hookAvailability: { ...trace.hookAvailability }, limits };
}
