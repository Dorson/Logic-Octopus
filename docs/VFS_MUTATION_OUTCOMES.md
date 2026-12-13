# VFS Mutation Outcome Integrity

**Status:** isolated regression candidate. These changes do not alter goal-completion policy or create independent factual evidence.

## Defect

VFS.write() and VFS.append() return false when a quota check rejects a mutation. The filesystem tools previously ignored that return and emitted successful-looking transactional results. memory_record also caught internal errors using a non-machine-readable prefix, which ToolForge did not classify as a failure.

The same issue created a destructive memory-compaction path: weekly condensation wrote a summary and then deleted its daily source logs without checking whether the summary write had succeeded. Scratchpad compaction appended the long-term summary and rewrote the scratchpad without checking either mutation result.

## Changes

- Added requireVfsMutationSucceeded, which accepts only literal true and otherwise throws a bounded, structured VFS_MUTATION_REJECTED error.
- fs_write, fs_append, and memory_record now propagate rejected mutations as ToolForge-visible failures.
- Weekly condensation checks the replacement summary write before deleting daily source logs.
- Scratchpad compaction checks the long-term append before rewriting the original scratchpad, and checks the replacement write before reporting successful compaction.
- memory_record no longer stringifies and swallows VFS mutation exceptions; the single ToolForge boundary converts them into the typed transactional failure record.
- Scratchpad compaction checks whether the exact long-term entry already exists before appending, so a retry after "append committed / scratchpad replacement rejected" does not duplicate that entry.

## Verification

Run:

    npm run test:vfs-mutation:logic
    npm run test:vfs-mutation:browser
    npm run lint
    npm run build

The deterministic benchmark covers strict result typing and source-order contracts. The Chromium harness imports the actual FSTools, ToolForge, VFS, and MemoryCondenser modules, injects accepted/rejected mutation outcomes, and verifies that failed writes produce execution failures and do not trigger deletion or scratchpad replacement. It also retries the partial scratchpad-compaction case and verifies that the exact long-term summary entry is present once, while the scratchpad is eventually compacted.

## Limits

The tests use controlled false returns to reproduce the VFS quota-rejection branch. They do not attempt to allocate the full 100 MB quota in Chromium, validate IndexedDB crash consistency, or prove durable storage across browser termination. A true return currently means the VFS accepted the mutation into its in-memory/cache path and scheduled persistence; it is not an independent proof of durable IndexedDB persistence. The exact-entry retry guard is sequentially idempotent within the VFS-visible file state; it is not a cross-tab compare-and-swap and does not prevent two independent browser contexts from racing to append the same compaction simultaneously.
