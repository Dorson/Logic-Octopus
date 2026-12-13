# Authenticated User-Task Provenance

**Status:** isolated provenance bridge prototype. The live selector and action execution policy are otherwise unchanged.

## Trust boundary

AgentCore holds a private ingress capability and registers the exact GoalManager instance with UserTaskLedger. Tickets are stored in an AgentCore-private WeakMap keyed by the public queue record; they are not added as public queue fields. Ticket issue, binding, inheritance, reconciliation, and lookup require that manager and its exact live goals array. Tickets are frozen, empty objects recorded in a private WeakMap. The ledger binds to exact GoalManager goal-object identity, not a string ID; reloaded objects with reused IDs cannot inherit stale task associations.

The ticket is a dedicated optional fourth argument to ReasoningEngine.process, not dialogue text, a candidate property, a persisted goal field, or recursive reasoning context. Only the user-origin HTN plan-adoption call receives it. If HTN deduplicates against an already-active exact-description goal, the current user ticket is attached to that existing goal. Recovery-generated goals do not.

GoalManager attaches tickets to exact live goal objects, including duplicate-goal adoption. Child goals inherit only through a live parent-child relation: the exact live child object's `parentId` must match the exact live parent object's ID. An unrelated active goal cannot inherit merely because both objects are present in the manager snapshot. The selector adds taskIds/taskId to its out-of-band candidate provenance while preserving producer/source (ACTIVE_GOAL / AUTONOMOUS). Multiple owners remain ambiguous: taskId is null unless exactly one owner exists.

## Lifecycle

A ticket without an adopted goal closes when the user turn finishes. A bound ticket remains active while at least one linked goal object remains active. Goal completion, pruning, eviction, and replacement are reconciled on the next ingress/selector snapshot. A task closes after its last linked goal is removed. Delayed decomposition can inherit through a still-live parent after the initiating turn ends.

Active tickets and owners per goal are bounded. Overflow fails closed without blocking user input. Task identities are session-scoped and are not restored from persisted goals.

## What this does not authorize

Task ownership is attribution only. It does not imply consent, policy admissibility, high-stakes authority, safety approval, truth, priority, or permission to interrupt. CMF remains isolated from production scheduling and action execution. The browser tests exercise actual UserTaskLedger, GoalManager.addGoal, and AutonomousThoughtSelector modules. The dedicated AgentCore integration regression below additionally exercises the real AgentCore constructor/boot, queue, ReasoningEngine HTN adoption, GoalManager, task ledger, and selector path with deterministic adapters for external effects and planner output.

## Verification

    npm run test:user-task-provenance:logic
    npm run test:user-task-provenance:browser
    npm run test:selector-provenance:logic
    npm run test:selector-provenance:browser
    npm run lint
    npm run build


## Full AgentCore queue-to-goal regression

`npm run test:agent-task-ingress:e2e` boots a real `AgentCore` in Chromium and sends three queued turns while the first reasoning/HTN call is held open. The harness keeps production `AgentCore.handleUser`, queue draining, `ReasoningEngine.process/_processInternal`, HTN adoption, `GoalManager.addGoal`, `UserTaskLedger`, and `AutonomousThoughtSelector` methods live. Only UI replies, external side effects, conversational adapters, and HTN plan execution are deterministic test doubles.

The regression checks FIFO processing, queue drainage, unique task ownership across distinct goals, ambiguous ownership for duplicate adoption, selector provenance, and inheritance into a genuine GoalManager child goal. It must pass in a real browser with no page or console errors. The test is an integration regression with controlled planner output, not a quality benchmark for natural-language planning.
