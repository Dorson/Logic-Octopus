import { chromium } from "playwright";

const baselineUrl = process.env.BASELINE_URL || "http://127.0.0.1:4183";
const candidateUrl = process.env.CANDIDATE_URL || "http://127.0.0.1:4178";
const reportPath = process.env.GOAL_SEQUENCE_REPORT ||
  "artifacts/orchestration/goal-task-sequence-browser-ab.json";
const priorityCases = [
  [1, 30, 20], [10, 1, 30], [20, 10, 1], [0.5, 50, 25],
  [30, 25, 20], [2, 40, 35], [15, 5, 45]
];

async function probeBuild(browser, build, url) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  const pageErrors = [];
  page.on("pageerror", error => pageErrors.push(error.message));
  await page.goto(url, { waitUntil: "domcontentloaded", timeout: 60000 });
  await page.waitForFunction(
    () => Boolean(window.Octopus && window.Octopus._booted),
    null,
    { timeout: 180000 }
  );

  const result = await page.evaluate(async priorityCases => {
    const [
      { GoalManager },
      { ActionStreamEngine },
      { ToolAffordanceEngine },
      { ToolForge },
      { SDR },
      { MetaprocessController },
      { BitIntel },
      { Profiler },
      { VM }
    ] = await Promise.all([
      import("/src/cognition/GoalManager.js"),
      import("/src/engine/ActionStreamEngine.js"),
      import("/src/engine/ToolAffordanceEngine.js"),
      import("/src/ToolForge.js"),
      import("/src/core/structs.js"),
      import("/src/cognition/MetaprocessManager.js"),
      import("/src/BitIntel.js"),
      import("/src/utils.js"),
      import("/src/VM.js")
    ]);

    window.isPaused = true;
    try { window.Octopus.workerBridge?.pause?.(); } catch (_) {}

    const sequenceTrials = [];
    let metadataStored = true;
    for (let sample = 0; sample < priorityCases.length; sample++) {
      const manager = new GoalManager({});
      const ids = ["seq-a", "seq-b", "seq-c"].map(id => id + "-" + sample);
      manager.goals = ids.map((id, index) => ({
        id,
        dependsOn: index === 0 ? null : ids[index - 1]
      }));
      for (let index = 0; index < 3; index++) {
        manager.enqueueTask(
          "sequence " + (index + 1),
          "env_explore",
          "",
          priorityCases[sample][index],
          {
            goalId: ids[index],
            dependsOn: index === 0 ? null : ids[index - 1],
            sequenceId: "sequence-" + sample,
            sequenceIndex: index
          }
        );
      }
      const stored = manager.taskQueue.every((task, index) =>
        task.goalId === ids[index] &&
        task.dependsOn === (index === 0 ? null : ids[index - 1]) &&
        task.sequenceIndex === index
      );
      metadataStored = metadataStored && stored;
      if (!stored) {
        manager.taskQueue.forEach((task, index) => Object.assign(task, {
          goalId: ids[index],
          dependsOn: index === 0 ? null : ids[index - 1],
          sequenceId: "sequence-" + sample,
          sequenceIndex: index
        }));
      }

      const order = [];
      while (manager.hasTasks() && order.length < 4) {
        const task = manager.dequeueTask();
        if (!task) break;
        order.push(task.sequenceIndex);
        manager.goals = manager.goals.filter(goal => goal.id !== task.goalId);
      }
      sequenceTrials.push({ priorities: priorityCases[sample], order });
      manager.clearTasks();
    }

    // Identical tool calls belonging to different goals must remain separate.
    const dedupeManager = new GoalManager({});
    dedupeManager.goals = [
      { id: "dedupe-goal-a", desc: "first logical task" },
      { id: "dedupe-goal-b", desc: "second logical task" }
    ];
    dedupeManager.enqueueTask("same executable action", "fs_read", "/memory/file.txt", 1, {
      goalId: "dedupe-goal-a", sequenceId: "dedupe-a", sequenceIndex: 0
    });
    dedupeManager.enqueueTask("same executable action", "fs_read", "/memory/file.txt", 1, {
      goalId: "dedupe-goal-b", sequenceId: "dedupe-b", sequenceIndex: 0
    });
    const identicalTasksKeepSeparateOwners =
      dedupeManager.taskQueue.length === 2 &&
      dedupeManager.taskQueue.some(task => task.goalId === "dedupe-goal-a") &&
      dedupeManager.taskQueue.some(task => task.goalId === "dedupe-goal-b");
    dedupeManager.clearTasks();

    // A sequence larger than the remaining queue capacity is rejected as a
    // whole, leaving no first/last fragment stranded.
    const capacityManager = new GoalManager({});
    capacityManager.maxTasks = 2;
    const capacityGoal = { id: "capacity-goal", desc: "three-step capacity plan" };
    capacityManager.goals = [capacityGoal];
    const hasAtomicSequenceAdmission =
      typeof capacityManager.enqueueGoalSequence === "function";
    const overCapacityAccepted = hasAtomicSequenceAdmission
      ? capacityManager.enqueueGoalSequence(capacityGoal, [
          { tool: "fs_list", args: "/", desc: "capacity step 0" },
          { tool: "fs_read", args: "/readme.txt", desc: "capacity step 1" },
          { tool: "fs_append", args: "/notes.txt | complete", desc: "capacity step 2" }
        ])
      : null;
    const capacityAdmissionAtomic =
      hasAtomicSequenceAdmission &&
      overCapacityAccepted === 0 &&
      capacityManager.taskQueue.length === 0;
    capacityManager.clearTasks();
    // A malformed middle step must reject the entire sequence, not enqueue
    // step 0 and step 2 as if the missing dependency did not exist.
    const malformedSequenceManager = new GoalManager({});
    malformedSequenceManager.maxTasks = 4;
    const malformedGoal = { id: "malformed-sequence-goal", desc: "malformed three-step plan" };
    malformedSequenceManager.goals = [malformedGoal];
    const malformedAccepted = malformedSequenceManager.enqueueGoalSequence(malformedGoal, [
      { tool: "fs_list", args: "/", desc: "malformed plan step 0" },
      null,
      { tool: "fs_read", args: "/memory/result.txt", desc: "malformed plan step 2", sequenceIndex: 2 }
    ]);
    const malformedSequenceRejectedAtomically =
      malformedAccepted === 0 && malformedSequenceManager.taskQueue.length === 0;
    malformedSequenceManager.clearTasks();

    // A description rejected by enqueueTask must also reject the entire plan
    // before step 0 can be admitted.
    const invalidDescriptionManager = new GoalManager({});
    invalidDescriptionManager.maxTasks = 4;
    const invalidDescriptionGoal = { id: "invalid-description-goal", desc: "valid parent goal" };
    invalidDescriptionManager.goals = [invalidDescriptionGoal];
    const invalidDescriptionAccepted = invalidDescriptionManager.enqueueGoalSequence(invalidDescriptionGoal, [
      { tool: "fs_list", args: "/", desc: "List available files" },
      { tool: "fs_read", args: "/memory/result.txt", desc: "Research regarding minor change" },
      { tool: "fs_append", args: "/memory/result.txt | done", desc: "Save the final result" }
    ]);
    const invalidSequenceDescriptionRejectedAtomically =
      invalidDescriptionAccepted === 0 && invalidDescriptionManager.taskQueue.length === 0;
    invalidDescriptionManager.clearTasks();



    // Under pressure, evict a complete low-priority plan, never one step of it.
    // High-load shedding must drop whole low-priority sequences, retain whole
    // high-priority sequences, preserve independent high-priority work and
    // release all removed task SDRs through GoalManager.shedTasks.
    const loadShedManager = new GoalManager({});
    loadShedManager.goals = [
      { id: "load-shed-owner", desc: "active load-shed goal", priority: 0.75 },
      { id: "active-child-owner", parentId: "load-shed-owner", desc: "active child task owner", priority: 0.65 },
      { id: "active-grandchild-owner", parentId: "active-child-owner", desc: "active grandchild task owner", priority: 0.55 },
      { id: "background-owner", desc: "background maintenance goal", priority: 0.45 }
    ];
    const lowSequencePriorities = [3.2, 2.0, 3.2];
    lowSequencePriorities.forEach((priority, index) => {
      loadShedManager.enqueueTask("low sequence step " + index, "fs_read", "/low/" + index, priority, {
        goalId: "background-owner",
        sequenceId: "load-shed-low",
        sequenceIndex: index
      });
    });
    // The active goal's own sequence stays intact even though its task scores
    // are below the generic high-load threshold.
    [1.3, 1.2, 1.1].forEach((priority, index) => {
      loadShedManager.enqueueTask("active sequence step " + index, "fs_read", "/active/" + index, priority, {
        goalId: ["load-shed-owner", "active-child-owner", "active-grandchild-owner"][index],
        ...(index === 1 ? { parentGoalId: "load-shed-owner" } : {}),
        ...(index === 2 ? { parentGoalId: "active-child-owner" } : {}),
        sequenceId: "load-shed-active",
        sequenceIndex: index
      });
    });
    loadShedManager.enqueueTask("low independent probe", "env_explore", "", 2.0, {});
    loadShedManager.enqueueTask("high independent probe", "env_explore", "", 3.3, {});
    const beforeLoadShedding = loadShedManager.taskQueue.length;
    const loadShedMeta = Object.create(MetaprocessController.prototype);
    loadShedMeta.goalManager = loadShedManager;
    loadShedMeta.metrics = { load: 0.95, entropy: 0.1 };
    loadShedMeta.agent = null;
    loadShedMeta.currentState = "EXPLOIT";
    loadShedMeta.cognitiveMomentum = 0.8;
    const hasAtomicLoadShedding = typeof loadShedManager.shedTasks === "function";
    const previousVmStress = VM.stress;
    try {
      VM.stress = 0;
      loadShedMeta._balanceLoad();
    } finally {
      VM.stress = previousVmStress;
    }
    const activeSequenceRemaining = loadShedManager.taskQueue
      .filter(task => task.sequenceId === "load-shed-active")
      .sort((a, b) => a.sequenceIndex - b.sequenceIndex);
    const loadSheddingPreservesSequenceIntegrity =
      hasAtomicLoadShedding &&
      beforeLoadShedding === 8 &&
      loadShedManager.taskQueue.length === 4 &&
      !loadShedManager.taskQueue.some(task => task.sequenceId === "load-shed-low") &&
      activeSequenceRemaining.length === 3 &&
      activeSequenceRemaining[0].sequenceIndex === 0 &&
      activeSequenceRemaining[1].sequenceIndex === 1 &&
      activeSequenceRemaining[2].sequenceIndex === 2 &&
      activeSequenceRemaining[0].goalId === "load-shed-owner" &&
      activeSequenceRemaining[1].goalId === "active-child-owner" &&
      activeSequenceRemaining[1].parentGoalId === "load-shed-owner" &&
      activeSequenceRemaining[2].goalId === "active-grandchild-owner" &&
      activeSequenceRemaining[2].parentGoalId === "active-child-owner" &&
      activeSequenceRemaining.every(task => task.priority < 2.75) &&
      !loadShedManager.taskQueue.some(task => task.desc === "low independent probe") &&
      loadShedManager.taskQueue.some(task => task.desc === "high independent probe");
    const loadSheddingRemovedCount = beforeLoadShedding - loadShedManager.taskQueue.length;
    loadShedManager.clearTasks();

    // The selected goal can be a child rather than the sequence root. Every
    // sibling step still belongs to the same parent-owned logical sequence.
    const childFocusedLoadShedManager = new GoalManager({});
    const focusedSequenceRoot = {
      id: "focused-sequence-root",
      desc: "active parent sequence",
      priority: 0.75
    };
    const focusedChildA = {
      id: "focused-child-a",
      parentId: focusedSequenceRoot.id,
      sequenceId: focusedSequenceRoot.id,
      desc: "selected active child",
      priority: 0.65
    };
    const focusedChildB = {
      id: "focused-child-b",
      parentId: focusedSequenceRoot.id,
      sequenceId: focusedSequenceRoot.id,
      desc: "sibling active child",
      priority: 0.6
    };
    const focusedChildC = {
      id: "focused-child-c",
      parentId: focusedSequenceRoot.id,
      sequenceId: focusedSequenceRoot.id,
      desc: "later sibling active child",
      priority: 0.55
    };
    childFocusedLoadShedManager.goals = [
      focusedSequenceRoot,
      focusedChildA,
      focusedChildB,
      focusedChildC
    ];
    childFocusedLoadShedManager.getCurrentGoal = () => focusedChildA;
    [1.3, 1.2, 1.1].forEach((priority, index) => {
      const owner = [focusedChildA, focusedChildB, focusedChildC][index];
      childFocusedLoadShedManager.enqueueTask(
        "focused sequence step " + index,
        "fs_read",
        "/focused/" + index,
        priority,
        {
          goalId: owner.id,
          parentGoalId: focusedSequenceRoot.id,
          sequenceId: focusedSequenceRoot.id,
          sequenceIndex: index
        }
      );
    });
    [0.9, 1.4, 2.0].forEach((priority, index) => {
      childFocusedLoadShedManager.enqueueTask(
        "focused low independent " + index,
        "env_explore",
        "",
        priority,
        {}
      );
    });
    childFocusedLoadShedManager.enqueueTask("focused high independent", "env_explore", "", 3.3, {});
    const focusedLoadBefore = childFocusedLoadShedManager.taskQueue.length;
    const focusedLoadMeta = Object.create(MetaprocessController.prototype);
    focusedLoadMeta.goalManager = childFocusedLoadShedManager;
    focusedLoadMeta.metrics = { load: 0.95, entropy: 0.1 };
    focusedLoadMeta.agent = null;
    focusedLoadMeta.currentState = "EXPLOIT";
    focusedLoadMeta.cognitiveMomentum = 0.8;
    const previousFocusedVmStress = VM.stress;
    try {
      VM.stress = 0;
      focusedLoadMeta._balanceLoad();
    } finally {
      VM.stress = previousFocusedVmStress;
    }
    const focusedSequenceRemaining = childFocusedLoadShedManager.taskQueue
      .filter(task => task.sequenceId === focusedSequenceRoot.id)
      .sort((a, b) => a.sequenceIndex - b.sequenceIndex);
    const childFocusedLoadSheddingPreservesCurrentSequence =
      focusedLoadBefore === 7 &&
      focusedSequenceRemaining.length === 3 &&
      focusedSequenceRemaining.every((task, index) =>
        task.sequenceIndex === index &&
        task.goalId === [focusedChildA.id, focusedChildB.id, focusedChildC.id][index]
      ) &&
      childFocusedLoadShedManager.taskQueue.length === 4 &&
      !childFocusedLoadShedManager.taskQueue.some(task => task.desc.startsWith("focused low independent")) &&
      childFocusedLoadShedManager.taskQueue.some(task => task.desc === "focused high independent");
    const childFocusedLoadSheddingRemovedCount =
      focusedLoadBefore - childFocusedLoadShedManager.taskQueue.length;
    childFocusedLoadShedManager.clearTasks();


    // Without an active goal, use the task-priority range rather than the
    // goal-priority range. VoI task scores are capped at 3.5; a cutoff of 7
    // would discard every task and leave the queue empty.
    const noGoalLoadManager = new GoalManager({});
    noGoalLoadManager.goals = [];
    const noGoalPriorities = [0.8, 1.5, 2.1, 2.49, 2.6, 3.5];
    noGoalPriorities.forEach((priority, index) => {
      noGoalLoadManager.enqueueTask("no-goal priority " + priority, "env_explore", "", priority, {
        sequenceId: "no-goal-plan-" + index,
        sequenceIndex: 0
      });
    });
    const noGoalLoadBefore = noGoalLoadManager.taskQueue.length;
    const noGoalMeta = Object.create(MetaprocessController.prototype);
    noGoalMeta.goalManager = noGoalLoadManager;
    noGoalMeta.metrics = { load: 0.95, entropy: 0.1 };
    noGoalMeta.agent = null;
    noGoalMeta.currentState = "EXPLOIT";
    noGoalMeta.cognitiveMomentum = 0.8;
    const priorNoGoalVmStress = VM.stress;
    try {
      VM.stress = 0;
      noGoalMeta._balanceLoad();
    } finally {
      VM.stress = priorNoGoalVmStress;
    }
    const noGoalRemainingPriorities = noGoalLoadManager.taskQueue
      .map(task => task.priority)
      .sort((a, b) => a - b);
    const noGoalLoadSheddingCorrect =
      noGoalLoadBefore === 6 &&
      JSON.stringify(noGoalRemainingPriorities) === JSON.stringify([2.6, 3.5]);
    const noGoalLoadSheddingRemovedCount = noGoalLoadBefore - noGoalLoadManager.taskQueue.length;
    noGoalLoadManager.clearTasks();


    // Non-finite priorities must never create an unselectable queue entry.
    const nonFinitePriorityManager = new GoalManager({});
    [NaN, Infinity, -Infinity].forEach((priority, index) => {
      nonFinitePriorityManager.enqueueTask("non-finite priority " + index, "env_explore", "", priority, {
        sequenceId: "non-finite-priority-" + index,
        sequenceIndex: 0
      });
    });
    const admittedPrioritiesFinite =
      nonFinitePriorityManager.taskQueue.length === 3 &&
      nonFinitePriorityManager.taskQueue.every(task => task.priority === 1.0 && Number.isFinite(task.priority));
    const selectedNonFinitePriorityTasks = [];
    while (nonFinitePriorityManager.hasTasks() && selectedNonFinitePriorityTasks.length < 4) {
      const task = nonFinitePriorityManager.dequeueTask();
      if (!task) break;
      selectedNonFinitePriorityTasks.push(task.tool);
    }
    const nonFinitePriorityTasksRemainSelectable =
      admittedPrioritiesFinite &&
      selectedNonFinitePriorityTasks.length === 3 &&
      nonFinitePriorityManager.taskQueue.length === 0;
    nonFinitePriorityManager.clearTasks();

    // Also recover a legacy/restored queue entry that bypassed enqueueTask.
    const legacyNonFinitePriorityManager = new GoalManager({});
    legacyNonFinitePriorityManager.taskQueue.push({
      sdr: null,
      desc: "legacy NaN priority task",
      tool: "env_explore",
      args: "",
      priority: NaN,
      enqueuedAt: Date.now(),
      sequenceId: "legacy-nan-priority",
      sequenceIndex: 0
    });
    const legacyNonFinitePriorityTask = legacyNonFinitePriorityManager.dequeueTask();
    const legacyNonFinitePriorityRemainsSelectable =
      legacyNonFinitePriorityTask?.tool === "env_explore" &&
      legacyNonFinitePriorityManager.taskQueue.length === 0;
    legacyNonFinitePriorityManager.clearTasks();

    // One predicate error protects the complete sequence from partial shedding.
    const policyErrorManager = new GoalManager({});
    policyErrorManager.enqueueTask("policy error step 0", "fs_read", "/policy/0", 1, {
      sequenceId: "policy-error-sequence", sequenceIndex: 0
    });
    policyErrorManager.enqueueTask("policy error step 1", "fs_read", "/policy/1", 1, {
      sequenceId: "policy-error-sequence", sequenceIndex: 1
    });
    const hasPolicyErrorProtection = typeof policyErrorManager.shedTasks === "function";
    const policyErrorRemovedCount = hasPolicyErrorProtection
      ? policyErrorManager.shedTasks(task => {
          if (task.sequenceIndex === 0) throw new Error("synthetic keep-policy failure");
          return false;
        })
      : null;
    const policyErrorPreservesWholeSequence =
      hasPolicyErrorProtection &&
      policyErrorRemovedCount === 0 &&
      policyErrorManager.taskQueue.length === 2;
    policyErrorManager.clearTasks();


    // Sequence indices must be unique and increasing; gaps remain valid for
    // local work interleaved with delegated peer steps.
    const duplicateIndexManager = new GoalManager({});
    duplicateIndexManager.maxTasks = 4;
    const duplicateIndexGoal = { id: "duplicate-index-goal", desc: "duplicate index plan" };
    duplicateIndexManager.goals = [duplicateIndexGoal];
    const duplicateIndexAccepted = duplicateIndexManager.enqueueGoalSequence(duplicateIndexGoal, [
      { tool: "fs_list", args: "/", desc: "Duplicate index step A", sequenceIndex: 0 },
      { tool: "fs_read", args: "/memory/a.txt", desc: "Duplicate index step B", sequenceIndex: 0 }
    ]);
    const duplicateIndicesRejectedAtomically =
      duplicateIndexAccepted === 0 && duplicateIndexManager.taskQueue.length === 0;
    duplicateIndexManager.clearTasks();

    const descendingIndexManager = new GoalManager({});
    descendingIndexManager.maxTasks = 4;
    const descendingIndexGoal = { id: "descending-index-goal", desc: "descending index plan" };
    descendingIndexManager.goals = [descendingIndexGoal];
    const descendingIndexAccepted = descendingIndexManager.enqueueGoalSequence(descendingIndexGoal, [
      { tool: "fs_list", args: "/", desc: "Descending index step B", sequenceIndex: 2 },
      { tool: "fs_read", args: "/memory/a.txt", desc: "Descending index step A", sequenceIndex: 1 }
    ]);
    const descendingIndicesRejectedAtomically =
      descendingIndexAccepted === 0 && descendingIndexManager.taskQueue.length === 0;
    descendingIndexManager.clearTasks();

    const gappedIndexManager = new GoalManager({});
    gappedIndexManager.maxTasks = 4;
    const gappedIndexGoal = { id: "gapped-index-goal", desc: "peer-interleaved plan" };
    gappedIndexManager.goals = [gappedIndexGoal];
    const gappedIndexAccepted = gappedIndexManager.enqueueGoalSequence(gappedIndexGoal, [
      { tool: "fs_list", args: "/", desc: "Local step before delegated work", sequenceIndex: 0 },
      { tool: "fs_read", args: "/memory/a.txt", desc: "Local step after delegated work", sequenceIndex: 2 }
    ]);
    const gappedIndicesRemainValid =
      gappedIndexAccepted === 2 &&
      gappedIndexManager.taskQueue.length === 2 &&
      gappedIndexManager.taskQueue.some(task => task.sequenceIndex === 0) &&
      gappedIndexManager.taskQueue.some(task => task.sequenceIndex === 2);
    gappedIndexManager.clearTasks();


    // A logical plan must share one sequenceId across every step; otherwise
    // its ordering and previous-result/failure state are fragmented.
    const mismatchedSequenceManager = new GoalManager({});
    mismatchedSequenceManager.maxTasks = 4;
    const mismatchedSequenceGoal = { id: "mismatched-sequence-goal", desc: "mismatched sequence id plan" };
    mismatchedSequenceManager.goals = [mismatchedSequenceGoal];
    const mismatchedSequenceAccepted = mismatchedSequenceManager.enqueueGoalSequence(mismatchedSequenceGoal, [
      { tool: "web_search", args: "topic", desc: "mismatched step 0", sequenceId: "sequence-a", sequenceIndex: 0 },
      { tool: "fs_append", args: "/memory/topic.txt | {{PREVIOUS_RESULT}}", desc: "mismatched step 1", sequenceId: "sequence-b", sequenceIndex: 1, argsTemplate: "/memory/topic.txt | {{PREVIOUS_RESULT}}" }
    ]);
    const mismatchedSequenceIdsRejectedAtomically =
      mismatchedSequenceAccepted === 0 && mismatchedSequenceManager.taskQueue.length === 0;
    mismatchedSequenceManager.clearTasks();

    // A single explicit ID that differs from the goal's default ID is valid.
    const explicitSequenceManager = new GoalManager({});
    explicitSequenceManager.maxTasks = 4;
    const explicitSequenceGoal = { id: "explicit-sequence-goal", desc: "explicit sequence id plan" };
    explicitSequenceManager.goals = [explicitSequenceGoal];
    const explicitSequenceAccepted = explicitSequenceManager.enqueueGoalSequence(explicitSequenceGoal, [
      { tool: "web_search", args: "topic", desc: "explicit step 0", sequenceId: "shared-explicit-sequence", sequenceIndex: 0 },
      { tool: "fs_append", args: "", desc: "explicit step 1", sequenceId: "shared-explicit-sequence", sequenceIndex: 1, argsTemplate: "/memory/topic.txt | {{PREVIOUS_RESULT}}" }
    ]);
    const sharedExplicitSequenceIdAccepted =
      explicitSequenceAccepted === 2 &&
      explicitSequenceManager.taskQueue.length === 2 &&
      explicitSequenceManager.taskQueue.every(task => task.sequenceId === "shared-explicit-sequence");
    explicitSequenceManager.clearTasks();

    const evictionManager = new GoalManager({});
    evictionManager.maxTasks = 3;
    evictionManager.goals = [
      { id: "old-plan-owner", desc: "old complete plan" },
      { id: "new-plan-owner", desc: "new incoming task" }
    ];
    evictionManager.enqueueTask("old plan step 0", "fs_read", "/a.txt", 0.1, {
      goalId: "old-plan-owner", sequenceId: "old-plan", sequenceIndex: 0
    });
    evictionManager.enqueueTask("old plan step 1", "fs_write", "/b.txt | data", 0.1, {
      goalId: "old-plan-owner", sequenceId: "old-plan", sequenceIndex: 1
    });
    evictionManager.enqueueTask("independent probe", "env_explore", "", 0.8, {
      sequenceId: "independent-probe", sequenceIndex: 0
    });
    evictionManager.enqueueTask("incoming independent task", "math_eval", "9 * 9", 1, {
      goalId: "new-plan-owner", sequenceId: "new-plan", sequenceIndex: 0
    });
    const evictionPreservesWholeSequences =
      evictionManager.taskQueue.length === 2 &&
      !evictionManager.taskQueue.some(task => task.sequenceId === "old-plan") &&
      evictionManager.taskQueue.some(task => task.sequenceId === "independent-probe") &&
      evictionManager.taskQueue.some(task => task.sequenceId === "new-plan");
    evictionManager.clearTasks();

    const ambiguousManager = new GoalManager({});
    ambiguousManager.goals = [
      { id: "ambiguous-owner-a", desc: "legacy task with shared description" },
      { id: "ambiguous-owner-b", desc: "legacy task with shared description" }
    ];
    ambiguousManager.enqueueTask("legacy task with shared description", "env_explore", "", 1);
    const ambiguityDetected = ambiguousManager.taskQueue[0]?.ownerAmbiguous === true;
    const ambiguousTaskDropped =
      ambiguousManager.dequeueTask() === null && ambiguousManager.taskQueue.length === 0;
    ambiguousManager.clearTasks();

    const staleManager = new GoalManager({});
    staleManager.goals = [{ id: "still-active-dependency", desc: "live prerequisite" }];
    staleManager.enqueueTask("orphaned owned task", "fs_read", "/memory/orphan.txt", 1, {
      goalId: "removed-owner",
      dependsOn: "still-active-dependency"
    });
    const staleTaskDropped =
      staleManager.dequeueTask() === null && staleManager.taskQueue.length === 0;
    staleManager.clearTasks();

    // Similar subgoals under different parents are not duplicates: each
    // parent needs its own dependency and completion lifecycle.
    const scopeManager = new GoalManager({});
    scopeManager.requestSave = () => {};
    const parentA = {
      id: "scope-parent-a", desc: "first parent",
      sdr: SDR.simHash("first parent"), subGoals: []
    };
    const parentB = {
      id: "scope-parent-b", desc: "second parent",
      sdr: SDR.simHash("second parent"), subGoals: []
    };
    scopeManager.goals = [parentA, parentB];
    const sharedSubgoalText = "verify the shared source document";
    const scopedChildA = await scopeManager.addGoal(sharedSubgoalText, 0.7, {
      parentId: parentA.id, sequenceId: parentA.id, sequenceIndex: 0
    });
    const scopedChildB = await scopeManager.addGoal(sharedSubgoalText, 0.7, {
      parentId: parentB.id, sequenceId: parentB.id, sequenceIndex: 0
    });
    const sameSubtasksKeepDistinctParents =
      scopedChildA !== scopedChildB &&
      parentA.subGoals.includes(scopedChildA) &&
      parentB.subGoals.includes(scopedChildB);
    scopeManager.goals.forEach(goal => {
      if (goal.sdr) { try { SDR.release(goal.sdr); } catch (_) {} }
    });

    // A learned prerequisite phase must execute before a retry at the same
    // sequence index even when its priority is lower.
    // The affordance planner must be able to own initial action selection
    // even when unrelated work is already in the global queue.
    const deferManager = new GoalManager({
      reasoning: { htnEngine: { isComplexGoal: () => false } },
      actionStream: { groundGoalToAction: () => ({ tool: "env_explore", args: "" }) }
    });
    deferManager.requestSave = () => {};
    const deferredGoalId = await deferManager.addGoal(
      "Check the temporary benchmark folder",
      0.7,
      { deferActionEnqueue: true }
    );
    const defaultActionWasDeferred =
      Boolean(deferredGoalId) && deferManager.taskQueue.length === 0;
    deferManager.clearTasks();
    deferManager.goals.forEach(goal => {
      if (goal.sdr) { try { SDR.release(goal.sdr); } catch (_) {} }
    });

    const sequenceManager = new GoalManager({});
    const plannedGoal = {
      id: "affordance-plan-goal", desc: "inspect and then read a file",
      sdr: SDR.simHash("inspect and then read a file"),
      sequenceId: "affordance-plan-sequence", sequenceIndex: 0
    };
    const unrelatedGoal = { id: "unrelated-queued-goal", desc: "unrelated work" };
    sequenceManager.goals = [plannedGoal, unrelatedGoal];
    sequenceManager.enqueueTask("unrelated queued work", "env_explore", "", 0.5, {
      goalId: unrelatedGoal.id, sequenceId: unrelatedGoal.id, sequenceIndex: 0
    });
    const plannedStepCount = typeof sequenceManager.enqueueGoalSequence === "function"
      ? sequenceManager.enqueueGoalSequence(plannedGoal, [
          { tool: "fs_list", args: "/docs", desc: "discover docs", priority: 1 },
          { tool: "fs_read", args: "/docs/readme.txt", desc: "read docs", priority: 99 }
        ], plannedGoal.sdr)
      : 0;
    const goalSequenceQueuedAlongsideUnrelatedWork =
      plannedStepCount === 2 &&
      sequenceManager.hasTasksForGoal(plannedGoal.id) &&
      sequenceManager.taskQueue.filter(task => task.goalId === plannedGoal.id).length === 2;
    const firstPlannedTask = sequenceManager.dequeueTask();
    const affordanceSequenceKeepsStepOrder =
      firstPlannedTask?.goalId === plannedGoal.id &&
      firstPlannedTask?.tool === "fs_list" &&
      firstPlannedTask?.sequenceIndex === 0;
    sequenceManager.clearTasks();
    sequenceManager.goals.forEach(goal => {
      if (goal.sdr) { try { SDR.release(goal.sdr); } catch (_) {} }
    });

    const phaseManager = new GoalManager({});
    phaseManager.goals = [{ id: "phase-owner", desc: "phase owner" }];
    phaseManager.enqueueTask("retry original", "fs_read", "/memory/file.txt", 99, {
      goalId: "phase-owner", sequenceId: "phase-chain", sequenceIndex: 0, sequencePhase: 0
    });
    phaseManager.enqueueTask("learn prerequisite", "web_search", "file prerequisite", 0.1, {
      goalId: "phase-owner", sequenceId: "phase-chain", sequenceIndex: 0, sequencePhase: -1
    });
    const firstPhaseTask = phaseManager.dequeueTask();
    const prerequisitePhaseOrdered = firstPhaseTask?.desc === "learn prerequisite";
    phaseManager.clearTasks();

    // Exercise the real decomposition -> addGoal -> queue integration.
    // The test HTN is deterministic; execution still uses the production GoalManager.
    const plannedSteps = [
      "Execute Step 1: fs_list on /memory",
      "Execute Step 2: fs_read on /memory/scratchpad.txt",
      "Execute Step 3: fs_append to /memory/scratchpad.txt"
    ];
    const integrationAgent = {
      reasoning: {
        htnEngine: {
          isComplexGoal: () => true,
          decomposeGoal: async () => plannedSteps
        }
      },
      actionStream: {
        groundGoalToAction: description => {
          const match = description.match(/Execute Step \d+:\s*([a-zA-Z0-9_]+)(?:\s+(?:on|with|to|at)?\s*(.+))?/i);
          return match
            ? { tool: match[1], args: (match[2] || "").trim(), confidence: 0.99 }
            : null;
        }
      }
    };
    const integrationManager = new GoalManager(integrationAgent);
    integrationManager.requestSave = () => {};
    integrationManager.decomposeGoalViaCausalBackwardChaining = async () => ({
      success: false,
      subTasks: []
    });
    const rootId = "compound-root";
    const rootGoal = {
      id: rootId,
      sdr: SDR.simHash("compound root goal"),
      priority: 1,
      desc: "Perform the three-step compound benchmark plan",
      subGoals: []
    };
    integrationManager.goals = [rootGoal];
    await integrationManager.decompose(rootId);
    const childGoals = rootGoal.subGoals.map(id =>
      integrationManager.goals.find(goal => goal.id === id)
    );
    const integrationMetadata = integrationManager.taskQueue.map(task => ({
      desc: task.desc,
      goalId: task.goalId || null,
      dependsOn: task.dependsOn || null,
      sequenceId: task.sequenceId || null,
      sequenceIndex: Number.isInteger(task.sequenceIndex) ? task.sequenceIndex : null
    }));
    const decompositionMetadataPreserved =
      integrationManager.taskQueue.length === plannedSteps.length &&
      integrationMetadata.every((task, index) =>
        task.goalId === childGoals[index]?.id &&
        task.dependsOn === (childGoals[index]?.dependsOn || null) &&
        task.sequenceId === rootId &&
        task.sequenceIndex === index
      );
    integrationManager.clearTasks();
    integrationManager.goals.forEach(goal => {
      if (goal.sdr) { try { SDR.release(goal.sdr); } catch (_) {} }
    });

    const limitedAgent = {
      reasoning: {
        htnEngine: {
          isComplexGoal: () => true,
          decomposeGoal: async () => plannedSteps
        }
      },
      actionStream: integrationAgent.actionStream
    };
    const limitedManager = new GoalManager(limitedAgent);
    limitedManager.maxTasks = 2;
    limitedManager.requestSave = () => {};
    limitedManager.decomposeGoalViaCausalBackwardChaining = async () => ({
      success: false,
      subTasks: []
    });
    const limitedRoot = {
      id: "limited-compound-root",
      sdr: SDR.simHash("limited compound root"),
      priority: 1,
      desc: "Plan larger than remaining task capacity",
      subGoals: []
    };
    limitedManager.goals = [limitedRoot];
    await limitedManager.decompose(limitedRoot.id);
    const atomicDecompositionRollbackCorrect =
      limitedManager.taskQueue.length === 0 &&
      limitedRoot.subGoals.length === 0 &&
      limitedManager.goals.length === 1;
    limitedManager.goals.forEach(goal => {
      if (goal.sdr) { try { SDR.release(goal.sdr); } catch (_) {} }
    });

    const ownerManager = new GoalManager({});
    const currentGoal = { id: "currently-selected-goal", desc: "current goal" };
    const taskOwner = { id: "task-owning-goal", desc: "task owner" };
    ownerManager.goals = [currentGoal, taskOwner];
    ownerManager.getCurrentGoal = () => currentGoal;
    ownerManager.enqueueTask("task for owner B", "env_explore", "", 1, {
      goalId: taskOwner.id
    });
    if (!ownerManager.taskQueue[0]?.goalId) {
      ownerManager.taskQueue[0].goalId = taskOwner.id;
    }
    const agent = { metaprocess: { goalManager: ownerManager } };
    const stream = new ActionStreamEngine(agent);
    let dispatchedGoalId = null;
    stream.executeActionStream = async (task, goal) => {
      dispatchedGoalId = goal?.id || null;
      return { success: true };
    };
    window.isPaused = false;
    await stream.stepActionStreamCycle();
    window.isPaused = true;

    const completionManager = new GoalManager({});
    const completingGoal = {
      id: "goal-to-complete", desc: "complete this goal",
      lastProgressVal: 0, attempts: 0, sdr: null,
      subGoals: ["active-child-of-completing-goal"]
    };
    const activeChildOfCompletingGoal = {
      id: "active-child-of-completing-goal",
      desc: "child still active",
      subGoals: []
    };
    const otherGoal = { id: "other-goal", desc: "unrelated queued goal" };
    completionManager.goals = [completingGoal, activeChildOfCompletingGoal, otherGoal];
    completionManager.getCurrentGoal = () => completingGoal;
    completionManager.enqueueTask("other goal task", "env_explore", "", 1, {
      goalId: otherGoal.id
    });
    const completed = [];
    completionManager.completeGoal = async (...args) => completed.push(args);
    const completionAgent = {
      metaprocess: { goalManager: completionManager },
      ingest() {}
    };
    const completionStream = new ActionStreamEngine(completionAgent);
    completionStream._produceGoalOutcomeArtifact = async () => {};
    completionStream._ingestEmpiricalActionOutcome = () => {};
    const originalToolUse = ToolForge.use;
    ToolForge.use = async () => "Successful benchmark tool output";
    let completionBlockedByActiveChild = false;
    try {
      await completionStream.executeActionStream(
        { tool: "env_explore", args: "", desc: "complete this goal" },
        completingGoal
      );
      completionBlockedByActiveChild = completed.length === 0;
      completionManager.goals = [completingGoal, otherGoal];
      await completionStream.executeActionStream(
        { tool: "env_explore", args: "", desc: "complete this goal" },
        completingGoal
      );
    } finally {
      ToolForge.use = originalToolUse;
      completionManager.clearTasks();
    }

    // Exercise the second production queue consumer: MetaprocessController.EXPLOIT.
    // Its current goal deliberately differs from the queued task's owning goal.
    const mpManager = new GoalManager({});
    const mpCurrentGoal = {
      id: "metaprocess-current-goal",
      desc: "currently selected goal",
      sdr: SDR.simHash("currently selected goal"),
      actionHistory: [],
      subGoals: []
    };
    const mpTaskOwner = {
      id: "metaprocess-task-owner",
      desc: "goal that owns the queued action",
      sdr: SDR.simHash("goal that owns the queued action"),
      actionHistory: [],
      subGoals: []
    };
    mpManager.goals = [mpCurrentGoal, mpTaskOwner];
    mpManager.getCurrentGoal = () => mpCurrentGoal;
    mpManager.evaluateProgress = (_state, goal) => {
      progressGoalIds.push(goal?.id || null);
      return 0.1;
    };
    const progressGoalIds = [];
    let metaprocessRecordedGoalId = null;
    let metaprocessExecutedGoalId = null;
    let metaprocessExecutionCount = 0;
    const originalRecordAction = mpManager.recordAction.bind(mpManager);
    mpManager.recordAction = (tool, args, goalId) => {
      metaprocessRecordedGoalId = goalId || null;
      return originalRecordAction(tool, args, goalId);
    };
    mpManager.enqueueTask("task for metaprocess owner", "env_explore", "", 1, {
      goalId: mpTaskOwner.id,
      sequenceId: "metaprocess-sequence",
      sequenceIndex: 0
    });
    const originalContextMask = BitIntel.adjMatrix.updateContextMask;
    BitIntel.adjMatrix.updateContextMask = () => {};
    const metaprocess = Object.create(MetaprocessController.prototype);
    metaprocess.agent = {
      ctxSDR: window.Octopus.ctxSDR,
      graph: window.Octopus.graph,
      actionStream: {
        _isExecutingStream: false,
        executeActionStream: async (_task, goal) => {
          metaprocessExecutionCount++;
          metaprocessExecutedGoalId = goal?.id || null;
          return { success: true };
        },
        proposeNextAction: () => null
      },
      swarm: null,
      emotions: null
    };
    metaprocess.goalManager = mpManager;
    metaprocess.metrics = { surprise: 0 };
    metaprocess.cognitiveMomentum = 0.5;
    metaprocess.lastExploitAction = null;
    metaprocess.lastExploitTask = null;
    metaprocess.lastExploitState = null;
    metaprocess.lastExploitProgress = 0;
    metaprocess.updateStateReward = () => {};
    metaprocess.addToWorkingMemory = () => {};
    try {
      await metaprocess._executeState("EXPLOIT", []);
      // Ensure the next metaprocess progress measurement remains attached to
      // the previous task owner even while a different goal is current.
      metaprocess.lastExploitAction = null;
      await metaprocess._executeState("EXPLOIT", []);
      const executionsBeforeMutexProbe = metaprocessExecutionCount;
      mpManager.enqueueTask("task queued while action stream is busy", "env_explore", "", 1, {
        goalId: mpTaskOwner.id,
        sequenceId: "metaprocess-sequence",
        sequenceIndex: 1
      });
      metaprocess.agent.actionStream._isExecutingStream = true;
      await metaprocess._executeState("EXPLOIT", []);
      var metaprocessInFlightGuardCorrect =
        mpManager.taskQueue.length === 1 &&
        metaprocessExecutionCount === executionsBeforeMutexProbe;
      metaprocess.agent.actionStream._isExecutingStream = false;
    } finally {
      BitIntel.adjMatrix.updateContextMask = originalContextMask;
      mpManager.clearTasks();
      mpManager.goals.forEach(goal => {
        if (goal.sdr) { try { SDR.release(goal.sdr); } catch (_) {} }
      });
    }
    const metaprocessOwnerAttributionCorrect =
      metaprocessRecordedGoalId === mpTaskOwner.id &&
      metaprocessExecutedGoalId === mpTaskOwner.id;
    const metaprocessProgressTracksTaskOwner =
      progressGoalIds.includes(mpTaskOwner.id);

    // High VM stress must not route an owned, argument-bearing plan step into
    // the legacy swarm query protocol that loses its execution contract.
    const swarmManager = new GoalManager({});
    const swarmCurrentGoal = {
      id: "swarm-current-goal", desc: "swarm current goal",
      sdr: SDR.simHash("swarm current goal"), actionHistory: [], subGoals: []
    };
    const swarmTaskOwner = {
      id: "swarm-task-owner", desc: "swarm task owner",
      sdr: SDR.simHash("swarm task owner"), actionHistory: [], subGoals: []
    };
    swarmManager.goals = [swarmCurrentGoal, swarmTaskOwner];
    swarmManager.getCurrentGoal = () => swarmCurrentGoal;
    swarmManager.evaluateProgress = () => 0.1;
    swarmManager.enqueueTask("owned task with exact args", "fs_read", "/memory/required.txt", 1, {
      goalId: swarmTaskOwner.id,
      sequenceId: "swarm-plan",
      sequenceIndex: 0
    });
    let swarmRequestCount = 0;
    let localSwarmPathExecutionCount = 0;
    let swarmExecutedTool = null;
    let swarmExecutedArgs = null;
    const originalProfilerGetMean = Profiler.getMean;
    const originalSwarmContextMask = BitIntel.adjMatrix.updateContextMask;
    Profiler.getMean = () => 0.9;
    BitIntel.adjMatrix.updateContextMask = () => {};
    const swarmController = Object.create(MetaprocessController.prototype);
    swarmController.agent = {
      ctxSDR: window.Octopus.ctxSDR,
      graph: window.Octopus.graph,
      actionStream: {
        _isExecutingStream: false,
        executeActionStream: async task => {
          localSwarmPathExecutionCount++;
          swarmExecutedTool = task?.tool || null;
          swarmExecutedArgs = task?.args || null;
          return { success: true };
        },
        proposeNextAction: () => null
      },
      swarm: {
        peers: new Map([["active-peer", {}]]),
        requestTask: () => { swarmRequestCount++; }
      },
      emotions: null
    };
    swarmController.goalManager = swarmManager;
    swarmController.metrics = { surprise: 0 };
    swarmController.cognitiveMomentum = 0.5;
    swarmController.lastExploitAction = null;
    swarmController.lastExploitTask = null;
    swarmController.updateStateReward = () => {};
    swarmController.addToWorkingMemory = () => {};
    try {
      await swarmController._executeState("EXPLOIT", []);
    } finally {
      Profiler.getMean = originalProfilerGetMean;
      BitIntel.adjMatrix.updateContextMask = originalSwarmContextMask;
      swarmManager.clearTasks();
      swarmManager.goals.forEach(goal => {
        if (goal.sdr) { try { SDR.release(goal.sdr); } catch (_) {} }
      });
    }
    const ownedPlanRemainsLocalUnderLoad =
      swarmRequestCount === 0 &&
      localSwarmPathExecutionCount === 1 &&
      swarmExecutedTool === "fs_read" &&
      swarmExecutedArgs === "/memory/required.txt";

    // Unowned does not mean argument-free: the legacy swarm protocol accepts
    // only description + tool, so an explicit local argument must not vanish.
    const parameterizedSwarmManager = new GoalManager({});
    const parameterizedSwarmGoal = {
      id: "parameterized-swarm-current-goal",
      desc: "parameterized task context",
      sdr: SDR.simHash("parameterized task context"),
      actionHistory: [],
      subGoals: []
    };
    parameterizedSwarmManager.goals = [parameterizedSwarmGoal];
    parameterizedSwarmManager.getCurrentGoal = () => parameterizedSwarmGoal;
    parameterizedSwarmManager.evaluateProgress = () => 0.1;
    parameterizedSwarmManager.enqueueTask(
      "read exact parameterized path",
      "fs_read",
      "/memory/parameterized-required.txt",
      1,
      {}
    );
    let parameterizedSwarmRequestCount = 0;
    let parameterizedLocalExecutionCount = 0;
    let parameterizedExecutedArgs = null;
    const parameterizedProfilerGetMean = Profiler.getMean;
    const parameterizedContextMask = BitIntel.adjMatrix.updateContextMask;
    Profiler.getMean = () => 0.9;
    BitIntel.adjMatrix.updateContextMask = () => {};
    const parameterizedSwarmController = Object.create(MetaprocessController.prototype);
    parameterizedSwarmController.agent = {
      ctxSDR: window.Octopus.ctxSDR,
      graph: window.Octopus.graph,
      actionStream: {
        _isExecutingStream: false,
        executeActionStream: async task => {
          parameterizedLocalExecutionCount++;
          parameterizedExecutedArgs = task?.args || null;
          return { success: true };
        },
        proposeNextAction: () => null
      },
      swarm: {
        peers: new Map([["active-peer", {}]]),
        requestTask: () => { parameterizedSwarmRequestCount++; }
      },
      emotions: null
    };
    parameterizedSwarmController.goalManager = parameterizedSwarmManager;
    parameterizedSwarmController.metrics = { surprise: 0 };
    parameterizedSwarmController.cognitiveMomentum = 0.5;
    parameterizedSwarmController.lastExploitAction = null;
    parameterizedSwarmController.lastExploitTask = null;
    parameterizedSwarmController.updateStateReward = () => {};
    parameterizedSwarmController.addToWorkingMemory = () => {};
    try {
      await parameterizedSwarmController._executeState("EXPLOIT", []);
    } finally {
      Profiler.getMean = parameterizedProfilerGetMean;
      BitIntel.adjMatrix.updateContextMask = parameterizedContextMask;
      parameterizedSwarmManager.clearTasks();
      parameterizedSwarmManager.goals.forEach(goal => {
        if (goal.sdr) { try { SDR.release(goal.sdr); } catch (_) {} }
      });
    }
    const parameterizedTaskRemainsLocalUnderSwarmLoad =
      parameterizedSwarmRequestCount === 0 &&
      parameterizedLocalExecutionCount === 1 &&
      parameterizedExecutedArgs === "/memory/parameterized-required.txt";

    // A highly progressed parent must still schedule an active child goal.
    const childManager = new GoalManager({});
    const parentGoal = {
      id: "parent-with-child", desc: "parent with an active child",
      sdr: SDR.simHash("parent with an active child"),
      subGoals: ["active-child"], actionHistory: []
    };
    const activeChild = {
      id: "active-child", desc: "child task still needs execution",
      sdr: SDR.simHash("child task still needs execution"),
      parentId: parentGoal.id, subGoals: [], actionHistory: []
    };
    childManager.goals = [parentGoal, activeChild];
    childManager.getCurrentGoal = () => parentGoal;
    childManager.evaluateProgress = () => 0.9;
    childManager.enqueueTask("execute active child", "fs_read", "/memory/child.txt", 1, {
      goalId: activeChild.id, parentGoalId: parentGoal.id,
      sequenceId: parentGoal.id, sequenceIndex: 0
    });
    let parentCompletionAttempts = 0;
    childManager.completeGoal = async () => { parentCompletionAttempts++; };
    let childTaskExecutionGoalId = null;
    const childContextMask = BitIntel.adjMatrix.updateContextMask;
    BitIntel.adjMatrix.updateContextMask = () => {};
    const childController = Object.create(MetaprocessController.prototype);
    childController.agent = {
      ctxSDR: window.Octopus.ctxSDR,
      graph: window.Octopus.graph,
      actionStream: {
        _isExecutingStream: false,
        executeActionStream: async (_task, goal) => {
          childTaskExecutionGoalId = goal?.id || null;
          return { success: true };
        },
        proposeNextAction: () => null
      },
      swarm: null,
      emotions: null
    };
    childController.goalManager = childManager;
    childController.metrics = { surprise: 0 };
    childController.cognitiveMomentum = 0.5;
    childController.lastExploitAction = null;
    childController.lastExploitTask = null;
    childController.updateStateReward = () => {};
    childController.addToWorkingMemory = () => {};
    try {
      await childController._executeState("EXPLOIT", []);
    } finally {
      BitIntel.adjMatrix.updateContextMask = childContextMask;
      childManager.clearTasks();
      childManager.goals.forEach(goal => {
        if (goal.sdr) { try { SDR.release(goal.sdr); } catch (_) {} }
      });
    }
    const metaprocessDoesNotStarveActiveChild =
      childTaskExecutionGoalId === activeChild.id &&
      parentCompletionAttempts === 0;

    const affordanceEngine = new ToolAffordanceEngine(window.Octopus);
    const compoundPlan = affordanceEngine.planToolSequence(
      "Research the zephyrite pump, summarize the findings, and save the summary to /memory/scratchpad.txt"
    );
    const compoundPlanShapeCorrect =
      compoundPlan.length === 3 &&
      compoundPlan[0]?.tool === "web_search" &&
      compoundPlan[0]?.args === "zephyrite pump" &&
      compoundPlan[1]?.tool === "text_summarize" &&
      compoundPlan[1]?.argsTemplate === "{{PREVIOUS_RESULT}}" &&
      compoundPlan[2]?.tool === "fs_append" &&
      compoundPlan[2]?.argsTemplate === "/memory/scratchpad.txt | {{PREVIOUS_RESULT}}";
    const noPunctuationCompoundPlan = affordanceEngine.planToolSequence(
      "Research the zephyrite pump and then summarize the retrieved findings and save to /memory/scratchpad.txt"
    );
    const compoundPlanWithoutCommaCorrect =
      noPunctuationCompoundPlan.length === 3 &&
      noPunctuationCompoundPlan[0]?.tool === "web_search" &&
      noPunctuationCompoundPlan[0]?.args === "zephyrite pump" &&
      noPunctuationCompoundPlan[1]?.tool === "text_summarize" &&
      noPunctuationCompoundPlan[2]?.tool === "fs_append";

    const summarizerRegistered = ToolForge.registry.has("text_summarize");
    let summaryToolSmoke = false;
    if (summarizerRegistered) {
      try {
        const sampleText = [
          "The zephyrite pump operates at a stable pressure under normal load.",
          "The intake valve prevents reverse flow during the startup sequence.",
          "A pressure sensor measures the output in kilopascals.",
          "The control unit reduces speed when the output pressure rises.",
          "A maintenance inspection found wear on the secondary bearing.",
          "Replacing the bearing restored the measured pressure to its target range."
        ].join(" ");
        const summaryResult = await ToolForge.use("text_summarize", sampleText);
        const summaryText = summaryResult && typeof summaryResult === "object" && summaryResult.result !== undefined
          ? String(summaryResult.result)
          : String(summaryResult || "");
        summaryToolSmoke = summaryText.includes("TASK SUMMARY") && summaryText.length > 40;
      } catch (_) {}
    }

    // Verify that the queue retains templates, then pass actual output through
    // three production ActionStreamEngine calls on separate child goals.
    const templateGoal = { id: "template-goal", desc: "compound research plan" };
    const templateQueueManager = new GoalManager({});
    templateQueueManager.goals = [templateGoal];
    const templateQueueApiAvailable =
      typeof templateQueueManager.enqueueGoalSequence === "function";
    const templateTasksQueued = templateQueueApiAvailable
      ? templateQueueManager.enqueueGoalSequence(templateGoal, compoundPlan)
      : 0;
    const templateQueueMetadataPreserved =
      templateQueueApiAvailable &&
      templateTasksQueued === 3 &&
      templateQueueManager.taskQueue[1]?.argsTemplate === "{{PREVIOUS_RESULT}}" &&
      templateQueueManager.taskQueue[2]?.argsTemplate === "/memory/scratchpad.txt | {{PREVIOUS_RESULT}}";
    templateQueueManager.clearTasks();

    const pipelineManager = new GoalManager({});
    const pipelineRoot = {
      id: "research-pipeline-root",
      desc: "research pipeline",
      sdr: SDR.simHash("research pipeline"),
      subGoals: [],
      lastToolResult: null
    };
    const pipelineOwners = [0, 1, 2].map(index => ({
      id: "research-pipeline-step-" + index,
      desc: "research pipeline step " + index,
      parentId: pipelineRoot.id,
      sequenceId: pipelineRoot.id,
      sequenceIndex: index,
      sdr: SDR.simHash("research pipeline step " + index),
      lastProgressVal: 0,
      attempts: 0,
      subGoals: []
    }));
    pipelineRoot.subGoals = pipelineOwners.map(goal => goal.id);
    pipelineManager.goals = [pipelineRoot, ...pipelineOwners];
    pipelineManager.hasTasksForGoal = () => true;
    pipelineManager.completeGoal = async () => {};
    const pipelineAgent = {
      ctxSDR: window.Octopus.ctxSDR,
      graph: window.Octopus.graph,
      metaprocess: { goalManager: pipelineManager },
      ingest() {}
    };
    const pipelineStream = new ActionStreamEngine(pipelineAgent);
    pipelineStream._produceGoalOutcomeArtifact = async () => {};
    pipelineStream._ingestEmpiricalActionOutcome = () => {};
    const pipelineCalls = [];
    const originalPipelineToolUse = ToolForge.use;
    ToolForge.use = async (tool, args) => {
      pipelineCalls.push({ tool, args });
      if (tool === "web_search") return "Raw research findings: the pump reaches 42 kilopascals at nominal load.";
      if (tool === "text_summarize") return "Concise summary: nominal pump pressure is 42 kilopascals.";
      if (tool === "fs_append") return { result: "Successfully appended summary to /memory/scratchpad.txt" };
      return "Unexpected pipeline tool " + tool;
    };
    try {
      if (compoundPlanShapeCorrect) {
        for (let index = 0; index < compoundPlan.length; index++) {
          const step = compoundPlan[index];
          await pipelineStream.executeActionStream({
            ...step,
            goalId: pipelineOwners[index].id,
            parentGoalId: pipelineRoot.id,
            sequenceId: pipelineRoot.id,
            sequenceIndex: index
          }, pipelineOwners[index]);
        }
      }
    } finally {
      ToolForge.use = originalPipelineToolUse;
      pipelineManager.clearTasks();
      pipelineManager.goals.forEach(goal => {
        if (goal.sdr) { try { SDR.release(goal.sdr); } catch (_) {} }
      });
    }
    const sequenceResultHandoffCorrect =
      pipelineCalls.length === 3 &&
      pipelineCalls[0].tool === "web_search" &&
      pipelineCalls[0].args === "zephyrite pump" &&
      pipelineCalls[1].tool === "text_summarize" &&
      pipelineCalls[1].args === "Raw research findings: the pump reaches 42 kilopascals at nominal load." &&
      pipelineCalls[2].tool === "fs_append" &&
      pipelineCalls[2].args === "/memory/scratchpad.txt | Concise summary: nominal pump pressure is 42 kilopascals." &&
      pipelineRoot.lastToolResult?.sequenceId === pipelineRoot.id;

    // Failure/recovery diagnostic: an older successful result must never
    // be reused after a middle step fails. A learned prerequisite runs first,
    // the failed step is retried, and only its fresh output may reach step 3.
    const failureManager = new GoalManager({});
    const failureRoot = {
      id: "failure-recovery-root",
      desc: "research, summarize, and save with recovery",
      sequenceId: "failure-recovery-sequence",
      sdr: SDR.simHash("failure recovery root"),
      subGoals: [],
      actionHistory: [],
      lastProgressVal: 0,
      attempts: 0
    };
    failureManager.goals = [failureRoot];
    failureManager.completeGoal = async () => {};
    const failureAgent = {
      ctxSDR: window.Octopus.ctxSDR,
      graph: window.Octopus.graph,
      metaprocess: { goalManager: failureManager },
      ingest() {}
    };
    const failureStream = new ActionStreamEngine(failureAgent);
    failureStream._produceGoalOutcomeArtifact = async () => {};
    failureStream._ingestEmpiricalActionOutcome = () => {};
    const failureTasks = [
      {
        desc: "search source",
        tool: "web_search",
        args: "zephyrite pump",
        priority: 100,
        sequenceIndex: 0
      },
      {
        desc: "summarize source",
        tool: "text_summarize",
        args: "",
        argsTemplate: "{{PREVIOUS_RESULT}}",
        priority: 100,
        sequenceIndex: 1
      },
      {
        desc: "save summary",
        tool: "fs_append",
        args: "",
        argsTemplate: "/memory/failure-recovery.txt | {{PREVIOUS_RESULT}}",
        priority: 99,
        sequenceIndex: 2
      }
    ];
    for (const step of failureTasks) {
      failureManager.enqueueTask(step.desc, step.tool, step.args, step.priority, {
        goalId: failureRoot.id,
        sequenceId: failureRoot.sequenceId,
        sequenceIndex: step.sequenceIndex,
        ...(step.argsTemplate ? { argsTemplate: step.argsTemplate } : {})
      });
    }
    // Supply metadata to the pinned legacy baseline as well, isolating the
    // action-stream and queue failure behavior rather than API availability.
    for (let index = 0; index < failureManager.taskQueue.length; index++) {
      const queued = failureManager.taskQueue[index];
      const intended = failureTasks[index];
      queued.goalId ||= failureRoot.id;
      queued.sequenceId ||= failureRoot.sequenceId;
      queued.sequenceIndex ??= intended.sequenceIndex;
      if (intended.argsTemplate) queued.argsTemplate ||= intended.argsTemplate;
    }

    let summaryAttempts = 0;
    let appendBeforeRetry = null;
    let finalRecoveredAppendArgs = null;
    const recoveryCalls = [];
    const originalFailureToolUse = ToolForge.use;
    ToolForge.use = async (tool, args) => {
      recoveryCalls.push({ tool, args });
      if (tool === "web_search") return "Fresh source output from the first step.";
      if (tool === "text_summarize") {
        summaryAttempts++;
        return summaryAttempts === 1
          ? "Error: deterministic intermediate-step failure"
          : "Recovered summary generated by the successful retry.";
      }
      if (tool === "env_explore") return "Environment prerequisite completed.";
      if (tool === "fs_append") {
        if (summaryAttempts < 2) appendBeforeRetry = args;
        else finalRecoveredAppendArgs = args;
        return "Successfully appended the recovered summary.";
      }
      return "Unexpected recovery tool " + tool;
    };
    let failureRecovery = {
      summaryAttempts: 0,
      calls: [],
      downstreamBlockedUntilRetry: false,
      prerequisiteRanBeforeRetry: false,
      retryRanBeforeSave: false,
      freshResultReachedFinalStep: false,
      sequenceFailureCleared: false
    };
    try {
      const firstStep = failureManager.dequeueTask();
      await failureStream.executeActionStream(firstStep, failureRoot);
      const failedStep = failureManager.dequeueTask();
      const failedOutcome = await failureStream.executeActionStream(failedStep, failureRoot);

      const afterFailure = failureManager.dequeueTask();
      const downstreamBlockedUntilRetry =
        afterFailure?.tool !== "fs_append" &&
        failureRoot.sequenceFailure?.sequenceIndex === 1;

      if (afterFailure) {
        failureRecovery.prerequisiteRanBeforeRetry =
          afterFailure.tool === "env_explore" &&
          afterFailure.sequenceIndex === 1 &&
          afterFailure.sequencePhase === -1;
        await failureStream.executeActionStream(afterFailure, failureRoot);
      }

      const retryStep = failureManager.dequeueTask();
      failureRecovery.retryRanBeforeSave =
        retryStep?.tool === "text_summarize" &&
        retryStep?.sequenceIndex === 1 &&
        retryStep?.sequencePhase === 0;
      if (retryStep) {
        await failureStream.executeActionStream(retryStep, failureRoot);
      }
      const failureClearedImmediatelyAfterRetry = failureRoot.sequenceFailure == null;
      const retryResultIndex = failureRoot.lastToolResult?.sequenceIndex ?? null;

      const finalStep = failureManager.dequeueTask();
      if (finalStep?.tool === "fs_append") {
        await failureStream.executeActionStream(finalStep, failureRoot);
      }

      failureRecovery = {
        summaryAttempts,
        calls: recoveryCalls,
        failedOutcomeSuccess: failedOutcome?.success === true,
        downstreamBlockedUntilRetry,
        prerequisiteRanBeforeRetry: failureRecovery.prerequisiteRanBeforeRetry,
        retryRanBeforeSave: failureRecovery.retryRanBeforeSave,
        freshResultReachedFinalStep:
          finalRecoveredAppendArgs === "/memory/failure-recovery.txt | Recovered summary generated by the successful retry.",
        appendBeforeRetry,
        finalRecoveredAppendArgs,
        sequenceFailureCleared:
          failureClearedImmediatelyAfterRetry && retryResultIndex === 1,
        retryResultIndexAfterRecovery: retryResultIndex,
        finalSequenceResultIndex: failureRoot.lastToolResult?.sequenceIndex ?? null
      };
    } finally {
      ToolForge.use = originalFailureToolUse;
      failureManager.clearTasks();
      if (failureRoot.sdr) { try { SDR.release(failureRoot.sdr); } catch (_) {} }
    }

    const failureRecoveryCorrect =
      failureRecovery.downstreamBlockedUntilRetry &&
      failureRecovery.prerequisiteRanBeforeRetry &&
      failureRecovery.retryRanBeforeSave &&
      failureRecovery.freshResultReachedFinalStep &&
      failureRecovery.sequenceFailureCleared;

    // The prerequisite can also fail. The agent must stop its automatic
    // helper loop and keep the original retry + downstream work blocked.
    const terminalManager = new GoalManager({});
    const terminalRoot = {
      id: "terminal-recovery-root",
      desc: "bounded recovery plan",
      sequenceId: "terminal-recovery-sequence",
      sdr: SDR.simHash("terminal recovery root"),
      subGoals: [],
      actionHistory: [],
      lastProgressVal: 0,
      attempts: 0
    };
    terminalManager.goals = [terminalRoot];
    terminalManager.completeGoal = async () => {};
    const terminalAgent = {
      ctxSDR: window.Octopus.ctxSDR,
      graph: window.Octopus.graph,
      metaprocess: { goalManager: terminalManager },
      ingest() {}
    };
    const terminalStream = new ActionStreamEngine(terminalAgent);
    terminalStream._produceGoalOutcomeArtifact = async () => {};
    terminalStream._ingestEmpiricalActionOutcome = () => {};
    const terminalSteps = [
      { desc: "terminal search", tool: "web_search", args: "pump", priority: 100, sequenceIndex: 0 },
      { desc: "terminal summary", tool: "text_summarize", args: "", argsTemplate: "{{PREVIOUS_RESULT}}", priority: 100, sequenceIndex: 1 },
      { desc: "terminal save", tool: "fs_append", args: "", argsTemplate: "/memory/terminal.txt | {{PREVIOUS_RESULT}}", priority: 99, sequenceIndex: 2 }
    ];
    for (const step of terminalSteps) {
      terminalManager.enqueueTask(step.desc, step.tool, step.args, step.priority, {
        goalId: terminalRoot.id,
        sequenceId: terminalRoot.sequenceId,
        sequenceIndex: step.sequenceIndex,
        ...(step.argsTemplate ? { argsTemplate: step.argsTemplate } : {})
      });
    }
    for (let index = 0; index < terminalManager.taskQueue.length; index++) {
      const queued = terminalManager.taskQueue[index];
      const intended = terminalSteps[index];
      queued.goalId ||= terminalRoot.id;
      queued.sequenceId ||= terminalRoot.sequenceId;
      queued.sequenceIndex ??= intended.sequenceIndex;
      if (intended.argsTemplate) queued.argsTemplate ||= intended.argsTemplate;
    }
    const originalTerminalToolUse = ToolForge.use;
    let terminalSummaryAttempts = 0;
    let terminalPrerequisiteAttempts = 0;
    let terminalDownstreamCalls = 0;
    ToolForge.use = async tool => {
      if (tool === "web_search") return "Fresh source output.";
      if (tool === "text_summarize") {
        terminalSummaryAttempts++;
        return "Error: deterministic summary outage";
      }
      if (tool === "env_explore") {
        terminalPrerequisiteAttempts++;
        return "Error: deterministic prerequisite outage";
      }
      if (tool === "fs_append") {
        terminalDownstreamCalls++;
        return "Unexpected downstream execution after recovery failure.";
      }
      return "Unexpected terminal recovery tool " + tool;
    };
    let terminalRecoveryStopsLoop = false;
    try {
      const firstTerminalTask = terminalManager.dequeueTask();
      await terminalStream.executeActionStream(firstTerminalTask, terminalRoot);
      const failedTerminalTask = terminalManager.dequeueTask();
      await terminalStream.executeActionStream(failedTerminalTask, terminalRoot);
      const prerequisiteTerminalTask = terminalManager.dequeueTask();
      if (prerequisiteTerminalTask?.tool === "env_explore") {
        await terminalStream.executeActionStream(prerequisiteTerminalTask, terminalRoot);
      }
      const afterPrerequisiteFailure = terminalManager.dequeueTask();
      terminalRecoveryStopsLoop =
        prerequisiteTerminalTask?.tool === "env_explore" &&
        terminalRoot.sequenceFailure?.terminal === true &&
        afterPrerequisiteFailure === null &&
        terminalManager.taskQueue.length === 2 &&
        terminalSummaryAttempts === 1 &&
        terminalPrerequisiteAttempts === 1 &&
        terminalDownstreamCalls === 0;
    } finally {
      ToolForge.use = originalTerminalToolUse;
      terminalManager.clearTasks();
      if (terminalRoot.sdr) { try { SDR.release(terminalRoot.sdr); } catch (_) {} }
    }

    // If the prerequisite succeeds but the original retry fails again,
    // the same step still has exhausted its one recovery cycle.
    const repeatedFailureManager = new GoalManager({});
    const repeatedFailureRoot = {
      id: "repeat-failure-root",
      desc: "bounded repeated failure plan",
      sequenceId: "repeat-failure-sequence",
      sdr: SDR.simHash("bounded repeated failure root"),
      subGoals: [],
      actionHistory: [],
      lastProgressVal: 0,
      attempts: 0
    };
    repeatedFailureManager.goals = [repeatedFailureRoot];
    repeatedFailureManager.completeGoal = async () => {};
    const repeatedFailureAgent = {
      ctxSDR: window.Octopus.ctxSDR,
      graph: window.Octopus.graph,
      metaprocess: { goalManager: repeatedFailureManager },
      ingest() {}
    };
    const repeatedFailureStream = new ActionStreamEngine(repeatedFailureAgent);
    repeatedFailureStream._produceGoalOutcomeArtifact = async () => {};
    repeatedFailureStream._ingestEmpiricalActionOutcome = () => {};
    const repeatedFailureSteps = [
      { desc: "repeat search", tool: "web_search", args: "pump", priority: 100, sequenceIndex: 0 },
      { desc: "repeat summary", tool: "text_summarize", args: "", argsTemplate: "{{PREVIOUS_RESULT}}", priority: 100, sequenceIndex: 1 },
      { desc: "repeat save", tool: "fs_append", args: "", argsTemplate: "/memory/repeat.txt | {{PREVIOUS_RESULT}}", priority: 99, sequenceIndex: 2 }
    ];
    for (const step of repeatedFailureSteps) {
      repeatedFailureManager.enqueueTask(step.desc, step.tool, step.args, step.priority, {
        goalId: repeatedFailureRoot.id,
        sequenceId: repeatedFailureRoot.sequenceId,
        sequenceIndex: step.sequenceIndex,
        ...(step.argsTemplate ? { argsTemplate: step.argsTemplate } : {})
      });
    }
    const originalRepeatedFailureToolUse = ToolForge.use;
    let repeatedSummaryAttempts = 0;
    let repeatedPrerequisiteAttempts = 0;
    let repeatedDownstreamCalls = 0;
    ToolForge.use = async tool => {
      if (tool === "web_search") return "Fresh source output.";
      if (tool === "text_summarize") {
        repeatedSummaryAttempts++;
        return "Error: persistent summary failure";
      }
      if (tool === "env_explore") {
        repeatedPrerequisiteAttempts++;
        return "Prerequisite succeeded.";
      }
      if (tool === "fs_append") {
        repeatedDownstreamCalls++;
        return "Unexpected downstream execution.";
      }
      return "Unexpected repeated-failure tool " + tool;
    };
    let repeatedRetryFailureStopsLoop = false;
    try {
      const firstStep = repeatedFailureManager.dequeueTask();
      await repeatedFailureStream.executeActionStream(firstStep, repeatedFailureRoot);
      const initialFailure = repeatedFailureManager.dequeueTask();
      await repeatedFailureStream.executeActionStream(initialFailure, repeatedFailureRoot);
      const prerequisite = repeatedFailureManager.dequeueTask();
      if (prerequisite?.tool === "env_explore") {
        await repeatedFailureStream.executeActionStream(prerequisite, repeatedFailureRoot);
      }
      const retry = repeatedFailureManager.dequeueTask();
      if (retry?.tool === "text_summarize") {
        await repeatedFailureStream.executeActionStream(retry, repeatedFailureRoot);
      }
      const afterRepeatedFailure = repeatedFailureManager.dequeueTask();
      repeatedRetryFailureStopsLoop =
        prerequisite?.tool === "env_explore" &&
        retry?.tool === "text_summarize" &&
        repeatedFailureRoot.sequenceFailure?.terminal === true &&
        repeatedFailureRoot.sequenceFailure?.retryFailed === true &&
        afterRepeatedFailure === null &&
        repeatedFailureManager.taskQueue.length === 1 &&
        repeatedSummaryAttempts === 2 &&
        repeatedPrerequisiteAttempts === 1 &&
        repeatedDownstreamCalls === 0;
    } finally {
      ToolForge.use = originalRepeatedFailureToolUse;
      repeatedFailureManager.clearTasks();
      if (repeatedFailureRoot.sdr) { try { SDR.release(repeatedFailureRoot.sdr); } catch (_) {} }
    }

    // Step zero is a special boundary: a Retry task at index 0 must not
    // be mistaken for a fresh sequence and erase the recovery counter.
    const firstStepFailureManager = new GoalManager({});
    const firstStepFailureRoot = {
      id: "first-step-retry-root",
      desc: "first-step bounded recovery",
      sequenceId: "first-step-retry-sequence",
      sdr: SDR.simHash("first-step bounded recovery"),
      subGoals: [],
      actionHistory: [],
      lastProgressVal: 0,
      attempts: 0
    };
    firstStepFailureManager.goals = [firstStepFailureRoot];
    firstStepFailureManager.completeGoal = async () => {};
    const firstStepFailureAgent = {
      ctxSDR: window.Octopus.ctxSDR,
      graph: window.Octopus.graph,
      metaprocess: { goalManager: firstStepFailureManager },
      ingest() {}
    };
    const firstStepFailureStream = new ActionStreamEngine(firstStepFailureAgent);
    firstStepFailureStream._produceGoalOutcomeArtifact = async () => {};
    firstStepFailureStream._ingestEmpiricalActionOutcome = () => {};
    firstStepFailureManager.enqueueTask("first search", "web_search", "pump", 100, {
      goalId: firstStepFailureRoot.id,
      sequenceId: firstStepFailureRoot.sequenceId,
      sequenceIndex: 0
    });
    firstStepFailureManager.enqueueTask("save after first search", "fs_append", "", 99, {
      goalId: firstStepFailureRoot.id,
      sequenceId: firstStepFailureRoot.sequenceId,
      sequenceIndex: 1,
      argsTemplate: "/memory/first-step.txt | {{PREVIOUS_RESULT}}"
    });
    const originalFirstStepToolUse = ToolForge.use;
    let firstStepSearchAttempts = 0;
    let firstStepPrerequisiteAttempts = 0;
    let firstStepDownstreamCalls = 0;
    ToolForge.use = async tool => {
      if (tool === "web_search") {
        firstStepSearchAttempts++;
        return "Error: persistent first-step failure";
      }
      if (tool === "env_explore") {
        firstStepPrerequisiteAttempts++;
        return "Prerequisite succeeded.";
      }
      if (tool === "fs_append") {
        firstStepDownstreamCalls++;
        return "Unexpected downstream execution.";
      }
      return "Unexpected first-step recovery tool " + tool;
    };
    let stepZeroRetryKeepsBudget = false;
    try {
      const firstTask = firstStepFailureManager.dequeueTask();
      await firstStepFailureStream.executeActionStream(firstTask, firstStepFailureRoot);
      const prerequisite = firstStepFailureManager.dequeueTask();
      if (prerequisite?.tool === "env_explore") {
        await firstStepFailureStream.executeActionStream(prerequisite, firstStepFailureRoot);
      }
      const retry = firstStepFailureManager.dequeueTask();
      if (retry?.tool === "web_search") {
        await firstStepFailureStream.executeActionStream(retry, firstStepFailureRoot);
      }
      const downstream = firstStepFailureManager.dequeueTask();
      stepZeroRetryKeepsBudget =
        prerequisite?.tool === "env_explore" &&
        retry?.tool === "web_search" &&
        /^Retry:\s*/i.test(retry.desc) &&
        firstStepFailureRoot.sequenceFailure?.terminal === true &&
        firstStepFailureRoot.sequenceFailure?.retryFailed === true &&
        downstream === null &&
        firstStepFailureManager.taskQueue.length === 1 &&
        firstStepSearchAttempts === 2 &&
        firstStepPrerequisiteAttempts === 1 &&
        firstStepDownstreamCalls === 0;
    } finally {
      ToolForge.use = originalFirstStepToolUse;
      firstStepFailureManager.clearTasks();
      if (firstStepFailureRoot.sdr) { try { SDR.release(firstStepFailureRoot.sdr); } catch (_) {} }
    }

    const toolRoutingCases = [
      { prompt: "read file /memory/scratchpad.txt", expected: "fs_read" },
      { prompt: "list directory /memory", expected: "fs_list" },
      { prompt: "write file /memory/scratchpad.txt: benchmark note", expected: "fs_write" },
      { prompt: "calculate 17 * 19", expected: "math_eval" },
      { prompt: "search for zephyrite pump", expected: "web_search" },
      { prompt: "fetch https://example.com/data", expected: "web_fetch" },
      { prompt: "run diagnostic", expected: "self_test_run" }
    ];
    const toolRouting = toolRoutingCases.map(item => {
      const selected = window.Octopus.actionStream.groundGoalToAction(item.prompt);
      return {
        prompt: item.prompt,
        expected: item.expected,
        selected: selected?.tool || null,
        correct: selected?.tool === item.expected,
        confidence: selected?.confidence ?? null
      };
    });

    return {
      sequenceTrials,
      queueLimit: capacityManager.maxTasks ?? 32,
      hasAtomicSequenceAdmission,
      templateQueueApiAvailable,
      dependencyMetadataStored: metadataStored,
      sequenceTrialsPassed: sequenceTrials.filter(item =>
        JSON.stringify(item.order) === JSON.stringify([0, 1, 2])
      ).length,
      decompositionMetadataPreserved,
      decomposedTaskMetadata: integrationMetadata,
      identicalTasksKeepSeparateOwners,
      capacityAdmissionAtomic,
      malformedAccepted,
      malformedSequenceRejectedAtomically,
      duplicateIndexAccepted,
      duplicateIndicesRejectedAtomically,
      descendingIndexAccepted,
      descendingIndicesRejectedAtomically,
      gappedIndexAccepted,
      gappedIndicesRemainValid,
      mismatchedSequenceAccepted,
      mismatchedSequenceIdsRejectedAtomically,
      explicitSequenceAccepted,
      sharedExplicitSequenceIdAccepted,
      invalidDescriptionAccepted,
      invalidSequenceDescriptionRejectedAtomically,
      evictionPreservesWholeSequences,
      hasAtomicLoadShedding,
      loadSheddingRemovedCount,
      loadSheddingPreservesSequenceIntegrity,
      childFocusedLoadSheddingRemovedCount,
      childFocusedLoadSheddingPreservesCurrentSequence,
      admittedPrioritiesFinite,
      selectedNonFinitePriorityTasks,
      nonFinitePriorityTasksRemainSelectable,
      legacyNonFinitePriorityRemainsSelectable,
      noGoalLoadBefore,
      noGoalRemainingPriorities,
      noGoalLoadSheddingCorrect,
      noGoalLoadSheddingRemovedCount,
      hasPolicyErrorProtection,
      policyErrorRemovedCount,
      policyErrorPreservesWholeSequence,
      atomicDecompositionRollbackCorrect,
      ambiguityDetected,
      ambiguousTaskDropped,
      staleTaskDropped,
      sameSubtasksKeepDistinctParents,
      prerequisitePhaseOrdered,
      defaultActionWasDeferred,
      goalSequenceQueuedAlongsideUnrelatedWork,
      affordanceSequenceKeepsStepOrder,
      plannedStepCount,
      dispatchedGoalId,
      expectedDispatchedGoalId: taskOwner.id,
      ownerAttributionCorrect: dispatchedGoalId === taskOwner.id,
      metaprocessRecordedGoalId,
      metaprocessExecutedGoalId,
      metaprocessOwnerAttributionCorrect,
      metaprocessProgressTracksTaskOwner,
      metaprocessInFlightGuardCorrect,
      metaprocessExecutionCount,
      ownedPlanRemainsLocalUnderLoad,
      parameterizedSwarmRequestCount,
      parameterizedLocalExecutionCount,
      parameterizedExecutedArgs,
      parameterizedTaskRemainsLocalUnderSwarmLoad,
      metaprocessDoesNotStarveActiveChild,
      childTaskExecutionGoalId,
      parentCompletionAttempts,
      swarmRequestCount,
      localSwarmPathExecutionCount,
      swarmExecutedTool,
      swarmExecutedArgs,
      progressGoalIds,
      completionCalled: completed.length > 0,
      completionArgs: completed,
      completionBlockedByActiveChild,
      goalLocalCompletionCorrect:
        completed.length > 0 && completed[0]?.[0] === completingGoal.id,
      compoundPlan: compoundPlan.map(step => ({
        tool: step.tool, args: step.args, argsTemplate: step.argsTemplate || null, desc: step.desc
      })),
      compoundPlanShapeCorrect,
      compoundPlanWithoutCommaCorrect,
      summarizerRegistered,
      summaryToolSmoke,
      templateQueueMetadataPreserved,
      sequenceResultHandoffCorrect,
      pipelineCalls,
      failureRecovery,
      failureRecoveryCorrect,
      failureRecoveryReproducesStaleExecution:
        !failureRecovery.downstreamBlockedUntilRetry ||
        !failureRecovery.freshResultReachedFinalStep,
      terminalRecoveryStopsLoop,
      repeatedRetryFailureStopsLoop,
      stepZeroRetryKeepsBudget,
      firstStepSearchAttempts,
      firstStepPrerequisiteAttempts,
      firstStepDownstreamCalls,
      repeatedSummaryAttempts,
      repeatedPrerequisiteAttempts,
      repeatedDownstreamCalls,
      terminalSummaryAttempts,
      terminalPrerequisiteAttempts,
      terminalDownstreamCalls,
      toolRouting,
      toolRoutingAccuracy: toolRouting.filter(item => item.correct).length / toolRouting.length
    };
  }, priorityCases);

  await page.close();
  return { build, ...result, pageErrors };
}

function summarize(run) {
  return {
    dependencyMetadataStored: run.dependencyMetadataStored,
    decompositionMetadataPreserved: run.decompositionMetadataPreserved,
    decomposedTaskMetadata: run.decomposedTaskMetadata,
    identicalTasksKeepSeparateOwners: run.identicalTasksKeepSeparateOwners,
    capacityAdmissionAtomic: run.capacityAdmissionAtomic,
    malformedAccepted: run.malformedAccepted,
    malformedSequenceRejectedAtomically: run.malformedSequenceRejectedAtomically,
    duplicateIndexAccepted: run.duplicateIndexAccepted,
    duplicateIndicesRejectedAtomically: run.duplicateIndicesRejectedAtomically,
    descendingIndexAccepted: run.descendingIndexAccepted,
    descendingIndicesRejectedAtomically: run.descendingIndicesRejectedAtomically,
    gappedIndexAccepted: run.gappedIndexAccepted,
    gappedIndicesRemainValid: run.gappedIndicesRemainValid,
    mismatchedSequenceAccepted: run.mismatchedSequenceAccepted,
    mismatchedSequenceIdsRejectedAtomically: run.mismatchedSequenceIdsRejectedAtomically,
    explicitSequenceAccepted: run.explicitSequenceAccepted,
    sharedExplicitSequenceIdAccepted: run.sharedExplicitSequenceIdAccepted,
    invalidDescriptionAccepted: run.invalidDescriptionAccepted,
    invalidSequenceDescriptionRejectedAtomically: run.invalidSequenceDescriptionRejectedAtomically,
    hasAtomicSequenceAdmission: run.hasAtomicSequenceAdmission,
    templateQueueApiAvailable: run.templateQueueApiAvailable,
    evictionPreservesWholeSequences: run.evictionPreservesWholeSequences,
    hasAtomicLoadShedding: run.hasAtomicLoadShedding,
    loadSheddingRemovedCount: run.loadSheddingRemovedCount,
    loadSheddingPreservesSequenceIntegrity: run.loadSheddingPreservesSequenceIntegrity,
    childFocusedLoadSheddingRemovedCount: run.childFocusedLoadSheddingRemovedCount,
    childFocusedLoadSheddingPreservesCurrentSequence: run.childFocusedLoadSheddingPreservesCurrentSequence,
    admittedPrioritiesFinite: run.admittedPrioritiesFinite,
    selectedNonFinitePriorityTasks: run.selectedNonFinitePriorityTasks,
    nonFinitePriorityTasksRemainSelectable: run.nonFinitePriorityTasksRemainSelectable,
    legacyNonFinitePriorityRemainsSelectable: run.legacyNonFinitePriorityRemainsSelectable,
    noGoalLoadBefore: run.noGoalLoadBefore,
    noGoalRemainingPriorities: run.noGoalRemainingPriorities,
    noGoalLoadSheddingCorrect: run.noGoalLoadSheddingCorrect,
    noGoalLoadSheddingRemovedCount: run.noGoalLoadSheddingRemovedCount,
    hasPolicyErrorProtection: run.hasPolicyErrorProtection,
    policyErrorRemovedCount: run.policyErrorRemovedCount,
    policyErrorPreservesWholeSequence: run.policyErrorPreservesWholeSequence,
    atomicDecompositionRollbackCorrect: run.atomicDecompositionRollbackCorrect,
    ambiguityDetected: run.ambiguityDetected,
    ambiguousTaskDropped: run.ambiguousTaskDropped,
    staleTaskDropped: run.staleTaskDropped,
    sameSubtasksKeepDistinctParents: run.sameSubtasksKeepDistinctParents,
    prerequisitePhaseOrdered: run.prerequisitePhaseOrdered,
    defaultActionWasDeferred: run.defaultActionWasDeferred,
    goalSequenceQueuedAlongsideUnrelatedWork: run.goalSequenceQueuedAlongsideUnrelatedWork,
    affordanceSequenceKeepsStepOrder: run.affordanceSequenceKeepsStepOrder,
    plannedStepCount: run.plannedStepCount,
    sequenceTrialsPassed: run.sequenceTrialsPassed,
    sequenceTrials: run.sequenceTrials,
    ownerAttributionCorrect: run.ownerAttributionCorrect,
    metaprocessRecordedGoalId: run.metaprocessRecordedGoalId,
    metaprocessExecutedGoalId: run.metaprocessExecutedGoalId,
    metaprocessOwnerAttributionCorrect: run.metaprocessOwnerAttributionCorrect,
    metaprocessProgressTracksTaskOwner: run.metaprocessProgressTracksTaskOwner,
    metaprocessInFlightGuardCorrect: run.metaprocessInFlightGuardCorrect,
    metaprocessExecutionCount: run.metaprocessExecutionCount,
    ownedPlanRemainsLocalUnderLoad: run.ownedPlanRemainsLocalUnderLoad,
    parameterizedSwarmRequestCount: run.parameterizedSwarmRequestCount,
    parameterizedLocalExecutionCount: run.parameterizedLocalExecutionCount,
    parameterizedExecutedArgs: run.parameterizedExecutedArgs,
    parameterizedTaskRemainsLocalUnderSwarmLoad: run.parameterizedTaskRemainsLocalUnderSwarmLoad,
    metaprocessDoesNotStarveActiveChild: run.metaprocessDoesNotStarveActiveChild,
    childTaskExecutionGoalId: run.childTaskExecutionGoalId,
    parentCompletionAttempts: run.parentCompletionAttempts,
    swarmRequestCount: run.swarmRequestCount,
    localSwarmPathExecutionCount: run.localSwarmPathExecutionCount,
    swarmExecutedTool: run.swarmExecutedTool,
    swarmExecutedArgs: run.swarmExecutedArgs,
    progressGoalIds: run.progressGoalIds,
    toolRouting: run.toolRouting,
    toolRoutingAccuracy: run.toolRoutingAccuracy,
    dispatchedGoalId: run.dispatchedGoalId,
    expectedDispatchedGoalId: run.expectedDispatchedGoalId,
    goalLocalCompletionCorrect: run.goalLocalCompletionCorrect,
    completionBlockedByActiveChild: run.completionBlockedByActiveChild,
    completionCalled: run.completionCalled,
    compoundPlan: run.compoundPlan,
    compoundPlanShapeCorrect: run.compoundPlanShapeCorrect,
    compoundPlanWithoutCommaCorrect: run.compoundPlanWithoutCommaCorrect,
    summarizerRegistered: run.summarizerRegistered,
    summaryToolSmoke: run.summaryToolSmoke,
    templateQueueMetadataPreserved: run.templateQueueMetadataPreserved,
    sequenceResultHandoffCorrect: run.sequenceResultHandoffCorrect,
    pipelineCalls: run.pipelineCalls,
    failureRecovery: run.failureRecovery,
    failureRecoveryCorrect: run.failureRecoveryCorrect,
    failureRecoveryReproducesStaleExecution: run.failureRecoveryReproducesStaleExecution,
    terminalRecoveryStopsLoop: run.terminalRecoveryStopsLoop,
    repeatedRetryFailureStopsLoop: run.repeatedRetryFailureStopsLoop,
    stepZeroRetryKeepsBudget: run.stepZeroRetryKeepsBudget,
    firstStepSearchAttempts: run.firstStepSearchAttempts,
    firstStepPrerequisiteAttempts: run.firstStepPrerequisiteAttempts,
    firstStepDownstreamCalls: run.firstStepDownstreamCalls,
    repeatedSummaryAttempts: run.repeatedSummaryAttempts,
    repeatedPrerequisiteAttempts: run.repeatedPrerequisiteAttempts,
    repeatedDownstreamCalls: run.repeatedDownstreamCalls,
    terminalSummaryAttempts: run.terminalSummaryAttempts,
    terminalPrerequisiteAttempts: run.terminalPrerequisiteAttempts,
    terminalDownstreamCalls: run.terminalDownstreamCalls,
    pageErrors: run.pageErrors
  };
}

const browser = await chromium.launch({ headless: true });
try {
  const baseline = summarize(await probeBuild(browser, "baseline", baselineUrl));
  const candidate = summarize(await probeBuild(browser, "candidate", candidateUrl));
  const baselineReproducesSequenceFailure =
    baseline.sequenceTrialsPassed < priorityCases.length ||
    !baseline.ownerAttributionCorrect ||
    !baseline.metaprocessOwnerAttributionCorrect ||
    !baseline.goalLocalCompletionCorrect ||
    baseline.failureRecoveryReproducesStaleExecution ||
    !baseline.loadSheddingPreservesSequenceIntegrity ||
    !baseline.childFocusedLoadSheddingPreservesCurrentSequence ||
    !baseline.parameterizedTaskRemainsLocalUnderSwarmLoad ||
    !baseline.malformedSequenceRejectedAtomically ||
    !baseline.invalidSequenceDescriptionRejectedAtomically ||
    !baseline.duplicateIndicesRejectedAtomically ||
    !baseline.descendingIndicesRejectedAtomically ||
    !baseline.mismatchedSequenceIdsRejectedAtomically ||
    !baseline.noGoalLoadSheddingCorrect ||
    !baseline.nonFinitePriorityTasksRemainSelectable ||
    !baseline.legacyNonFinitePriorityRemainsSelectable;
  const candidateGates = {
    storesTaskOwnershipAndDependencyMetadata: candidate.dependencyMetadataStored,
    preservesDependenciesFromRealDecomposition: candidate.decompositionMetadataPreserved,
    preservesIdenticalTasksAcrossDifferentOwners: candidate.identicalTasksKeepSeparateOwners,
    rejectsPartialSequencesAtCapacity: candidate.capacityAdmissionAtomic,
    rejectsMalformedSequencesWithoutPartialAdmission: candidate.malformedSequenceRejectedAtomically,
    rejectsInvalidDescriptionsWithoutPartialAdmission: candidate.invalidSequenceDescriptionRejectedAtomically,
    rejectsDuplicateSequenceIndices: candidate.duplicateIndicesRejectedAtomically,
    rejectsDescendingSequenceIndices: candidate.descendingIndicesRejectedAtomically,
    preservesValidGappedIndicesForDelegatedWork: candidate.gappedIndicesRemainValid,
    rejectsMismatchedSequenceIds: candidate.mismatchedSequenceIdsRejectedAtomically,
    acceptsOneSharedExplicitSequenceId: candidate.sharedExplicitSequenceIdAccepted,
    evictsWholePlansUnderCapacityPressure: candidate.evictionPreservesWholeSequences,
    shedsWholeSequencesAndKeepsHighPriorityWork: candidate.loadSheddingPreservesSequenceIntegrity,
    preservesWholeSequenceWhenSelectedGoalIsChild: candidate.childFocusedLoadSheddingPreservesCurrentSequence,
    shedsLowPriorityWorkWhenNoGoalIsActive: candidate.noGoalLoadSheddingCorrect,
    selectsTasksWithNonFiniteAdmissionPriority: candidate.nonFinitePriorityTasksRemainSelectable,
    recoversLegacyNonFinitePriorityQueueEntries: candidate.legacyNonFinitePriorityRemainsSelectable,
    keepsWholePlanWhenSheddingPolicyErrors: candidate.policyErrorPreservesWholeSequence,
    rollsBackUnqueuedDecompositionChildren: candidate.atomicDecompositionRollbackCorrect,
    rejectsAmbiguousLegacyOwners: candidate.ambiguityDetected && candidate.ambiguousTaskDropped,
    discardsStaleOwnedTasks: candidate.staleTaskDropped,
    preservesIdenticalSubgoalsAcrossDifferentParents: candidate.sameSubtasksKeepDistinctParents,
    runsPrerequisiteBeforeSameStepRetry: candidate.prerequisitePhaseOrdered,
    defersOneStepFallbackUntilPlannerRuns: candidate.defaultActionWasDeferred,
    plansNewGoalWhileOtherWorkIsQueued: candidate.goalSequenceQueuedAlongsideUnrelatedWork,
    preservesAffordanceSequenceOrder: candidate.affordanceSequenceKeepsStepOrder,
    preservesAllSevenDependencyOrders: candidate.sequenceTrialsPassed === priorityCases.length,
    dispatchesTaskToItsOwningGoal: candidate.ownerAttributionCorrect,
    metaprocessDispatchesAndRecordsTaskOwner: candidate.metaprocessOwnerAttributionCorrect,
    metaprocessProgressTracksPreviousTaskOwner: candidate.metaprocessProgressTracksTaskOwner,
    metaprocessDoesNotOverlapInFlightAction: candidate.metaprocessInFlightGuardCorrect,
    ownedPlanKeepsExactToolPathUnderSwarmLoad: candidate.ownedPlanRemainsLocalUnderLoad,
    keepsArgumentBearingUnownedTasksLocalUnderSwarmLoad: candidate.parameterizedTaskRemainsLocalUnderSwarmLoad,
    metaprocessSchedulesActiveChildBeforeParentCompletion: candidate.metaprocessDoesNotStarveActiveChild,
    completesGoalWithoutWaitingForUnrelatedTasks: candidate.goalLocalCompletionCorrect,
    actionStreamDoesNotCompleteParentWithActiveChild: candidate.completionBlockedByActiveChild,
    buildsResearchSummarizeSavePlan: candidate.compoundPlanShapeCorrect,
    handlesUnpunctuatedSequentialInstructions: candidate.compoundPlanWithoutCommaCorrect,
    registersAndRunsSummarizer: candidate.summarizerRegistered && candidate.summaryToolSmoke,
    preservesArgumentTemplatesInQueue: candidate.templateQueueMetadataPreserved,
    passesActualResultsBetweenTools: candidate.sequenceResultHandoffCorrect,
    blocksDownstreamStepsAfterIntermediateFailure: candidate.failureRecovery.downstreamBlockedUntilRetry,
    runsPrerequisiteBeforeRetry: candidate.failureRecovery.prerequisiteRanBeforeRetry,
    retriesFailedStepBeforeSaving: candidate.failureRecovery.retryRanBeforeSave,
    usesFreshRetryResultNotStaleOutput: candidate.failureRecovery.freshResultReachedFinalStep,
    clearsFailureOnlyAfterSuccessfulRetry: candidate.failureRecovery.sequenceFailureCleared,
    stopsAutomaticLoopWhenPrerequisiteFails: candidate.terminalRecoveryStopsLoop,
    stopsAfterOnePrerequisiteWhenRetryStillFails: candidate.repeatedRetryFailureStopsLoop,
    preservesRecoveryBudgetWhenFirstStepIsRetried: candidate.stepZeroRetryKeepsBudget,
    toolRoutingNotRegressed: candidate.toolRoutingAccuracy >= baseline.toolRoutingAccuracy,
    noBrowserPageErrors: baseline.pageErrors.length === 0 && candidate.pageErrors.length === 0
  };
  const report = {
    generatedAt: new Date().toISOString(),
    design: "Paired Chromium full-app A/B. Exercises dependency/sequence priority, real decomposition, owner isolation, both queue consumers, capacity/rollback, compound research-summary-persistence handoffs, deterministic middle-step failure, prerequisite execution, retry ordering, stale-result exclusion, high-load swarm routing, and seven explicit tool-selection prompts.",
    baseline, candidate, baselineReproducesSequenceFailure, candidateGates,
    promotionEligible: baselineReproducesSequenceFailure &&
      Object.values(candidateGates).every(Boolean)
  };
  const fs = await import("node:fs/promises");
  const path = await import("node:path");
  await fs.mkdir(path.dirname(reportPath), { recursive: true });
  await fs.writeFile(reportPath, JSON.stringify(report, null, 2));
  console.log(JSON.stringify({
    baseline, candidate, baselineReproducesSequenceFailure, candidateGates,
    promotionEligible: report.promotionEligible, report: reportPath
  }, null, 2));
  if (!report.baselineReproducesSequenceFailure || !report.promotionEligible) {
    process.exitCode = 1;
  }
} catch (error) {
  console.error("[goal-task-sequence-browser-ab] fatal:", error);
  process.exitCode = 1;
} finally {
  await browser.close();
}
