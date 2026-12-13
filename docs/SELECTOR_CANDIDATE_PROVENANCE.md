# Selector Candidate Provenance

**Status:** isolated metadata-only prototype. It does not change candidate scoring, selection, thought generation, tool execution, or CMF decisions.

## Problem

The selector gathers inquiries from multiple generators, but candidate DTOs do not consistently preserve which generator produced each candidate. The Contextual Motivation Field needs a trusted source envelope keyed by candidate ID. Candidate text, type, or arbitrary properties cannot be trusted to assert task ownership, consent, admissibility, or interrupt authority.

## Change

- Each selector generation receives a monotonic batch ID.
- Each candidate receives a separate, immutable provenance record in an internal WeakMap, keyed by the exact candidate object.
- The record contains a selector-owned candidate ID, batch ID, index, fixed source category, fixed producer name, and a null task ID.
- \`getCandidateProvenance(candidate)\` returns the internal record only for the exact object produced by this selector. A copied candidate or object with forged fields receives no record.
- Candidate objects are not mutated; ranking inputs and ordering remain unchanged.
- No current candidate receives \`USER_TASK\`. The current goal schema has no authenticated origin/task binding, and recent dialogue text is not proof of an active task. A later trusted task registry must bind user-task provenance to an exact live task ID before such candidates can be marked \`USER_TASK\`.

## Source mapping

| Producer | Trusted source |
|---|---|
| Previous thought suggestions/frontiers and dialectic tensions | \`THOUGHT_CHAIN\` |
| Learning desire, active goal, topological void, unproven hypothesis, graph frontier, temporal gap, curriculum probe | \`AUTONOMOUS\` |
| Recent dialogue candidate and peer gossip | \`SYSTEM\` |

These labels identify internal candidate generators. They do not establish admissibility, consent, safety approval, factual truth, or authority to interrupt another task.

## Verification

Run:

    npm run test:selector-provenance:logic
    npm run test:selector-provenance:browser
    npm run lint
    npm run build

The tests use deliberately forged candidate fields to ensure trusted provenance is kept out-of-band and source tags come only from the selector's generator call sites.

## Next integration boundary

A CMF shadow adapter may read \`getCandidateProvenance()\` for exact candidate objects and build a separate trusted policy envelope. It must still obtain admissibility, stakes, resource/risk budgets, consent, active task ownership and interrupt grants from an independent policy/task registry. The provenance record alone is not permission to act. Shadow decisions remain observational and must not replace the live selector.
