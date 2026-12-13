# Authenticated User-Task Provenance

**Status:** isolated provenance bridge prototype. The live selector and action execution policy are otherwise unchanged.

## Why this layer exists

Selector candidate provenance identifies which internal producer created a candidate. That is not equivalent to knowing which active user obligation a goal serves. Recent dialogue, candidate text, candidate properties, and a goal description are not authenticated proof of task ownership.

This change adds a separate, session-scoped UserTaskLedger. AgentCore issues an opaque ticket when a user turn enters its queue. The ticket is passed directly to the reasoning entry point and can be bound only when the HTN plan is actually adopted as a GoalManager goal.

## Trust boundary

- AgentCore holds a private ingress capability; the ledger rejects ticket issuance without that exact capability.
- Tickets are frozen, empty objects whose exact identity is registered in a private WeakMap. A copied object or forged taskId does not validate.
- The ledger binds ownership to exact GoalManager goal-object identity, not just a string ID. Recreated or reloaded goals with reused IDs cannot inherit stale task associations.
- Ticket identity is not put into dialogue, candidate DTOs, goal descriptions, or persisted goal records.
- The ticket is passed as a dedicated optional fourth argument to ReasoningEngine.process; it is not embedded in recursive reasoning context or forwarded to internal thought generation.
- Only the user-origin HTN goal adoption path receives the ticket. Tool-recovery goals do not.
- GoalManager attaches the ticket to the returned goal object. If an equivalent goal already exists, that object can acquire another owner; multiple owners are reported as ambiguous rather than selecting one.
- Parent/child goals inherit ownership only through exact live object references in GoalManager's active-goal snapshot.
- The selector attaches trusted taskIds to an ACTIVE_GOAL candidate using the ledger. Its producer/source remain ACTIVE_GOAL / AUTONOMOUS; ownership is a separate dimension, not a rewritten generator source.
- A singular taskId is exposed only when exactly one active user task owns the goal.

## Lifecycle and failure behavior

A ticket with no adopted goal is closed at the end of the user turn. A bound ticket remains active while at least one associated goal object exists. When a goal is completed, pruned, evicted, or otherwise removed, the next reconciliation against GoalManager's active-goal snapshot removes its links. A task closes after the last linked goal disappears. Delayed decomposition can still inherit from an exact active parent after the originating turn has finished.

The ledger has hard caps for active tickets and owners per goal. If a cap is reached, a new ticket or association is rejected; it does not guess or silently merge identities. Capacity exhaustion does not block the user's request from being processed. IDs are session-scoped and are not restored from persisted goals, so a reload cannot turn an old goal description into a newly authenticated task.

## What this does not authorize

A task ID is attribution, not permission. It does not establish consent, policy admissibility, high-stakes authority, interrupt rights, truth, or action safety. Those signals must be sourced independently before any CMF shadow adapter uses them. This PR does not let CMF override the current selector and does not change action execution.

## Verification

Run:

    npm run test:user-task-provenance:logic
    npm run test:user-task-provenance:browser
    npm run test:selector-provenance:logic
    npm run test:selector-provenance:browser
    npm run lint
    npm run build

The real-browser suite validates ticket identity, duplicate task ownership, exact goal identity, parent/child inheritance, cleanup, capacity limits, and the selector's use of the ledger. Static source checks verify AgentCore/ReasoningEngine/GoalManager wiring. It does not claim a full end-to-end AgentCore integration benchmark.
