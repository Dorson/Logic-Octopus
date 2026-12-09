import { chromium } from "playwright";

const baselineUrl = process.env.BASELINE_URL || "http://127.0.0.1:4183";
const candidateUrl = process.env.CANDIDATE_URL || "http://127.0.0.1:4178";
const reportPath = process.env.DELEGATED_HANDOFF_REPORT ||
  "artifacts/intelligence/delegated-task-handoff-browser-ab.json";

async function probe(browser, build, url) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  const pageErrors = [];
  page.on("pageerror", error => pageErrors.push(error.message));
  await page.goto(url, { waitUntil: "domcontentloaded", timeout: 60000 });
  await page.waitForFunction(
    () => Boolean(window.Octopus && window.Octopus._booted),
    null,
    { timeout: 180000 }
  );

  const observations = await page.evaluate(async () => {
    const [
      { PeerSwarm },
      { GoalManager },
      { ActionStreamEngine },
      { MetaprocessController },
      { ToolForge }
    ] = await Promise.all([
      import("/src/swarm.js"),
      import("/src/cognition/GoalManager.js"),
      import("/src/engine/ActionStreamEngine.js"),
      import("/src/cognition/MetaprocessManager.js"),
      import("/src/ToolForge.js")
    ]);

    // Verify the actual transport method places a pre-registered reqId on
    // the outgoing packet (not merely that a test stub accepted the argument).
    let outboundPacket = null;
    const outboundSwarm = Object.create(PeerSwarm.prototype);
    outboundSwarm.myId = "local-peer";
    outboundSwarm.identity = null;
    outboundSwarm.peers = new Map([["target-peer", { slotId: "slot-1" }]]);
    outboundSwarm.conns = new Map([["slot-1", {
      open: true,
      send(message) { outboundPacket = { peerId: "target-peer", message }; }
    }]]);
    outboundSwarm.bc = null;
    const dispatchedReqId = await outboundSwarm.delegateTask(
      {
        desc: "Find the public API documentation",
        tool: "web_search",
        args: "public API documentation"
      },
      "target-peer",
      "pre-registered-request"
    );

    const noRouteSwarm = Object.create(PeerSwarm.prototype);
    noRouteSwarm.myId = "local-peer";
    noRouteSwarm.identity = null;
    noRouteSwarm.peers = new Map();
    noRouteSwarm.conns = new Map();
    noRouteSwarm.bc = null;
    const noRouteRequestId = await noRouteSwarm.delegateTask(
      { desc: "Send with no route", tool: "web_search", args: "query" },
      "offline-peer",
      "offline-request"
    );

    const outboundRequest = {
      returnedRequestIdMatches: dispatchedReqId === "pre-registered-request",
      packetRequestIdMatches:
        outboundPacket?.message?.payload?.reqId === "pre-registered-request",
      packetTargetMatches: outboundPacket?.peerId === "target-peer",
      noRouteDoesNotReturnRequestId: noRouteRequestId === null
    };

    // The local meta-process must retry ordinary work but not work delegated
    // to another peer, whose originating sequence owns the retry decision.
    const retryPolicy = typeof MetaprocessController.prototype._shouldRetryExploitTask === "function"
      ? task => MetaprocessController.prototype._shouldRetryExploitTask.call({}, task)
      : task => Boolean(task && task.retryCount < 2);
    const retryPolicyResult = {
      delegatedTaskSkipped: !retryPolicy({
        retryCount: 0,
        delegatorId: "origin-peer",
        reqId: "req-delegated"
      }),
      localTaskRetainsRetry: retryPolicy({
        retryCount: 0,
        delegatorId: null,
        reqId: null
      }),
      retryBudgetStillBounded: !retryPolicy({ retryCount: 2 })
    };

    // Probe the receiver admission contract through the real GoalManager queue.
    const receiverReplies = [];
    const receiverAgent = {
      actionStream: {
        groundGoalToAction: desc => ({
          tool: "web_search",
          args: "grounded:" + desc
        })
      },
      swarm: null
    };
    const receiverManager = new GoalManager(receiverAgent);
    receiverManager.goals = [];
    receiverAgent.metaprocess = { goalManager: receiverManager };
    const receiverQueue = receiverManager.taskQueue;
    const receiver = Object.create(PeerSwarm.prototype);
    receiver.agent = receiverAgent;
    receiver.sendDelegationResponse = (...args) => receiverReplies.push(args);
    const incoming = {
      desc: "Find the public API documentation",
      priority: 8,
      goalId: "forged-local-goal",
      parentGoalId: "forged-parent",
      dependsOn: "forged-dependency",
      sequenceId: "forged-sequence",
      sequenceIndex: 99,
      argsTemplate: "Injected: {{PREVIOUS_RESULT}}",
      recoveryAttempts: 7,
      retryCount: 9,
      sdr: { untrusted: true }
    };
    let receiverAccepted = false;
    if (typeof receiver._acceptDelegatedTask === "function") {
      receiverAccepted = receiver._acceptDelegatedTask(incoming, "origin-peer", "req-in");
    } else {
      incoming.delegatorId = "origin-peer";
      incoming.reqId = "req-in";
      receiverQueue.unshift(incoming);
      receiverAccepted = true;
    }
    const admitted = receiverQueue[0] || null;
    const selectedTask = receiverManager.dequeueTask();
    const receiverAdmission = {
      accepted: receiverAccepted,
      queued: Boolean(admitted),
      hasExecutableTool: Boolean(admitted && typeof admitted.tool === "string" && admitted.tool),
      exactArgsPreserved: admitted?.args === "grounded:Find the public API documentation",
      correlationPreserved: admitted?.delegatorId === "origin-peer" && admitted?.reqId === "req-in",
      queueConsumerSelectsExecutable: Boolean(selectedTask && selectedTask.tool === "web_search"),
      peerCannotClaimLocalGoal: !("goalId" in (admitted || {})) && !("parentGoalId" in (admitted || {})),
      peerCannotInjectSequenceOrTemplate:
        !("sequenceId" in (admitted || {})) &&
        !("sequenceIndex" in (admitted || {})) &&
        !("argsTemplate" in (admitted || {})) &&
        !("dependsOn" in (admitted || {})),
      peerRetryAndSDRMetadataDiscarded:
        admitted?.retryCount === 0 &&
        !("recoveryAttempts" in (admitted || {})) &&
        !("sdr" in (admitted || {})),
      remotePriorityIsClamped: admitted?.priority === 5,
      explicitRejectedRequest: receiverReplies.some(reply => reply[0] === "req-in" && reply[3] === false)
    };

    // A full receiver queue must reject, not silently overflow or evict local plans.
    const fullReplies = [];
    const fullAgent = {
      actionStream: { groundGoalToAction: () => ({ tool: "web_search", args: "fallback" }) },
      swarm: null
    };
    const fullManager = new GoalManager(fullAgent);
    fullManager.maxTasks = 1;
    fullManager.taskQueue = [{ desc: "Existing local task", tool: "fs_list", args: "/" }];
    fullAgent.metaprocess = { goalManager: fullManager };
    const fullSwarm = Object.create(PeerSwarm.prototype);
    fullSwarm.agent = fullAgent;
    fullSwarm.sendDelegationResponse = (...args) => fullReplies.push(args);
    const fullQueueAccepted = fullSwarm._acceptDelegatedTask(
      { desc: "Additional delegated task", tool: "web_search", args: "query" },
      "origin-peer",
      "req-full"
    );
    const fullQueueRejection = {
      rejected: fullQueueAccepted === false,
      originalTaskPreserved:
        fullManager.taskQueue.length === 1 &&
        fullManager.taskQueue[0].desc === "Existing local task",
      explicitFailureSent: fullReplies.some(reply =>
        reply[0] === "req-full" && reply[1] === "origin-peer" && reply[3] === false
      )
    };

    // A peer may not inject a tool name that this agent has never registered.
    const invalidReplies = [];
    const invalidAgent = {
      actionStream: {
        groundGoalToAction: () => ({
          tool: "__unregistered_remote_tool__",
          args: "attacker-controlled"
        })
      },
      swarm: null
    };
    const invalidManager = new GoalManager(invalidAgent);
    invalidManager.goals = [];
    invalidAgent.metaprocess = { goalManager: invalidManager };
    const invalidSwarm = Object.create(PeerSwarm.prototype);
    invalidSwarm.agent = invalidAgent;
    invalidSwarm.sendDelegationResponse = (...args) => invalidReplies.push(args);
    const invalidTask = {
      desc: "Run an unavailable remote tool",
      tool: "__unregistered_remote_tool__",
      args: "attacker-controlled"
    };
    let invalidAccepted = false;
    if (typeof invalidSwarm._acceptDelegatedTask === "function") {
      invalidAccepted = invalidSwarm._acceptDelegatedTask(
        invalidTask,
        "untrusted-peer",
        "req-invalid"
      );
    } else {
      invalidTask.delegatorId = "untrusted-peer";
      invalidTask.reqId = "req-invalid";
      invalidManager.taskQueue.unshift(invalidTask);
      invalidAccepted = true;
    }
    const invalidDelegation = {
      accepted: invalidAccepted,
      queued: invalidManager.taskQueue.length > 0,
      toolWasRegistered: Boolean(ToolForge.registry?.has("__unregistered_remote_tool__")),
      explicitFailureResponse: invalidReplies.some(reply =>
        reply[0] === "req-invalid" &&
        reply[1] === "untrusted-peer" &&
        reply[3] === false
      )
    };

    // Exercise the actual ActionStreamEngine through a stubbed tool boundary.
    const sentResponses = [];
    const receiverRecoveryQueue = [];
    const actionAgent = {
      ctxSDR: null,
      workingMemory: null,
      metaprocess: {
        goalManager: {
          enqueueTask(...args) { receiverRecoveryQueue.push(args); }
        }
      },
      swarm: {
        sendDelegationResponse(reqId, peerId, result, success) {
          sentResponses.push({ reqId, peerId, result, success });
        }
      },
      ingest() {}
    };
    const stream = new ActionStreamEngine(actionAgent);
    stream._produceGoalOutcomeArtifact = async () => {};
    stream._ingestEmpiricalActionOutcome = () => {};
    const originalUse = ToolForge.use;
    let streamSuccess, streamFailure;
    try {
      ToolForge.use = async () => "Matched public reference; evidence payload from peer.";
      streamSuccess = await stream.executeActionStream({
        tool: "web_search",
        args: "API documentation",
        desc: "peer search success",
        delegatorId: "origin-peer",
        reqId: "req-run-success"
      }, null);

      ToolForge.use = async () => "Error: File not found at /delegated/input.txt";
      streamFailure = await stream.executeActionStream({
        tool: "fs_read",
        args: "/delegated/input.txt",
        desc: "peer file read failure",
        delegatorId: "origin-peer",
        reqId: "req-run-failure"
      }, null);
    } finally {
      ToolForge.use = originalUse;
    }

    const successReply = sentResponses.find(reply => reply.reqId === "req-run-success");
    const failureReply = sentResponses.find(reply => reply.reqId === "req-run-failure");
    const executionResponse = {
      successfulToolCallSucceeded: streamSuccess?.success === true,
      successReplyExact: Boolean(
        successReply &&
        successReply.peerId === "origin-peer" &&
        successReply.result === "Matched public reference; evidence payload from peer." &&
        successReply.success === true
      ),
      failureToolCallFailed: streamFailure?.success === false,
      failureReplyExact: Boolean(
        failureReply &&
        failureReply.peerId === "origin-peer" &&
        failureReply.result === "Error: File not found at /delegated/input.txt" &&
        failureReply.success === false
      ),
      receiverDidNotScheduleDuplicateRecovery: receiverRecoveryQueue.length === 0,
      receiverRecoveryQueueCount: receiverRecoveryQueue.length,
      responseCount: sentResponses.length
    };

    function buildGoalManager(sequenceIndex = 1) {
      const completed = [];
      const queuedFallbacks = [];
      const parent = {
        id: "parent-" + sequenceIndex,
        desc: "Parent research plan",
        sequenceId: "seq-" + sequenceIndex,
        lastToolResult: null,
        sequenceFailure: null,
        subGoals: []
      };
      const child = {
        id: "child-" + sequenceIndex,
        desc: "[DELEGATED to abcd] Search the reference",
        parentId: parent.id,
        sequenceId: parent.sequenceId,
        sequenceIndex,
        delegatedTool: "web_search",
        delegatedArgs: "public API documentation",
        delegatorId: "origin-peer",
        reqId: "req-parent-" + sequenceIndex,
        sdr: null,
        priority: 2
      };
      const manager = new GoalManager({
        swarm: {
          sendDelegationResponse(...args) { completed.push({ echo: args }); }
        },
        actionStream: {
          groundGoalToAction: () => ({ tool: "web_search", args: "fallback query" })
        }
      });
      manager.requestSave = () => {};
      manager.goals = [parent, child];
      manager.completeGoal = async (target, force) => {
        completed.push({
          completed: true,
          target,
          force,
          childDelegatorIdAtCompletion: child.delegatorId,
          childReqIdAtCompletion: child.reqId
        });
        manager.goals = manager.goals.filter(goal => goal.id !== child.id);
      };
      manager.enqueueTask = (...args) => queuedFallbacks.push(args);
      return { manager, parent, child, completed, queuedFallbacks };
    }

    const successScenario = buildGoalManager(1);
    const successHandled = successScenario.manager.handleDelegationResponse(
      "req-parent-1",
      "Exact output from remote peer",
      true,
      "origin-peer"
    );
    const successfulHandoff = {
      responseHandled: successHandled !== false,
      parentResultExact: Boolean(
        successScenario.parent.lastToolResult &&
        successScenario.parent.lastToolResult.result === "Exact output from remote peer" &&
        successScenario.parent.lastToolResult.sequenceId === "seq-1" &&
        successScenario.parent.lastToolResult.sequenceIndex === 1
      ),
      childCompleted: !successScenario.manager.goals.some(goal => goal.id === "child-1"),
      delegationMetadataClearedBeforeCompletion: successScenario.completed.some(item =>
        item.completed &&
        item.childDelegatorIdAtCompletion === null &&
        item.childReqIdAtCompletion === null
      ),
      noResponseEcho: !successScenario.completed.some(item => item.echo)
    };

    const eventScenario = buildGoalManager(1);
    window.dispatchEvent(new CustomEvent("swarm_delegation_res", {
      detail: {
        reqId: "req-parent-1",
        result: "Event-delivered peer output",
        success: true,
        peerId: "origin-peer"
      }
    }));
    const eventBridgeHandoff = {
      parentReceivedEventResult:
        eventScenario.parent.lastToolResult?.result === "Event-delivered peer output",
      childWasCompleted:
        !eventScenario.manager.goals.some(goal => goal.id === "child-1")
    };

    // Run the next local sequence step through the real ActionStreamEngine.
    // Its args template must receive the exact result returned by the peer.
    actionAgent.metaprocess.goalManager.goals = [successScenario.parent];
    let downstreamToolCall = null;
    const originalDownstreamUse = ToolForge.use;
    let downstreamOutcome = null;
    try {
      ToolForge.use = async (tool, args) => {
        downstreamToolCall = { tool, args };
        return "Summary created from peer result.";
      };
      downstreamOutcome = await stream.executeActionStream({
        tool: "math_calculate",
        args: "",
        argsTemplate: "Summarize: {{PREVIOUS_RESULT}}",
        desc: "Summarize the delegated evidence",
        parentGoalId: "parent-1",
        sequenceId: "seq-1",
        sequenceIndex: 2
      }, null);
    } finally {
      ToolForge.use = originalDownstreamUse;
    }
    const downstreamHandoff = {
      nextStepSucceeded: downstreamOutcome?.success === true,
      toolWasInvoked: downstreamToolCall?.tool === "math_calculate",
      exactPeerResultWasConsumed:
        downstreamToolCall?.args === "Summarize: Exact output from remote peer"
    };

    const unauthorizedScenario = buildGoalManager(1);
    const unauthorizedHandled = unauthorizedScenario.manager.handleDelegationResponse(
      "req-parent-1",
      "Spoofed result from another peer",
      true,
      "unexpected-peer"
    );
    const unauthorizedPeerResponse = {
      rejected: unauthorizedHandled === false,
      childRemainsActive: unauthorizedScenario.manager.goals.some(goal => goal.id === "child-1"),
      parentResultUnchanged: unauthorizedScenario.parent.lastToolResult === null,
      noCompletion: !unauthorizedScenario.completed.some(item => item.completed)
    };

    const missingIdentityScenario = buildGoalManager(1);
    const missingIdentityHandled = missingIdentityScenario.manager.handleDelegationResponse(
      "req-parent-1",
      "Result without authenticated peer identity",
      true
    );
    const missingPeerIdentity = {
      rejected: missingIdentityHandled === false,
      childRemainsActive: missingIdentityScenario.manager.goals.some(goal => goal.id === "child-1"),
      parentResultUnchanged: missingIdentityScenario.parent.lastToolResult === null,
      noCompletion: !missingIdentityScenario.completed.some(item => item.completed)
    };

    const failureScenario = buildGoalManager(1);
    const failureHandled = failureScenario.manager.handleDelegationResponse(
      "req-parent-1",
      "Error: remote peer unavailable",
      false,
      "origin-peer"
    );
    const fallback = failureScenario.queuedFallbacks[0] || null;
    const failedPeerRecovery = {
      responseHandled: failureHandled !== true,
      childRemainsActive: failureScenario.manager.goals.some(goal => goal.id === "child-1"),
      noFalseCompletion: !failureScenario.completed.some(item => item.completed),
      failureRecordedAtCorrectIndex:
        failureScenario.parent.sequenceFailure?.sequenceId === "seq-1" &&
        failureScenario.parent.sequenceFailure?.sequenceIndex === 1,
      localFallbackQueued: Boolean(fallback && fallback[1] === "web_search"),
      fallbackArgsPreserved: Boolean(fallback && fallback[2] === "public API documentation"),
      fallbackSequenceOwnershipPreserved: Boolean(
        fallback &&
        fallback[4]?.sequenceId === "seq-1" &&
        fallback[4]?.sequenceIndex === 1 &&
        fallback[4]?.parentGoalId === "parent-1"
      ),
      delegationPrefixRemoved: failureScenario.child.desc === "Search the reference",
      peerCorrelationCleared:
        failureScenario.child.delegatorId === null && failureScenario.child.reqId === null
    };

    // Model an extremely fast peer that replies synchronously inside dispatch.
    // The placeholder must exist before delegateTask sends the request.
    const raceManager = new GoalManager({});
    raceManager.requestSave = () => {};
    raceManager._logNewGoal = () => {};
    raceManager.enqueueGoalSequence = (_goal, steps) => steps.length;
    const raceParent = {
      id: "race-parent",
      desc: "Research and summarize a topic",
      sdr: { hybridSimilarity: () => 0 },
      priority: 1,
      subGoals: [],
      sequenceId: "race-parent",
      parentId: null
    };
    raceManager.goals = [raceParent];
    raceManager.decomposeGoalViaCausalBackwardChaining = async () => null;
    raceManager._findExpertPeer = desc => desc.startsWith("Search") ? "fast-peer" : null;
    raceManager.completeGoal = async target => {
      raceManager.goals = raceManager.goals.filter(goal => goal.sdr !== target);
    };
    let placeholderExistedAtDispatch = false;
    raceManager.agent = {
      reasoning: {
        htnEngine: {
          isComplexGoal: () => true,
          decomposeGoal: async () => ["Search public sources", "Summarize the collected evidence"]
        }
      },
      compassion: {},
      actionStream: {
        groundGoalToAction: desc => ({
          tool: desc.startsWith("Search") ? "web_search" : "math_calculate",
          args: desc
        })
      },
      swarm: {
        delegateTask(_task, _peerId, requestId) {
          const effectiveReqId = requestId || "fast-peer-response";
          placeholderExistedAtDispatch = raceManager.goals.some(goal => goal.reqId === effectiveReqId);
          raceManager.handleDelegationResponse(
            effectiveReqId,
            "Instant response from fast peer",
            true,
            "fast-peer"
          );
          return effectiveReqId;
        }
      }
    };
    await raceManager.decompose(raceParent.id);
    const fastResponseRace = {
      placeholderRegisteredBeforeSend: placeholderExistedAtDispatch,
      immediatePeerResultCaptured:
        raceParent.lastToolResult?.result === "Instant response from fast peer" &&
        raceParent.lastToolResult?.sequenceIndex === 0,
      parentContinuedPlanning: raceManager.goals.some(goal =>
        goal.parentId === raceParent.id && goal.sequenceIndex === 1
      )
    };

    // If the selected peer is offline, a false send admission must remove the
    // placeholder and enqueue the exact step locally rather than await forever.
    const offlineManager = new GoalManager({});
    offlineManager.requestSave = () => {};
    offlineManager._logNewGoal = () => {};
    const offlineParent = {
      id: "offline-parent",
      desc: "Research and summarize a topic",
      sdr: { hybridSimilarity: () => 0 },
      priority: 1,
      subGoals: [],
      sequenceId: "offline-parent",
      parentId: null
    };
    offlineManager.goals = [offlineParent];
    offlineManager.decomposeGoalViaCausalBackwardChaining = async () => null;
    offlineManager._findExpertPeer = desc => desc.startsWith("Search") ? "offline-peer" : null;
    const offlineSequenceSteps = [];
    offlineManager.enqueueGoalSequence = (_goal, steps) => {
      offlineSequenceSteps.push(...steps);
      return steps.length;
    };
    offlineManager.agent = {
      reasoning: {
        htnEngine: {
          isComplexGoal: () => true,
          decomposeGoal: async () => ["Search public sources", "Summarize the collected evidence"]
        }
      },
      compassion: {},
      actionStream: {
        groundGoalToAction: desc => ({
          tool: desc.startsWith("Search") ? "web_search" : "math_calculate",
          args: desc
        })
      },
      swarm: {
        async delegateTask() { return null; }
      }
    };
    await offlineManager.decompose(offlineParent.id);
    const offlineStepGoal = offlineManager.goals.find(goal =>
      goal.parentId === offlineParent.id && goal.sequenceIndex === 0
    );
    const offlineTransportFallback = {
      localChildExists: Boolean(offlineStepGoal),
      childIsNotDelegated: Boolean(
        offlineStepGoal &&
        !offlineStepGoal.delegatorId &&
        !offlineStepGoal.reqId &&
        !offlineStepGoal.desc.startsWith("[DELEGATED")
      ),
      exactLocalStepQueued: offlineSequenceSteps.some(step =>
        step.sequenceIndex === 0 &&
        step.tool === "web_search" &&
        step.args === "Search public sources"
      ),
      laterStepStillQueued: offlineSequenceSteps.some(step =>
        step.sequenceIndex === 1 && step.tool === "math_calculate"
      )
    };

    // A peer that accepted the packet may still disappear without replying.
    // Timeout reclamation must enqueue the saved tool contract at its original
    // index, while preserving the previous/next dependency chain.
    const timeoutManager = new GoalManager({});
    timeoutManager.requestSave = () => {};
    const timeoutParent = {
      id: "timeout-parent",
      desc: "Root sequence",
      sequenceId: "timeout-seq",
      subGoals: []
    };
    const previousChild = {
      id: "timeout-previous",
      desc: "Previous local step",
      parentId: timeoutParent.id,
      sequenceId: "timeout-seq",
      sequenceIndex: 0,
      subGoals: []
    };
    const timedOutChild = {
      id: "timeout-peer",
      desc: "[DELEGATED to peer] Search missing evidence",
      parentId: timeoutParent.id,
      sequenceId: "timeout-seq",
      sequenceIndex: 1,
      dependsOn: previousChild.id,
      delegatorId: "offline-peer",
      reqId: "timeout-request",
      delegatedAt: Date.now() - 30000,
      created: Date.now() - 30000,
      delegatedTool: "web_search",
      delegatedArgs: "missing evidence query",
      priority: 2,
      subGoals: []
    };
    const laterChild = {
      id: "timeout-later",
      desc: "Summarize recovered evidence",
      parentId: timeoutParent.id,
      sequenceId: "timeout-seq",
      sequenceIndex: 2,
      dependsOn: timedOutChild.id,
      subGoals: []
    };
    timeoutManager.goals = [timeoutParent, previousChild, timedOutChild, laterChild];
    timeoutManager.enqueueTask("Previous local step", "fs_list", "/", 2, {
      goalId: previousChild.id,
      parentGoalId: timeoutParent.id,
      sequenceId: "timeout-seq",
      sequenceIndex: 0
    });
    timeoutManager.enqueueTask("Summarize recovered evidence", "math_calculate", "summary", 1, {
      goalId: laterChild.id,
      parentGoalId: timeoutParent.id,
      dependsOn: timedOutChild.id,
      sequenceId: "timeout-seq",
      sequenceIndex: 2
    });
    const timedOutReclaimCount = timeoutManager.reclaimDelegatedGoals(25000);
    const reclaimedQueueTask = timeoutManager.taskQueue.find(task =>
      task.goalId === timedOutChild.id && task.sequenceIndex === 1
    );
    const firstTimeoutTask = timeoutManager.dequeueTask();
    timeoutManager.goals = timeoutManager.goals.filter(goal => goal.id !== previousChild.id);
    const secondTimeoutTask = timeoutManager.dequeueTask();
    const laterTaskBlockedDuringPeerStep = timeoutManager.dequeueTask() === null;
    timeoutManager.goals = timeoutManager.goals.filter(goal => goal.id !== timedOutChild.id);
    const thirdTimeoutTask = timeoutManager.dequeueTask();
    const delegatedTimeoutRecovery = {
      oneGoalReclaimed: timedOutReclaimCount === 1,
      delegationMetadataCleared: !timedOutChild.delegatorId && !timedOutChild.reqId,
      prefixRemoved: timedOutChild.desc === "Search missing evidence",
      originalToolAndArgsRequeued:
        reclaimedQueueTask?.tool === "web_search" &&
        reclaimedQueueTask?.args === "missing evidence query",
      originalSequenceIndexAndDependencyPreserved:
        reclaimedQueueTask?.sequenceId === "timeout-seq" &&
        reclaimedQueueTask?.sequenceIndex === 1 &&
        reclaimedQueueTask?.dependsOn === previousChild.id,
      predecessorRunsFirst: firstTimeoutTask?.sequenceIndex === 0,
      reclaimedPeerStepRunsSecond: secondTimeoutTask?.sequenceIndex === 1,
      nextStepWaitsForPeerStep: laterTaskBlockedDuringPeerStep,
      laterStepRunsAfterReclaimedStep: thirdTimeoutTask?.sequenceIndex === 2
    };

    return {
      outboundRequest,
      retryPolicyResult,
      receiverAdmission,
      fullQueueRejection,
      invalidDelegation,
      executionResponse,
      successfulHandoff,
      eventBridgeHandoff,
      downstreamHandoff,
      unauthorizedPeerResponse,
      missingPeerIdentity,
      failedPeerRecovery,
      fastResponseRace,
      offlineTransportFallback,
      delegatedTimeoutRecovery
    };
  });

  await page.close();
  return { build, observations, pageErrors };
}

function summarize(run) {
  const o = run.observations;
  const checks = {
    preRegisteredRequestIdIsSent:
      o.outboundRequest.returnedRequestIdMatches &&
      o.outboundRequest.packetRequestIdMatches &&
      o.outboundRequest.packetTargetMatches,
    missingTransportDoesNotCreatePendingDelegation:
      o.outboundRequest.noRouteDoesNotReturnRequestId,
    delegatedTasksAreNotRetriedByReceivingMetaProcess:
      o.retryPolicyResult.delegatedTaskSkipped,
    localMetaProcessRetriesRemainAvailable:
      o.retryPolicyResult.localTaskRetainsRetry &&
      o.retryPolicyResult.retryBudgetStillBounded,
    delegatedTaskArrivesExecutable: o.receiverAdmission.hasExecutableTool,
    unregisteredRemoteToolIsRejected:
      !o.invalidDelegation.accepted &&
      !o.invalidDelegation.queued &&
      !o.invalidDelegation.toolWasRegistered &&
      o.invalidDelegation.explicitFailureResponse,
    delegatedArgumentsAndCorrelationPreserved:
      o.receiverAdmission.exactArgsPreserved && o.receiverAdmission.correlationPreserved,
    peerCannotClaimLocalGoalOrSequence:
      o.receiverAdmission.peerCannotClaimLocalGoal &&
      o.receiverAdmission.peerCannotInjectSequenceOrTemplate &&
      o.receiverAdmission.peerRetryAndSDRMetadataDiscarded,
    remotePriorityCannotDominateLocalQueue:
      o.receiverAdmission.remotePriorityIsClamped,
    fullQueueRejectsWithoutEvictingLocalWork:
      o.fullQueueRejection.rejected &&
      o.fullQueueRejection.originalTaskPreserved &&
      o.fullQueueRejection.explicitFailureSent,
    realQueueConsumerCanSelectDelegatedTask:
      o.receiverAdmission.queueConsumerSelectsExecutable,
    successResponseReturnsExactToolOutput: o.executionResponse.successReplyExact,
    failureResponseReturnsExplicitFailure: o.executionResponse.failureReplyExact,
    receiverDoesNotDuplicateOriginRecovery:
      o.executionResponse.receiverDidNotScheduleDuplicateRecovery,
    oneReplyPerDelegatedExecution: o.executionResponse.responseCount === 2,
    successfulPeerResultEntersParentSequence: o.successfulHandoff.parentResultExact,
    nextLocalStepConsumesExactPeerResult:
      o.downstreamHandoff.nextStepSucceeded &&
      o.downstreamHandoff.toolWasInvoked &&
      o.downstreamHandoff.exactPeerResultWasConsumed,
    transportEventPublishesPeerIdentityAndResult:
      o.eventBridgeHandoff.parentReceivedEventResult &&
      o.eventBridgeHandoff.childWasCompleted,
    completedPeerGoalDoesNotEchoResponse:
      o.successfulHandoff.delegationMetadataClearedBeforeCompletion &&
      o.successfulHandoff.noResponseEcho,
    unexpectedPeerCannotCompleteDelegatedGoal:
      o.unauthorizedPeerResponse.rejected &&
      o.unauthorizedPeerResponse.childRemainsActive &&
      o.unauthorizedPeerResponse.parentResultUnchanged &&
      o.unauthorizedPeerResponse.noCompletion,
    missingPeerIdentityCannotCompleteDelegatedGoal:
      o.missingPeerIdentity.rejected &&
      o.missingPeerIdentity.childRemainsActive &&
      o.missingPeerIdentity.parentResultUnchanged &&
      o.missingPeerIdentity.noCompletion,
    failedPeerGoalIsNotFalselyCompleted: o.failedPeerRecovery.noFalseCompletion,
    failedPeerWorkIsRequeuedLocally:
      o.failedPeerRecovery.localFallbackQueued &&
      o.failedPeerRecovery.fallbackArgsPreserved,
    localFallbackKeepsSequenceIdentity:
      o.failedPeerRecovery.failureRecordedAtCorrectIndex &&
      o.failedPeerRecovery.fallbackSequenceOwnershipPreserved,
    failedPeerGoalRemainsRecoverable:
      o.failedPeerRecovery.childRemainsActive &&
      o.failedPeerRecovery.delegationPrefixRemoved &&
      o.failedPeerRecovery.peerCorrelationCleared,
    fastPeerResponseIsNotLost:
      o.fastResponseRace.placeholderRegisteredBeforeSend &&
      o.fastResponseRace.immediatePeerResultCaptured &&
      o.fastResponseRace.parentContinuedPlanning,
    offlinePeerFallsBackToTheSameLocalStep:
      o.offlineTransportFallback.localChildExists &&
      o.offlineTransportFallback.childIsNotDelegated &&
      o.offlineTransportFallback.exactLocalStepQueued &&
      o.offlineTransportFallback.laterStepStillQueued,
    silentPeerTimeoutRequeuesOriginalStepInOrder:
      Object.values(o.delegatedTimeoutRecovery).every(Boolean)
  };
  return {
    build: run.build,
    checks,
    passed: Object.values(checks).filter(Boolean).length,
    total: Object.keys(checks).length,
    observations: o,
    pageErrors: run.pageErrors
  };
}

const browser = await chromium.launch({ headless: true });
try {
  const baseline = summarize(await probe(browser, "baseline", baselineUrl));
  const candidate = summarize(await probe(browser, "candidate", candidateUrl));
  const baselineReproducesDelegationDefects = {
    preRegisteredRequestIdIsNotSent:
      !baseline.observations.outboundRequest.packetRequestIdMatches,
    baselineReportsSuccessWithoutTransport:
      !baseline.observations.outboundRequest.noRouteDoesNotReturnRequestId,
    baselineMetaProcessWouldRetryDelegatedTask:
      !baseline.observations.retryPolicyResult.delegatedTaskSkipped,
    rawDelegatedTaskHasNoExecutableTool:
      !baseline.observations.receiverAdmission.hasExecutableTool &&
      !baseline.observations.receiverAdmission.queueConsumerSelectsExecutable,
    baselineAdmitsUnregisteredRemoteTool:
      baseline.observations.invalidDelegation.accepted &&
      baseline.observations.invalidDelegation.queued &&
      !baseline.observations.invalidDelegation.toolWasRegistered,
    baselineTrustsPeerLocalGoalMetadata:
      baseline.observations.receiverAdmission.peerCannotClaimLocalGoal === false ||
      baseline.observations.receiverAdmission.peerCannotInjectSequenceOrTemplate === false,
    baselineDoesNotBoundRemotePriority:
      baseline.observations.receiverAdmission.remotePriorityIsClamped === false,
    baselineCanOverflowQueueWithDelegatedTask:
      baseline.observations.fullQueueRejection.rejected === false &&
      baseline.observations.fullQueueRejection.originalTaskPreserved === false,
    delegatedExecutionDoesNotReply:
      baseline.observations.executionResponse.responseCount === 0,
    successfulPeerOutputIsNotHandedOff:
      !baseline.observations.successfulHandoff.parentResultExact,
    downstreamStepCannotConsumePeerOutput:
      !baseline.observations.downstreamHandoff.exactPeerResultWasConsumed,
    delegationEventIsNotPublishedIntoParent:
      !baseline.observations.eventBridgeHandoff.parentReceivedEventResult,
    unexpectedPeerCanCompleteDelegatedGoal:
      !baseline.observations.unauthorizedPeerResponse.childRemainsActive &&
      !baseline.observations.unauthorizedPeerResponse.noCompletion,
    missingPeerIdentityCanCompleteDelegatedGoal:
      !baseline.observations.missingPeerIdentity.childRemainsActive &&
      !baseline.observations.missingPeerIdentity.noCompletion,
    failedPeerResponseIsIgnored:
      !baseline.observations.failedPeerRecovery.failureRecordedAtCorrectIndex &&
      baseline.observations.failedPeerRecovery.noFalseCompletion === false,
    fastPeerResponseArrivesBeforePlaceholder:
      !baseline.observations.fastResponseRace.placeholderRegisteredBeforeSend &&
      !baseline.observations.fastResponseRace.immediatePeerResultCaptured,
    offlinePeerLeavesFalseDelegatedPlaceholder:
      baseline.observations.offlineTransportFallback.localChildExists === false ||
      !baseline.observations.offlineTransportFallback.childIsNotDelegated ||
      !baseline.observations.offlineTransportFallback.exactLocalStepQueued,
    silentPeerTimeoutDoesNotRequeueMissingStep:
      baseline.observations.delegatedTimeoutRecovery.originalToolAndArgsRequeued === false &&
      baseline.observations.delegatedTimeoutRecovery.reclaimedPeerStepRunsSecond === false
  };
  const candidateReadyForPromotion =
    Object.values(candidate.checks).every(Boolean) &&
    candidate.pageErrors.length === 0 &&
    Object.values(baselineReproducesDelegationDefects).every(Boolean);
  const report = {
    generatedAt: new Date().toISOString(),
    design: "Paired Chromium full-app A/B diagnostic. Tests transport send admission and no-route fallback through decomposition, silent-peer timeout reclamation, original tool/argument preservation and sequence ordering, outbound request correlation, bounded receiver queue admission, remote metadata isolation, tool allow-listing, retry ownership, exact tool-result response, parent sequence publication and consumption by the next local step, peer identity validation, response-loop prevention, single-owner recovery after peer failure, and synchronous response races. No live peer network is required; the real message boundary and execution/response handlers are exercised with deterministic local stubs.",
    baseline,
    candidate,
    baselineReproducesDelegationDefects,
    candidateReadyForPromotion
  };
  const fs = await import("node:fs/promises");
  const path = await import("node:path");
  await fs.mkdir(path.dirname(reportPath), { recursive: true });
  await fs.writeFile(reportPath, JSON.stringify(report, null, 2));
  console.log(JSON.stringify({
    baseline: { passed: baseline.passed, total: baseline.total, pageErrors: baseline.pageErrors },
    candidate: { passed: candidate.passed, total: candidate.total, checks: candidate.checks, pageErrors: candidate.pageErrors },
    baselineReproducesDelegationDefects,
    candidateReadyForPromotion,
    report: reportPath
  }, null, 2));
  if (!candidateReadyForPromotion) process.exitCode = 1;
} catch (error) {
  console.error("[delegated-task-handoff-browser-ab] fatal:", error);
  process.exitCode = 1;
} finally {
  await browser.close();
}
